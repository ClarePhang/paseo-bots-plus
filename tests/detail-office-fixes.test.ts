import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { auditLineMatchesBot, botCircuitIssues } from "../client/doctor-model.ts";
import { retryFailureReasonKey, runStopReasonKey, shouldContinueRunWatch } from "../client/office-model.ts";

const zh = JSON.parse(readFileSync(new URL("../shared/i18n/zh-CN.json", import.meta.url), "utf8")) as Record<string, string>;
const en = JSON.parse(readFileSync(new URL("../shared/i18n/en.json", import.meta.url), "utf8")) as Record<string, string>;

test("M15 botCircuitIssues 按 `${botId}/` 前缀匹配熔断/失败态，不误串 bot-1 与 bot-10", () => {
  const states: Record<string, string> = {
    "bot-1/r-open": "circuit-open",
    "bot-1/r-done": "done",
    "bot-1/r-run": "running",
    "bot-1/r-fail": "failed",
    "bot-10/r-other": "circuit-open",
    "bot-1extra/r-bad": "circuit-open",
  };
  const issues = botCircuitIssues(states, "bot-1");
  assert.deepEqual(issues.map((i) => i.routineId).sort(), ["r-fail", "r-open"]);
  assert.equal(issues.find((i) => i.routineId === "r-open")?.state, "circuit-open");
  assert.deepEqual(botCircuitIssues(states, "bot-10").map((i) => i.routineId), ["r-other"]);
  assert.deepEqual(botCircuitIssues(undefined, "bot-1"), []);
  assert.deepEqual(botCircuitIssues(states, ""), []);
});

test("M15 auditLineMatchesBot 解析 JSON 精确比 botId，不做子串匹配", () => {
  const row1 = JSON.stringify({ ts: "2027-01-02T00:00:00Z", action: "bots.update", payload: { botId: "bot-1" } });
  const row10 = JSON.stringify({ ts: "2027-01-02T00:00:00Z", action: "bots.update", payload: { botId: "bot-10" } });
  const topLevel = JSON.stringify({ botId: "bot-1", action: "x" });
  assert.equal(auditLineMatchesBot(row1, "bot-1"), true);
  assert.equal(auditLineMatchesBot(row10, "bot-1"), false);
  assert.equal(auditLineMatchesBot(row1, "bot-10"), false);
  assert.equal(auditLineMatchesBot(topLevel, "bot-1"), true);
  assert.equal(auditLineMatchesBot("plain log line mentioning bot-1", "bot-1"), false);
  assert.equal(auditLineMatchesBot(JSON.stringify({ payload: { other: "bot-1" } }), "bot-1"), false);
  assert.equal(auditLineMatchesBot(row1, ""), false);
});

test("M16 shouldContinueRunWatch 轮询直到新 run 终态或超时，期间保持禁用重试", () => {
  const base = { previousRunId: "old-run", startedAtMs: 1_000 };
  // 仍停在旧 interrupted 快照 → 继续等
  assert.equal(shouldContinueRunWatch({ ...base, latest: { runId: "old-run", state: "interrupted" }, nowMs: 3_000 }), true);
  // 新 runId 仍 queued/running → 继续轮询
  assert.equal(shouldContinueRunWatch({ ...base, latest: { runId: "new-run", state: "queued" }, nowMs: 3_000 }), true);
  assert.equal(shouldContinueRunWatch({ ...base, latest: { runId: "new-run", state: "running" }, nowMs: 20_000 }), true);
  // 新 runId 到终态 → 结束观察
  assert.equal(shouldContinueRunWatch({ ...base, latest: { runId: "new-run", state: "done" }, nowMs: 20_000 }), false);
  assert.equal(shouldContinueRunWatch({ ...base, latest: { runId: "new-run", state: "failed" }, nowMs: 20_000 }), false);
  // 超时兜底结束
  assert.equal(shouldContinueRunWatch({ ...base, latest: { runId: "new-run", state: "running" }, nowMs: 31_000 }), false);
  assert.equal(shouldContinueRunWatch({ ...base, latest: null, nowMs: 3_000 }), true);
});

test("M16 重试/停因 reason 映射到双语字典存在的键", () => {
  for (const reason of ["not-interrupted", "agent-busy", "no-routine", null]) {
    const key = retryFailureReasonKey(reason);
    assert.ok(zh[key], `zh 缺键 ${key}`);
    assert.ok(en[key], `en 缺键 ${key}`);
  }
  assert.equal(retryFailureReasonKey("agent-busy"), "runs.trigger.busy");
  assert.equal(retryFailureReasonKey("no-routine"), "runs.trigger.notFound");
  assert.equal(runStopReasonKey("previous-run-running"), "runs.trigger.busy");
  assert.equal(runStopReasonKey("agent-busy"), "runs.trigger.busy");
  assert.equal(runStopReasonKey("custom-unknown"), null);
});

test("L4 F21 文案与 webhook 轮换键双语齐全且说明两级语义", () => {
  for (const key of [
    "bots.webhook.rotate.action",
    "bots.webhook.rotate.copied",
    "bots.webhook.rotate.copy",
    "bots.webhook.rotate.hookId",
    "bots.webhook.rotate.onceHint",
    "bots.webhook.rotate.resultTitle",
  ]) {
    assert.ok(zh[key], `zh 缺 ${key}`);
    assert.ok(en[key], `en 缺 ${key}`);
  }
  assert.ok(zh["flags.hint.F21"].includes("403") && zh["flags.hint.F21"].includes("总开关"));
  assert.ok(en["flags.hint.F21"].includes("403") && en["flags.hint.F21"].includes("master"));
  assert.ok(zh["flags.confirm.note.F21"].includes("403"));
  assert.ok(en["flags.confirm.note.F21"].includes("403"));
});
