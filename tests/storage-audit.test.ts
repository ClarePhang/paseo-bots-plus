import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { appendAudit, tailLines, verifyChain } from "../server/audit.ts";
import { readJson, writeJsonAtomic } from "../server/storage.ts";

function tmp() {
  return fs.mkdtemp(path.join(os.tmpdir(), "bp-test-"));
}

test("原子写：JSON 往返且无 .tmp 残留", async () => {
  const dir = await tmp();
  const file = path.join(dir, "nested", "data.json");
  await writeJsonAtomic(file, { a: 1, b: ["x"] });
  assert.deepEqual(await readJson(file), { a: 1, b: ["x"] });
  const listing = await fs.readdir(path.dirname(file));
  assert.ok(listing.every((f) => !f.includes(".tmp")), `残留 tmp 文件: ${listing.join(",")}`);
});

test("审计链：顺序追加→尾部读取→链校验通过", async () => {
  const dir = await tmp();
  const base = { actor: "user", action: "test" };
  for (const payload of [{ i: 1 }, { i: 2 }, { i: 3 }]) {
    await appendAudit(dir, { ts: "2026-11-11T00:00:00.000Z", ...base, payload });
  }
  const tail = await tailLines(dir, 2);
  assert.equal(tail.length, 2);
  assert.equal(await verifyChain(dir), null);
});

test("审计链：篡改中间行被检出", async () => {
  const dir = await tmp();
  for (const payload of [{ i: 1 }, { i: 2 }, { i: 3 }]) {
    await appendAudit(dir, { ts: "2026-11-11T00:00:00.000Z", actor: "user", action: "test", payload });
  }
  const files = await fs.readdir(dir);
  const file = path.join(dir, files[0], `${files[0]}.jsonl`);
  const lines = (await fs.readFile(file, "utf8")).split("\n").filter((l) => l !== "");
  const parsed = JSON.parse(lines[1]) as { payload: unknown };
  parsed.payload = { i: 999 };
  lines[1] = JSON.stringify(parsed);
  await fs.writeFile(file, lines.join("\n") + "\n");
  assert.equal(await verifyChain(dir), 2);
});

test("审计链：跨日文件各自独立成链（A 批 F-2 修复回归）", async () => {
  const dir = await tmp();
  await appendAudit(dir, { ts: "2026-11-10T10:00:00.000Z", actor: "u", action: "day1", payload: { i: 1 } });
  await appendAudit(dir, { ts: "2026-11-11T10:00:00.000Z", actor: "u", action: "day2", payload: { i: 2 } });
  assert.equal(await verifyChain(dir), null, "次日首行 prev 重置不应报断链");
});

test("审计链：并发 append 线性化后整链完好", async () => {
  const dir = await tmp();
  await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      appendAudit(dir, { ts: `2026-11-11T00:00:0${i}.000Z`, actor: "u", action: `a${i}`, payload: { i } })),
  );
  assert.equal(await verifyChain(dir), null);
  const files = await fs.readdir(path.join(dir, "20261111"));
  const raw = await fs.readFile(path.join(dir, "20261111", "20261111.jsonl"), "utf8");
  assert.equal(raw.split("\n").filter((l) => l !== "").length, 8);
  assert.ok(files.includes("20261111.jsonl"));
});

test("M11 verifyChain：目录不存在(ENOENT)返回 null；真实读取错误(EISDIR/ENOTDIR)返回非 null 描述串而非健康 null", async () => {
  const base = await tmp();
  assert.equal(await verifyChain(path.join(base, "not-exist")), null, "ENOENT 尚无审计 = 健康 null");

  // EISDIR：日文件路径本身是目录（root 下也必抛 EISDIR，不依赖 chmod）
  const dir1 = path.join(base, "eisdir");
  await fs.mkdir(path.join(dir1, "20270102", "20270102.jsonl"), { recursive: true });
  const r1 = await verifyChain(dir1);
  assert.equal(typeof r1, "string", `读取失败应返回错误描述串，实际 ${String(r1)}`);
  assert.match(String(r1), /20270102/);

  // ENOTDIR：auditDir 本身是普通文件 → readdir 抛 ENOTDIR
  const fileAsDir = path.join(base, "plain-file");
  await fs.writeFile(fileAsDir, "x");
  const r2 = await verifyChain(fileAsDir);
  assert.equal(typeof r2, "string", "readdir 非 ENOENT 错误不得返回 null");
});

test("M12① tailLines：>13 万行历史下限量读取最新 n 行、无 RangeError、不读旧日文件全量入内存、半行安全跳过", async () => {
  const dir = await tmp();
  // 构造 3 个历史日文件 + 1 个最新日文件，共 >130k 行（直接拼接写盘，不经 appendAudit 避免慢测试）
  const writeDay = async (day: string, count: number, offset: number, trailingPartial = false) => {
    const d = path.join(dir, day);
    await fs.mkdir(d, { recursive: true });
    const lines: string[] = [];
    for (let i = 0; i < count; i++) lines.push(JSON.stringify({ seq: offset + i, text: `line-${offset + i}-${"x".repeat(40)}` }));
    const body = lines.join("\n") + (trailingPartial ? '\n{"seq":999999,"partial":"unclosed' : "\n");
    await fs.writeFile(path.join(d, `${day}.jsonl`), body);
  };
  await writeDay("20261229", 30_000, 0);
  await writeDay("20261230", 30_000, 30_000);
  await writeDay("20261231", 40_000, 60_000);
  await writeDay("20270101", 50_000, 100_000, true); // 共 150,000 完整行 + 半行

  const t0 = Date.now();
  const tail = await tailLines(dir, 50);
  assert.equal(tail.length, 50);
  assert.equal(JSON.parse(tail[0]!).seq, 149_950, "最早一条应为倒数第 50 条完整行");
  assert.equal(JSON.parse(tail.at(-1)!).seq, 149_999, "最新一条为最后一行完整 JSON，不含半行");
  assert.ok(Date.now() - t0 < 3000, "tailLines 应快速返回");

  // 跨日边界：n=200（契约上限）全部来自最新日文件末尾 200 行且顺序递增
  const maxTail = await tailLines(dir, 200);
  assert.equal(maxTail.length, 200);
  assert.equal(JSON.parse(maxTail[0]!).seq, 149_800);
  assert.equal(JSON.parse(maxTail.at(-1)!).seq, 149_999);

  // 最新日文件为空时跨日回退到上一日末尾
  await fs.writeFile(path.join(dir, "20270101", "20270101.jsonl"), "");
  const crossDay = await tailLines(dir, 10);
  assert.equal(crossDay.length, 10);
  assert.equal(JSON.parse(crossDay.at(-1)!).seq, 99_999);
  assert.deepEqual(await tailLines(path.join(dir, "missing"), 10), []);
});
