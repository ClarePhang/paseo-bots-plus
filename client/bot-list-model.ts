/** Bots+ 主页面列表排序与过滤（纯模块，零 React/RN 依赖，可直接单测）。 */

export interface BotListMeta {
  id: string;
  name: string;
  title: string;
  archived: boolean;
}

export function sortBotsForList<T extends BotListMeta>(bots: readonly T[], pinnedBots: readonly string[]): T[] {
  const pinRank = new Map(pinnedBots.map((id, i) => [id, i]));
  return [...bots].sort((a, b) => {
    if (a.archived !== b.archived) return a.archived ? 1 : -1; // 未归档永远在前
    const pa = pinRank.get(a.id);
    const pb = pinRank.get(b.id);
    if (pa !== undefined && pb !== undefined) return pa - pb;
    if (pa !== undefined) return -1;
    if (pb !== undefined) return 1;
    return a.id.localeCompare(b.id);
  });
}

/** 默认隐藏已归档（上游 showArchived=false 口径）；用户主动输入搜索词时可搜到归档 bot。 */
export function visibleBotsForList<T extends BotListMeta>(
  bots: readonly T[],
  opts: { query: string; showArchived: boolean; pinnedBots: readonly string[] },
): { rows: T[]; totalArchived: number; hiddenArchived: number } {
  const sorted = sortBotsForList(bots, opts.pinnedBots);
  const totalArchived = sorted.filter((b) => b.archived).length;
  const q = opts.query.trim().toLowerCase();
  const pool = opts.showArchived || q !== "" ? sorted : sorted.filter((b) => !b.archived);
  const rows = q
    ? pool.filter((b) => b.id.toLowerCase().includes(q) || b.name.toLowerCase().includes(q) || b.title.toLowerCase().includes(q))
    : pool;
  const shownIds = new Set(rows.map((r) => r.id));
  const hiddenArchived = sorted.filter((b) => b.archived && !shownIds.has(b.id)).length;
  return { rows, totalArchived, hiddenArchived };
}
