/** Paseo 0.22+ provider snapshot 紧凑形态兼容（纯函数，可直接单测）。
 *  宿主协议在完整 entries 之外可能只提供 compactSnapshot（跨 thinkingSets 索引复用 thinkingOptions）。
 *  策略：仅在完整 entries 为空且存在 compactSnapshot 时展开；两者并存时保留 entries（不无条件优先
 *  compact，避免丢失 entries 独有的非 compact 字段）。 */

export interface SnapshotCompactModelLike {
  id: string;
  label?: string;
  isSelectable?: boolean;
  isDefault?: boolean;
  thinkingSet?: number;
  defaultThinkingOptionId?: string;
}

export interface SnapshotCompactEntryLike {
  provider: string;
  label?: string;
  enabled?: boolean;
  status?: string;
  fetchedAt?: string;
  models?: readonly SnapshotCompactModelLike[];
}

export interface SnapshotThinkingSetLike {
  options?: readonly unknown[];
  defaultOptionId?: string;
}

export interface ProviderSnapshotLike<TEntry extends { provider: string }> {
  entries: readonly TEntry[];
  compactSnapshot?: {
    entries: readonly SnapshotCompactEntryLike[];
    thinkingSets: readonly SnapshotThinkingSetLike[];
  };
  fetchedAt?: Readonly<Record<string, string>>;
}

export function expandProviderSnapshotEntries<TEntry extends { provider: string }>(
  snapshot: ProviderSnapshotLike<TEntry>,
): TEntry[] {
  const compact = snapshot.compactSnapshot;
  const useCompact = snapshot.entries.length === 0 && compact !== undefined && compact !== null;

  const decoded: Record<string, unknown>[] = useCompact
    ? compact.entries.map((entry) => {
        const { models, ...entryFields } = entry;
        if (models === undefined) return { ...entryFields, provider: entry.provider };
        return {
          ...entryFields,
          provider: entry.provider,
          models: models.map((model) => {
            const { thinkingSet: index, ...modelFields } = model;
            const set = index === undefined ? undefined : compact.thinkingSets[index];
            if (!set) return { provider: entry.provider, ...modelFields };
            return {
              provider: entry.provider,
              ...modelFields,
              ...(Array.isArray(set.options) ? { thinkingOptions: set.options } : {}),
              ...(set.defaultOptionId !== undefined ? { defaultThinkingOptionId: set.defaultOptionId } : {}),
            };
          }),
        };
      })
    : snapshot.entries.map((entry) => ({ ...entry }));

  const freshness = snapshot.fetchedAt;
  if (!freshness) return decoded as unknown as TEntry[];
  return decoded.map((entry) => {
    const provider = typeof entry.provider === "string" ? entry.provider : "";
    const fetchedAt = provider ? freshness[provider] : undefined;
    return (fetchedAt ? { ...entry, fetchedAt } : entry) as unknown as TEntry;
  });
}
