/** F04 聊天日志面：`logs/chats/YYYY-MM-DD.md`（bot workspace 内，可重建，不入 undo journal）。
 * 写入方：调度终态（done/failed/interrupted）经 `SchedulerDeps.appendLog`；用户/agent 可直接读写文件。
 * RPC 面只读 + 删除（写走调度/文件工具，避免日志成为第二套记忆写路径）。 */
import fs from "node:fs/promises";
import path from "node:path";
import type { MemoryPaths } from "./memory.ts";
import { ensureDir } from "./storage.ts";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function chatLogsDir(mp: MemoryPaths): string {
  return path.join(mp.workspaceDir, "logs", "chats");
}

export function chatLogFile(mp: MemoryPaths, day: string): string {
  if (!DAY.test(day)) throw new Error(`非法日志日期：${day}（YYYY-MM-DD）`);
  return path.join(chatLogsDir(mp), `${day}.md`);
}

/** 追加一行（O_APPEND 单写，无 RMW 竞态）；换行压平，前缀 HH:MM:SS。 */
export async function appendChatLog(mp: MemoryPaths, line: string, at: Date = new Date()): Promise<void> {
  const day = at.toISOString().slice(0, 10);
  await ensureDir(chatLogsDir(mp));
  const ts = at.toISOString().slice(11, 19);
  await fs.appendFile(chatLogFile(mp, day), `- ${ts} ${line.replace(/\r?\n/g, " ")}\n`, "utf8");
}

/** 已有日志日期（倒序）。 */
export async function listChatLogDays(mp: MemoryPaths): Promise<string[]> {
  const names = await fs.readdir(chatLogsDir(mp)).catch(() => [] as string[]);
  return names
    .filter((n) => /^\d{4}-\d{2}-\d{2}\.md$/.test(n))
    .map((n) => n.slice(0, 10))
    .sort()
    .reverse();
}

export async function readChatLog(mp: MemoryPaths, day: string): Promise<string> {
  return fs.readFile(chatLogFile(mp, day), "utf8").catch(() => "");
}

export async function deleteChatLog(mp: MemoryPaths, day: string): Promise<boolean> {
  const file = chatLogFile(mp, day);
  try {
    await fs.access(file);
  } catch {
    return false;
  }
  await fs.unlink(file);
  return true;
}
