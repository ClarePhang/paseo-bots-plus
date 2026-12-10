/** W2：F04/F26 记忆模块测试（tmp 目录 + memoryPaths 内存构造）。覆盖：ensure 幂等 / journal KEEP=200 / undo 回滚 / touchRefs 原子合并 / 90 天归档边界 / diff 预览不落盘。 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  applyIndexIfUnchanged,
  MAX_INDEX_LINES,
  appendJournal,
  ensureMemory,
  listMemoryFiles,
  readMemoryFile,
  writeMemoryFile,
  memoryPaths,
  pruneArchive,
  readMemoryIndex,
  touchRefs,
  undoLast,
  writeMemoryIndex,
} from "../server/memory.ts";
import { readJson } from "../server/storage.ts";

const DAY_MS = 24 * 3600 * 1000;

function sha256(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

async function tmpMp() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bp-mem-"));
  return { root, mp: memoryPaths("bot-a", root) };
}

test("ensureMemory 幂等：模板/topics/refs 落盘，二次调用不覆盖用户编辑", async () => {
  const { mp } = await tmpMp();
  await ensureMemory(mp);
  const indexFile = path.join(mp.workspaceDir, "memory", "MEMORY.md");
  const template = await fs.readFile(indexFile, "utf8");
  assert.ok(template.split("\n").length <= MAX_INDEX_LINES, "模板超 200 行哨兵");
  assert.ok(template.includes("## 事实 Facts"));
  const topics = await fs.stat(path.join(mp.workspaceDir, "memory", "topics"));
  assert.ok(topics.isDirectory());
  assert.deepEqual(await readJson<Record<string, string>>(mp.refsFile), {});

  await fs.appendFile(indexFile, "- 用户新条目\n", "utf8");
  await ensureMemory(mp);
  assert.equal(await readMemoryIndex(mp), template + "- 用户新条目\n", "幂等 ensure 覆盖了用户编辑");
});

test("appendJournal：第 201 条追加后最旧被裁（KEEP=200）", async () => {
  const { mp } = await tmpMp();
  for (let i = 1; i <= 201; i++) {
    await appendJournal(mp, {
      ts: "2026-01-01T00:00:00.000Z",
      kind: "manual",
      summary: `entry-${i}`,
      beforeSha256: sha256(""),
      before: "",
    });
  }
  const lines = (await fs.readFile(mp.journalFile, "utf8")).split("\n").filter((l) => l !== "");
  assert.equal(lines.length, 200);
  const oldest = JSON.parse(lines[0]) as { summary: string };
  const newest = JSON.parse(lines[199]) as { summary: string };
  assert.equal(oldest.summary, "entry-2", "最旧第 1 条未被裁掉");
  assert.equal(newest.summary, "entry-201");
});

test("undoLast：倒序恢复 MEMORY.md 内容，快照弹出直至耗尽返回 false", async () => {
  const { mp } = await tmpMp();
  await ensureMemory(mp);
  const original = await readMemoryIndex(mp);
  await writeMemoryIndex(mp, ["v1 line"], true);
  await writeMemoryIndex(mp, ["v2 line", "more"], true);
  assert.equal(await readMemoryIndex(mp), "v2 line\nmore\n");

  assert.equal(await undoLast(mp, 1), true);
  assert.equal(await readMemoryIndex(mp), "v1 line\n");
  assert.equal(await undoLast(mp, 1), true);
  assert.equal(await readMemoryIndex(mp), original, "二次 undo 未回到初始模板");
  assert.equal(await undoLast(mp, 3), false, "快照耗尽后仍返回 true");
  assert.equal(await readMemoryIndex(mp), original);
});

test("undoLast：空 journal 返回 false；before 被篡改（sha 失配）的条目不可回滚", async () => {
  const { mp } = await tmpMp();
  assert.equal(await undoLast(mp), false);
  await ensureMemory(mp);
  await writeMemoryIndex(mp, ["x"], true);
  const raw = (await fs.readFile(mp.journalFile, "utf8")).split("\n").filter((l) => l !== "");
  const entry = JSON.parse(raw[0]) as { before: string };
  entry.before = "tampered";
  raw[0] = JSON.stringify(entry);
  await fs.writeFile(mp.journalFile, raw.join("\n") + "\n");
  assert.equal(await undoLast(mp, 1), false, "sha 失配条目仍被回滚");
});

test("touchRefs：合并更新既有 key 不丢失，无 .tmp 残留", async () => {
  const { mp } = await tmpMp();
  await ensureMemory(mp);
  await touchRefs(mp, ["topics/a.md"], new Date("2026-01-01T00:00:00.000Z"));
  await touchRefs(mp, ["topics/b.md", "topics/a.md"], new Date("2026-06-01T00:00:00.000Z"));
  const refs = await readJson<Record<string, string>>(mp.refsFile);
  assert.deepEqual(refs, { "topics/a.md": "2026-06-01T00:00:00.000Z", "topics/b.md": "2026-06-01T00:00:00.000Z" });
  const listing = await fs.readdir(path.dirname(mp.refsFile));
  assert.ok(listing.every((f) => !f.includes(".tmp")), `refs 目录残留 tmp: ${listing.join(",")}`);
});

test("pruneArchive：90 天边界（88 天不归档 / 92 天归档）；refs 无记录=未追踪，不归档", async () => {
  const { mp } = await tmpMp();
  await ensureMemory(mp);
  const topicsDir = path.join(mp.workspaceDir, "memory", "topics");
  const archiveDir = path.join(mp.workspaceDir, "memory", "archive");
  await fs.writeFile(path.join(topicsDir, "fresh.md"), "# fresh\n", "utf8");
  await fs.writeFile(path.join(topicsDir, "stale.md"), "# stale\n", "utf8");
  await fs.writeFile(path.join(topicsDir, "orphan.md"), "# orphan\n", "utf8");
  const now = new Date("2026-11-11T00:00:00.000Z");
  await touchRefs(mp, ["topics/fresh.md"], new Date(now.getTime() - 88 * DAY_MS));
  await touchRefs(mp, ["topics/stale.md"], new Date(now.getTime() - 92 * DAY_MS));

  const archived = await pruneArchive(mp, now);
  assert.deepEqual(archived.sort(), ["stale.md"]);

  assert.ok(await fs.stat(path.join(topicsDir, "fresh.md")), "88 天文件被误归档");
  assert.equal(await fs.readFile(path.join(archiveDir, "stale.md"), "utf8"), "# stale\n", "归档未保留文件内容");
  assert.ok(await fs.stat(path.join(topicsDir, "orphan.md")), "无 refs 记录（未追踪）不得归档");
  await assert.rejects(() => fs.stat(path.join(topicsDir, "stale.md")));
});

test("writeMemoryIndex：confirm=false 只出 diff 不落盘（含 journal）；confirm=true 截断 200 行且可 undo", async () => {
  const { mp } = await tmpMp();
  await ensureMemory(mp);
  const before = await readMemoryIndex(mp);
  const nextLines = Array.from({ length: 250 }, (_, i) => `line-${i + 1}`);

  const preview = await writeMemoryIndex(mp, nextLines, false);
  assert.equal(preview.applied, false);
  assert.ok(preview.diffPreview.startsWith("--- a/MEMORY.md\n+++ b/MEMORY.md"));
  assert.ok(preview.diffPreview.includes("@@ -"), "diff 缺 unified hunk 头");
  assert.ok(preview.diffPreview.includes("+line-200"));
  assert.ok(!preview.diffPreview.includes("+line-201"), "nextLines 未按 200 行截断");
  assert.equal(await readMemoryIndex(mp), before, "confirm=false 改写了索引");
  await assert.rejects(() => fs.readFile(mp.journalFile, "utf8"), "confirm=false 追加了 journal");

  const applied = await writeMemoryIndex(mp, nextLines, true);
  assert.equal(applied.applied, true);
  const onDisk = await readMemoryIndex(mp);
  assert.equal(onDisk, nextLines.slice(0, MAX_INDEX_LINES).join("\n") + "\n");
  assert.equal(await undoLast(mp, 1), true);
  assert.equal(await readMemoryIndex(mp), before, "undo 未恢复 confirm 前内容");
});

test("并发 CAS：两个 applyIndexIfUnchanged 同 expectedSha → 恰一个 applied、一个 conflict，journal 仅 1 条", async () => {
  const { mp } = await tmpMp();
  await ensureMemory(mp);
  const before = await readMemoryIndex(mp);
  const sha = sha256(before);
  const [a, b] = await Promise.all([
    applyIndexIfUnchanged(mp, ["- A"], sha),
    applyIndexIfUnchanged(mp, ["- B"], sha),
  ]);
  const appliedCount = [a, b].filter((r) => r.applied).length;
  const conflictCount = [a, b].filter((r) => r.conflict).length;
  assert.deepEqual([appliedCount, conflictCount], [1, 1], "并发 CAS 必须一胜一负");
  const journal = (await fs.readFile(mp.journalFile, "utf8")).split("\n").filter(Boolean);
  assert.equal(journal.length, 1, "journal 不得因并发丢/重条目");
  const final = await readMemoryIndex(mp);
  assert.ok(final === "- A\n" || final === "- B\n");
});

test("并发 touchRefs：不同 key 并行合并不丢键（串行链）", async () => {
  const { mp } = await tmpMp();
  await ensureMemory(mp);
  await Promise.all([
    touchRefs(mp, ["topics/a.md"], new Date("2026-12-01T00:00:00.000Z")),
    touchRefs(mp, ["topics/b.md"], new Date("2026-12-02T00:00:00.000Z")),
  ]);
  const refs = await readJson<Record<string, string>>(mp.refsFile);
  assert.deepEqual(Object.keys(refs ?? {}).sort(), ["topics/a.md", "topics/b.md"]);
});

test("memory.write：journal 先于写、可 undo；MEMORY.md 受 200 行预算", async () => {
  const { mp } = await tmpMp();
  await ensureMemory(mp);
  const before = await readMemoryIndex(mp);
  await writeMemoryFile(mp, "MEMORY.md", Array.from({ length: 250 }, (_, i) => `- m${i}`).join("\n"));
  const written = await readMemoryIndex(mp);
  assert.equal(written.split("\n").length, MAX_INDEX_LINES, "MEMORY.md 写入截断到 200 行");
  assert.equal(await undoLast(mp, 1), true);
  assert.equal(await readMemoryIndex(mp), before, "undo 恢复写入前内容");
  await writeMemoryFile(mp, "topics/new-topic.md", "# t\n");
  assert.equal(await readMemoryFile(mp, "topics/new-topic.md"), "# t\n");
  const list = await listMemoryFiles(mp);
  assert.ok(list.some((f) => f.name === "topics/new-topic.md"));
});

test("memory 文件名白名单：穿越/非法路径拒绝", async () => {
  const { mp } = await tmpMp();
  await ensureMemory(mp);
  for (const name of ["topics/../MEMORY.md", "topics/a/b.md", "other.md", "MEMORY.md/../x", "topics/.md"]) {
    await assert.rejects(() => writeMemoryFile(mp, name, "x"), /非法记忆文件名/, name);
  }
});
