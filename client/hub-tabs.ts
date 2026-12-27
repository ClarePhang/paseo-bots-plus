/** Bots+ 设置 Hub 的 Tab 常量与解析（纯模块，零 React/RN 依赖，可直接单测）。 */
export type HubTab = "general" | "flags" | "library" | "presets" | "compat" | "usage";
export const HUB_TABS: readonly HubTab[] = ["general", "flags", "library", "presets", "compat", "usage"];

export function parseHubTab(input: string | undefined): HubTab {
  return input && (HUB_TABS as readonly string[]).includes(input) ? (input as HubTab) : "general";
}
