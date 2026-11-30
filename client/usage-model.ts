// F15 周评审的纯视图逻辑（P4·§3.16）：TOP 排序与判定分桶。
// 与 server/usage.ts 解耦（client 不引服务端模块）；结构类型兼容 usage.weekly RPC 输出。
export interface WeeklyStatRow {
  flag: string;
  enabledSamples: number;
  retained7d: number | null;
  triggered: number;
  failures: number;
  avgLatencyMs: number | null;
}

export type VerdictName = "promote" | "keep" | "demote" | "retire" | "insufficient";

export interface VerdictRow {
  flag: string;
  verdict: VerdictName;
  code: string;
}

/** TOP 高频：triggered 降序、flag 升序打破并列；零触发不进榜。 */
export function rankByTriggered<T extends { flag: string; triggered: number }>(stats: readonly T[], limit = 5): T[] {
  return [...stats]
    .filter((s) => s.triggered > 0)
    .sort((a, b) => b.triggered - a.triggered || a.flag.localeCompare(b.flag))
    .slice(0, Math.max(0, limit));
}

/** 判定分桶：retire 并入 demotions（当前不可达，保留未来两周期口径）。 */
export function splitVerdicts(rows: readonly VerdictRow[]): {
  promotions: VerdictRow[];
  demotions: VerdictRow[];
  keeps: VerdictRow[];
  insufficient: VerdictRow[];
} {
  const promotions: VerdictRow[] = [];
  const demotions: VerdictRow[] = [];
  const keeps: VerdictRow[] = [];
  const insufficient: VerdictRow[] = [];
  for (const row of rows) {
    if (row.verdict === "promote") promotions.push(row);
    else if (row.verdict === "demote" || row.verdict === "retire") demotions.push(row);
    else if (row.verdict === "keep") keeps.push(row);
    else insufficient.push(row);
  }
  return { promotions, demotions, keeps, insufficient };
}
