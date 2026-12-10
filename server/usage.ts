/** F15 采集器 + 四档量化 rollup（03 固化管线 v1.2：单用户分母告示）。 */
import fs from "node:fs/promises";
import path from "node:path";

export interface UsageEvent {
  flag: string;
  botId: string;
  event: "enabled" | "triggered" | "disabled" | "cleared" | "metric";
  outcome: "ok" | "fail" | null;
  latencyMs: number | null;
  value: unknown;
  ts: string;
}

const EVENT_VALID: Record<string, true> = { enabled: true, triggered: true, disabled: true, cleared: true, metric: true };
const WEEK_MS = 7 * 24 * 3600 * 1000;
const MIN_SAMPLES = 8;

/** 读 usage/<week>.jsonl，逐行 JSON 解析；坏行（含结构不合规行）跳过；文件缺失视为空周。 */
export async function readWeek(usageDir: string, week: string): Promise<UsageEvent[]> {
  const file = path.join(usageDir, `${week}.jsonl`);
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const events: UsageEvent[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) continue;
    const rec = parsed as Record<string, unknown>;
    if (typeof rec.flag !== "string" || typeof rec.event !== "string" || EVENT_VALID[rec.event] !== true) continue;
    if (typeof rec.ts !== "string" || Number.isNaN(Date.parse(rec.ts))) continue;
    events.push({
      flag: rec.flag,
      botId: typeof rec.botId === "string" ? rec.botId : "",
      event: rec.event as UsageEvent["event"],
      outcome: rec.outcome === "ok" || rec.outcome === "fail" ? rec.outcome : null,
      latencyMs: typeof rec.latencyMs === "number" && Number.isFinite(rec.latencyMs) ? rec.latencyMs : null,
      value: rec.value ?? null,
      ts: rec.ts,
    });
  }
  return events;
}

/** 周聚合：每 flag 的启用样本数、7 天留存（enable→未 disabled）、触发数、失败数、latency 均值。 */
export interface FlagWeeklyStats {
  flag: string;
  enabledSamples: number;
  retained7d: number | null;
  triggered: number;
  failures: number;
  avgLatencyMs: number | null;
}

/** 分母=启用状态记录（03 v1.2：单用户分母告示）；插件启动快照（value.baseline===true）完全剔除不算样本；可解析启用样本 <8 → retained7d=null（样本不足不下结论）。 */
export async function weeklyStats(usageDir: string, week: string): Promise<FlagWeeklyStats[]> {
  const events = await readWeek(usageDir, week);
  const byFlag = new Map<string, UsageEvent[]>();
  for (const event of events) {
    const list = byFlag.get(event.flag);
    if (list) list.push(event);
    else byFlag.set(event.flag, [event]);
  }
  const stats: FlagWeeklyStats[] = [];
  for (const flag of [...byFlag.keys()].sort()) {
    const list = byFlag.get(flag)!;
    // 基线启用事件（插件启动快照 value.baseline===true）完全剔除：不算启用样本，分母不膨胀。
    const enabledTs = list
      .filter((e) => e.event === "enabled" && !(typeof e.value === "object" && e.value !== null && "baseline" in e.value && e.value.baseline === true))
      .map((e) => Date.parse(e.ts))
      .filter((t) => Number.isFinite(t));
    // L3（2026-11-30 全量审查）：留存窗口跨周界——enable 在周内、disable 落在下一周文件时，
    // 只读本周文件会漏掉该 disable（留存率高估）。合并下一周文件的 disabled 事件参与窗口判定。
    const nextWeekEvents = await readWeek(usageDir, nextWeekLabel(week)).catch(() => []);
    const disabledTs = [...list, ...nextWeekEvents]
      .filter((e) => e.event === "disabled" && e.flag === flag) // M4：跨周事件按本 flag 过滤（别 flag 的关闭不参与留存）
      .map((e) => Date.parse(e.ts))
      .filter((t) => Number.isFinite(t));
    let retained7d: number | null = null;
    if (enabledTs.length >= MIN_SAMPLES) {
      const lost = enabledTs.filter((t) => disabledTs.some((dt) => dt > t && dt <= t + WEEK_MS)).length;
      retained7d = (enabledTs.length - lost) / enabledTs.length;
    }
    const latencies = list.map((e) => e.latencyMs).filter((v): v is number => v !== null);
    stats.push({
      flag,
      enabledSamples: enabledTs.length,
      retained7d,
      triggered: list.filter((e) => e.event === "triggered").length,
      // M9（2026-11-30 全量审查）：failures 只统计 triggered 事件的真实失败——metric 事件的
      // outcome=fail（如 F17 停因不可得、F15 dream.run 失败）是可观测性/数据面缺失，不是特性失败；
      // 计入会让周评审把"桥未运行"误报成"存在 N 次失败，降级观察"。
      failures: list.filter((e) => e.event === "triggered" && e.outcome === "fail").length,
      avgLatencyMs: latencies.length > 0 ? latencies.reduce((sum, v) => sum + v, 0) / latencies.length : null,
    });
  }
  return stats;
}

/** 四档判定（单用户分母告示：样本 <8 → "insufficient"）。 */
export type Verdict = "promote" | "keep" | "demote" | "retire" | "insufficient";

/** 判定理由的稳定机器码：RPC/UI 走此码 + i18n 渲染，避免服务端中文 reason 进入契约。 */
export type VerdictCode =
  | "failures"
  | "insufficient-samples"
  | "insufficient-window"
  | "promote-retention"
  | "keep-retention"
  | "demote-retention";

export function verdict(stats: FlagWeeklyStats[]): Array<{ flag: string; verdict: Verdict; code: VerdictCode; reason: string }> {
  return stats.map((s) => {
    // 失败证据独立于启用样本（advisor-2 复核 R2：baseline 剔除后默认开 flag 恒 0 样本，
    // 若样本门在前则失败降级永久不可达）——failures 先判，留存/晋级仍只对显式启用样本成立。
    if (s.failures > 0) {
      return { flag: s.flag, verdict: "demote" as const, code: "failures" as const, reason: `存在 ${s.failures} 次 outcome=fail，降级观察` };
    }
    if (s.enabledSamples < MIN_SAMPLES) {
      return {
        flag: s.flag,
        verdict: "insufficient" as const,
        code: "insufficient-samples" as const,
        reason: `启用样本 ${s.enabledSamples} < ${MIN_SAMPLES}，单用户分母不足，不下结论（失败证据已在上方前置判定）`,
      };
    }
    if (s.retained7d === null) {
      return { flag: s.flag, verdict: "insufficient" as const, code: "insufficient-window" as const, reason: "7 天窗口启用样本不足，不下结论" };
    }
    const pct = Math.round(s.retained7d * 100);
    if (s.retained7d > 0.6) {
      return { flag: s.flag, verdict: "promote" as const, code: "promote-retention" as const, reason: `7 天持续启用率 ${pct}% > 60%，可晋级默认开` };
    }
    if (s.retained7d >= 0.2) {
      return { flag: s.flag, verdict: "keep" as const, code: "keep-retention" as const, reason: `7 天持续启用率 ${pct}% 在 20%–60% 区间，保持默认关` };
    }
    return { flag: s.flag, verdict: "demote" as const, code: "demote-retention" as const, reason: `7 天持续启用率 ${pct}% < 20%，降级/标实验` };
  });
}

/** 当前周标识（2026-W45 形态）。 */
export function currentWeek(now = new Date()): string {
  const target = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dayNum = (target.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - dayNum + 3);
  const firstThursday = new Date(Date.UTC(target.getUTCFullYear(), 0, 4));
  const firstDayNum = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNum + 3);
  const week = 1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * 24 * 3600 * 1000));
  return `${target.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** L3：ISO 周标签 → 下一周标签（留存窗口跨周界：disable 常落在 enable 的下一周文件里）。 */
function nextWeekLabel(week: string): string {
  const m = /^(\d{4})-W(\d{2})$/.exec(week);
  if (!m) return week;
  const year = Number(m[1]!);
  const w = Number(m[2]!);
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const dayNum = (jan4.getUTCDay() + 6) % 7;
  const monday = new Date(jan4);
  monday.setUTCDate(jan4.getUTCDate() - dayNum + (w - 1) * 7);
  return currentWeek(new Date(monday.getTime() + 8 * 24 * 3600 * 1000));
}
