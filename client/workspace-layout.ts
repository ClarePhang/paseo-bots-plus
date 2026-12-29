/** 双栏工作台与设置 Hub 左竖导航的纯布局判定（零 React/RN 依赖，可直接单测）。 */

export const WORKSPACE_LIST_WIDTH = 300;
export const WORKSPACE_RAIL_WIDTH = 56;
export const WORKSPACE_SPLIT_MIN_WIDTH = 640;
export const HUB_NAV_WIDTH = 176;
export const HUB_VERTICAL_MIN_WIDTH = 600;

/** 宽屏（非 compact 且实测宽度尚未测得或 >= 阈值）走左右分栏；窄屏退回单栏逐页。 */
export function isSplitWorkspace(compact: boolean, measuredWidth: number): boolean {
  return !compact && (measuredWidth <= 0 || measuredWidth >= WORKSPACE_SPLIT_MIN_WIDTH);
}

export function isVerticalHubNav(compact: boolean, measuredWidth: number): boolean {
  return !compact && (measuredWidth <= 0 || measuredWidth >= HUB_VERTICAL_MIN_WIDTH);
}

/** 列表刷新后校正右栏选中 bot：仍存在则保留，否则回 null 显示概览。 */
export function retainSelectedBot(selectedBotId: string | null, bots: readonly { id: string }[]): string | null {
  if (selectedBotId === null) return null;
  return bots.some((b) => b.id === selectedBotId) ? selectedBotId : null;
}

/** 点击 bot 行：分栏模式本地切换右栏选中；单栏模式跳独立详情路由（保留宿主 Back 栈）。 */
export function resolveBotRowPress(input: { split: boolean; botId: string }): { selectedBotId: string | null; openStandaloneDetail: boolean } {
  if (input.split) return { selectedBotId: input.botId, openStandaloneDetail: false };
  return { selectedBotId: null, openStandaloneDetail: true };
}

export interface BotsOverviewSummary {
  activeCount: number;
  archivedCount: number;
  unmetBotCount: number;
}

/** 概览 Dashboard 三项汇总：未归档 bot 数、归档数、未归档中有未满足前置依赖的 bot 数（与左列默认可见集合一致）。 */
export function summarizeBotsOverview(bots: readonly { archived: boolean; unmetRequires?: Record<string, readonly string[]> }[]): BotsOverviewSummary {
  let activeCount = 0;
  let archivedCount = 0;
  let unmetBotCount = 0;
  for (const b of bots) {
    if (b.archived) {
      archivedCount += 1;
      continue;
    }
    activeCount += 1;
    if (b.unmetRequires && Object.keys(b.unmetRequires).length > 0) unmetBotCount += 1;
  }
  return { activeCount, archivedCount, unmetBotCount };
}

export type WorkspacePaneTab = "overview" | "teams";
export type WorkspaceRightPane = "overview" | "teams" | "bot";

/** 右栏当前视图：选中 bot 优先于底部 tab，未选中时看 paneTab。 */
export function resolveWorkspaceRightPane(selectedBotId: string | null, paneTab: WorkspacePaneTab): WorkspaceRightPane {
  if (selectedBotId !== null) return "bot";
  return paneTab;
}

type NewBotIntentListener = () => void;
let pendingNewBot = false;
const newBotListeners = new Set<NewBotIntentListener>();

/** 跨屏（命令中心/侧栏弹窗）或同屏请求打开新建 bot：先置一次性标记，再通知已挂载的 BotsScreen。 */
export function requestNewBotIntent(): void {
  pendingNewBot = true;
  for (const listener of [...newBotListeners]) listener();
}

export function subscribeNewBotIntent(listener: NewBotIntentListener): () => void {
  newBotListeners.add(listener);
  return () => {
    newBotListeners.delete(listener);
  };
}

/** 消费一次性新建请求，最多返回一次 true（防同请求重复弹窗）。 */
export function consumeNewBotIntent(): boolean {
  if (!pendingNewBot) return false;
  pendingNewBot = false;
  return true;
}
