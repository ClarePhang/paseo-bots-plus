/** 左侧栏入口与办公室的设备级 UI 偏好（宿主原生 defineSettings/useSettings 托管，不占插件 RPC 名额）。 */
import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const MAX_SIDEBAR_PINS = 8;

export const botsPlusUiSettings = defineSettings({
  id: "bots-plus-ui",
  scope: "device",
  version: 1,
  schema: z.object({
    /** 固定在左侧栏 Bots+ 下方的 bot id（按固定顺序，最多 MAX_SIDEBAR_PINS 个）。 */
    pinnedBots: z.array(z.string().min(1)).max(MAX_SIDEBAR_PINS).default([]),
    /** 点击置顶 bot 打开哪里：bot 详情页（detail）或原生主聊天（chat）。 */
    pinnedOpen: z.enum(["detail", "chat"]).default("detail"),
    /** 新建 bot 表单默认预填的 provider（空=按现状不预填）；仅表单预填，不自动建 bot。 */
    defaultProvider: z.string().default(""),
    /** 新建 bot 表单默认选中的预设 id（空或预设已删除=不预填）。 */
    defaultPresetId: z.string().default(""),
    /** 双栏工作台左列表是否收起为窄图标轨（仅宽屏分栏态生效）。 */
    workspaceListCollapsed: z.boolean().default(false),
    /** 界面语言：auto 跟随 Paseo 宿主语言（未支持语言回落英文），zh-CN / en 为固定覆盖。 */
    language: z.enum(["auto", "zh-CN", "en"]).default("auto").catch("auto"),
  }),
});

export type BotsPlusUiValues = z.infer<typeof botsPlusUiSettings.schema>;
export const DEFAULT_BOTS_PLUS_UI: BotsPlusUiValues = botsPlusUiSettings.schema.parse({});

/** 切换置顶：已在列表则移除，不在则追加到末尾并截断到上限；返回新数组不改原数组。 */
export function togglePinnedBot(list: readonly string[], botId: string, max: number = MAX_SIDEBAR_PINS): string[] {
  if (list.includes(botId)) return list.filter((id) => id !== botId);
  return [...list, botId].slice(0, max);
}

export type PinnedDotState = "needs-input" | "failed" | "working" | "ready" | "idle";

/** 置顶 bot 行尾状态点：按最高优先级汇总该 bot 名下会话状态（无会话归 idle）。 */
export function summarizeBotStates(states: readonly string[]): PinnedDotState {
  for (const s of ["needs-input", "failed", "working", "ready"] as const) {
    if (states.includes(s)) return s;
  }
  return "idle";
}

/** 从 agent 目录挑某 bot 的原生主聊天 agent id：排除子代理（有 paseo.parent-agent-id 标签），按 updatedAt 最新优先。 */
export function mainChatAgentId(botId: string, agents: Iterable<{ id: string; updatedAt: string; labels: Readonly<Record<string, string | undefined>> }>, labelKey: string): string | null {
  let best: { id: string; updatedAt: string } | null = null;
  for (const a of agents) {
    if (a.labels[labelKey] !== botId || a.labels["paseo.parent-agent-id"]) continue;
    if (!best || a.updatedAt > best.updatedAt) best = { id: a.id, updatedAt: a.updatedAt };
  }
  return best ? best.id : null;
}
