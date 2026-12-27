/** F13 v2 一期：MCP 库条目注入 bot chat config（design §3.1 F13）。
 * 门控：per-bot 授权 bot.mcpServerIds ∩ 库内 enabled ∩ 评审指纹一致（使用时复核，防评审后篡改）；
 * 一期范围=**无秘密依赖子集**：stdio 要求 envKeys 为空；http 只注入 url（无 headers，秘密头留待 secrets 接线）。
 * 保留名 RELAY_MCP_NAME 永不被库条目占用；合并时 relay 优先。 */
import { RELAY_MCP_NAME } from "./relay.ts";
import { mcpFingerprint, type McpEntry } from "./library-mcp.ts";

export type ChatMcpServerSpec =
  | { type: "stdio"; command: string; args?: string[] }
  | { type: "http"; url: string; headers?: Record<string, string> };

export type McpSkipReason =
  | "not-found"
  | "reserved-name"
  | "disabled"
  | "unreviewed"
  | "review-stale"
  | "secret-env-unsupported"
  | "bad-command"
  | "bad-url";

export interface LibraryMcpSelection {
  servers: Record<string, ChatMcpServerSpec>;
  skipped: Array<{ id: string; reason: McpSkipReason }>;
}

/** 命令行分词（沿 personal-assistants `words()` 的严格转义口径）：
 * - 拒绝控制字符（含换行 `\n`，防多行命令伪装）；
 * - 反斜杠仅在后面跟空白/引号/反斜杠时转义（双引号内只对 `"`/`\`），其余情况保留字面 `\`（不破坏 Windows 路径）；
 * - 支持单/双引号（单引号内全字面）；未闭合引号返回 null。 */
export function parseCommandLine(input: string): string[] | null {
  if (/[\u0000-\u0008\u000a-\u001f\u007f]/u.test(input)) return null;
  const tokens: string[] = [];
  let quote: "'" | '"' | undefined;
  let word = "";
  let started = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i]!;
    const next = input[i + 1];
    if (char === "\\" && next && ((quote === '"' && /["\\]/u.test(next)) || (!quote && /[\s"'\\]/u.test(next)))) {
      word += next;
      started = true;
      i++;
      continue;
    }
    if (char === quote) {
      quote = undefined;
      continue;
    }
    if (!quote && (char === "'" || char === '"')) {
      quote = char;
      started = true;
      continue;
    }
    if (!quote && /\s/u.test(char)) {
      if (started) tokens.push(word);
      word = "";
      started = false;
      continue;
    }
    word += char;
    started = true;
  }
  if (quote) return null;
  if (started) tokens.push(word);
  return tokens;
}

export function buildLibraryMcpServers(bot: { mcpServerIds: string[] }, entries: McpEntry[]): LibraryMcpSelection {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const servers: Record<string, ChatMcpServerSpec> = {};
  const skipped: Array<{ id: string; reason: McpSkipReason }> = [];
  const seen = new Set<string>();
  for (const rawId of bot.mcpServerIds) {
    const id = rawId.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (id === RELAY_MCP_NAME) {
      skipped.push({ id, reason: "reserved-name" });
      continue;
    }
    const entry = byId.get(id);
    if (!entry) {
      skipped.push({ id, reason: "not-found" });
      continue;
    }
    if (!entry.enabled) {
      skipped.push({ id, reason: "disabled" });
      continue;
    }
    if (entry.reviewedFingerprint === null) {
      skipped.push({ id, reason: "unreviewed" });
      continue;
    }
    if (entry.reviewedFingerprint !== mcpFingerprint(entry)) {
      skipped.push({ id, reason: "review-stale" });
      continue;
    }
    if (entry.envKeys.length > 0) {
      skipped.push({ id, reason: "secret-env-unsupported" });
      continue;
    }
    if (entry.transport === "stdio") {
      const tokens = entry.command ? parseCommandLine(entry.command) : null;
      if (!tokens || tokens.length === 0 || !tokens[0]) {
        skipped.push({ id, reason: "bad-command" });
        continue;
      }
      const [command, ...args] = tokens;
      servers[id] = { type: "stdio", command, ...(args.length > 0 ? { args } : {}) };
      continue;
    }
    if (!entry.url) {
      skipped.push({ id, reason: "bad-url" });
      continue;
    }
    servers[id] = { type: "http", url: entry.url };
  }
  return { servers, skipped };
}

/** 合并 relay 注入项：relay 名（bots-plus）恒定优先，库条目不能覆盖。 */
export function mergeChatMcpServers(
  libraryServers: Record<string, ChatMcpServerSpec>,
  relayMcp: ChatMcpServerSpec | null,
): Record<string, ChatMcpServerSpec> {
  return { ...libraryServers, ...(relayMcp ? { [RELAY_MCP_NAME]: relayMcp } : {}) };
}

export interface McpSyncDeps {
  /** 对应 api.agents.ref(chatId).setOptions。 */
  setOptions: (chatId: string, patch: Record<string, unknown>) => Promise<void>;
  mountRelay?: (botId: string, agentId: string) => Promise<ChatMcpServerSpec | null>;
  listEntries: () => Promise<McpEntry[]>;
}

export interface McpSyncResult {
  synced: boolean;
  reason: "synced" | "no-primary-chat";
  serverNames: string[];
  skipped: Array<{ id: string; reason: McpSkipReason }>;
}

/** 存量主聊天热同步：setOptions 顶层替换 mcpServers（不重启会话；F13 关时传空表以移除已注入项）。 */
export async function syncBotLibraryMcp(
  deps: McpSyncDeps,
  bot: { id: string; primaryChatId: string | null; mcpServerIds: string[] },
  opts: { f13: boolean; f33: boolean },
): Promise<McpSyncResult> {
  if (!bot.primaryChatId) return { synced: false, reason: "no-primary-chat", serverNames: [], skipped: [] };
  const selection: LibraryMcpSelection = opts.f13
    ? buildLibraryMcpServers(bot, await deps.listEntries())
    : { servers: {}, skipped: [] };
  const relayMcp = opts.f33 && deps.mountRelay ? await deps.mountRelay(bot.id, bot.primaryChatId) : null;
  const merged = mergeChatMcpServers(selection.servers, relayMcp);
  await deps.setOptions(bot.primaryChatId, { mcpServers: merged });
  return { synced: true, reason: "synced", serverNames: Object.keys(merged), skipped: selection.skipped };
}
