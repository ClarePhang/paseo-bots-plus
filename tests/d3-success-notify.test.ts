import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { routineSchema } from "../shared/bot-schema.ts";
import { Scheduler, type RoutineRef, type SchedulerDeps } from "../server/scheduler.ts";
import {
  buildRoutineSuccessNotification,
  formatRoutineSuccessNotification,
  ROUTINE_SUCCESS_BODY_MAX,
  ROUTINE_SUCCESS_FALLBACK_BODY,
  ROUTINE_SUCCESS_TITLE_MAX,
} from "../server/routine-notify.ts";
import { blankRoutineDraft, toRoutineDraft } from "../client/editors/form-logic.ts";

const AT = new Date(2026, 10, 11, 9, 0, 0);

test("routineSchema：notifyOnSuccess 默认 false，显式 true 保留（旧数据兼容）", () => {
  const base = { id: "rt1", name: "r", prompt: "p", schedule: { daily: { time: "09:00", weekdays: [1] } } };
  const legacy = routineSchema.parse(base);
  assert.equal(legacy.notifyOnSuccess, false);
  const opted = routineSchema.parse({ ...base, notifyOnSuccess: true });
  assert.equal(opted.notifyOnSuccess, true);
});

test("RoutineDraft：空白草稿默认关闭，编辑投影保留 true", () => {
  assert.equal(blankRoutineDraft().notifyOnSuccess, false);
  const routine = routineSchema.parse({
    id: "rt2",
    name: "日报",
    prompt: "写日报",
    notifyOnSuccess: true,
    schedule: { daily: { time: "09:00", weekdays: [1] } },
  });
  assert.equal(toRoutineDraft(routine).notifyOnSuccess, true);
});

test("formatRoutineSuccessNotification：折叠空白、截断超长、空摘要使用兜底文案", () => {
  const normal = formatRoutineSuccessNotification({ botName: "  Bot  名 ", routineName: "日报\n任务", summary: " 今日\n 完成 3 项 " });
  assert.equal(normal.title, "例行完成 · Bot 名 / 日报 任务");
  assert.equal(normal.body, "今日 完成 3 项");
  const empty = formatRoutineSuccessNotification({ botName: "B", routineName: "R", summary: "   \n " });
  assert.equal(empty.body, ROUTINE_SUCCESS_FALLBACK_BODY);
  const nullSummary = formatRoutineSuccessNotification({ botName: "B", routineName: "R", summary: null });
  assert.equal(nullSummary.body, ROUTINE_SUCCESS_FALLBACK_BODY);
  const long = formatRoutineSuccessNotification({ botName: "B".repeat(300), routineName: "R", summary: "x".repeat(500) });
  assert.equal(long.title.length, ROUTINE_SUCCESS_TITLE_MAX);
  assert.equal(long.body.length, ROUTINE_SUCCESS_BODY_MAX);
});

test("buildRoutineSuccessNotification：key 按 runId 唯一去重，open 指向 bot 例行分区", () => {
  const a = buildRoutineSuccessNotification({ botId: "b1", routineId: "r1", runId: "run-1", botName: "Bot", routineName: "日报", summary: "ok" });
  const b = buildRoutineSuccessNotification({ botId: "b1", routineId: "r1", runId: "run-2", botName: "Bot", routineName: "日报", summary: "ok" });
  assert.notEqual(a.key, b.key);
  assert.equal(a.key, "bots-plus:routine-success:b1:r1:run-1");
  assert.deepEqual(a.open, { type: "screen", screenId: "bot-detail", params: { botId: "b1", section: "routines" } });
});

async function makeScheduler(opts: {
  notifyOnSuccess?: boolean;
  notifyImpl?: SchedulerDeps["notifyRoutineSuccess"];
}): Promise<{
  scheduler: Scheduler;
  successCalls: { botId: string; routineId: string; runId: string; summary: string | null }[];
  root: string;
}> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bp-d3-"));
  const successCalls: { botId: string; routineId: string; runId: string; summary: string | null }[] = [];
  const ref: RoutineRef = {
    botId: "bot-1",
    botName: "Bot 一",
    routine: {
      id: "r1",
      name: "日报",
      prompt: "写日报",
      schedule: { daily: { time: "09:00", weekdays: [0, 1, 2, 3, 4, 5, 6] } },
      enabled: true,
      notifyOnSuccess: opts.notifyOnSuccess,
      circuitBreaker: { maxConsecutiveFailures: 10 },
      lease: { interruptPolicy: "manualRetry" },
    },
  };
  const scheduler = new Scheduler({
    runsDir: path.join(root, "runs"),
    auditDir: path.join(root, "audit"),
    usageDir: path.join(root, "usage"),
    journalDir: path.join(root, "journal"),
    proposals: { createProposal: async () => ({ cardId: "c1", createdAt: AT.toISOString() }) },
    enabledRoutines: async () => [ref],
    execute: async () => ({ writeOccurred: false }),
    isRunning: async () => false,
    notifyRoutineSuccess:
      opts.notifyImpl ??
      (async (input) => {
        successCalls.push(input);
      }),
    now: () => AT,
  });
  return { scheduler, successCalls, root };
}

test("Scheduler：notifyOnSuccess=false 时成功终态不发送通知", async () => {
  const h = await makeScheduler({ notifyOnSuccess: false });
  assert.equal((await h.scheduler.tick()).triggered, 1);
  assert.equal(await h.scheduler.reportTurnOutcome("bot-1", null, { kind: "completed" }, "摘要"), true);
  assert.equal(h.successCalls.length, 0);
});

test("Scheduler：notifyOnSuccess=true 时成功终态发送一次通知（含 runId 与脱敏后摘要），重复 turn.after 不重发", async () => {
  const h = await makeScheduler({ notifyOnSuccess: true });
  assert.equal((await h.scheduler.tick()).triggered, 1);
  assert.equal(await h.scheduler.reportTurnOutcome("bot-1", null, { kind: "completed" }, "今日完成 3 项"), true);
  assert.equal(h.successCalls.length, 1);
  assert.equal(h.successCalls[0]!.botId, "bot-1");
  assert.equal(h.successCalls[0]!.routineId, "r1");
  assert.ok(h.successCalls[0]!.runId.length > 0);
  assert.equal(h.successCalls[0]!.summary, "今日完成 3 项");
  // 重复/晚到 turn.after 被 pending 清理拒绝
  assert.equal(await h.scheduler.reportTurnOutcome("bot-1", null, { kind: "completed" }, "重复"), false);
  assert.equal(h.successCalls.length, 1);
});

test("Scheduler：失败/取消终态不触发成功通知；通知实现抛错不影响 run 终态 done 落盘", async () => {
  const failed = await makeScheduler({ notifyOnSuccess: true });
  assert.equal((await failed.scheduler.tick()).triggered, 1);
  assert.equal(await failed.scheduler.reportTurnOutcome("bot-1", null, { kind: "failed", error: { message: "boom" } }), true);
  assert.equal(failed.successCalls.length, 0);

  const rejecting = await makeScheduler({
    notifyOnSuccess: true,
    notifyImpl: async () => {
      throw new Error("host notifications unavailable");
    },
  });
  assert.equal((await rejecting.scheduler.tick()).triggered, 1);
  assert.equal(await rejecting.scheduler.reportTurnOutcome("bot-1", null, { kind: "completed" }, "ok"), true);
  const state = JSON.parse(await fs.readFile(path.join(rejecting.root, "runs", "bot-1", "r1", "state.json"), "utf8")) as { state: string };
  assert.equal(state.state, "done");
});
