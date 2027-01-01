/** F10 v1.3 三级分类 + (tool, 参数模式, botId) 策略文件 + auto-deny（可选默认关）。保留 v1.3 decision 兼容导出。 */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { z } from "zod";
import { botSchema, type Bot } from "../shared/bot-schema.ts";
import { RELAY_MCP_NAME } from "./relay.ts";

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

/** F25 显式工具分类表（02 §3.10 P0-3）：server=`bots-plus` 的工具**不走前缀启发式**——
 * `check_chat`/`ask_bot` 会被启发式判 write（"check" 不在词表），与上游 quiet 语义相反。
 * 优先级：policy 文件显式规则（首条匹配）> 本表 > 前缀启发式。
 * client 投影在 shared/policy-gate.ts（R 批单一来源缺口惯例：两侧各持一份，语义只改这里）。 */
export const BOT_TOOL_CLASSES: Record<string, RiskClass> = {
  "bots-plus/list_bots": "read",
  "bots-plus/check_chat": "read",
  "bots-plus/ask_bot": "sensitive",
};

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

function ruleMatches(rule: PolicyRule, tool: string, botId: string | undefined, server?: string, paramsText?: string): boolean {
  if (rule.botId !== undefined && rule.botId !== botId) return false;
  const qualified = server !== undefined ? `${server}/${tool}` : tool;
  const toolHit = wildcardTest(rule.tool, tool) || (qualified !== tool && wildcardTest(rule.tool, qualified));
  if (paramsText !== undefined) {
    return toolHit && (rule.paramPattern === undefined || wildcardTest(rule.paramPattern, paramsText.slice(0, MAX_PARAMS_TEXT_CHARS)));
  }
  // 兼容未提供参数文本的旧调用：paramPattern 回退匹配 tool / server/tool 名。
  return rule.paramPattern === undefined
    ? toolHit
    : wildcardTest(rule.paramPattern, tool) || (qualified !== tool && wildcardTest(rule.paramPattern, qualified));
}

const MAX_PARAMS_TEXT_CHARS = 32 * 1024;

/** 序列化工具参数供 paramPattern 匹配（≤32KB；循环引用/不可序列化返回 undefined，绝不外泄正文到审计）。 */
function serializeParamsText(input: unknown): string | undefined {
  if (input === undefined) return undefined;
  try {
    const s = JSON.stringify(input);
    return s === undefined ? undefined : s.slice(0, MAX_PARAMS_TEXT_CHARS);
  } catch {
    return undefined;
  }
}

/** 策略判定：首条匹配规则生效；无匹配 → server=`bots-plus` 走显式分类表（P0-3），否则启发式 classifyTool。
 * read=allow、write/sensitive=ask；sensitive 规则命中 → 强制询问（02 §3.4 v1.1），cls=sensitive 供审批卡标注评级；
 * 显式 rule.respond="deny-annotate" 或 autoDenySensitive=true 命中 sensitive 时 → deny-annotate。 */
export function classifyWithSensitive(
  tool: string,
  policy: PolicyFile,
  botId?: string,
  server?: string,
  paramsText?: string,
): { cls: RiskClass; respond: Decision } {
  const rule = policy.rules.find((r) => ruleMatches(r, tool, botId, server, paramsText));
  if (!rule) {
    const tableCls = server !== undefined ? BOT_TOOL_CLASSES[`${server}/${tool}`] : undefined;
    const cls = tableCls ?? classifyTool(tool);
    return { cls, respond: cls === "read" ? "allow" : cls === "sensitive" && policy.autoDenySensitive === true ? "deny-annotate" : "ask" };
  }
  if (rule.cls === "sensitive") {
    const deny = policy.autoDenySensitive === true || rule.respond === "deny-annotate";
    return { cls: "sensitive", respond: deny ? "deny-annotate" : "ask" };
  }
  return { cls: rule.cls, respond: rule.respond };
}

/** 权限决策：read 且在 alwaysAllow 白名单且 f10 生效且策略未强制 ask/deny → allow；
 * write / sensitive / 未预批 / f10=false → ask；策略 deny-annotate（或 autoDenySensitive 命中）→ deny-annotate。 */
export function decision(
  botJson: unknown,
  server: string | undefined,
  tool: string | undefined,
  f10: boolean,
  policy: PolicyFile = { rules: [] },
  paramsText?: string,
): { cls: RiskClass; respond: Decision } {
  const bot = botSchema.parse(botJson);
  const { cls, respond: ruleRespond } = classifyWithSensitive(tool ?? "", policy, bot.id, server, paramsText);
  if (ruleRespond === "deny-annotate") return { cls, respond: "deny-annotate" };
  const respond = f10 && cls === "read" && ruleRespond === "allow" && whitelistHit(bot, server, tool) ? "allow" : "ask";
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
  // M7（11-19 全量审查）：codex/opencode 在 supportsToolGrants/PROVIDER_OPTION_ALLOWLIST
  // 已被支持但缺安全档位条目——knownProvider=false 恒拒 provision（即使 F10 off），与
  // delegated chat 路径（safeModeId 缺省省略）宽严不一。补齐两 provider 的安全档位。
  codex: "untrusted",
  opencode: "build",
};
/** 各 provider 已知档位（F10 下出现未知档位 → 替换为安全兜底并告警）。 */
const KNOWN_MODES: Record<string, Record<string, true>> = {
  omp: { full: true, write: true, ask: true },
  claude: { default: true, acceptEdits: true, plan: true, auto: true, dontAsk: true, bypassPermissions: true, fullAccess: true },
  "codebuddy-code": { default: true, acceptEdits: true, plan: true, auto: true, dontAsk: true, bypassPermissions: true, fullAccess: true },
  "dsh-acp": { "read-only": true, "workspace-write": true, "danger-full-access": true },
  // M7：codex approval 词表（CODEX_APPROVAL_SAFE + granular/never=不安全档，F10 下替换）；
  // opencode build 档（providers/opencode 默认构建档，read-only 权系）。
  codex: { untrusted: true, "on-request": true, never: true, granular: true },
  opencode: { build: true, plan: true },
};
/** 危险（放宽/非审批系）档位：F10 下必须替换为安全兜底。acceptEdits/auto 自动批准写类，属绕过面。 */
const LOOSE_MODES: Record<string, true> = {
  full: true, fullAccess: true, bypassPermissions: true, acceptEdits: true, auto: true, "danger-full-access": true,
  never: true, granular: true,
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
 * F10 关闭：键白名单与值级 clamp 一律不生效（!f10 直接 break）——providerOptions 原样透传，交由 provider strict schema。 */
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
  title?: string;
  /** 协议 AgentPermissionRequest.input（OMP question 的 questions 载荷），反解时参与匹配。 */
  input?: unknown;
  metadata?: unknown;
}

export interface PermissionResolution {
  requestId: string;
  isToolCall: boolean;
  /** 工具身份可判定的请求（kind=tool，或 OMP question 经 title 反解出 bots-plus 工具）。 */
  toolResolved: boolean;
  tool: string | undefined;
  serverName: string | undefined;
  /** OMP question 反解命中时的请求 kind（应答需 answers 载荷），非 question 为 undefined。 */
  questionKind: string | undefined;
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

const NA: Pick<PermissionResolution, "toolResolved" | "questionKind"> = { toolResolved: false, questionKind: undefined };

export function resolvePermission(
  request: PermissionRequestLike,
  bot: Bot,
  f10: boolean,
  policy: PolicyFile = { rules: [] },
  paramsText?: string,
): PermissionResolution {
  const isToolCall = request.kind === "tool";
  const serverName = serverFromMetadata(request.metadata);
  const effectiveParams = paramsText ?? serializeParamsText(request.input);
  // OMP ask 档 MCP 工具审批 = kind:"question"（F33 spike 钉死）：工具身份经 title 反解
  // mcp_bridge 确定性公式恢复（daemon mcp-bridge.js bridgeName）。仅对 bots-plus 已知工具反解
  // （候选集有界，12-hex 哈希命中=零误报）；反解不出 → 保持 n/a 落宿主 UI（fail-closed）。
  if (!isToolCall) {
    if (request.kind !== "question") {
      return { requestId: request.id, isToolCall, ...NA, tool: undefined, serverName, cls: "n/a", respond: "n/a", autoAllow: false };
    }
    const resolved = resolveOmpQuestionTool(request);
    if (resolved) {
      const d = decision(bot, resolved.server, resolved.tool, f10, policy, effectiveParams);
      const serverQualified = bot.alwaysAllow.includes(`${resolved.server}/${resolved.tool}`);
      const autoAllow = d.respond === "allow" && serverQualified;
      return {
        requestId: request.id,
        isToolCall,
        toolResolved: true,
        questionKind: request.kind,
        tool: resolved.tool,
        serverName: resolved.server,
        cls: d.cls,
        respond: d.respond === "deny-annotate" ? "deny-annotate" : autoAllow ? "allow" : "ask",
        autoAllow,
      };
    }
    // P2c v3：原生工具 question（lv7 实验钉死形态：name 仍=OMP select，title 首行
    // `Allow tool: write`，options 含 Approve）。反解命中 → toolResolved=true 进通知面
    // （远程批准解锁）；**autoAllow 恒 false**——native 永不自动应答；策略显式 deny-annotate 优先，否则 ask。
    const nativeTool = resolveOmpNativeQuestionTool(request);
    if (nativeTool) {
      const d = decision(bot, undefined, nativeTool, f10, policy, effectiveParams);
      return {
        requestId: request.id,
        isToolCall,
        toolResolved: true,
        questionKind: request.kind,
        tool: nativeTool,
        serverName: undefined,
        cls: d.cls,
        respond: d.respond === "deny-annotate" ? "deny-annotate" : "ask",
        autoAllow: false,
      };
    }
    return { requestId: request.id, isToolCall, ...NA, tool: undefined, serverName, cls: "n/a", respond: "n/a", autoAllow: false };
  }
  const tool = typeof request.name === "string" ? request.name : undefined;
  const d = decision(bot, serverName, tool, f10, policy, effectiveParams);
  // 自动放行仅认可 server 限定白名单命中（显式意图）且策略未覆盖 ask/deny；裸名命中与启发式 read 均落宿主 ask（fail-closed）。
  const serverQualified = serverName !== undefined && tool !== undefined && bot.alwaysAllow.includes(`${serverName}/${tool}`);
  const autoAllow = isToolCall && d.respond === "allow" && serverQualified;
  const respond = d.respond === "deny-annotate" ? "deny-annotate" : autoAllow ? "allow" : "ask";
  return { requestId: request.id, isToolCall, toolResolved: isToolCall, questionKind: undefined, tool, serverName, cls: d.cls, respond, autoAllow };
}

// ── F25 OMP question 反解（F33 spike 硬约束；daemon 源码锚点：providers/omp/mcp-bridge.js bridgeName） ──

/** daemon bridgeName：`mcp_<slug(server,20)>__<slug(tool,25)>_<sha256("server\0tool") 前 12 hex>`。
 * slug = 非 [A-Za-z0-9_-] 字符替换为 "_"（连字符保留："bots-plus" 原样；逐字对齐 daemon clean）。 */
export function ompBridgeName(server: string, tool: string): string {
  const clean = (name: string, length: number) => name.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, length);
  const hash = createHash("sha256").update(`${server}\0${tool}`).digest("hex").slice(0, 12);
  return `mcp_${clean(server, 20)}__${clean(tool, 25)}_${hash}`;
}

/** OMP 工具审批 question 的插件可见 name（daemon question-ui.js genericQuestion：`OMP ${method}`；
 * 顾问稿写作 "omp.select"——两种拼写都收，防 daemon 改名点分隔）。 */
const OMP_SELECT_NAMES = new Set(["omp select", "omp.select"]);

/** OMP question 请求反解 bots-plus 工具身份（P1-2 复核收紧）：
 * ① name 门=OMP select（排除一切非工具审批 question）；
 * ② **title 首行**（首个换行前、trim）与 `Allow tool: <bridgeName>` **精确等值**（daemon rpc-ui-permission-mapper
 *    TOOL_TITLE_PREFIX 形态）——禁扫 input/metadata 全文：正文/参数里内嵌桥名会误判（把其他 server 的
 *    question 判成 read 工具+F09 autoAllow=跨 server 放行，安全边界）。
 * 候选集=分类表 keys（有界）。 */
export function resolveOmpQuestionTool(request: Pick<PermissionRequestLike, "name" | "title">): { server: string; tool: string } | null {
  const name = (request.name ?? "").trim().toLowerCase();
  if (!OMP_SELECT_NAMES.has(name)) return null;
  const title = request.title ?? "";
  const firstLine = title.slice(0, title.search(/\r?\n/) < 0 ? title.length : title.search(/\r?\n/)).trim();
  if (!firstLine.startsWith("Allow tool: ")) return null;
  for (const qualified of Object.keys(BOT_TOOL_CLASSES)) {
    const [server, tool] = qualified.split("/");
    if (server && tool && firstLine === `Allow tool: ${ompBridgeName(server, tool)}`) return { server, tool };
  }
  return null;
}

/** P2c v3：原生工具 question 反解（lv7 实验 823ca2ab 挂起载荷钉死）——native 写审批远程化断点修复。
 *  形态：name=OMP select（与 MCP question 同门）+ title 首行 `Allow tool: <nativeTool>` 精确等值
 *  （同 daemon rpc-ui-permission-mapper 形态，裸工具名无哈希）。**显式 allowlist**（write/edit/bash=
 *  delegated 委派写场景的写面三件套；read 类原生工具不收——cls=read 不过通知面，收了徒增反解面）。
 *  未命中 → null（fail-closed 落宿主 UI，与既有口径一致）。返回工具名，server 由调用方置 undefined。 */
export const NATIVE_QUESTION_TOOLS: Record<string, true> = { write: true, edit: true, bash: true };

export function resolveOmpNativeQuestionTool(request: Pick<PermissionRequestLike, "name" | "title">): string | null {
  const name = (request.name ?? "").trim().toLowerCase();
  if (!OMP_SELECT_NAMES.has(name)) return null;
  const title = request.title ?? "";
  const firstLine = title.slice(0, title.search(/\r?\n/) < 0 ? title.length : title.search(/\r?\n/)).trim();
  const match = /^Allow tool: ([a-z_-]+)$/.exec(firstLine);
  if (!match) return null;
  return NATIVE_QUESTION_TOOLS[match[1]] === true ? match[1] : null;
}

/** clamp ②（02 §3.4 v1.6 修订）：toolPolicy.preapproved 的两类合法来源——
 * ① F09 alwaysAllow 派生集（仅保留注入 server 上的 grant）；② f25-quiet=bots-plus 只读工具 +
 * contactBots="allow" 时的 ask_bot（调用方按返回的 f25Quiet 落审计 `source:"f25-quiet"`）。
 * 其余任意预批来源不存在（executor 是唯一投影点）。
 * alwaysAllow 形态沿上游 toolGrants 严格 regex `^server/tool$`（"a/b/c" 等畸形条目直接丢弃，
 * 不经 split 弱解析）；注入 server 集为空 → 无 grants 也无 f25-quiet（未注入即无从预批）。 */
export function derivePreapproved(
  input: { alwaysAllow: readonly string[]; contactBots: "ask" | "allow" | "off"; f33: boolean; f25: boolean; f09: boolean },
  injectedServers: readonly string[],
): { grants: Array<{ kind: "mcp"; server: string; tool: string }>; f25Quiet: boolean } {
  if (!input.f33 || injectedServers.length === 0) return { grants: [], f25Quiet: false };
  const grants: Array<{ kind: "mcp"; server: string; tool: string }> = [];
  const push = (qualified: string): void => {
    const match = /^([^/\s]+)\/([^/\s]+)$/.exec(qualified.trim());
    const server = match?.[1];
    const tool = match?.[2];
    if (server && tool && injectedServers.includes(server) && !grants.some((g) => g.server === server && g.tool === tool)) {
      grants.push({ kind: "mcp", server, tool });
    }
  };
  // F09 派生（来源①）：沿用 "server/tool" 字面形态，仅收注入 server 的；F09 off = kill-switch（不派生）。
  if (input.f09) for (const entry of input.alwaysAllow) push(entry);
  // f25-quiet（来源②）：list_bots 恒在；check_chat/ask_bot 随三态门（F25 off → 隐藏 ask_bot+check_chat）。
  push(`${RELAY_MCP_NAME}/list_bots`);
  let f25Quiet = false;
  if (input.f25) {
    push(`${RELAY_MCP_NAME}/check_chat`);
    if (input.contactBots === "allow") {
      push(`${RELAY_MCP_NAME}/ask_bot`);
      f25Quiet = true;
    }
  }
  return { grants, f25Quiet };
}
