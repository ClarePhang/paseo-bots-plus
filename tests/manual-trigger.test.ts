import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Scheduler, type RoutineRef, type SchedulerDeps } from "../server/scheduler.ts";
import { routinesTriggerRpc } from "../shared/contracts.ts";

async function makeSched(opts: {
  schedule?: unknown;
  routineEnabled?: boolean;
  f05On?: boolean;
  isRunningImpl?: (botId: string, routineId: string) => Promise<boolean>;
  includeViaFindOnly?: boolean;
} = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bp-manual-"));
  const executed: Array<{ prompt: string; agentId?: string }> = [];
  const baseRoutine = {
    id: "r1",
    name: "早报",
    prompt: "汇总今日安排",
    schedule: opts.schedule ?? { daily: { time: "09:00", weekdays: [0, 1, 2, 3, 4, 5, 6] } },
    enabled: opts.routineEnabled ?? true,
    circuitBreaker: { maxConsecutiveFailures: 3 },
    lease: { interruptPolicy: "manualRetry" as const },
  };
  const ref: RoutineRef = {
    botId: "bot-1",
    botName: "Bot",
    agentId: "chat-r1",
    paused: opts.f05On === false,
    routine: baseRoutine,
  };
  const deps: SchedulerDeps = {
    runsDir: path.join(root, "runs"),
    auditDir: path.join(root, "audit"),
    usageDir: path.join(root, "usage"),
    journalDir: path.join(root, "journal"),
    proposals: { createProposal: async () => ({ cardId: "c1", createdAt: new Date().toISOString() }) },
    // 默认 enabledRoutines 只给 rt.enabled=true 的（与生产一致）；findRoutine 额外给停用排程的
    enabledRoutines: async () => (ref.routine.enabled ? [ref] : []),
    findRoutine: async (botId, routineId) => (botId === ref.botId && routineId === ref.routine.id ? ref : null),
    execute: async (_botId, _rid, prompt, agentId) => {
      executed.push({ prompt, agentId });
      return { writeOccurred: false };
    },
    isRunning: opts.isRunningImpl ?? (async () => false),
    now: () => new Date(2026, 10, 11, 10, 0, 0), // 10:00，09:00 槽已到点
  };
  return { root, ref, deps, executed };
}

test("手动触发：时间型 daily 例行立即执行到指定例行聊天，且不消费当日 scheduled 槽位（next tick 仍可跑排程）", async () => {
  const h = await makeSched();
  const sched = new Scheduler(h.deps);
  const r = await sched.triggerManual("bot-1", "r1");
  assert.deepEqual(r, { ok: true, triggered: true, reason: null });
  assert.equal(h.executed.length, 1);
  assert.equal(h.executed[0]!.prompt, "汇总今日安排");
  assert.equal(h.executed[0]!.agentId, "chat-r1");
  // 手动 run 尚在 running：tick 单飞跳过（不并发投递）
  const during = await sched.tick();
  assert.equal(during.triggered, 0, "手动 run 未结束时 tick 不并发投递");
  assert.ok(during.skipped >= 1);
  // 手动 turn 完成后：lastSlotKey 未被改写，当日未消费的 scheduled 槽位仍可触发
  assert.equal(await sched.reportTurnOutcome("chat-r1", null, { kind: "completed" }, "done"), true);
  const tick = await sched.tick();
  assert.equal(tick.triggered, 1, "未跑过的当日 scheduled 槽位不被手动触发吞掉");
});

test("手动触发：当日 scheduled 槽已跑过时保留 lastSlotKey，下一轮 tick 不会重跑", async () => {
  const h = await makeSched();
  const sched = new Scheduler(h.deps);
  await sched.tick(); // 消费今日 09:00 槽
  const firstCount = h.executed.length;
  assert.ok(firstCount >= 1);
  // 模拟上一轮已完成（清 running）但保留 lastSlotKey
  await sched.reportTurnOutcome("chat-r1", null, { kind: "completed" }, "ok");
  const r = await sched.triggerManual("bot-1", "r1");
  assert.equal(r.triggered, true);
  assert.equal(await sched.reportTurnOutcome("chat-r1", null, { kind: "completed" }, "ok2"), true);
  const tickAfter = await sched.tick();
  assert.equal(tickAfter.triggered, 0, "手动试跑不得重开已消费的槽位");
});

test("手动触发：rt.enabled=false（停用自动排程）的例行也能试跑，但 tick 不自动触发", async () => {
  const h = await makeSched({ routineEnabled: false });
  const sched = new Scheduler(h.deps);
  assert.equal((await sched.tick()).triggered, 0, "停用自动排程不被 tick 触发");
  const r = await sched.triggerManual("bot-1", "r1");
  assert.equal(r.triggered, true);
  assert.equal(h.executed.length, 1);
});

test("手动触发：F05 关闭(paused)、运行中(agent-busy)、不存在(not-found)拒绝且 reason 明确", async () => {
  const f05 = new Scheduler((await makeSched({ f05On: false })).deps);
  assert.deepEqual(await f05.triggerManual("bot-1", "r1"), { ok: false, triggered: false, reason: "f05-off" });

  const busy = new Scheduler((await makeSched({ isRunningImpl: async () => true })).deps);
  const b = await busy.triggerManual("bot-1", "r1");
  assert.equal(b.reason, "agent-busy");
  assert.equal(b.triggered, false);

  const missing = new Scheduler((await makeSched()).deps);
  assert.equal((await missing.triggerManual("bot-1", "nope")).reason, "not-found");
});

test("契约：routines.trigger 输入 SAFE_ID 校验与输出结构", () => {
  assert.equal(routinesTriggerRpc.name, "routines.trigger");
  assert.deepEqual(routinesTriggerRpc.input.parse({ botId: "bot-1", routineId: "r1" }), { botId: "bot-1", routineId: "r1" });
  assert.throws(() => routinesTriggerRpc.input.parse({ botId: "../x", routineId: "r1" }));
});
