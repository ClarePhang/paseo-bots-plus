/** 2027-01-02 全量审查修复回归：H3 触发互斥、M5 F06/F07 off、M6 turn 归属、M7 runNow/prepareError 结果真实性、L2 turnStarts 有界。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as setImmediateP } from "node:timers/promises";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Scheduler, type RoutineRef, type SchedulerDeps } from "../server/scheduler.ts";
import { readJson, writeJsonAtomic } from "../server/storage.ts";

const AT = new Date(2026, 10, 11, 9, 0, 0);

function baseRef(over: Partial<RoutineRef> = {}, rt: Record<string, unknown> = {}): RoutineRef {
  return {
    botId: "bot-1",
    botName: "Bot",
    agentId: "chat-r",
    routine: {
      id: "r1",
      name: "r1",
      prompt: "do work",
      schedule: { daily: { time: "09:00", weekdays: [0, 1, 2, 3, 4, 5, 6] } },
      enabled: true,
      circuitBreaker: { maxConsecutiveFailures: 10 },
      lease: { interruptPolicy: "manualRetry" },
      ...rt,
    },
    ...over,
  };
}

async function harness(opts: {
  refs?: RoutineRef[];
  beforeRun?: SchedulerDeps["beforeRun"];
  findRoutine?: boolean;
} = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bp-rfx-sched-"));
  let refs = opts.refs ?? [baseRef()];
  const executeCalls: Array<{ prompt: string; agentId?: string }> = [];
  const usage: Array<{ flag: string; botId: string; event: string; outcome?: string; value?: unknown }> = [];
  const proposals: string[] = [];
  let execute: SchedulerDeps["execute"] = async () => ({ writeOccurred: false });
  let isRunning: SchedulerDeps["isRunning"] = async () => false;
  const beforeRun = opts.beforeRun;
  const scheduler = new Scheduler({
    runsDir: path.join(root, "runs"),
    auditDir: path.join(root, "audit"),
    usageDir: path.join(root, "usage"),
    journalDir: path.join(root, "journal"),
    proposals: {
      createProposal: async (input) => {
        proposals.push(input.kind);
        return { cardId: `card-${proposals.length}`, createdAt: AT.toISOString() };
      },
    },
    enabledRoutines: async () => refs,
    findRoutine: opts.findRoutine === false ? undefined : async (botId, routineId) => refs.find((r) => r.botId === botId && r.routine.id === routineId) ?? null,
    beforeRun: (r) => (beforeRun ? beforeRun(r) : Promise.resolve(r)),
    execute: (botId, routineId, prompt, agentId) => {
      executeCalls.push({ prompt, agentId });
      return execute(botId, routineId, prompt, agentId);
    },
    isRunning: (botId, routineId) => isRunning(botId, routineId),
    usageCollector: (e) => usage.push(e),
    now: () => AT,
  });
  return {
    scheduler,
    root,
    executeCalls,
    usage,
    proposals,
    setRefs: (r: RoutineRef[]) => { refs = r; },
    setExecute: (fn: SchedulerDeps["execute"]) => { execute = fn; },
    setIsRunning: (fn: SchedulerDeps["isRunning"]) => { isRunning = fn; },
    state: (botId = "bot-1", routineId = "r1") => readJson<Record<string, unknown> & { state: string; runId: string; consecutiveFailures: number }>(path.join(root, "runs", botId, routineId, "state.json")),
  };
}

function turnStartsOf(s: Scheduler): Map<string, unknown> {
  // 测试内观测私有有界 Map 尺寸（TS private 仅编译期）
  const internal: { turnStarts: Map<string, unknown> } = s as unknown as { turnStarts: Map<string, unknown> };
  return internal.turnStarts;
}

async function seedInterrupted(root: string, runId = "run-interrupted"): Promise<void> {
  await writeJsonAtomic(path.join(root, "runs", "bot-1", "r1", "state.json"), {
    botId: "bot-1",
    routineId: "r1",
    runId,
    state: "interrupted",
    startedAt: AT.toISOString(),
    endedAt: AT.toISOString(),
    writeOccurred: false,
    stopReason: "lease-expired",
    consecutiveFailures: 0,
    lastSlotKey: null,
  });
}

test("H3 runNow+tick 同一 routine 慢 beforeRun 重叠：互斥覆盖到单飞登记，只跑一次且输家不污染赢家快照", async () => {
  const schedule = { webhook: {}, daily: { time: "09:00", weekdays: [0, 1, 2, 3, 4, 5, 6] } };
  let beforeCalls = 0;
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const h = await harness({
    refs: [baseRef({}, { schedule, deliveryMode: "fresh" })],
    beforeRun: async (r) => {
      beforeCalls++;
      const id = `fresh-${beforeCalls}`;
      if (beforeCalls === 1) {
        entered.resolve();
        await gate.promise;
      }
      return { ...r, agentId: id };
    },
  });
  const pRunNow = h.scheduler.runNow("bot-1", "r1");
  await entered.promise;
  const pTick = h.scheduler.tick();
  for (let i = 0; i < 20; i++) await setImmediateP();
  assert.equal(beforeCalls, 1, "锁内慢 beforeRun 期间第二个触发源不得并发进入 beforeRun");
  gate.resolve();
  const [rNow, rTick] = await Promise.all([pRunNow, pTick]);
  assert.deepEqual(rNow, { ok: true, triggered: true });
  assert.equal(rTick.triggered, 0, "输家 tick 不触发第二跑");
  assert.equal(rTick.skipped, 1, "输家 tick 记干净 skipped");
  assert.equal(beforeCalls, 1);
  assert.equal(h.executeCalls.length, 1);
  assert.equal(h.executeCalls[0]!.agentId, "fresh-1");
  const st = await h.state();
  assert.equal(st?.state, "running");
  assert.equal(st?.chatId, "fresh-1", "赢家 running 快照未被输家 skipped 覆盖");
  // 赢家 turn 收尾仍可正常 finalize（输家未破坏 pending/runId）
  assert.equal(await h.scheduler.reportTurnOutcome("fresh-1", null, { kind: "completed" }), true);
  assert.equal((await h.state())?.state, "done");
  await h.scheduler.stop();
});

test("H3 tick 先持锁、webhook runNow 后至：输家 runNow 得 agent-busy 且赢家状态不动", async () => {
  const schedule = { webhook: {}, daily: { time: "09:00", weekdays: [0, 1, 2, 3, 4, 5, 6] } };
  let beforeCalls = 0;
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const h = await harness({
    refs: [baseRef({}, { schedule })],
    beforeRun: async (r) => {
      beforeCalls++;
      if (beforeCalls === 1) {
        entered.resolve();
        await gate.promise;
      }
      return r;
    },
  });
  const pTick = h.scheduler.tick();
  await entered.promise;
  const pRunNow = h.scheduler.runNow("bot-1", "r1");
  for (let i = 0; i < 20; i++) await setImmediateP();
  assert.equal(beforeCalls, 1);
  gate.resolve();
  const [rTick, rNow] = await Promise.all([pTick, pRunNow]);
  assert.equal(rTick.triggered, 1);
  assert.deepEqual(rNow, { ok: true, triggered: false, reason: "agent-busy" });
  assert.equal(beforeCalls, 1);
  assert.equal(h.executeCalls.length, 1);
  const st = await h.state();
  assert.equal(st?.state, "running");
  assert.equal(await h.scheduler.reportTurnOutcome("chat-r", null, { kind: "completed" }), true, "赢家 pending 仍可 finalize");
  await h.scheduler.stop();
});

test("H3 webhook+manual 重叠（fresh）：只创建一个新会话并投递一次，输家 manual agent-busy", async () => {
  let beforeCalls = 0;
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const h = await harness({
    refs: [baseRef({}, { schedule: { webhook: {} }, deliveryMode: "fresh" })],
    beforeRun: async (r) => {
      beforeCalls++;
      const id = `fresh-${beforeCalls}`;
      if (beforeCalls === 1) {
        entered.resolve();
        await gate.promise;
      }
      return { ...r, agentId: id };
    },
  });
  const p1 = h.scheduler.runNow("bot-1", "r1");
  await entered.promise;
  const p2 = h.scheduler.triggerManual("bot-1", "r1");
  gate.resolve();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.deepEqual(r1, { ok: true, triggered: true });
  assert.deepEqual(r2, { ok: false, triggered: false, reason: "agent-busy" });
  assert.equal(beforeCalls, 1, "fresh 模式重叠触发绝不泄漏多余新会话");
  assert.equal(h.executeCalls.length, 1);
  const st = await h.state();
  assert.equal(st?.state, "running");
  assert.equal(st?.chatId, "fresh-1");
  await h.scheduler.stop();
});

test("H3 retry+manual 重叠：interrupted 快照下只重放/运行一次，输家干净拒绝", async () => {
  for (const order of ["retry-first", "manual-first"] as const) {
    let beforeCalls = 0;
    const entered = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const h = await harness({
      beforeRun: async (r) => {
        beforeCalls++;
        if (beforeCalls === 1) {
          entered.resolve();
          await gate.promise;
        }
        return r;
      },
    });
    await seedInterrupted(h.root);
    const p1 = order === "retry-first" ? h.scheduler.retryInterrupted("bot-1", "r1") : h.scheduler.triggerManual("bot-1", "r1");
    await entered.promise;
    const p2 = order === "retry-first" ? h.scheduler.triggerManual("bot-1", "r1") : h.scheduler.retryInterrupted("bot-1", "r1");
    gate.resolve();
    const [r1, r2] = await Promise.all([p1, p2]);
    if (order === "retry-first") {
      assert.deepEqual(r1, { ok: true, reason: null });
      assert.deepEqual(r2, { ok: false, triggered: false, reason: "agent-busy" });
    } else {
      assert.deepEqual(r1, { ok: true, triggered: true, reason: null });
      assert.deepEqual(r2, { ok: false, reason: "not-interrupted" });
    }
    assert.equal(beforeCalls, 1, `${order}: 重叠下 beforeRun 只跑一次`);
    assert.equal(h.executeCalls.length, 1);
    assert.equal((await h.state())?.state, "running");
    await h.scheduler.stop();
  }
});

test("M5 F06 off：tick 不做 previous-run-running 策略跳过/不计 F06 skip 指标，但进程内单飞并发守卫仍防双投", async () => {
  const def = await harness();
  await def.scheduler.triggerManual("bot-1", "r1");
  const t1 = await def.scheduler.tick();
  assert.equal(t1.skipped, 1);
  assert.ok(def.usage.some((u) => u.flag === "F06" && u.value === "previous-run-running"));
  assert.equal(def.executeCalls.length, 1);
  await def.scheduler.stop();

  const off = await harness({ refs: [baseRef({ f06On: false })] });
  await off.scheduler.triggerManual("bot-1", "r1");
  const t2 = await off.scheduler.tick();
  assert.equal(off.usage.some((u) => u.flag === "F06" && u.value === "previous-run-running"), false, "F06 off 不报 previous-run-running 跳过");
  assert.equal(off.executeCalls.length, 1, "并发守卫仍拦截同 agent 在途 run 的二次投递");
  assert.ok(t2.skipped >= 1, "并发守卫记 agent-busy skipped");
  const st = await off.state();
  assert.equal(st?.state, "running", "并发守卫不覆盖赢家 running 快照");
  await off.scheduler.stop();
});

test("M5 F07 off：send 失败与 turn 失败连败达到 max 均不熔断（不建 routine-disabled 卡、可继续触发）且记 F07 遥测", async () => {
  const send = await harness({ refs: [baseRef({ f07On: false, f18: false }, { schedule: { webhook: {} }, circuitBreaker: { maxConsecutiveFailures: 2 } })] });
  send.setExecute(async () => { throw new Error("boom"); });
  assert.deepEqual(await send.scheduler.runNow("bot-1", "r1"), { ok: false, triggered: false, reason: "delivery-failed" });
  assert.deepEqual(await send.scheduler.runNow("bot-1", "r1"), { ok: false, triggered: false, reason: "delivery-failed" });
  let st = await send.state();
  assert.equal(st?.state, "failed", "F07 off 达 max 也不置 disabled/circuit-open");
  assert.equal(st?.consecutiveFailures, 2);
  assert.equal(send.proposals.length, 0, "F07 off 不发 routine-disabled 提案卡");
  assert.ok(send.usage.some((u) => {
    const v: unknown = u.value;
    return u.flag === "F07" && typeof v === "object" && v !== null && "circuitOpenSuppressed" in v && v.circuitOpenSuppressed === true;
  }));
  await send.scheduler.runNow("bot-1", "r1");
  st = await send.state();
  assert.equal(st?.consecutiveFailures, 3, "F07 off 未熔断仍可继续触发并累加连败计数");
  await send.scheduler.stop();

  // turn 失败路径（webhook 调度避免同日槽位已消费导致第二次不投递）
  const turn = await harness({ refs: [baseRef({ f07On: false, f18: false }, { schedule: { webhook: {} }, circuitBreaker: { maxConsecutiveFailures: 2 } })] });
  for (let i = 0; i < 2; i++) {
    await turn.scheduler.runNow("bot-1", "r1");
    await turn.scheduler.reportTurnOutcome("chat-r", null, { kind: "failed", error: { message: "turn boom" } });
  }
  const st2 = await turn.state();
  assert.equal(st2?.state, "failed");
  assert.equal(st2?.consecutiveFailures, 2);
  assert.equal(turn.proposals.filter((k) => k === "routine-disabled").length, 0, "F07 off 不发 routine-disabled 卡（F18 fix-script 独立）");
  await turn.scheduler.stop();

  // F07 默认开启对照：第二次 turn 失败熔断停用
  const on = await harness({ refs: [baseRef({ f18: false }, { schedule: { webhook: {} }, circuitBreaker: { maxConsecutiveFailures: 2 } })] });
  for (let i = 0; i < 2; i++) {
    await on.scheduler.runNow("bot-1", "r1");
    await on.scheduler.reportTurnOutcome("chat-r", null, { kind: "failed", error: { message: "turn boom" } });
  }
  assert.equal((await on.state())?.state, "disabled");
  assert.deepEqual(on.proposals, ["routine-disabled"]);
  await on.scheduler.stop();
});

test("M7 runNow 同步投递失败回报 ok:false 且不遗留单飞占位；prepareError 单次失败 cf 只 +1 不盲重试", async () => {
  const h = await harness({ refs: [baseRef({}, { schedule: { webhook: {} }, deliveryMode: "fresh" })] });
  h.setExecute(async () => { throw new Error("delivery refused"); });
  const bad = await h.scheduler.runNow("bot-1", "r1");
  assert.equal(bad.ok, false, "投递落盘 failed 不得回报 ok:true");
  assert.equal(bad.triggered, false);
  assert.equal(bad.reason, "delivery-failed");
  assert.equal((await h.state())?.state, "failed");
  h.setExecute(async () => ({ writeOccurred: false }));
  assert.deepEqual(await h.scheduler.runNow("bot-1", "r1"), { ok: true, triggered: true });
  await h.scheduler.stop();

  let beforeCalls = 0;
  const prep = await harness({
    refs: [baseRef({}, { deliveryMode: "fresh" })],
    beforeRun: async () => { beforeCalls++; throw new Error("fresh prepare exploded"); },
  });
  prep.setExecute(async () => { throw new Error("must not execute"); });
  const report = await prep.scheduler.tick();
  assert.equal(report.failed, 1, "一次准备失败只记一次 failed（不自动重试再 +1）");
  assert.equal(beforeCalls, 1, "prepareError 不在 dispatchLoop 内重跑");
  assert.equal(prep.executeCalls.length, 0);
  const st = await prep.state();
  assert.equal(st?.state, "failed");
  assert.equal(st?.consecutiveFailures, 1, "prepareError 单次失败 cf 最多 +1（不被 F18 自动重试叠加到 2）");
  await prep.scheduler.stop();
});

test("M6+L2：queue 投递下旧 preTurnId 结束只解绑不终结 run，新 turn 完成后 turnStarts 清理且有界 ≤2000", async () => {
  const h = await harness({ refs: [baseRef({ agentId: "chat-r" })] });
  h.scheduler.noteTurnStart("chat-r", "T-old");
  assert.deepEqual(await h.scheduler.triggerManual("bot-1", "r1"), { ok: true, triggered: true, reason: null });
  assert.equal(h.scheduler.isRoutineTurnPending("chat-r", "T-old"), false);
  assert.equal(await h.scheduler.reportTurnOutcome("chat-r", "T-old", { kind: "completed" }), false, "旧 turn 结束只解绑 preTurnId");
  assert.equal((await h.state())?.state, "running");
  assert.equal(turnStartsOf(h.scheduler).size, 0, "turn.after 后旧 turn 从 turnStarts 清除");

  h.scheduler.noteTurnStart("chat-r", "T-run");
  assert.equal(await h.scheduler.reportTurnOutcome("chat-r", "T-other", { kind: "completed" }), false, "非本 run turn 不冒领");
  assert.equal(await h.scheduler.reportTurnOutcome("chat-r", "T-run", { kind: "completed" }), true);
  assert.equal((await h.state())?.state, "done");
  assert.equal(turnStartsOf(h.scheduler).size, 0);
  await h.scheduler.stop();

  const cap = await harness();
  for (let i = 0; i < 2300; i++) cap.scheduler.noteTurnStart(`agent-${i}`, `turn-${i}`);
  assert.ok(turnStartsOf(cap.scheduler).size <= 2000, "turnStarts 超上限按最旧淘汰 ≤2000");
  await cap.scheduler.stop();
});
