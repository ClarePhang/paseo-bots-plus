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

/** D·批 ④（F03 provider-aware）：各 provider 已验证的 providerOptions 键白名单。
 * F10 生效时白名单外的键一律剥离（provider strict schema 也会拒绝，但边界先拦给出明确语义）。 */
const PROVIDER_OPTION_ALLOWLIST: Record<string, Record<string, true>> = {
  omp: { sessionDir: true, rpcTimeoutMs: true, smolModel: true, slowModel: true, planModel: true },
  codex: { approval_policy: true, sandbox_mode: true },
  // claude / codebuddy-code / dsh-acp：词表未验证 → 空白名单（F10 下全剥离，fail-closed）
};

/** codex sandbox_mode 危险值（advisor C⑨ ④：绕过沙箱审批）。 */
const SANDBOX_LOOSE: Record<string, true> = { "danger-full-access": true };
/** 白名单键的标量类型（advisor D ②.2：边界做类型检查，provision 才不被 provider schema 打回）。 */
const PROVIDER_OPTION_TYPES: Record<string, Record<string, "string" | "number">> = {
  omp: { sessionDir: "string", rpcTimeoutMs: "number", smolModel: "string", slowModel: "string", planModel: "string" },
  codex: { approval_policy: "string", sandbox_mode: "string" },
};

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
 * - 键白名单外的 providerOptions 键 → 抛错拒绝（配置边界明确报错）；
 * - codex approval_policy ∈ {untrusted, on-request}（拒绝 never/granular/未知值）；
 * - codex sandbox_mode danger-full-access → 抛错（绕过沙箱审批）；
 * - 非 Codex provider 的 approval_policy 键 → 抛错（词表外）。
 * F10 关闭：不做值级 clamp（键白名单仍生效），其余交由 provider strict schema。 */
export function assertProviderOptionsSafe(
  provider: string,
  providerOptions: Record<string, unknown> | undefined | null,
  f10: boolean,
): { strippedKeys: string[] } {
  if (!providerOptions) return { strippedKeys: [] };
  const allow = PROVIDER_OPTION_ALLOWLIST[provider];
  const strippedKeys: string[] = [];
  for (const key of Object.keys(providerOptions)) {
    if (!f10) break; // F10 关闭：不做键白名单/值 clamp（无网关可绕）
    if (!allow || allow[key] !== true) {
      strippedKeys.push(key);
      continue;
    }
    if (f10) {
      // 标量类型检查（advisor ②.2）：类型不符 → 边界拒绝，避免 provision 阶段才被 provider strict schema 打回
      const expect = PROVIDER_OPTION_TYPES[provider]?.[key];
      const v = providerOptions[key];
      if (expect === "number" && typeof v !== "number") {
        strippedKeys.push(key);
        continue;
      }
      if (expect === "string" && typeof v !== "string") {
        strippedKeys.push(key);
        continue;
      }
      if (key === "approval_policy" && provider === "codex") {
        if (typeof v !== "string" || CODEX_APPROVAL_SAFE[v] !== true) {
          strippedKeys.push(key);
        }
      }
      if (key === "sandbox_mode" && provider === "codex") {
        if (typeof v === "string" && SANDBOX_LOOSE[v] === true) {
          strippedKeys.push(key);
        }
      }
    }
  }
  return { strippedKeys };
}

/** 投影层（executor 用）：F10 生效时按 provider 白名单过滤 + 危险值剥离，返回可直接透传的 config；
 * F10 关闭 → 原样返回（不做键过滤，危险值交由 provider strict schema / 边界层）。 */
export function projectProviderOptions(
  provider: string,
  providerOptions: Record<string, unknown> | null | undefined,
  f10: boolean,
): { config: Record<string, unknown>; stripped: string[] } {
  const config: Record<string, unknown> = { ...(providerOptions ?? {}) };
  if (!f10) return { config, stripped: [] };
  const { strippedKeys } = assertProviderOptionsSafe(provider, config, true);
  for (const key of strippedKeys) delete config[key];
  return { config, stripped: strippedKeys };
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
