/** F05–F07/F18/F19：调度器（自建 tick + daemon client 直连；铁律 1–5 + v1.4 writeOccurred 三层）。 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { ProposalsPort } from "../shared/ports.ts";
import { appendAudit } from "./audit.ts";
import { appendLine, readJson, writeJsonAtomic } from "./storage.ts";

export type RunState =
  | "queued" | "running" | "done" | "failed" | "skipped"
  | "interrupted" | "circuit-open" | "disabled";

export interface RunRecord {
  botId: string;
  routineId: string;
  runId: string;
  state: RunState;
  startedAt: string | null;
  endedAt: string | null;
  /** 副作用标记：policyGate/对账置位；true 时禁止 F18 自动重试（铁律 3）。 */
  writeOccurred: boolean;
  stopReason: string | null;
  /** F17：observatory 桥停因（kind:reason；桥不可得=null）。 */
  bridgeStopReason?: string | null;
  consecutiveFailures: number;
}

export interface RoutineRef {
  botId: string;
  botName: string;
  /** 主聊天 agent id（F17 停因归因用；index.server 从 bot.primaryChatId 填）。 */
  agentId?: string | null;
  routine: {
    id: string;
    name: string;
    prompt: string;
    schedule: unknown;
    enabled: boolean;
    circuitBreaker: { maxConsecutiveFailures: number };
    lease: { interruptPolicy: "manualRetry" };
  };
  /** 到点的判定输入（scheduler 不解析 schedule 细节以外的平台 API）。 */
}

export interface SchedulerDeps {
  runsDir: string;
  auditDir: string;
  usageDir: string;
  journalDir: string;
  proposals: ProposalsPort;
  /** 由 index.server 提供：枚举全部 enabled routines（含 bot 元数据）。 */
  enabledRoutines(): Promise<RoutineRef[]>;
  /** 真实执行体（send prompt 到主聊天）；返回本轮是否产生副作用（writeOccurred）。 */
  execute(botId: string, routineId: string, prompt: string): Promise<{ writeOccurred: boolean }>;
  /** 上轮是否仍在跑（铁律 1）。 */
  isRunning(botId: string, routineId: string): Promise<boolean>;
  /** F17：observatory 停因桥（可选；缺省=停因不可得，降级不阻塞）。 */
  stopReasons?(agentId: string): Promise<Array<{ kind: string; reason: string; ts: string }>>;
  now(): Date;
}

export interface TickReport {
  triggered: number;
  skipped: number;
  failed: number;
  circuitOpened: number;
  autoRetried: number;
  toHuman: number;
}

/** 铁律 4：run record 即租约——running 且 startedAt 超 30min 无 endedAt 即孤儿，tick 对账转 interrupted（R13 入口）。 */
const LEASE_MS = 30 * 60 * 1000;
/** 铁律 5：不依赖 App，自建节拍；60s（分钟级 schedule 的最小可靠分辨率）。 */
const TICK_MS = 60 * 1000;

const IDLE_REPORT: TickReport = { triggered: 0, skipped: 0, failed: 0, circuitOpened: 0, autoRetried: 0, toHuman: 0 };

/** state.json 快照 = 当前 RunRecord + 调度元数据（槽位消费/签名/重启用闩）；旧快照可缺省元数据。 */
interface PersistedState extends RunRecord {
  lastSlotKey?: string | null;
  scheduleSignature?: string | null;
  /** disabled 后曾从 enabledRoutines 消失（外部 enabled=false），再出现视为重新 enabled。 */
  latchCleared?: boolean;
}

function toRecord(st: PersistedState): RunRecord {
  return {
    botId: st.botId,
    routineId: st.routineId,
    runId: st.runId,
    state: st.state,
    startedAt: st.startedAt,
    endedAt: st.endedAt,
    writeOccurred: st.writeOccurred,
    stopReason: st.stopReason,
    consecutiveFailures: st.consecutiveFailures,
  };
}

function signatureOf(ref: RoutineRef): string {
  return JSON.stringify([
    ref.botId, ref.routine.id, ref.routine.name, ref.routine.prompt,
    ref.routine.schedule, ref.routine.enabled, ref.routine.circuitBreaker, ref.routine.lease,
  ]);
}

function pad2(n: number) {
  return String(n).padStart(2, "0");
}
function dayKey(d: Date) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
function minuteKey(d: Date) {
  return `${dayKey(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  return v as Record<string, unknown>;
}

export interface DueSlot {
  slotKey: string;
}

/** webhook 型 schedule 判定（单键对象 union；runNow 手动触发仅允许 webhook 型）。 */
export function isWebhookSchedule(schedule: unknown): boolean {
  return typeof schedule === "object" && schedule !== null && "webhook" in schedule;
}

/**
 * 判定 schedule 在 now 的待触发槽位（最小子集：daily time+weekdays / interval 自当日 00:00 对齐 / once at / 五字段 cron：数字、*、- 区间、/ 步长）。
 * 同日内 now ≥ 槽位起点且槽位未消费即触发（含补跑）；跨日不追。webhook/非法输入永不到点。
 */
export function dueSlot(schedule: unknown, now: Date): DueSlot | null {
  const s = asRecord(schedule);
  if (!s) return null;
  if ("daily" in s) return dailySlot(s.daily, now);
  if ("interval" in s) return intervalSlot(s.interval, now);
  if ("once" in s) return onceSlot(s.once, now);
  if ("cron" in s) return cronSlot(s.cron, now);
  return null; // webhook：非时间触发
}

function dailySlot(v: unknown, now: Date): DueSlot | null {
  const d = asRecord(v);
  const time = d && typeof d.time === "string" ? d.time : null;
  if (!time) return null;
  const [hh, mm] = time.split(":").map(Number);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  const weekdays = Array.isArray(d?.weekdays)
    ? d.weekdays.filter((x): x is number => typeof x === "number")
    : [];
  if (!weekdays.includes(now.getDay())) return null;
  const slot = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, 0, 0);
  if (now.getTime() < slot.getTime()) return null;
  return { slotKey: `daily:${minuteKey(slot)}` };
}

function intervalSlot(v: unknown, now: Date): DueSlot | null {
  const d = asRecord(v);
  const minutes = d && typeof d.minutes === "number" ? d.minutes : NaN;
  if (!Number.isInteger(minutes) || minutes < 1) return null;
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const intoDayMin = Math.floor((now.getTime() - dayStart.getTime()) / 60000);
  const slotMin = Math.max(0, Math.floor(intoDayMin / minutes) * minutes);
  return { slotKey: `interval:${dayKey(now)}:${slotMin}` };
}

function onceSlot(v: unknown, now: Date): DueSlot | null {
  const d = asRecord(v);
  const at = d && typeof d.at === "string" ? new Date(d.at) : null;
  if (!at || Number.isNaN(at.getTime())) return null;
  if (now.getTime() < at.getTime()) return null;
  return { slotKey: `once:${at.toISOString()}` };
}

interface CronFields {
  minutes: Set<number>;
  hours: Set<number>;
  doms: Set<number>;
  months: Set<number>;
  dows: Set<number>;
  domAny: boolean;
  dowAny: boolean;
}

/** 单字段：`*`、`n`、`a-b`、以及任意形式加 `/n` 步进。 */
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

function cronMatches(f: CronFields, d: Date): boolean {
  if (!f.minutes.has(d.getMinutes()) || !f.hours.has(d.getHours())) return false;
  if (!f.months.has(d.getMonth() + 1)) return false;
  const domOk = f.doms.has(d.getDate());
  const dowOk = f.dows.has(d.getDay());
  const dayOk = f.domAny && f.dowAny ? true : f.domAny ? dowOk : f.dowAny ? domOk : domOk || dowOk;
  return dayOk;
}

function cronSlot(v: unknown, now: Date): DueSlot | null {
  const d = asRecord(v);
  const expr = d && typeof d.expr === "string" ? d.expr : null;
  const fields = expr ? parseCron(expr) : null;
  if (!fields) return null;
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes(), 0, 0);
  for (let t = cursor.getTime(); t >= dayStart.getTime(); t -= 60000) {
    const cand = new Date(t);
    if (cronMatches(fields, cand)) return { slotKey: `cron:${minuteKey(cand)}` };
  }
  return null;
}

export class Scheduler {
  private readonly deps: SchedulerDeps;
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private inFlight: Promise<TickReport> | null = null;

  constructor(deps: SchedulerDeps) {
    this.deps = deps;
  }

  /** 铁律 5：不依赖 App，自建节拍。 */
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, TICK_MS);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    await this.inFlight;
  }

  /** tick 重入直接让位（上一轮未结束时本轮不并发执行同一 routine）。 */
  async tick(now?: Date): Promise<TickReport> {
    if (this.ticking) return { ...IDLE_REPORT };
    this.ticking = true;
    const run = this.runTick(now ?? this.deps.now()).finally(() => {
      this.ticking = false;
      this.inFlight = null;
    });
    this.inFlight = run;
    return run;
  }

  async states(): Promise<RunRecord[]> {
    return (await this.scanStates()).map(toRecord);
  }

  /** Webhook 手动触发入口：webhook 型 schedule 永不到点（dueSlot 恒 null），由 HTTP 入口直接走同一 runCycle 闭环
   *  （熔断闩/租约检查与 tick 一致，槽位键一次性）。false = routine 未启用/不存在，或上一轮仍持租约（铁律 1）。 */
  async runNow(botId: string, routineId: string): Promise<boolean> {
    const ref = (await this.deps.enabledRoutines()).find((r) => r.botId === botId && r.routine.id === routineId);
    if (!ref) return false;
    if (!isWebhookSchedule(ref.routine.schedule)) return false; // 手动触发仅限 webhook 型（时间型走 tick 槽位）
    const now = this.deps.now();
    const st = await readJson<PersistedState>(this.statePath(botId, routineId));
    if (st?.state === "disabled" && st.scheduleSignature === signatureOf(ref) && st.latchCleared !== true) return false;
    if (st?.state === "running" || (await this.deps.isRunning(botId, routineId))) return false;
    await this.runCycle(ref, now, `webhook:${crypto.randomUUID()}`, st, { ...IDLE_REPORT });
    return true;
  }

  private async runTick(now: Date): Promise<TickReport> {
    const report: TickReport = { ...IDLE_REPORT };
    const refs = await this.deps.enabledRoutines();
    await this.reconcileOrphans(now, report);
    const present = new Set(refs.map((r) => `${r.botId}/${r.routine.id}`));
    await this.clearAbsentLatches(now, present);
    for (const ref of refs) {
      const st = await readJson<PersistedState>(this.statePath(ref.botId, ref.routine.id));
      if (st?.state === "disabled" && st.scheduleSignature === signatureOf(ref) && st.latchCleared !== true) {
        continue; // 仍处熔断停用且 manifest 未变：不再触发
      }
      const slot = dueSlot(ref.routine.schedule, now);
      if (!slot || slot.slotKey === (st?.lastSlotKey ?? null)) continue;
      // 铁律 1：上轮仍在跑（注入判定 or 快照仍持租约）→ skipped，只记日志不动快照
      if (st?.state === "running" || (await this.deps.isRunning(ref.botId, ref.routine.id))) {
        const skip: RunRecord = {
          botId: ref.botId,
          routineId: ref.routine.id,
          runId: crypto.randomUUID(),
          state: "skipped",
          startedAt: null,
          endedAt: now.toISOString(),
          writeOccurred: false,
          stopReason: "previous-run-running",
          consecutiveFailures: st?.consecutiveFailures ?? 0,
        };
        await appendLine(this.dayPath(ref.botId, ref.routine.id, now), JSON.stringify(skip));
        report.skipped++;
        continue;
      }
      report.triggered++;
      await this.runCycle(ref, now, slot.slotKey, st, report);
    }
    return report;
  }

  /** 单次运行闭环：queued → running →（done | interrupted | failed→[自动重试|熔断停用]）。 */
  private async runCycle(ref: RoutineRef, now: Date, slotKey: string, prev: PersistedState | null, report: TickReport): Promise<void> {
    const extras: Required<Pick<PersistedState, "lastSlotKey" | "scheduleSignature" | "latchCleared">> = {
      lastSlotKey: slotKey, // 入队即消费槽位，防重复触发
      scheduleSignature: signatureOf(ref),
      latchCleared: false,
    };
    const rec: RunRecord = {
      botId: ref.botId,
      routineId: ref.routine.id,
      runId: crypto.randomUUID(),
      state: "queued",
      startedAt: null,
      endedAt: null,
      writeOccurred: false,
      stopReason: null,
      consecutiveFailures: prev?.consecutiveFailures ?? 0, // 再次 enabled：计数保留
    };
    await this.persist(rec, extras, now);
    const max = ref.routine.circuitBreaker.maxConsecutiveFailures;
    for (;;) {
      rec.state = "running";
      rec.startedAt = now.toISOString(); // 铁律 4：run record 即租约
      rec.endedAt = null;
      rec.stopReason = null;
      await this.persist(rec, extras, now);
      let threw = false;
      let returnedWrite = false;
      try {
        const out = await this.deps.execute(ref.botId, ref.routine.id, ref.routine.prompt);
        returnedWrite = out.writeOccurred === true;
      } catch {
        threw = true;
      }
      // v1.4 三层置位：execute 返回值 ∪ 持久层（policyGate/对账运行中改写快照）
      let writeOccurred = returnedWrite;
      const live = await readJson<PersistedState>(this.statePath(ref.botId, ref.routine.id));
      if (live?.writeOccurred === true) writeOccurred = true;
      rec.writeOccurred = writeOccurred;
      rec.endedAt = now.toISOString();
      if (!threw && !writeOccurred) {
        rec.state = "done";
        rec.stopReason = null;
        rec.consecutiveFailures = 0;
        await this.persist(rec, extras, now);
        return;
      }
      if (writeOccurred) {
        // 副作用已发生：禁止自动重试，转人工（interrupted）
        rec.state = "interrupted";
        rec.stopReason = threw ? "failed-after-write" : "write-reported";
        await this.persist(rec, extras, now);
        report.toHuman++;
        return;
      }
      rec.state = "failed";
      rec.stopReason = "execute-threw";
      rec.bridgeStopReason = await this.latestStopReason(ref.agentId, now);
      rec.consecutiveFailures += 1;
      await this.persist(rec, extras, now);
      report.failed++;
      if (rec.consecutiveFailures >= max) {
        // F07 熔断：circuit-open → disabled + 提案卡（全程审计）
        rec.state = "circuit-open";
        rec.stopReason = `consecutive-failures>=${max}`;
        await this.persist(rec, extras, now);
        await appendAudit(this.deps.auditDir, {
          ts: now.toISOString(),
          actor: "scheduler",
          action: "scheduler.circuit-open",
          payload: { botId: ref.botId, routineId: ref.routine.id, runId: rec.runId, consecutiveFailures: rec.consecutiveFailures, max },
        });
        report.circuitOpened++;
        rec.state = "disabled";
        await this.persist(rec, extras, now);
        await appendAudit(this.deps.auditDir, {
          ts: now.toISOString(),
          actor: "scheduler",
          action: "scheduler.disabled",
          payload: { botId: ref.botId, routineId: ref.routine.id, reason: "circuit-open" },
        });
        const card = await this.deps.proposals.createProposal({
          botId: ref.botId,
          kind: "routine-disabled",
          title: `routine 已自动停用：${ref.botName} / ${ref.routine.name}`,
          body: `routine ${ref.routine.id} 连续失败 ${rec.consecutiveFailures} 次（≥ max ${max}），已熔断停用（runId ${rec.runId}）。停因（F17）：${rec.bridgeStopReason ?? "停因不可得"}。人工处理后在 manifest 重新 enabled 即可再次入队。`,
        });
        await appendAudit(this.deps.auditDir, {
          ts: now.toISOString(),
          actor: "scheduler",
          action: "scheduler.proposal",
          payload: { botId: ref.botId, routineId: ref.routine.id, kind: "routine-disabled", cardId: card.cardId },
        });
        return;
      }
      if (rec.consecutiveFailures < 2) {
        // 铁律 3 / F18：副作用前失败自动重试一次（回 queued）
        report.autoRetried++;
        rec.state = "queued";
        rec.startedAt = null;
        rec.endedAt = null;
        rec.stopReason = "auto-retry";
        await this.persist(rec, extras, now);
        continue;
      }
      return; // 已 failed 落盘，等待人工或下个槽位
    }
  }

  /** F17：取该 agent 最近一条停因；桥缺失/空/异常 → null（降级不阻塞）。ISO ts 先 parse 再比较。 */
  private async latestStopReason(agentId: string | null | undefined, now: Date): Promise<string | null> {
    if (!agentId || !this.deps.stopReasons) return null;
    try {
      const rows = await this.deps.stopReasons(agentId);
      const nowMs = now.getTime();
      const latest = rows
        .filter((r) => Number.isFinite(Date.parse(r.ts)) && Date.parse(r.ts) <= nowMs + 60_000)
        .sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts))[0];
      return latest ? `${latest.kind}:${latest.reason}` : null;
    } catch {
      return null;
    }
  }

  /** 铁律 4/R13：扫全部持久快照，running 超 30min 无 endedAt 的孤儿对账为 interrupted + 审计。 */
  private async reconcileOrphans(now: Date, report: TickReport): Promise<void> {
    for (const st of await this.scanStates()) {
      if (st.state !== "running" || !st.startedAt || st.endedAt) continue;
      const started = Date.parse(st.startedAt);
      if (!Number.isFinite(started) || now.getTime() - started <= LEASE_MS) continue;
      await writeJsonAtomic(this.statePath(st.botId, st.routineId), { ...st, state: "interrupted", endedAt: now.toISOString(), stopReason: "lease-expired" });
      await appendLine(this.dayPath(st.botId, st.routineId, now), JSON.stringify(toRecord({ ...st, state: "interrupted", endedAt: now.toISOString(), stopReason: "lease-expired" })));
      await appendAudit(this.deps.auditDir, {
        ts: now.toISOString(),
        actor: "scheduler",
        action: "scheduler.lease-expired",
        payload: { botId: st.botId, routineId: st.routineId, runId: st.runId, startedAt: st.startedAt },
      });
      report.toHuman++;
    }
  }

  /** 本 tick 不在 enabledRoutines 里的 disabled 状态：外部已 enabled=false，清闩；再出现即视为重新 enabled。 */
  private async clearAbsentLatches(now: Date, present: Set<string>): Promise<void> {
    for (const st of await this.scanStates()) {
      if (st.state !== "disabled" || st.latchCleared === true) continue;
      if (present.has(`${st.botId}/${st.routineId}`)) continue;
      await writeJsonAtomic(this.statePath(st.botId, st.routineId), { ...st, latchCleared: true });
    }
  }

  private async scanStates(): Promise<PersistedState[]> {
    const out: PersistedState[] = [];
    let bots: string[];
    try {
      bots = await fs.readdir(this.deps.runsDir);
    } catch {
      return out;
    }
    for (const botId of bots) {
      let routines: string[];
      try {
        routines = await fs.readdir(path.join(this.deps.runsDir, botId));
      } catch {
        continue;
      }
      for (const routineId of routines) {
        let st: PersistedState | null;
        try {
          st = await readJson<PersistedState>(this.statePath(botId, routineId));
        } catch {
          continue; // 只认 <botId>/<routineId>/state.json；外来目录/文件不参与对账
        }
        if (st) out.push(st);
      }
    }
    return out;
  }

  /** 每次状态迁移：append jsonl（记录）+ 原子写快照（当前状态）。 */
  private async persist(rec: RunRecord, extras: { lastSlotKey: string | null; scheduleSignature: string | null; latchCleared: boolean }, now: Date): Promise<void> {
    await appendLine(this.dayPath(rec.botId, rec.routineId, now), JSON.stringify(rec));
    await writeJsonAtomic(this.statePath(rec.botId, rec.routineId), { ...rec, ...extras });
  }

  private statePath(botId: string, routineId: string): string {
    return path.join(this.deps.runsDir, botId, routineId, "state.json");
  }

  private dayPath(botId: string, routineId: string, now: Date): string {
    return path.join(this.deps.runsDir, botId, routineId, `${now.toISOString().slice(0, 10)}.jsonl`);
  }
}
