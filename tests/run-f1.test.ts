import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Scheduler, tailRuns, type RoutineRef, type SchedulerDeps } from "../server/scheduler.ts";
import { extractLastReplyText, foldRunSummary } from "../server/turn-text.ts";
import { botsSendRpc, runsTailRpc } from "../shared/contracts.ts";
import { runStateTone, summarizeBotRoutineIssues, formatRunTime } from "../client/run-history-model.ts";

test("extractLastReplyText：按 turnId 过滤取最后助手回复，无匹配回退最新段落", () => {
  const entries = [
    { turnId: "t1", item: { type: "user_message", text: "q1" } },
    { turnId: "t1", item: { type: "assistant_message", text: "old answer" } },
    { turnId: "t2", item: { type: "user_message", text: "q2" } },
    { turnId: "t2", item: { type: "assistant_message", text: "final reply" } },
    { turnId: "t2", item: { type: "assistant_message", text: "   " } },
  ];
  assert.equal(extractLastReplyText(entries, "t2"), "final reply");
  assert.equal(extractLastReplyText(entries, "t1"), "old answer");
  assert.equal(extractLastReplyText([], "t2"), null);
  assert.equal(extractLastReplyText([{ item: { type: "tool_call", name: "x" } }], null), null);
});

test("foldRunSummary：折叠空白、截断省略与空值归一", () => {
  assert.equal(foldRunSummary("  hello\n\n world\t!  "), "hello world !");
  assert.equal(foldRunSummary("   "), null);
  assert.equal(foldRunSummary(null), null);
  const s = foldRunSummary("a".repeat(100), 20)!;
  assert.equal(s.length, 20);
  assert.ok(s.endsWith("…"));
});

test("F1 契约兼容：bots.send text 可选支持纯初始化；runs.tail 旧记录缺省 summary/agentId 自动补 null", () => {
  assert.deepEqual(botsSendRpc.input.parse({ botId: "b1" }), { botId: "b1" });
  assert.deepEqual(botsSendRpc.input.parse({ botId: "b1", text: "hi" }), { botId: "b1", text: "hi" });
  assert.throws(() => botsSendRpc.input.parse({ botId: "b1", text: "" }));

  const legacyRun = {
    botId: "b1", routineId: "r1", state: "done", startedAt: null, endedAt: null,
    stopReason: null, bridgeStopReason: null, consecutiveFailures: 0, lastFailureSig: null,
    writeOccurred: false, runId: "run-1",
  };
  const parsed = runsTailRpc.output.parse({ runs: [legacyRun] });
  assert.equal(parsed.runs[0]!.summary, null);
  assert.equal(parsed.runs[0]!.agentId, null);
});

test("run-history-model：状态色映射与按 bot 聚合异常计数", () => {
  assert.equal(runStateTone("done"), "ok");
  assert.equal(runStateTone("failed"), "danger");
  assert.equal(runStateTone("circuit-open"), "danger");
  assert.equal(runStateTone("interrupted"), "warn");
  assert.equal(runStateTone("running"), "active");
  assert.equal(runStateTone("skipped"), "muted");
  const map = summarizeBotRoutineIssues([
    { botId: "b1", state: "done" },
    { botId: "b1", state: "failed" },
    { botId: "b1", state: "interrupted" },
    { botId: "b2", state: "running" },
  ]);
  assert.equal(map.get("b1"), 2);
  assert.equal(map.get("b2"), undefined);
  assert.equal(formatRunTime("not-a-date"), "");
  assert.match(formatRunTime("2026-12-30T09:05:00Z"), /\d{2}-\d{2} \d{2}:\d{2}/);
});

test("Scheduler F1 闭环：未初始化 ref 经 beforeRun 补 agentId 后再投递，turn 摘要落 JSONL 且 tailRuns 可读回", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bp-f1-sched-"));
  const runsDir = path.join(root, "runs");
  let now = new Date(2026, 11, 30, 9, 0, 0, 0);
  const executeArgs: (string | undefined)[] = [];
  const ref: RoutineRef = {
    botId: "b1", botName: "B1", agentId: null, paused: false,
    routine: {
      id: "r1", name: "daily", prompt: "report", enabled: true,
      schedule: { kind: "daily", time: "09:00" },
      circuitBreaker: { maxConsecutiveFailures: 3 },
      lease: { interruptPolicy: "manualRetry" },
    },
  };
  const deps: SchedulerDeps = {
    runsDir, auditDir: path.join(root, "audit"), usageDir: path.join(root, "usage"), journalDir: path.join(root, "journal"),
    proposals: { createProposal: async () => ({ cardId: "c1", createdAt: now.toISOString() }) },
    enabledRoutines: async () => [ref],
    beforeRun: async (inputRef) => ({ ...inputRef, agentId: "chat-new-1" }),
    execute: async (_botId, _routineId, _prompt, agentId) => { executeArgs.push(agentId); return { writeOccurred: false }; },
    isRunning: async () => false,
    now: () => now,
  };
  const scheduler = new Scheduler(deps);
  // 直接调用私有 runCycle（经 tick 需要命中槽位；直接调私有方法聚焦验证 beforeRun+dispatch+finalize 链路）
  const report = { queued: 0, dispatched: 0, skipped: 0, circuitOpened: 0, stale: 0 } as never;
  await (scheduler as unknown as { runCycle(r: RoutineRef, d: Date, k: string, p: null, rep: never): Promise<void> }).runCycle(ref, now, "slot-1", null, report);

  assert.deepEqual(executeArgs, ["chat-new-1"], "execute 收到 beforeRun 回填的真实聊天 id");
  assert.equal(scheduler.isRoutineTurnPending("chat-new-1", "turn-9"), true);
  assert.equal(scheduler.isRoutineTurnPending("chat-other", "turn-9"), false);

  now = new Date(2026, 11, 30, 9, 1, 0, 0);
  const ok = await scheduler.reportTurnOutcome("chat-new-1", "turn-9", { kind: "completed" }, "今日摘要：一切正常");
  assert.equal(ok, true, "run 以回填的 agentId 完成 finalize");
  const history = await tailRuns(runsDir, "b1", "r1", 5);
  assert.equal(history.length, 1);
  assert.equal(history[0]!.state, "done");
  assert.equal(history[0]!.summary, "今日摘要：一切正常", "摘要写入 run JSONL 历史");
});
