/** F04 聊天日志面：`logs/chats/YYYY-MM-DD.md`（bot workspace 内，可重建，不入 undo journal）。
 * 写入方：调度终态（done/failed/interrupted）经 `SchedulerDeps.appendLog`；用户/agent 可直接读写文件。
 * RPC 面只读 + 删除（写走调度/文件工具，避免日志成为第二套记忆写路径）。 */
import fs from "node:fs/promises";
import path from "node:path";
import type { MemoryPaths } from "./memory.ts";
import { ensureDir } from "./storage.ts";
import { appendNoFollow, readRegularTextSafe } from "./file-guard.ts";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function chatLogsDir(mp: MemoryPaths): string {
  return path.join(mp.workspaceDir, "logs", "chats");
}

export function chatLogFile(mp: MemoryPaths, day: string): string {
  if (!DAY.test(day)) throw new Error(`非法日志日期：${day}（YYYY-MM-DD）`);
  return path.join(chatLogsDir(mp), `${day}.md`);
}

const pad2 = (n: number): string => String(n).padStart(2, "0");
export const localDay = (at: Date): string => `${at.getFullYear()}-${pad2(at.getMonth() + 1)}-${pad2(at.getDate())}`;
const localTime = (at: Date): string => `${pad2(at.getHours())}:${pad2(at.getMinutes())}:${pad2(at.getSeconds())}`;

/** 常见密钥/token 形态脱敏（沿上游 paseo-bots shared/activity.ts 口径）——写日志前必过，防 token 落盘。 */
export function redactSecrets(text: string): string {
  return text
    .replace(/\b(sk|ak|pk|rk)[-_][A-Za-z0-9_-]{16,}/g, "[redacted]")
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}/g, "[redacted]")
    .replace(/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, "[redacted]")
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, "[redacted]")
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{20,}/g, "$1 [redacted]");
}

function foldLine(text: string, maxChars: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > maxChars ? `${flat.slice(0, maxChars)}…` : flat;
}

/** `mcp__server__tool` / `server.tool` 归一成 `server/tool`，内置工具保留原名。 */
export function toolLabel(name: string): string {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  return mcp ? `${mcp[1]}/${mcp[2]}` : name;
}

/** turn 日志内容段（纯函数，供 agent.turn.after 调用；appendChatLog 会再加 `- HH:MM:SS ` 前缀并压平换行）。 */
export function buildTurnLogSummary(input: {
  scope: "chat" | "routine";
  outcomeKind: string;
  reply?: string | null;
  tools?: readonly string[];
  failure?: string | null;
}): string {
  const reply = input.reply ? foldLine(redactSecrets(input.reply), 200) : "";
  const failure = input.failure ? `(failed: ${foldLine(redactSecrets(input.failure), 120)})` : "";
  const tools = input.tools && input.tools.length > 0 ? `[tools: ${input.tools.slice(0, 6).map(toolLabel).join(", ")}]` : "";
  const tag = input.scope === "routine" ? "routine" : "chat";
  const body = [reply, tools, failure].filter(Boolean).join(" ") || `(${input.outcomeKind})`;
  return `${tag} · ${body}`;
}

/** 追加一行（O_APPEND 单写，无 RMW 竞态）；本地时区按日分文件，前缀本地 HH:MM:SS，文件 0600。 */
export async function appendChatLog(mp: MemoryPaths, line: string, at: Date = new Date()): Promise<void> {
  const day = localDay(at);
  await ensureDir(chatLogsDir(mp));
  const ts = localTime(at);
  const file = chatLogFile(mp, day);
  await appendNoFollow(file, `- ${ts} ${line.replace(/\r?\n/g, " ")}\n`);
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

const MAX_DAY_LOG_BYTES = 4 * 1024 * 1024;
export async function readChatLog(mp: MemoryPaths, day: string): Promise<string> {
  return readRegularTextSafe(chatLogFile(mp, day), MAX_DAY_LOG_BYTES).then((t) => t ?? "").catch(() => "");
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
