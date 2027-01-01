/** F13 库条目注入 bot chat config（design §3.1 F13，二期已接 secrets）。
 * 门控：bot.mcpServerIds ∩ 库内 enabled ∩ 评审指纹一致；env/header 值来自 0600 secrets store，
 * 且仅注入条目 envKeys/headerKeys 白名单声明的键——声明了键但值未配齐则 fail-closed 跳过（secret-missing）。
 * 保留名 RELAY_MCP_NAME 永不被库条目占用；合并时 relay 优先。 */
import { RELAY_MCP_NAME } from "./relay.ts";
import { mcpFingerprint, mcpUrlMatchesEgress, type McpEntry } from "./library-mcp.ts";
import type { McpSecretNamespaces } from "./mcp-secrets.ts";

export type ChatMcpServerSpec =
  | { type: "stdio"; command: string; args?: string[]; env?: Record<string, string> }
  | { type: "http"; url: string; headers?: Record<string, string> };

export type McpSkipReason =
  | "not-found"
  | "reserved-name"
  | "disabled"
  | "unreviewed"
  | "review-stale"
  | "secret-missing"
  | "bad-command"
  | "bad-url"
  | "egress-denied";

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

export function buildLibraryMcpServers(
  bot: { mcpServerIds: string[] },
  entries: McpEntry[],
  secrets: Record<string, McpSecretNamespaces> = {},
): LibraryMcpSelection {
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
    const doc = secrets[id] ?? { env: {}, headers: {} };
    const envMissing = entry.envKeys.some((k) => !doc.env[k]);
    const headerMissing = (entry.headerKeys ?? []).some((k) => !doc.headers[k]);
    if (envMissing || headerMissing) {
      skipped.push({ id, reason: "secret-missing" });
      continue;
    }
    const envOut = Object.fromEntries([...entry.envKeys].sort().map((k) => [k, doc.env[k]]));
    const headersOut = Object.fromEntries([...(entry.headerKeys ?? [])].sort().map((k) => [k, doc.headers[k]]));
    if (entry.transport === "stdio") {
      const tokens = entry.command ? parseCommandLine(entry.command) : null;
      if (!tokens || tokens.length === 0 || !tokens[0]) {
        skipped.push({ id, reason: "bad-command" });
        continue;
      }
      const [command, ...args] = tokens;
      servers[id] = { type: "stdio", command, ...(args.length > 0 ? { args } : {}), ...(entry.envKeys.length > 0 ? { env: envOut } : {}) };
      continue;
    }
    if (!entry.url) {
      skipped.push({ id, reason: "bad-url" });
      continue;
    }
    if (!mcpUrlMatchesEgress(entry.url, entry.egress)) {
      skipped.push({ id, reason: "egress-denied" });
      continue;
    }
    servers[id] = { type: "http", url: entry.url, ...((entry.headerKeys ?? []).length > 0 ? { headers: headersOut } : {}) };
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
  /** 历史热同步入口（宿主 0.23.x setOptions 不更新 session mcpServers）——保留字段兼容调用方，本模块不再向其发送 mcpServers。 */
  setOptions?: (chatId: string, patch: Record<string, unknown>) => Promise<void>;
  mountRelay?: (botId: string, agentId: string) => Promise<ChatMcpServerSpec | null>;
  listEntries: () => Promise<McpEntry[]>;
  /** 读秘密值（仅内部同步状态汇总用）；缺省视为全空。 */
  loadSecrets?: (entries: McpEntry[]) => Promise<Record<string, McpSecretNamespaces>>;
}

export interface McpSyncResult {
  /** 存量会话是否已完成热同步——宿主不应用 setOptions 的 mcpServers，故恒 false（不假报 synced:true）。 */
  synced: boolean;
  reason: "synced" | "no-primary-chat" | "requires-new-session";
  /** true = 新建/重新 provision 会话会带上最新 MCP 集，存量主聊天需新会话。 */
  requiresReprovision: boolean;
  serverNames: string[];
  skipped: Array<{ id: string; reason: McpSkipReason }>;
}

/** MCP 注入变更状态汇总：bot.mcpServerIds 由调用方持久化，新建/重 provision 会话经 buildLibraryMcpServers 注入；
 * 宿主 setOptions({mcpServers}) 只走 provider options 不改会话 mcpServers，因此绝不调用 setOptions 发送 mcpServers、绝不谎报热同步。 */
export async function syncBotLibraryMcp(
  deps: McpSyncDeps,
  bot: { id: string; primaryChatId: string | null; mcpServerIds: string[] },
  opts: { f13: boolean; f33: boolean },
): Promise<McpSyncResult> {
  if (!bot.primaryChatId) return { synced: false, reason: "no-primary-chat", requiresReprovision: false, serverNames: [], skipped: [] };
  let selection: LibraryMcpSelection = { servers: {}, skipped: [] };
  if (opts.f13) {
    const entries = await deps.listEntries();
    const secretsMap = deps.loadSecrets ? await deps.loadSecrets(entries) : {};
    selection = buildLibraryMcpServers(bot, entries, secretsMap);
  }
  const relayMcp = opts.f33 && deps.mountRelay ? await deps.mountRelay(bot.id, bot.primaryChatId) : null;
  const merged = mergeChatMcpServers(selection.servers, relayMcp);
  return { synced: false, reason: "requires-new-session", requiresReprovision: true, serverNames: Object.keys(merged), skipped: selection.skipped };
}
