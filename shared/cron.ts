/** 五字段 cron 解析与铁律 2 频率下限校验（shared：bot-schema 边界与 scheduler 共用，避免 shared→server 依赖）。 */

export interface CronFields {
  minutes: Set<number>;
  hours: Set<number>;
  doms: Set<number>;
  months: Set<number>;
  dows: Set<number>;
  domAny: boolean;
  dowAny: boolean;
}

function parseCronField(token: string, lo: number, hi: number): { set: Set<number>; any: boolean } | null {
  let base = token;
  let step = 1;
  const slash = token.indexOf("/");
  if (slash >= 0) {
    base = token.slice(0, slash);
    step = Number(token.slice(slash + 1));
    if (!Number.isInteger(step) || step < 1) return null;
  }
  let start = lo;
  let end = hi;
  let any = false;
  if (base === "*") {
    any = true;
  } else {
    const dash = base.indexOf("-");
    if (dash >= 0) {
      start = Number(base.slice(0, dash));
      end = Number(base.slice(dash + 1));
    } else {
      start = Number(base);
      end = slash >= 0 ? hi : start;
    }
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < lo || end > hi || start > end) return null;
  }
  const set = new Set<number>();
  for (let v = start; v <= end; v += step) set.add(v);
  return { set, any };
}

/** 五字段 cron 最小子集（分 时 日 月 周）；dow 7≡0。非法表达式返回 null（永不到点）。 */
export function parseCron(expr: string): CronFields | null {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const minutes = parseCronField(parts[0]!, 0, 59);
  const hours = parseCronField(parts[1]!, 0, 23);
  const doms = parseCronField(parts[2]!, 1, 31);
  const months = parseCronField(parts[3]!, 1, 12);
  const dows = parseCronField(parts[4]!, 0, 7);
  if (!minutes || !hours || !doms || !months || !dows) return null;
  if (dows.set.has(7)) {
    dows.set.delete(7);
    dows.set.add(0);
  }
  return { minutes: minutes.set, hours: hours.set, doms: doms.set, months: months.set, dows: dows.set, domAny: doms.any, dowAny: dows.any };
}

export function cronMatches(f: CronFields, d: Date): boolean {
  if (!f.minutes.has(d.getMinutes()) || !f.hours.has(d.getHours())) return false;
  if (!f.months.has(d.getMonth() + 1)) return false;
  const domOk = f.doms.has(d.getDate());
  const dowOk = f.dows.has(d.getDay());
  const dayOk = f.domAny && f.dowAny ? true : f.domAny ? dowOk : f.dowAny ? domOk : domOk || dowOk;
  return dayOk;
}

/** 铁律 2 频率下限：闰年全年（366×1440 分钟，2028 覆盖 2/29）枚举最小相邻触发间隔。
 * advisor 实测 7 天窗口对 dom/month 限制可绕过（dom=8、month=3、dom=29&month=2 的每分钟 crontab 均漏检）；全年枚举闭合。
 * 结果按 expr 记忆（create/update/provision 高频调用）。 */
const gapMemo = new Map<string, { minGapMinutes: number | null; matchesInYear: number }>();
/** L1（2026-11-30 全量审查）：memo 有界——表达式来自用户输入，无上限缓存会随历史编辑缓慢增长。 */
const GAP_MEMO_CAP = 512;

export function cronFrequency(expr: string): { minGapMinutes: number | null; matchesInYear: number } {
  const memo = gapMemo.get(expr);
  if (memo !== undefined) return memo;
  const f = parseCron(expr);
  if (!f) {
    gapMemo.set(expr, { minGapMinutes: null, matchesInYear: 0 });
    return { minGapMinutes: null, matchesInYear: 0 };
  }
  const anchor = new Date(2028, 0, 1, 0, 0, 0, 0); // 闰年起点
  const times: number[] = [];
  for (let i = 0; i < 366 * 1440; i++) {
    const t = new Date(anchor.getTime() + i * 60000);
    if (cronMatches(f, t)) times.push(i);
  }
  let result: { minGapMinutes: number | null; matchesInYear: number };
  if (times.length < 2) {
    result = { minGapMinutes: null, matchesInYear: times.length };
  } else {
    let min = Infinity;
    for (let i = 1; i < times.length; i++) min = Math.min(min, times[i] - times[i - 1]);
    result = { minGapMinutes: min, matchesInYear: times.length };
  }
  gapMemo.set(expr, result);
  if (gapMemo.size > GAP_MEMO_CAP) {
    const oldest = gapMemo.keys().next().value;
    if (oldest !== undefined) gapMemo.delete(oldest);
  }
  return result;
}
