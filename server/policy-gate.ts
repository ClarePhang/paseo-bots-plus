/** F10 v1.3 三级分类 + (tool, 参数模式, botId) 策略文件 + auto-deny（可选默认关）。保留 v1.3 decision 兼容导出。 */
import fs from "node:fs/promises";
import { z } from "zod";
import { botSchema, type Bot } from "../shared/bot-schema.ts";

export type RiskClass = "read" | "write" | "sensitive";
export type Decision = "allow" | "ask" | "deny-annotate";

/** 策略规则（02 §3.4 v1.1）：粒度 (tool, 参数模式, botId)，全部 strict 校验（fail-closed）。 */
export const policyRuleSchema = z
  .object({
    tool: z.string(),
    paramPattern: z.string().optional(),
    botId: z.string().optional(),
    cls: z.enum(["read", "write", "sensitive"]),
    respond: z.enum(["allow", "ask", "deny-annotate"]),
  })
  .strict();

export const policyFileSchema = z
  .object({
    rules: z.array(policyRuleSchema),
    autoDenySensitive: z.boolean().optional(),
  })
  .strict();

export type PolicyRule = z.output<typeof policyRuleSchema>;
export type PolicyFile = z.output<typeof policyFileSchema>;

/** v1.3 读写启发式（既有导出，保留兼容；v1.1 策略文件可覆盖）。 */
export function classifyTool(toolName: string): RiskClass {
  return /^(read|get|list|search|grep|fetch|query)/i.test(toolName) ? "read" : "write";
}

function whitelistHit(bot: { alwaysAllow: string[] }, server: string | undefined, tool: string | undefined): boolean {
  if (!tool) return false;
  const t = server ? `${server}/${tool}` : tool;
  return bot.alwaysAllow.includes(t) || bot.alwaysAllow.includes(tool);
}

export function whitelisted(botJson: unknown, server: string | undefined, tool: string | undefined): boolean {
  return whitelistHit(botSchema.parse(botJson), server, tool);
}

/** 简易通配：仅 `*`（匹配任意串），其余字符按字面。 */
function wildcardTest(pattern: string, value: string): boolean {
  if (!pattern.includes("*")) return pattern === value;
  const source = pattern
    .split("*")
    .map((seg) => seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${source}$`).test(value);
}

function ruleMatches(rule: PolicyRule, tool: string, botId: string | undefined): boolean {
  const toolHit = rule.tool === tool || (rule.paramPattern !== undefined && wildcardTest(rule.paramPattern, tool));
  if (!toolHit) return false;
  // botId 精确：规则限定 bot 时仅对该 bot 生效（botId 未知则不命中，fail-closed）。
  return rule.botId === undefined || rule.botId === botId;
}

/** 策略判定：首条匹配规则生效；无匹配 → read=allow、write=ask（启发式 classifyTool）、sensitive 判定=ask。
 * sensitive 规则命中 → 强制询问（02 §3.4 v1.1），cls=sensitive 供审批卡标注评级；
 * autoDenySensitive=true（默认关）时改自动拒绝并标注（deny-annotate）。 */
export function classifyWithSensitive(
  tool: string,
  policy: PolicyFile,
  botId?: string,
): { cls: RiskClass; respond: Decision } {
  const rule = policy.rules.find((r) => ruleMatches(r, tool, botId));
  if (!rule) {
    const cls = classifyTool(tool);
    return { cls, respond: cls === "read" ? "allow" : "ask" };
  }
  if (rule.cls === "sensitive") {
    return { cls: "sensitive", respond: policy.autoDenySensitive === true ? "deny-annotate" : "ask" };
  }
  return { cls: rule.cls, respond: rule.respond };
}

/** v1.3 兼容决策（无策略文件时的退化行为，走 classifyWithSensitive 空策略=启发式）：语义 02 §3.4——
 * read 且在 alwaysAllow 白名单且 f10 生效 → allow；write / sensitive / 未预批 → ask；
 * f10=false → 一律 ask（不自动 allow）。sensitive 经 cls 返回值标注。 */
export function decision(
  botJson: unknown,
  server: string | undefined,
  tool: string | undefined,
  f10: boolean,
): { cls: RiskClass; respond: Decision } {
  const bot = botSchema.parse(botJson);
  const { cls } = classifyWithSensitive(tool ?? "", { rules: [] }, bot.id);
  const respond = f10 && cls === "read" && whitelistHit(bot, server, tool) ? "allow" : "ask";
  return { cls, respond };
}

/** 读取并 zod 校验策略文件；缺文件/坏 JSON/校验失败一律抛错（fail-closed，02 §3.4 策略判定层）。 */
export async function loadPolicyFile(file: string): Promise<PolicyFile> {
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(`策略文件不存在（fail-closed）：${file}`);
    }
    throw error;
  }
  const parsed = policyFileSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    throw new Error(`策略文件校验失败：${file}：${parsed.error.message}`);
  }
  return parsed.data;
}

// ── F10 clamp（v1.3 三条；A·复核按 advisor 裁决重做：替换而非剥离，provider-aware） ──

/** 各 provider 的安全兜底档（F10 下 null/未知/危险 modeId 一律**替换**为此值——省略字段会落 provider 默认，
 * 而 OMP 默认恰是 full/yolo（providers/omp/provider-config.js DEFAULT_OMP_MODE_ID），剥离=放大权限）。 */
const SAFE_MODE_BY_PROVIDER: Record<string, string> = {
  omp: "ask",
  claude: "default",
  "codebuddy-code": "default",
  "dsh-acp": "read-only",
};
/** 各 provider 已知档位（F10 下出现未知档位 → 替换为安全兜底并告警）。 */
const KNOWN_MODES: Record<string, Record<string, true>> = {
  omp: { full: true, write: true, ask: true },
  claude: { default: true, acceptEdits: true, plan: true, auto: true, dontAsk: true, bypassPermissions: true, fullAccess: true },
  "codebuddy-code": { default: true, acceptEdits: true, plan: true, auto: true, dontAsk: true, bypassPermissions: true, fullAccess: true },
  "dsh-acp": { "read-only": true, "workspace-write": true, "danger-full-access": true },
};
/** 危险（放宽/非审批系）档位：F10 下必须替换为安全兜底。acceptEdits/auto 自动批准写类，属绕过面。 */
const LOOSE_MODES: Record<string, true> = {
  full: true, fullAccess: true, bypassPermissions: true, acceptEdits: true, auto: true, "danger-full-access": true,
};
/** Codex approval_policy 真实词表（providers/codex/options.js）：untrusted|on-request|never|granular。 */
const CODEX_APPROVAL_SAFE: Record<string, true> = { untrusted: true, "on-request": true };

export function knownProvider(provider: string): boolean {
  return provider in SAFE_MODE_BY_PROVIDER;
}

/** clamp 规则①（provider-aware）：F10 生效时返回该 provider 的安全档位。
 * - 已知 provider：null/未知/危险档位 → 替换为其安全兜底（绝不返回 undefined 交给 provider 默认）；
 * - 未知 provider：返回 undefined，调用方必须拒绝 provision（fail-closed，不得交给未知默认）。 */
export function safeModeId(provider: string, modeId: string | null | undefined, f10: boolean): string | undefined {
  const fallback = SAFE_MODE_BY_PROVIDER[provider];
  if (fallback === undefined) return undefined; // 未知 provider：调用方 fail-closed
  if (!f10) return modeId ?? undefined;
  if (!modeId) return fallback;
  const known = KNOWN_MODES[provider];
  if (known !== undefined && known[modeId] === true && LOOSE_MODES[modeId] !== true) return modeId;
  return fallback; // 未知档位或危险档位 → 安全兜底
}

/** clamp 规则①（配置边界）：F10 生效时显式危险档位直接拒绝（null/安全档放行；provision 层负责替换兜底）。 */
export function assertModeIdSafe(provider: string, modeId: string | null | undefined, f10: boolean): void {
  if (!f10 || !modeId) return;
  const known = KNOWN_MODES[provider];
  if (known !== undefined && known[modeId] === true && LOOSE_MODES[modeId] === true) {
    throw new Error(`F10 开启：modeId="${modeId}"（${provider}）会绕开审批网关，已拒绝（clamp 规则①）`);
  }
  if (known === undefined) {
    throw new Error(`F10 开启：未知 provider "${provider}" 的 modeId 无法验证安全性，已拒绝（fail-closed）`);
  }
}

/** clamp 规则③（provider-aware）：F10 生效时——
 * - codex：approval_policy ∈ {untrusted, on-request}（拒绝 never 与无法验证放宽性的 granular 对象）；
 * - 其它 provider：approval_policy 键不存在于其词表，出现即拒绝（fail-closed）；
 * - 不校验其余键（provider strict schema 是其自身防线；F03 真透传延后到 provider-aware 校验专项）。 */
export function assertProviderOptionsSafe(
  provider: string,
  providerOptions: Record<string, unknown> | undefined | null,
  f10: boolean,
): void {
  if (!f10 || !providerOptions) return;
  if (!("approval_policy" in providerOptions)) return;
  const v = providerOptions.approval_policy;
  if (provider === "codex") {
    const ok = typeof v === "string" && CODEX_APPROVAL_SAFE[v] === true;
    if (!ok) {
      throw new Error(`F10 开启：codex approval_policy=${JSON.stringify(v) ?? String(v)} 可能放宽审批网关，已拒绝（clamp 规则③；允许 untrusted/on-request）`);
    }
    return;
  }
  throw new Error(`F10 开启：provider "${provider}" 不支持 approval_policy 注入，已拒绝（clamp 规则③ fail-closed）`);
}

/** F10 权限解析（L1）：把一条 permission 请求解析为审计与应答所需的判定结果。
 * server 不可知时保持 fail-closed（落到宿主 UI ask）——裸工具名不参与自动放行，
 * 避免 `get_and_delete` 类命名经前缀启发式被误判 read 后自动放行。 */
export interface PermissionRequestLike {
  id: string;
  kind: string;
  name?: string;
  metadata?: unknown;
}

export interface PermissionResolution {
  requestId: string;
  isToolCall: boolean;
  tool: string | undefined;
  serverName: string | undefined;
  cls: string;
  respond: string;
  autoAllow: boolean;
}

function serverFromMetadata(metadata: unknown): string | undefined {
  if (metadata && typeof metadata === "object" && "server" in metadata) {
    const v: unknown = metadata.server;
    if (typeof v === "string" && v !== "") return v;
  }
  return undefined;
}

export function resolvePermission(request: PermissionRequestLike, bot: Bot, f10: boolean): PermissionResolution {
  const isToolCall = request.kind === "tool";
  const serverName = serverFromMetadata(request.metadata);
  if (!isToolCall) {
    return { requestId: request.id, isToolCall, tool: undefined, serverName, cls: "n/a", respond: "n/a", autoAllow: false };
  }
  const tool = typeof request.name === "string" ? request.name : undefined;
  const d = decision(bot, serverName, tool, f10);
  // 自动放行仅认可 server 限定白名单命中（显式意图）；裸名命中与启发式 read 均落宿主 ask（fail-closed）。
  const serverQualified = serverName !== undefined && tool !== undefined && bot.alwaysAllow.includes(`${serverName}/${tool}`);
  const autoAllow = isToolCall && d.respond === "allow" && serverQualified;
  return { requestId: request.id, isToolCall, tool, serverName, cls: d.cls, respond: autoAllow ? "allow" : "ask", autoAllow };
}
