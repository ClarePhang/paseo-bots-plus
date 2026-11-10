/** F10 v1.3 三级分类 + (tool, 参数模式, botId) 策略文件 + auto-deny（可选默认关）。保留 v1.3 decision 兼容导出。 */
import fs from "node:fs/promises";
import { z } from "zod";
import { botSchema } from "../shared/bot-schema.ts";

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
