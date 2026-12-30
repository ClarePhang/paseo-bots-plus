/** turn 输出文本提取与 run 摘要生成（纯函数，零 IO，便于单测）。 */

interface TimelineItemLike {
  type?: string;
  text?: unknown;
  turnId?: string | null;
}

/** 从 timeline.refetch({ wholeTurns: true }) 的 entries 中提取指定 turn 的最后一条非空助手回复。 */
export function extractLastReplyText(entries: readonly unknown[], turnId: string | null): string | null {
  const items = entries.map((e) => {
    const entry = e as { item?: TimelineItemLike; turnId?: string | null };
    return { item: entry.item ?? {}, turnId: entry.turnId ?? entry.item?.turnId ?? null };
  });
  const filtered = turnId ? items.filter((x) => x.turnId === turnId || x.item.turnId === turnId) : items;
  const list = filtered.length > 0 ? filtered.map((x) => x.item) : items.map((x) => x.item);
  let start = list.length;
  while (start > 0 && list[start - 1]?.type !== "user_message") start--;
  const segment = list.slice(start);
  const reply = [...segment].reverse().find((it) => it.type === "assistant_message" && typeof it.text === "string" && it.text.trim().length > 0);
  return reply ? String(reply.text) : null;
}

/** 折叠为单行摘要并截断（调用方负责先做秘密脱敏）。 */
export function foldRunSummary(text: string | null | undefined, maxChars = 600): string | null {
  if (!text) return null;
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length === 0) return null;
  return flat.length > maxChars ? `${flat.slice(0, maxChars - 1)}…` : flat;
}
