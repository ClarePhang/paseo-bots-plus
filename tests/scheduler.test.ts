import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Scheduler, dueSlot, parseCron, type RoutineRef, type RunRecord, type SchedulerDeps } from "../server/scheduler.ts";
import { tailLines } from "../server/audit.ts";
import { readJson, writeJsonAtomic } from "../server/storage.ts";

/** 2026-11-11（周三）local 时间锚点：所有用例走注入时钟，不依赖真实时间。 */
function AT(hh: number, mm = 0) {
  return new Date(2026, 10, 11, hh, mm, 0, 0);
}

type ExecuteFn = SchedulerDeps["execute"];
type IsRunningFn = SchedulerDeps["isRunning"];

interface Harness {
  scheduler: Scheduler;
  runsDir: string;
  auditDir: string;
  executeCalls: { botId: string; routineId: string; prompt: string }[];
  proposals: { botId: string; kind: string; cardId: string }[];
  setRefs(refs: RoutineRef[]): void;
  setExecute(fn: ExecuteFn): void;
  setIsRunning(fn: IsRunningFn): void;
  setCurrent(d: Date): void;
}

async function harness(): Promise<Harness> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bp-sched-"));
  const runsDir = path.join(root, "runs");
  const auditDir = path.join(root, "audit");
  let current = AT(9, 0);
  const refs: { list: RoutineRef[] } = { list: [] };
  const executeCalls: Harness["executeCalls"] = [];
  const proposals: Harness["proposals"] = [];
  let execute: ExecuteFn = async () => ({ writeOccurred: false });
  let isRunning: IsRunningFn = async () => false;
  let cardSeq = 0;
  const deps: SchedulerDeps = {
    runsDir,
    auditDir,
    usageDir: path.join(root, "usage"),
    journalDir: path.join(root, "journal"),
    proposals: {
      createProposal: async (input) => {
        const cardId = `card-${++cardSeq}`;
        proposals.push({ botId: input.botId, kind: input.kind, cardId });
        return { cardId, createdAt: current.toISOString() };
      },
    },
    enabledRoutines: async () => refs.list,
    execute: async (botId, routineId, prompt) => {
      executeCalls.push({ botId, routineId, prompt });
      return execute(botId, routineId, prompt);
    },
    isRunning: (botId, routineId) => isRunning(botId, routineId),
    now: () => current,
  };
  return {
    scheduler: new Scheduler(deps),
    runsDir,
    auditDir,
    executeCalls,
    proposals,
    setRefs: (list) => {
      refs.list = list;
    },
    setExecute: (fn) => {
      execute = fn;
    },
    setIsRunning: (fn) => {
      isRunning = fn;
    },
    setCurrent: (d) => {
      current = d;
    },
  };
}

function ref(overrides?: { id?: string; schedule?: unknown; max?: number; prompt?: string }): RoutineRef {
  return {
    botId: "bot-1",
    botName: "Bot 一",
    routine: {
      id: overrides?.id ?? "r1",
      name: "例行任务",
      prompt: overrides?.prompt ?? "写日报",
      schedule: overrides?.schedule ?? { daily: { time: "09:00", weekdays: [0, 1, 2, 3, 4, 5, 6] } },
      enabled: true,
      circuitBreaker: { maxConsecutiveFailures: overrides?.max ?? 10 },
      lease: { interruptPolicy: "manualRetry" },
    },
  };
}

/** 跨时区安全：不推算日期文件名，聚合目录下全部 *.jsonl。 */
async function readRecords(runsDir: string, botId: string, routineId: string): Promise<RunRecord[]> {
  const dir = path.join(runsDir, botId, routineId);
  let names: string[] = [];
  try {
    names = (await fs.readdir(dir)).filter((f) => f.endsWith(".jsonl")).sort();
  } catch {
    return [];
  }
  const records: RunRecord[] = [];
  for (const name of names) {
    const raw = await fs.readFile(path.join(dir, name), "utf8");
    for (const line of raw.split("\n")) {
      if (line !== "") records.push(JSON.parse(line) as RunRecord);
    }
  }
  return records;
}

function stateFileOf(h: Harness, botId = "bot-1", routineId = "r1") {
  return path.join(h.runsDir, botId, routineId, "state.json");
}

async function auditActions(auditDir: string, n = 20) {
  const lines = await tailLines(auditDir, n);
  return lines.map((l) => JSON.parse(l) as { ts: string; actor: string; action: string; payload: unknown });
}

test("到点触发：daily 到点 → queued→running→done；同槽位不重复触发", async () => {
  const h = await harness();
  h.setRefs([ref()]);
  h.setCurrent(AT(9, 0));
  const report = await h.scheduler.tick();
  assert.equal(report.triggered, 1);
  assert.equal(h.executeCalls.length, 1);
  assert.equal(h.executeCalls[0]!.prompt, "写日报");
  const records = await readRecords(h.runsDir, "bot-1", "r1");
  assert.deepEqual(records.map((r) => r.state), ["queued", "running", "done"]);
  const done = records.at(-1)!;
  assert.equal(done.state, "done");
  assert.equal(done.writeOccurred, false);
  assert.equal(done.consecutiveFailures, 0);
  assert.ok(done.startedAt && done.endedAt);
  const states = await h.scheduler.states();
  assert.equal(states.length, 1);
  assert.equal(states[0]!.state, "done");
  const again = await h.scheduler.tick();
  assert.equal(again.triggered, 0);
  assert.equal(h.executeCalls.length, 1);
});

test("铁律1：上轮 running → skipped，只记日志且租约快照不被覆盖", async () => {
  const h = await harness();
  h.setRefs([ref()]);
  h.setIsRunning(async () => true);
  h.setCurrent(AT(9, 0));
  const report = await h.scheduler.tick();
  assert.equal(report.skipped, 1);
  assert.equal(report.triggered, 0);
  assert.equal(h.executeCalls.length, 0);
  const records = await readRecords(h.runsDir, "bot-1", "r1");
  const skip = records.at(-1)!;
  assert.equal(skip.state, "skipped");
  assert.equal(skip.writeOccurred, false);
  assert.equal(skip.consecutiveFailures, 0);
  assert.equal(skip.startedAt, null);
  assert.equal(skip.stopReason, "previous-run-running");
  const snapshot = await readJson<{ state: string }>(stateFileOf(h));
  assert.equal(snapshot, null);
});

test("铁律3/F18+熔断：副作用前失败自动重试一次，同因第二次 → circuit-open → disabled+提案卡", async () => {
  const h = await harness();
  h.setRefs([ref({ max: 2 })]);
  h.setExecute(async () => {
    throw new Error("副作用前崩溃");
  });
  h.setCurrent(AT(9, 0));
  const report = await h.scheduler.tick();
  assert.equal(report.triggered, 1);
  assert.equal(report.autoRetried, 1);
  assert.equal(report.failed, 2);
  assert.equal(report.circuitOpened, 1);
  assert.equal(report.toHuman, 0);
  assert.equal(h.executeCalls.length, 2);
  const records = await readRecords(h.runsDir, "bot-1", "r1");
  assert.deepEqual(records.map((r) => r.state), ["queued", "running", "failed", "queued", "running", "failed", "circuit-open", "disabled"]);
  const firstFail = records[2]!;
  assert.equal(firstFail.consecutiveFailures, 1);
  assert.equal(firstFail.writeOccurred, false);
  assert.equal(records[3]!.stopReason, "auto-retry");
  const disabled = records.at(-1)!;
  assert.equal(disabled.state, "disabled");
  assert.equal(disabled.consecutiveFailures, 2);
  assert.equal(disabled.writeOccurred, false);
  assert.equal(h.proposals.length, 1);
  assert.equal(h.proposals[0]!.kind, "routine-disabled");
  assert.equal(h.proposals[0]!.botId, "bot-1");
  const entries = await auditActions(h.auditDir);
  const actions = entries.map((e) => e.action);
  assert.ok(actions.includes("scheduler.circuit-open"));
  assert.ok(actions.includes("scheduler.disabled"));
  assert.ok(actions.includes("scheduler.proposal"));
  assert.ok(entries.every((e) => e.actor === "scheduler"));
});

test("writeOccurred=true（注入体返回）→ interrupted 转人工，不自动重试", async () => {
  const h = await harness();
  h.setRefs([ref()]);
  h.setExecute(async () => ({ writeOccurred: true }));
  h.setCurrent(AT(9, 0));
  const report = await h.scheduler.tick();
  assert.equal(report.toHuman, 1);
  assert.equal(report.autoRetried, 0);
  assert.equal(report.circuitOpened, 0);
  const records = await readRecords(h.runsDir, "bot-1", "r1");
  const interrupted = records.at(-1)!;
  assert.equal(interrupted.state, "interrupted");
  assert.equal(interrupted.writeOccurred, true);
  assert.equal(interrupted.consecutiveFailures, 0);
});

test("v1.4 三层置位：execute 抛错但持久层已置 writeOccurred → interrupted", async () => {
  const h = await harness();
  h.setRefs([ref()]);
  const stateFile = stateFileOf(h);
  h.setExecute(async () => {
    const st = await readJson<Record<string, unknown>>(stateFile);
    await writeJsonAtomic(stateFile, { ...st, writeOccurred: true }); // policyGate/对账层运行中置位
    throw new Error("写后崩溃");
  });
  h.setCurrent(AT(9, 0));
  const report = await h.scheduler.tick();
  assert.equal(report.toHuman, 1);
  assert.equal(report.autoRetried, 0);
  const records = await readRecords(h.runsDir, "bot-1", "r1");
  const interrupted = records.at(-1)!;
  assert.equal(interrupted.state, "interrupted");
  assert.equal(interrupted.writeOccurred, true);
  assert.equal(interrupted.consecutiveFailures, 0);
});

test("熔断即达：预置 consecutiveFailures=9、max=10，一次失败直接停用（无自动重试）", async () => {
  const h = await harness();
  await writeJsonAtomic(stateFileOf(h), {
    botId: "bot-1",
    routineId: "r1",
    runId: "seed",
    state: "failed",
    startedAt: null,
    endedAt: AT(8, 0).toISOString(),
    writeOccurred: false,
    stopReason: "execute-threw",
    consecutiveFailures: 9,
    lastSlotKey: null,
    scheduleSignature: null,
    latchCleared: false,
  });
  h.setRefs([ref({ max: 10 })]);
  h.setExecute(async () => {
    throw new Error("又挂了");
  });
  h.setCurrent(AT(9, 0));
  const report = await h.scheduler.tick();
  assert.equal(report.autoRetried, 0);
  assert.equal(report.circuitOpened, 1);
  const records = await readRecords(h.runsDir, "bot-1", "r1");
  const disabled = records.at(-1)!;
  assert.equal(disabled.state, "disabled");
  assert.equal(disabled.consecutiveFailures, 10);
  assert.equal(disabled.writeOccurred, false);
});

test("disabled：仍在 enabledRoutines 且 manifest 未变 → 不再触发", async () => {
  const h = await harness();
  h.setRefs([ref({ schedule: { interval: { minutes: 15 } }, max: 1 })]);
  h.setExecute(async () => {
    throw new Error("挂");
  });
  h.setCurrent(AT(10, 0));
  await h.scheduler.tick();
  const after = await h.scheduler.states();
  assert.equal(after[0]!.state, "disabled");
  assert.equal(after[0]!.consecutiveFailures, 1);
  h.setCurrent(AT(10, 15)); // 新槽位
  const report = await h.scheduler.tick();
  assert.equal(report.triggered, 0);
  assert.equal(h.executeCalls.length, 1);
  const snapshot = await readJson<{ state: string; latchCleared?: boolean }>(stateFileOf(h));
  assert.equal(snapshot!.state, "disabled");
  assert.equal(snapshot!.latchCleared, false);
});

test("再次 enabled：从 enabledRoutines 消失清闩，再入列重新触发且计数保留", async () => {
  const h = await harness();
  const r = ref({ schedule: { interval: { minutes: 15 } }, max: 1 });
  h.setRefs([r]);
  h.setExecute(async () => {
    throw new Error("挂");
  });
  h.setCurrent(AT(10, 0));
  await h.scheduler.tick(); // cf=1 ≥ max=1 → disabled
  h.setCurrent(AT(10, 15));
  h.setRefs([]); // 外部 enabled=false：从列表消失
  const absent = await h.scheduler.tick();
  assert.equal(absent.triggered, 0);
  const latched = await readJson<{ latchCleared?: boolean }>(stateFileOf(h));
  assert.equal(latched!.latchCleared, true);
  h.setCurrent(AT(10, 30));
  h.setRefs([r]); // 外部重新 enabled：同一 manifest 再入列
  const report = await h.scheduler.tick();
  assert.equal(report.triggered, 1);
  assert.equal(h.executeCalls.length, 2);
  const records = await readRecords(h.runsDir, "bot-1", "r1");
  const disabled = records.at(-1)!;
  assert.equal(disabled.state, "disabled"); // 再次失败 → 再次熔断
  assert.equal(disabled.consecutiveFailures, 2); // 计数保留并递增
  assert.equal(h.proposals.length, 2);
});

test("铁律4/R13：running 超 30min 无 endedAt → 孤儿对账 interrupted+审计；30min 内不动", async () => {
  const h = await harness();
  h.setCurrent(AT(10, 0));
  const stateFile = stateFileOf(h);
  await writeJsonAtomic(stateFile, {
    botId: "bot-1",
    routineId: "r1",
    runId: "orphan",
    state: "running",
    startedAt: new Date(AT(10, 0).getTime() - 31 * 60000).toISOString(),
    endedAt: null,
    writeOccurred: false,
    stopReason: null,
    consecutiveFailures: 3,
    lastSlotKey: "daily:x",
    scheduleSignature: "sig",
    latchCleared: false,
  });
  h.setRefs([]); // 无到点 routine，仅对账
  let report = await h.scheduler.tick();
  assert.equal(report.toHuman, 1);
  let states = await h.scheduler.states();
  assert.equal(states[0]!.state, "interrupted");
  assert.equal(states[0]!.stopReason, "lease-expired");
  assert.equal(states[0]!.consecutiveFailures, 3);
  assert.equal(states[0]!.writeOccurred, false);
  assert.ok(states[0]!.endedAt);
  const entries = await auditActions(h.auditDir, 10);
  assert.ok(entries.some((e) => e.action === "scheduler.lease-expired"));
  await writeJsonAtomic(stateFile, {
    botId: "bot-1",
    routineId: "r1",
    runId: "fresh",
    state: "running",
    startedAt: new Date(AT(10, 0).getTime() - 29 * 60000).toISOString(),
    endedAt: null,
    writeOccurred: false,
    stopReason: null,
    consecutiveFailures: 0,
    lastSlotKey: "daily:x",
    scheduleSignature: "sig",
    latchCleared: false,
  });
  report = await h.scheduler.tick();
  assert.equal(report.toHuman, 0);
  states = await h.scheduler.states();
  assert.equal(states[0]!.state, "running");
});

test("scanStates 容错：runsDir 下的外来文件/目录不参与对账也不崩溃", async () => {
  const h = await harness();
  h.setRefs([ref()]);
  h.setCurrent(AT(9, 0));
  await fs.mkdir(path.join(h.runsDir, "20261111"), { recursive: true });
  await fs.writeFile(path.join(h.runsDir, "20261111", "20261111.jsonl"), "{}\n");
  await fs.writeFile(path.join(h.runsDir, "stray-file"), "junk");
  await fs.mkdir(path.join(h.runsDir, "bot-x", "rx"), { recursive: true });
  await fs.writeFile(path.join(h.runsDir, "bot-x", "rx", "notes.txt"), "junk");
  const report = await h.scheduler.tick();
  assert.equal(report.triggered, 1);
  assert.equal(report.toHuman, 0);
  const states = await h.scheduler.states();
  assert.equal(states.length, 1);
  assert.equal(states[0]!.botId, "bot-1");
});

test("schedule 最小子集：daily time+weekdays / interval 自起点对齐 / once at / cron 数字-*-/", () => {
  const wed = new Date(2026, 10, 11, 10, 15, 30); // 2026-11-11 周三
  const dow = wed.getDay();
  assert.ok(dueSlot({ daily: { time: "10:15", weekdays: [dow] } }, wed));
  assert.equal(dueSlot({ daily: { time: "10:16", weekdays: [dow] } }, wed), null);
  assert.equal(dueSlot({ daily: { time: "10:15", weekdays: [] } }, wed), null);
  assert.equal(dueSlot({ daily: { time: "10:15", weekdays: [dow === 3 ? 4 : 3] } }, wed), null);
  assert.equal(dueSlot({ daily: { time: "25:00", weekdays: [dow] } }, wed), null);
  assert.equal(dueSlot({ interval: { minutes: 60 } }, new Date(2026, 10, 11, 10, 5))!.slotKey, "interval:2026-11-11:600");
  assert.equal(dueSlot({ interval: { minutes: 15 } }, new Date(2026, 10, 11, 10, 0))!.slotKey, "interval:2026-11-11:600");
  assert.equal(dueSlot({ once: { at: new Date(2026, 10, 11, 12, 0).toISOString() } }, wed), null);
  assert.ok(dueSlot({ once: { at: new Date(2026, 10, 11, 9, 0).toISOString() } }, wed));
  assert.equal(dueSlot({ once: { at: "not-a-date" } }, wed), null);
  assert.equal(dueSlot({ cron: { expr: "*/15 * * * *" } }, new Date(2026, 10, 11, 10, 14))!.slotKey, "cron:2026-11-11T10:00");
  assert.equal(dueSlot({ cron: { expr: "*/15 * * * *" } }, new Date(2026, 10, 11, 10, 15))!.slotKey, "cron:2026-11-11T10:15");
  assert.equal(dueSlot({ cron: { expr: "30 9 * * *" } }, new Date(2026, 10, 11, 10, 0))!.slotKey, "cron:2026-11-11T09:30");
  assert.equal(dueSlot({ cron: { expr: "0-30/10 * * * *" } }, new Date(2026, 10, 11, 10, 20))!.slotKey, "cron:2026-11-11T10:20");
  assert.equal(dueSlot({ cron: { expr: "0 0 11 11 *" } }, wed)!.slotKey, "cron:2026-11-11T00:00");
  assert.equal(dueSlot({ cron: { expr: `0 0 * * ${dow}` } }, wed)!.slotKey, "cron:2026-11-11T00:00");
  assert.equal(dueSlot({ cron: { expr: `0 0 * * ${dow === 3 ? 4 : 3}` } }, wed), null);
  assert.equal(dueSlot({ cron: { expr: "61 * * * *" } }, wed), null);
  assert.equal(dueSlot({ cron: { expr: "*/15 * * *" } }, wed), null);
  assert.equal(dueSlot({ cron: { expr: "a * * * *" } }, wed), null);
  assert.equal(dueSlot({ webhook: {} }, wed), null);
  assert.equal(dueSlot("nope", wed), null);
  assert.deepEqual([...parseCron("* 0-2 * * 7")!.dows].sort((a, b) => a - b), [0]);
  assert.deepEqual([...parseCron("5-20/5 9 * * *")!.minutes].sort((a, b) => a - b), [5, 10, 15, 20]);
  assert.equal(parseCron("*/0 * * * *"), null);
});

test("tick 重入让位；start/stop 幂等", async () => {
  const h = await harness();
  h.setRefs([ref()]);
  h.setCurrent(AT(9, 0));
  // 无真实定时器：execute 挂在门闩上，由测试手动放行，重入时机完全确定
  const gate = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  h.setExecute(async () => {
    entered.resolve();
    await gate.promise;
    return { writeOccurred: false };
  });
  const first = h.scheduler.tick();
  await entered.promise; // first tick 已进入 execute 并挂起
  const second = await h.scheduler.tick();
  assert.equal(second.triggered, 0);
  gate.resolve();
  assert.equal((await first).triggered, 1);
  h.scheduler.start();
  h.scheduler.start();
  await h.scheduler.stop();
  await h.scheduler.stop();
});

test("runNow：非 webhook 型 routine 拒绝手动触发（A 批 F21 门禁）", async () => {
  const h = await harness();
  h.setRefs([ref({ schedule: { daily: { time: "09:00", weekdays: [0, 1, 2, 3, 4, 5, 6] } } })]);
  const okDaily = await h.scheduler.runNow("bot-1", "r1");
  assert.equal(okDaily, false, "daily 型不得经 runNow 触发");
  assert.equal(h.executeCalls.length, 0);
  await h.scheduler.stop();
});

test("runNow：webhook 型 routine 允许手动触发并走同一闭环", async () => {
  const h = await harness();
  h.setRefs([ref({ id: "r1", schedule: { webhook: {} } })]);
  const ok = await h.scheduler.runNow("bot-1", "r1");
  assert.equal(ok, true);
  assert.equal(h.executeCalls.length, 1);
  const st = await readJson<{ state: string }>(stateFileOf(h));
  assert.equal(st?.state, "done");
  await h.scheduler.stop();
});

test("runNow：webhook 型但 disabled 且闩未清 → 拒绝", async () => {
  const h = await harness();
  h.setRefs([ref({ id: "r1", schedule: { webhook: {} }, max: 1 })]);
  // 伪造熔断停用快照（签名与当前 ref 一致、闩未清）
  const signature = JSON.stringify([
    "bot-1", "r1", "例行任务", "写日报",
    { webhook: {} }, true, { maxConsecutiveFailures: 1 }, { interruptPolicy: "manualRetry" },
  ]);
  await writeJsonAtomic(stateFileOf(h), {
    botId: "bot-1", routineId: "r1", runId: "x", state: "disabled",
    startedAt: null, endedAt: "2026-11-11T09:00:00.000Z", writeOccurred: false,
    stopReason: "consecutive-failures>=1", consecutiveFailures: 1,
    lastSlotKey: null, scheduleSignature: signature, latchCleared: false,
  } as never);
  const ok = await h.scheduler.runNow("bot-1", "r1");
  assert.equal(ok, false);
  assert.equal(h.executeCalls.length, 0);
  await h.scheduler.stop();
});
