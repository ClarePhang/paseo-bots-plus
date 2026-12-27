/** B1 记忆 journal 补强：磁盘写捕获（bot 直接改盘/外部改盘）、不重复记 UI 写、按条目 CAS 撤销、乐观锁。 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  ensureMemory,
  listJournalSummaries,
  memoryPaths,
  memorySha256,
  readMemoryFile,
  syncDiskMemoryJournal,
  undoMemoryEntry,
  writeMemoryFile,
  type MemoryPaths,
} from "../server/memory.ts";
import { librarySkillsListRpc, memoryListRpc, memoryReadRpc, memoryUndoRpc, memoryWriteRpc } from "../shared/contracts.ts";

async function setup(): Promise<{ root: string; mp: MemoryPaths; topicsDir: string }> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bp-mem-b1-"));
  const mp = memoryPaths("bot_b1", root);
  await ensureMemory(mp);
  return { root, mp, topicsDir: path.join(mp.workspaceDir, "memory", "topics") };
}

test("磁盘改动捕获：基线后不重复记 UI 写；bot 会话内直接改 topic / 删 topic / 改索引均落 source 对应条目", async () => {
  const { root, mp, topicsDir } = await setup();
  // 首次 sync 建立基线，不写 journal
  assert.equal(await syncDiskMemoryJournal(mp, "disk"), 0);
  await fs.writeFile(path.join(topicsDir, "a.md"), "A1");
  await writeMemoryFile(mp, "MEMORY.md", "index v1\n");
  // 服务端 writeMemoryFile 已同步快照：下一次 sync 只看到 bot 新建的 a.md，不会把 UI 写的 MEMORY.md 再记一次
  assert.equal(await syncDiskMemoryJournal(mp, "chat"), 1);
  await fs.writeFile(path.join(topicsDir, "b.md"), "B1");
  await fs.appendFile(path.join(mp.workspaceDir, "memory", "MEMORY.md"), "- bot added line\n");
  assert.equal(await syncDiskMemoryJournal(mp, "chat"), 2, "turn 内 bot 新建 topic + 改索引各记一条");
  assert.equal(await syncDiskMemoryJournal(mp, "disk"), 0, "快照已更新，不重复记");

  const summaries = await listJournalSummaries(mp, 20);
  const sources = summaries.map((s) => s.source);
  assert.ok(sources.filter((s) => s === "chat").length === 3, "bot 直接写盘共 3 条 chat 来源记录");
  assert.ok(sources.includes("manual"), "UI write 仍在 journal 中");

  // wire schema 校验 list/read/write/undo
  memoryListRpc.output.parse({ files: [{ name: "MEMORY.md", bytes: 3, lines: 1 }], journal: summaries });
  memoryReadRpc.output.parse({ text: "x", revision: memorySha256("x") });
  memoryUndoRpc.output.parse({ ok: true, reason: "ok" });
  assert.equal(typeof librarySkillsListRpc.name, "string");
  await fs.rm(root, { recursive: true, force: true });
});

test("按条目 undo：回滚写反向快照、可连撤多次、此后又改过的旧条目拒绝覆盖（conflict）", async () => {
  const { root, mp, topicsDir } = await setup();
  await writeMemoryFile(mp, "topics/note.md", "v1 content"); // entry 1
  await writeMemoryFile(mp, "topics/note.md", "v2 content"); // entry 2（after=v2）
  await writeMemoryFile(mp, "topics/note.md", "v3 content"); // entry 3（after=v3）

  const list1 = await listJournalSummaries(mp, 10);
  assert.equal(list1.length, 3);
  const idV2 = list1.find((s) => s.summary.endsWith("note.md") && s.id === list1[1].id)!.id;
  // 对中间那条（v1→v2，其 after=v2，但当前是 v3）撤销 → CAS conflict，文件保持 v3
  const midRes = await undoMemoryEntry(mp, idV2);
  assert.deepEqual(midRes, { ok: false, reason: "conflict" });
  assert.equal(await readMemoryFile(mp, "topics/note.md"), "v3 content");

  // 先撤最新一条（list[0] = v2→v3，after=v3）→ 文件回到 v2；再撤下一条（回到 v1）
  const r1 = await undoMemoryEntry(mp, list1[0].id);
  assert.equal(r1.ok, true);
  assert.equal(await readMemoryFile(mp, "topics/note.md"), "v2 content");
  const r2 = await undoMemoryEntry(mp, list1[1].id);
  assert.equal(r2.ok, true);
  assert.equal(await readMemoryFile(mp, "topics/note.md"), "v1 content");

  // 再撤一次同一旧 id → 防重放 conflict，不破坏已恢复状态
  const again = await undoMemoryEntry(mp, list1[1].id);
  assert.equal(again.reason, "conflict");
  assert.equal(await readMemoryFile(mp, "topics/note.md"), "v1 content");
  assert.deepEqual(await undoMemoryEntry(mp, "j-nonexistent"), { ok: false, reason: "not-found" });
  await fs.rm(root, { recursive: true, force: true });
});

test("磁盘新建文件撤销后回到空内容；journal 里伪造绝对路径不被信任（按白名单 name 解析）", async () => {
  const { root, mp } = await setup();
  const file = path.join(mp.workspaceDir, "memory", "topics", "born.md");
  await writeMemoryFile(mp, "topics/born.md", "born-content");
  // 伪造 journal 某行的 file 字段指向外部敏感路径，但 name 仍为 topics/born.md → 撤销只能写 born.md
  const raw = (await fs.readFile(mp.journalFile, "utf8")).trim().split("\n").map((l) => {
    const p = JSON.parse(l);
    p.file = path.join(root, "outside-should-not-touch.txt");
    return JSON.stringify(p);
  }).join("\n") + "\n";
  await fs.writeFile(mp.journalFile, raw);
  const list = await listJournalSummaries(mp, 5);
  assert.equal(list.length, 1);
  const r = await undoMemoryEntry(mp, list[0].id);
  assert.equal(r.ok, true);
  assert.equal(await fs.readFile(file, "utf8"), "", "新建文件撤销回到 before（空内容）");
  await assert.rejects(() => fs.access(path.join(root, "outside-should-not-touch.txt")), "伪造 file 指向的路径未被创建/写入");
  await fs.rm(root, { recursive: true, force: true });
});

test("expectedSha256 乐观锁：正确 revision 写入成功，过期 revision 拒绝且文件与 journal 均不变", async () => {
  const { root, mp } = await setup();
  await writeMemoryFile(mp, "topics/cas.md", "base");
  const rev = memorySha256(await readMemoryFile(mp, "topics/cas.md"));
  await writeMemoryFile(mp, "topics/cas.md", "next-ok", { expectedSha256: rev });
  const journalLenAfterGood = (await fs.readFile(mp.journalFile, "utf8")).trim().split("\n").length;

  await assert.rejects(
    writeMemoryFile(mp, "topics/cas.md", "stale-write", { expectedSha256: rev }),
    /revision 不符/,
  );
  assert.equal(await readMemoryFile(mp, "topics/cas.md"), "next-ok");
  const journalLenAfterBad = (await fs.readFile(mp.journalFile, "utf8")).trim().split("\n").length;
  assert.equal(journalLenAfterBad, journalLenAfterGood, "乐观锁冲突零 journal 写入");
  memoryWriteRpc.input.parse({ botId: "bot_b1", name: "topics/cas.md", text: "x", expectedSha256: rev });
  memoryUndoRpc.input.parse({ botId: "bot_b1", n: 1, entryId: "j-1" });
  await fs.rm(root, { recursive: true, force: true });
});
