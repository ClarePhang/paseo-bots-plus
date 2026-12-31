import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { botSchema, routineSchema } from "../shared/bot-schema.ts";
import { Scheduler, tailRuns, type RoutineRef, type SchedulerDeps } from "../server/scheduler.ts";
import { createFreshRoutineChat, ROUTINE_ID_LABEL, BOT_LABEL, BOT_ROLE_LABEL } from "../server/executor.ts";
import type { PaseoApi } from "../server/paseo-types.ts";
import { blankRoutineDraft, toRoutineDraft } from "../client/editors/form-logic.ts";

const AT = new Date(2026, 10, 11, 9, 0, 0);

test("routineSchema：deliveryMode 默认 reuse，显式 fresh 保留（旧数据兼容）", () => {
  const base = { id: "rt1", name: "r", prompt: "p", schedule: { daily: { time: "09:00", weekdays: [1] } } };
  assert.equal(routineSchema.parse(base).deliveryMode, "reuse");
  assert.equal(routineSchema.parse({ ...base, deliveryMode: "fresh" }).deliveryMode, "fresh");
});

test("RoutineDraft：空白默认 reuse，编辑投影保留 fresh", () => {
  assert.equal(blankRoutineDraft().deliveryMode, "reuse");
  const routine = routineSchema.parse({
    id: "rt2",
    name: "日报",
    prompt: "写日报",
    deliveryMode: "fresh",
    schedule: { daily: { time: "09:00", weekdays: [1] } },
  });
  assert.equal(toRoutineDraft(routine).deliveryMode, "fresh");
});

test("createFreshRoutineChat：在 bot workspace 创建带归属 label 的独立例行会话，id mismatch 与缺 workspace 拒绝", async () => {
  const created: Array<{ workspaceId: string; input: Record<string, unknown> }> = [];
  const api = {
    workspaces: {
      ref: (workspaceId: string) => ({
        agents: {
          create: async (input: Record<string, unknown>) => {
            created.push({ workspaceId, input });
            return { id: String(input.agentId) };
          },
        },
      }),
    },
  } as unknown as PaseoApi;
  const bot = botSchema.parse({
    id: "bot-1",
    name: "MyBot",
    provider: "codex",
    model: "gpt-5",
    workspaceId: "ws-1",
    createdAt: AT.toISOString(),
    updatedAt: AT.toISOString(),
  });
  const out = await createFreshRoutineChat(api, bot, {
    routineId: "rt-1",
    routineName: "日报",
    agentId: "11111111-1111-4111-8111-111111111111",
    mcp: null,
    f10: true,
    f33: false,
    f25: false,
    f09: true,
  });
  assert.equal(out.agentId, "11111111-1111-4111-8111-111111111111");
  assert.equal(created.length, 1);
  assert.equal(created[0]!.workspaceId, "ws-1");
  assert.deepEqual(created[0]!.input.labels, {
    [BOT_LABEL]: "bot-1",
    [BOT_ROLE_LABEL]: "routine",
    [ROUTINE_ID_LABEL]: "rt-1",
  });
  assert.equal(created[0]!.input.idempotencyKey, "bots-plus-routine-fresh-11111111-1111-4111-8111-111111111111");
  assert.match(String(created[0]!.input.title), /MyBot · 例行 · 日报/);
  assert.equal((created[0]!.input.config as { provider: string }).provider, "codex/gpt-5");

  const mismatchApi = {
    workspaces: { ref: () => ({ agents: { create: async () => ({ id: "other" }) } }) },
  } as unknown as PaseoApi;
  await assert.rejects(
    createFreshRoutineChat(mismatchApi, bot, { routineId: "rt-1", routineName: "日报", agentId: "a-1", mcp: null, f10: true, f33: false, f25: false, f09: true }),
    /id mismatch/,
  );
  const noWorkspace = botSchema.parse({ id: "bot-2", name: "B2", provider: "codex", model: "m", createdAt: AT.toISOString(), updatedAt: AT.toISOString() });
  await assert.rejects(
    createFreshRoutineChat(api, noWorkspace, { routineId: "rt-1", routineName: "r", agentId: "a-1", mcp: null, f10: true, f33: false, f25: false, f09: true }),
    /workspace/,
  );
});

async function makeScheduler(opts: {
  deliveryMode?: "reuse" | "fresh";
  beforeRunImpl?: SchedulerDeps["beforeRun"];
  archiveImpl?: SchedulerDeps["archiveRunChat"];
  f18?: boolean;
  refsMode?: "default" | "empty";
} = {}): Promise<{
  scheduler: Scheduler;
  root: string;
  executeAgentIds: Array<string | undefined>;
  archiveCalls: Array<{ botId: string; routineId: string; runId: string; agentId: string }>;
}> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bp-d2-"));
  const executeAgentIds: Array<string | undefined> = [];
  const archiveCalls: Array<{ botId: string; routineId: string; runId: string; agentId: string }> = [];
  const ref: RoutineRef = {
    botId: "bot-1",
    botName: "Bot 一",
    agentId: "routine-chat",
    f18: opts.f18,
    routine: {
      id: "r1",
      name: "日报",
      prompt: "写日报",
      schedule: { daily: { time: "09:00", weekdays: [0, 1, 2, 3, 4, 5, 6] } },
      enabled: true,
      deliveryMode: opts.deliveryMode,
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
    enabledRoutines: async () => (opts.refsMode === "empty" ? [] : [ref]),
    beforeRun: opts.beforeRunImpl,
    execute: async (_botId, _routineId, _prompt, agentId) => {
      executeAgentIds.push(agentId);
      return { writeOccurred: false };
    },
    isRunning: async () => false,
    archiveRunChat:
      opts.archiveImpl ??
      (async (input) => {
        archiveCalls.push(input);
      }),
    now: () => AT,
  });
  return { scheduler, root, executeAgentIds, archiveCalls };
}

test("调度 fresh：beforeRun 产生新会话 → execute 投递到新会话 → 终态 done 后归档该会话一次并记 chatId", async () => {
  const h = await makeScheduler({
    deliveryMode: "fresh",
    beforeRunImpl: async (ref) => ({ ...ref, agentId: "fresh-1" }),
  });
  assert.equal((await h.scheduler.tick()).triggered, 1);
  assert.deepEqual(h.executeAgentIds, ["fresh-1"]);
  assert.equal(await h.scheduler.reportTurnOutcome("fresh-1", null, { kind: "completed" }, "摘要"), true);
  assert.equal(h.archiveCalls.length, 1);
  const call = h.archiveCalls[0]!;
  assert.equal(call.botId, "bot-1");
  assert.equal(call.routineId, "r1");
  assert.equal(call.agentId, "fresh-1");
  assert.ok(call.runId.length > 0);
  const state = JSON.parse(await fs.readFile(path.join(h.root, "runs", "bot-1", "r1", "state.json"), "utf8")) as { state: string; chatId?: string };
  assert.equal(state.state, "done");
  assert.equal(state.chatId, "fresh-1");
  const runs = await tailRuns(path.join(h.root, "runs"), "bot-1", "r1", 5);
  assert.equal(runs.at(-1)!.chatId, "fresh-1");
});

test("调度 fresh：canceled 与失败终态同样归档 fresh 会话；重复 turn.after 不重复归档", async () => {
  const h = await makeScheduler({
    deliveryMode: "fresh",
    beforeRunImpl: async (ref) => ({ ...ref, agentId: "fresh-2" }),
  });
  assert.equal((await h.scheduler.tick()).triggered, 1);
  assert.equal(await h.scheduler.reportTurnOutcome("fresh-2", null, { kind: "canceled", reason: "user" }), true);
  assert.equal(h.archiveCalls.length, 1, "取消终态归档一次");
  assert.equal(h.archiveCalls[0]!.agentId, "fresh-2");
  assert.equal(await h.scheduler.reportTurnOutcome("fresh-2", null, { kind: "completed" }, "late"), false);
  assert.equal(h.archiveCalls.length, 1);
});

test("调度 reuse 模式：不改变投递目标、不归档、chatId 为 null", async () => {
  const h = await makeScheduler({ deliveryMode: undefined });
  assert.equal((await h.scheduler.tick()).triggered, 1);
  assert.deepEqual(h.executeAgentIds, ["routine-chat"]);
  assert.equal(await h.scheduler.reportTurnOutcome("routine-chat", null, { kind: "completed" }, "ok"), true);
  assert.equal(h.archiveCalls.length, 0);
  const state = JSON.parse(await fs.readFile(path.join(h.root, "runs", "bot-1", "r1", "state.json"), "utf8")) as { state: string; chatId?: string | null };
  assert.equal(state.state, "done");
  assert.equal(state.chatId, null);
});

test("调度 fresh：beforeRun 创建新会话失败时不回落到共享例行聊天，记录 failed 且不调用 execute/归档", async () => {
  const h = await makeScheduler({
    deliveryMode: "fresh",
    f18: false,
    beforeRunImpl: async () => {
      throw new Error("fresh chat create failed");
    },
  });
  const report = await h.scheduler.tick();
  assert.equal(report.triggered, 1);
  assert.deepEqual(h.executeAgentIds, [], "失败时绝不向旧例行聊天投递");
  assert.equal(h.archiveCalls.length, 0);
  const state = JSON.parse(await fs.readFile(path.join(h.root, "runs", "bot-1", "r1", "state.json"), "utf8")) as { state: string; stopReason?: string; chatId?: string | null };
  assert.equal(state.state, "failed");
  assert.match(state.stopReason ?? "", /fresh chat create failed/);
  assert.equal(state.chatId, null);
});

test("调度 fresh：归档实现抛错不影响 run 终态落盘", async () => {
  const h = await makeScheduler({
    deliveryMode: "fresh",
    beforeRunImpl: async (ref) => ({ ...ref, agentId: "fresh-3" }),
    archiveImpl: async () => {
      throw new Error("archive failed");
    },
  });
  assert.equal((await h.scheduler.tick()).triggered, 1);
  assert.equal(await h.scheduler.reportTurnOutcome("fresh-3", null, { kind: "completed" }, "ok"), true);
  const state = JSON.parse(await fs.readFile(path.join(h.root, "runs", "bot-1", "r1", "state.json"), "utf8")) as { state: string };
  assert.equal(state.state, "done");
});

test("调度 fresh：插件 reload 后孤儿对账（lease-expired）按 state.chatId 归档遗留会话", async () => {
  const h = await makeScheduler({ refsMode: "empty" });
  const old = new Date(AT.getTime() - 40 * 60_000).toISOString();
  const dir = path.join(h.root, "runs", "bot-1", "r1");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(
    path.join(dir, "state.json"),
    JSON.stringify({
      botId: "bot-1",
      routineId: "r1",
      runId: "old-run",
      state: "running",
      startedAt: old,
      endedAt: null,
      writeOccurred: false,
      stopReason: null,
      consecutiveFailures: 0,
      chatId: "stale-fresh",
    }),
  );
  await h.scheduler.tick();
  assert.equal(h.archiveCalls.length, 1);
  assert.deepEqual(h.archiveCalls[0], { botId: "bot-1", routineId: "r1", runId: "old-run", agentId: "stale-fresh" });
});
