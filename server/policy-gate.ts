/** F10/F08 执行点（v1.3 时序）：插件只应答权限，不执行工具。白名单=精确 `server/tool` 或裸 `tool`。 */
import type { Bot } from "../shared/bot-schema.ts";

export type RiskClass = "read" | "write";

/** 读写启发式分类（未匹配一律 write）——同一分类表供 turn.after/对账复用（铁律 3 判定）。 */
export function classifyTool(toolName: string): RiskClass {
  return /^(read|get|list|search|grep|fetch|query)/i.test(toolName) ? "read" : "write";
}

export function whitelisted(bot: Bot, server: string | undefined, tool: string | undefined): boolean {
  if (!tool) return false;
  const t = server ? `${server}/${tool}` : tool;
  return bot.alwaysAllow.includes(t) || bot.alwaysAllow.includes(tool);
}

/** permission.before 应答决策：read+白名单 → 自动 allow；其余留给用户（审计在调用方落）。 */
export function decision(bot: Bot, server: string | undefined, tool: string | undefined, f10: boolean) {
  const cls = classifyTool(tool ?? "");
  const allowed = whitelisted(bot, server, tool);
  if (f10 && cls === "read" && allowed) return { cls, respond: "allow" as const };
  return { cls, respond: "user" as const };
}
