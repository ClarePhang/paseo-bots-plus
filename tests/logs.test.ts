/** F04 聊天日志面测试（本地时区分文件、0600、脱敏与 turn 摘要格式化）。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { appendChatLog, buildTurnLogSummary, chatLogsDir, deleteChatLog, listChatLogDays, localDay, readChatLog, redactSecrets, toolLabel } from "../server/logs.ts";
import { memoryPaths } from "../server/memory.ts";

async function tmpMp() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bp-logs-"));
  return { root, mp: memoryPaths("bot-a", root) };
}

test("appendChatLog：换行压平为空格，行前缀本地 HH:MM:SS，按本地日分文件且权限 0600", async () => {
  const { mp } = await tmpMp();
  const at = new Date("2026-01-02T03:04:05.000Z");
  await appendChatLog(mp, "routine r1 → done\nsecond line", at);
  const day = localDay(at);
  assert.equal(await readChatLog(mp, day), `- ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}:${String(at.getSeconds()).padStart(2, "0")} routine r1 → done second line\n`);
  assert.deepEqual(await fs.readdir(chatLogsDir(mp)), [`${day}.md`]);
  const mode = (await fs.stat(path.join(chatLogsDir(mp), `${day}.md`))).mode & 0o777;
  assert.equal(mode, 0o600, "日志文件权限收紧到 0600");
});

test("appendChatLog：本地跨日切分（UTC+8 跨零点场景不受机器时区影响地用本地时钟构造）", async () => {
  const { mp } = await tmpMp();
  const a = new Date(2026, 0, 1, 23, 59, 0);
  const b = new Date(2026, 0, 2, 0, 1, 0);
  await appendChatLog(mp, "late", a);
  await appendChatLog(mp, "early", b);
  assert.deepEqual(await listChatLogDays(mp), ["2026-01-02", "2026-01-01"]);
  assert.equal(await readChatLog(mp, "2026-01-01"), "- 23:59:00 late\n");
  assert.equal(await readChatLog(mp, "2026-01-02"), "- 00:01:00 early\n");
});

test("appendChatLog：同一日多条按调用顺序追加", async () => {
  const { mp } = await tmpMp();
  const t = new Date(2026, 2, 5, 10, 0, 0);
  await appendChatLog(mp, "first", t);
  await appendChatLog(mp, "second", new Date(2026, 2, 5, 10, 0, 5));
  assert.equal(await readChatLog(mp, localDay(t)), "- 10:00:00 first\n- 10:00:05 second\n");
});

test("listChatLogDays：目录缺失返回空数组；忽略非 YYYY-MM-DD.md 文件", async () => {
  const { mp } = await tmpMp();
  assert.deepEqual(await listChatLogDays(mp), []);
  await appendChatLog(mp, "x", new Date(2026, 2, 5, 10));
  await appendChatLog(mp, "y", new Date(2026, 2, 4, 10));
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
});

test("deleteChatLog：首次删除 true，二次删除 false；不影响其它日", async () => {
  const { mp } = await tmpMp();
  await appendChatLog(mp, "a", new Date(2026, 0, 1, 1));
  await appendChatLog(mp, "b", new Date(2026, 0, 2, 1));
  assert.equal(await deleteChatLog(mp, "2026-01-01"), true);
  assert.equal(await deleteChatLog(mp, "2026-01-01"), false);
  assert.equal(await readChatLog(mp, "2026-01-01"), "");
  assert.deepEqual(await listChatLogDays(mp), ["2026-01-02"]);
  await assert.rejects(() => deleteChatLog(mp, "2026-01-01.sqlite"), /非法日志日期/);
});

test("redactSecrets：常见 key/Bearer 形态脱敏且保留上下文", () => {
  const s = "key=sk-abcdefghijklmnop1234 ghp_abcdefghijklmnopqrstuv Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456";
  const r = redactSecrets(s);
  assert.ok(!r.includes("sk-abcdefghijklmnop") && !r.includes("ghp_") && !r.includes("abcdefghijklmnopqrstuvwxyz123456"));
  assert.ok(r.includes("key=[redacted]") && r.includes("Bearer [redacted]"));
});

test("buildTurnLogSummary + toolLabel：回复截断与脱敏、工具名归一与上限 6 个、无正文降级状态", () => {
  assert.equal(toolLabel("mcp__github__create_issue"), "github/create_issue");
  const s = buildTurnLogSummary({
    scope: "chat",
    outcomeKind: "completed",
    reply: "hello sk-1234567890abcdef123456 " + "x".repeat(400),
    tools: ["mcp__fs__read", "bash", "t1", "t2", "t3", "t4", "t5"],
  });
  assert.ok(s.startsWith("chat · ") && s.includes("[redacted]") && !s.includes("sk-123456"));
  assert.ok(s.length < 300, `摘要截断在合理长度（实际 ${s.length}）`);
  assert.ok(s.includes("fs/read"));
  assert.ok(!s.includes("t5"), "工具列表最多露 6 个");

  const failed = buildTurnLogSummary({ scope: "routine", outcomeKind: "failed", failure: "boom\nstack sk-1234567890abcdef123456" });
  assert.ok(failed.startsWith("routine · (failed: ") && failed.includes("[redacted]") && !failed.includes("\n"));

  const empty = buildTurnLogSummary({ scope: "chat", outcomeKind: "completed" });
  assert.equal(empty, "chat · (completed)");
});
