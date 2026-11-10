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
