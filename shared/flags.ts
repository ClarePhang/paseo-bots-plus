/** FlagDef 契约与 34 项特性定义。单一事实源=03-flags-matrix（v1.2 矩阵+v1.3 requires/metrics 修订）。 */
import { z } from "zod";

export const flagRing = z.enum(["core", "guard", "channel", "smart"]);
export const flagDefSchema = z.object({
  id: z.string(),
  title: z.string(),
  ring: flagRing,
  default: z.enum(["on", "off"]),
  requires: z.array(z.string()).default([]),
  riskLevel: z.enum(["low", "medium", "high"]),
  metrics: z.array(z.string()).default([]),
});
export type FlagDef = z.output<typeof flagDefSchema>;

/** 34 项；requires 仅含 flag id（外部凭据/多 host 由 doctor 环境检查承担）。 */
export const FLAGS: FlagDef[] = [
  { id: "F01", title: "bot 清单/CRUD/导入导出（上游兼容）", ring: "core", default: "on", requires: [], riskLevel: "medium", metrics: ["bot 创建/导入次数"] },
  { id: "F02", title: "专属聊天工作区（label 映射）", ring: "core", default: "on", requires: ["F01"], riskLevel: "medium", metrics: ["会话往返数"] },
  { id: "F03", title: "per-bot 模型/档位/思考等级（含 providerOptions 透传）", ring: "core", default: "on", requires: ["F01"], riskLevel: "medium", metrics: ["模型/档位调整次数"] },
  { id: "F04", title: "记忆+日志+撤销", ring: "core", default: "on", requires: ["F01"], riskLevel: "low", metrics: ["记忆读取次数", "undo 次数"] },
  { id: "F05", title: "routines（daily/interval/once/cron）", ring: "core", default: "on", requires: ["F01"], riskLevel: "medium", metrics: ["准时触发率"] },
  { id: "F06", title: "上轮未完自动跳过", ring: "core", default: "on", requires: ["F05"], riskLevel: "low", metrics: ["skip 率（异常升高即告警）"] },
  { id: "F07", title: "连败熔断自动停用", ring: "core", default: "on", requires: ["F05"], riskLevel: "low", metrics: ["熔断触发次数（预期≈0）"] },
  { id: "F08", title: "提案卡（改配置必批）", ring: "core", default: "on", requires: ["F02", "F11"], riskLevel: "low", metrics: ["处置耗时", "批准率"] },
  { id: "F09", title: "工具白名单 alwaysAllow", ring: "core", default: "on", requires: ["F10", "F11"], riskLevel: "medium", metrics: ["白名单命中率"] },
  { id: "F10", title: "读写二分审批（+sensitive 三级与参数模式）", ring: "core", default: "on", requires: [], riskLevel: "medium", metrics: ["审批耗时", "误拒率"] },
  { id: "F11", title: "审计日志（先于动作+哈希链）", ring: "core", default: "on", requires: [], riskLevel: "low", metrics: ["审计查询次数"] },
  { id: "F12", title: "技能库+SHA 评审门", ring: "core", default: "on", requires: ["F01"], riskLevel: "low", metrics: ["技能启用数", "评审耗时"] },
  { id: "F13", title: "MCP 库+per-bot 授权", ring: "core", default: "on", requires: ["F01"], riskLevel: "medium", metrics: ["MCP 调用成功率"] },
  { id: "F14", title: "/learn 技能沉淀", ring: "core", default: "on", requires: ["F12"], riskLevel: "low", metrics: ["/learn 次数→技能被启用数"] },
  { id: "F15", title: "本地用量遥测（JSONL）", ring: "core", default: "on", requires: ["F01"], riskLevel: "low", metrics: ["计数完整率"] },
  { id: "F16", title: "doctor 自检", ring: "core", default: "on", requires: ["F01"], riskLevel: "low", metrics: ["doctor 通过率"] },
  { id: "F17", title: "observatory 停因桥（版本化导出 RPC）", ring: "guard", default: "on", requires: [], riskLevel: "low", metrics: ["停因归因成功率"] },
  { id: "F18", title: "失败重试固化（仅副作用前自动重试）", ring: "guard", default: "on", requires: ["F05", "F17"], riskLevel: "medium", metrics: ["固化提案采纳率"] },
  { id: "F19", title: "Interrupted 显式重试", ring: "guard", default: "on", requires: ["F05"], riskLevel: "low", metrics: ["Interrupted→重试成功率"] },
  { id: "F20", title: "IM 渠道（paseo-im 版本化 target）", ring: "channel", default: "off", requires: ["F01"], riskLevel: "high", metrics: ["IM 审批闭环耗时"] },
  { id: "F21", title: "webhook 入站触发（含限流）", ring: "channel", default: "off", requires: ["F05"], riskLevel: "medium", metrics: ["webhook 触发数"] },
  { id: "F22", title: "晨报/proactive 分诊", ring: "channel", default: "off", requires: ["F05", "F17"], riskLevel: "medium", metrics: ["晨报打开率", "信噪比评分"] },
  { id: "F23", title: "出站敏感信息检查（paseo-im 发送侧承载）", ring: "channel", default: "off", requires: ["F20"], riskLevel: "medium", metrics: ["拦截率", "误报率"] },
  { id: "F24", title: "团队/Chief-of-Staff", ring: "smart", default: "off", requires: ["F33"], riskLevel: "medium", metrics: ["分派任务完成率"] },
  { id: "F25", title: "ask_bot bot 间多轮委派", ring: "smart", default: "off", requires: ["F24"], riskLevel: "medium", metrics: ["委派响应率"] },
  { id: "F26", title: "dream 记忆固化（4 阶段+90 天）", ring: "smart", default: "off", requires: ["F04"], riskLevel: "medium", metrics: ["MEMORY.md 行数下降比", "重复询问次数"] },
  { id: "F27", title: "主动触发器（变化/阈值/上线）", ring: "smart", default: "off", requires: ["F05"], riskLevel: "medium", metrics: ["命中率", "误触发数"] },
  { id: "F28", title: "小模型路由器", ring: "smart", default: "off", requires: ["F01"], riskLevel: "medium", metrics: ["路由准确率", "手动重@率"] },
  { id: "F29", title: "语音/头像", ring: "smart", default: "off", requires: [], riskLevel: "medium", metrics: ["语音使用时长"] },
  { id: "F30", title: "Composio 互联应用", ring: "smart", default: "off", requires: [], riskLevel: "medium", metrics: ["app 调用成功率"] },
  { id: "F31", title: "团队包单文件导入", ring: "smart", default: "off", requires: ["F12", "F24"], riskLevel: "medium", metrics: ["包导入次数"] },
  { id: "F32", title: "跨 host 分派", ring: "smart", default: "off", requires: [], riskLevel: "medium", metrics: ["跨 host 任务成功率"] },
  { id: "F33", title: "Paseo 工具注入（编排权；注入名 bots-plus）", ring: "smart", default: "off", requires: [], riskLevel: "high", metrics: ["Paseo 工具调用成功率"] },
  { id: "F34", title: "Nightmare 失败复盘（手动 /nightmare）", ring: "smart", default: "off", requires: ["F04", "F17"], riskLevel: "medium", metrics: ["Pitfall 被引用次数", "触发频率"] },
];

export const FLAG_BY_ID = new Map(FLAGS.map((f) => [f.id, f]));

/** M3（2026-11-30 全量审查）：矩阵在册但尚无运行时实现的 flag——doctor/UI 标注"开了没效果"。
 *  F29 头像已实现（client 确定性渲染）故不入列；语音字段仅存储未消费，随 F29 落地注记跟进。 */
export const UNIMPLEMENTED_FLAGS: readonly string[] = [
  // 2026-12-09：F12/F13/F14 已接线（library.*）；F19 已接线（routines.retry 显式重试）
  // 2026-12-09：F31 已接线（teams.import）；F34 已接线（nightmare.run）
  "F22", "F27", "F28", "F30", "F32",
];

/** 生效闭包（v1.3）：effective = requested && 所有 requires 的 effective。未满足 → 不生效（doctor 报 requiresUnmet）。 */
export function effectiveFlags(
  requested: Record<string, boolean>,
  defs: FlagDef[] = FLAGS,
): { effective: Record<string, boolean>; unmet: Record<string, string[]> } {
  const byId = new Map(defs.map((d) => [d.id, d]));
  const effective: Record<string, boolean> = {};
  const unmet: Record<string, string[]> = {};
  const visit = (id: string, stack: Set<string>): boolean => {
    if (id in effective) return effective[id];
    const def = byId.get(id);
    if (!def) return false;
    if (stack.has(id)) return false; // 防御：requires 不应成环（03 已保证），环即不生效
    stack.add(id);
    const hostDefault = def.default === "on";
    const requestedOn = requested[id] ?? hostDefault;
    const missing = def.requires.filter((r) => !visit(r, stack));
    stack.delete(id);
    if (missing.length > 0) {
      unmet[id] = missing;
      effective[id] = false;
      return false;
    }
    effective[id] = requestedOn;
    return requestedOn;
  };
  for (const d of defs) visit(d.id, new Set());
  return { effective, unmet };
}

/** 关闭 targetId 后将「从生效变为不生效」的其它 flag（传递闭包，供确认弹窗提前告知用户）。 */
export function cascadeIfTurnedOff(rows: Array<{ id: string; effective: boolean }>, targetId: string): string[] {
  const curEff = Object.fromEntries(rows.map((r) => [r.id, r.effective]));
  const sim = effectiveFlags({ ...curEff, [targetId]: false }, FLAGS).effective;
  return rows.filter((r) => r.effective && r.id !== targetId && !sim[r.id]).map((r) => r.id);
}
