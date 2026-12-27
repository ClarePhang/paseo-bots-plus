/** Bot 详情两级设置导航（批 D，参考上游 BotPanel list→detail）的纯映射与过滤逻辑。 */

/** 17 个分区的 Lucide 图标映射。 */
export const DETAIL_SECTION_ICONS: Record<string, string> = {
  identity: "Tag",
  basic: "Info",
  avatar: "User",
  voice: "Mic",
  soul: "FileText",
  playbooks: "BookOpen",
  skills: "Puzzle",
  memory: "Brain",
  dream: "Moon",
  logs: "ScrollText",
  routines: "CalendarClock",
  nightmare: "Bug",
  model: "Sparkles",
  access: "KeyRound",
  flags: "Flag",
  chats: "MessageSquare",
  audit: "History",
};

export function detailSectionIcon(id: string): string {
  return DETAIL_SECTION_ICONS[id] ?? "Settings2";
}

export interface DetailSectionMeta {
  id: string;
  group: string;
  title: string;
  keywords: string;
}

/** 按标题/关键词/id 过滤分区（空查询原样返回）。 */
export function filterDetailSections<T extends DetailSectionMeta>(sections: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...sections];
  return sections.filter((s) => `${s.title} ${s.keywords} ${s.id}`.toLowerCase().includes(q));
}
