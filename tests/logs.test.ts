/** F04 聊天日志面测试（tmp 目录 + memoryPaths 构造）：日期校验 / append 压平换行与跨 UTC 日分文件 / list 倒序忽略杂项 / read 缺日空串 / delete 幂等。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { appendChatLog, chatLogsDir, deleteChatLog, listChatLogDays, readChatLog } from "../server/logs.ts";
import { memoryPaths } from "../server/memory.ts";

async function tmpMp() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bp-logs-"));
  return { root, mp: memoryPaths("bot-a", root) };
}

test("appendChatLog：换行压平为空格，行前缀 - HH:MM:SS，落 logs/chats/<day>.md", async () => {
  const { mp } = await tmpMp();
  await appendChatLog(mp, "routine r1 → done\nsecond line", new Date("2026-01-02T03:04:05.000Z"));
  assert.equal(await readChatLog(mp, "2026-01-02"), "- 03:04:05 routine r1 → done second line\n");
  assert.deepEqual(await fs.readdir(chatLogsDir(mp)), ["2026-01-02.md"]);
});

test("appendChatLog：同一日多条按调用顺序追加", async () => {
  const { mp } = await tmpMp();
  await appendChatLog(mp, "first", new Date("2026-01-02T03:04:05.000Z"));
  await appendChatLog(mp, "second", new Date("2026-01-02T03:04:06.000Z"));
  assert.equal(await readChatLog(mp, "2026-01-02"), "- 03:04:05 first\n- 03:04:06 second\n");
});

test("appendChatLog：跨 UTC 日切分到不同文件", async () => {
  const { mp } = await tmpMp();
  await appendChatLog(mp, "late", new Date("2026-01-01T23:59:00.000Z"));
  await appendChatLog(mp, "early", new Date("2026-01-02T00:01:00.000Z"));
  assert.deepEqual(await listChatLogDays(mp), ["2026-01-02", "2026-01-01"]);
  assert.equal(await readChatLog(mp, "2026-01-01"), "- 23:59:00 late\n");
  assert.equal(await readChatLog(mp, "2026-01-02"), "- 00:01:00 early\n");
});

test("listChatLogDays：目录缺失返回空数组；忽略非 YYYY-MM-DD.md 文件", async () => {
  const { mp } = await tmpMp();
  assert.deepEqual(await listChatLogDays(mp), []);
  await appendChatLog(mp, "x", new Date("2026-03-05T10:00:00.000Z"));
  await appendChatLog(mp, "y", new Date("2026-03-04T10:00:00.000Z"));
  const dir = chatLogsDir(mp);
  await fs.writeFile(path.join(dir, "notes.md"), "n", "utf8");
  await fs.writeFile(path.join(dir, "2026-03-06.txt"), "n", "utf8");
  await fs.writeFile(path.join(dir, "2026-3-7.md"), "n", "utf8");
  assert.deepEqual(await listChatLogDays(mp), ["2026-03-05", "2026-03-04"]);
});

test("readChatLog：缺日返回空串；非法日期拒绝", async () => {
  const { mp } = await tmpMp();
  assert.equal(await readChatLog(mp, "2026-01-09"), "");
  await assert.rejects(() => readChatLog(mp, "2026-1-9"), /非法日志日期/);
  await assert.rejects(() => readChatLog(mp, "../../etc/passwd"), /非法日志日期/);
  await assert.rejects(() => readChatLog(mp, "2026-13-01x"), /非法日志日期/);
});

test("deleteChatLog：首次删除 true，二次删除 false；不影响其它日", async () => {
  const { mp } = await tmpMp();
  await appendChatLog(mp, "a", new Date("2026-01-01T01:00:00.000Z"));
  await appendChatLog(mp, "b", new Date("2026-01-02T01:00:00.000Z"));
  assert.equal(await deleteChatLog(mp, "2026-01-01"), true);
  assert.equal(await deleteChatLog(mp, "2026-01-01"), false);
  assert.equal(await readChatLog(mp, "2026-01-01"), "");
  assert.deepEqual(await listChatLogDays(mp), ["2026-01-02"]);
  await assert.rejects(() => deleteChatLog(mp, "2026-01-01.sqlite"), /非法日志日期/);
});
