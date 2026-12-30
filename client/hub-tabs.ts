/** Bots+ 设置 Hub 的 Tab 常量与解析（纯模块，零 React/RN 依赖，可直接单测）。
 * 用量评审收纳为 Flags 页底部折叠卡，不再占一级导航；旧 tab=usage 跳转解析到 flags 并自动展开用量卡。 */
export type HubTab = "general" | "flags" | "library" | "presets" | "compat";
export const HUB_TABS: readonly HubTab[] = ["general", "flags", "library", "presets", "compat"];

export function resolveHubInitial(input: string | undefined): { tab: HubTab; openUsage: boolean } {
  if (input === "usage") return { tab: "flags", openUsage: true };
  const tab: HubTab = input && (HUB_TABS as readonly string[]).includes(input) ? (input as HubTab) : "general";
  return { tab, openUsage: false };
}

export function parseHubTab(input: string | undefined): HubTab {
  return resolveHubInitial(input).tab;
}
