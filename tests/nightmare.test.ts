/** F34 nightmare：失败聚合 → 模型复盘 → 雷区记忆（端口注入，无网络）。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildNightmarePrompt, runNightmare } from "../server/nightmare.ts";
import type { RunRecord } from "../server/scheduler.ts";

function run(over: Partial<RunRecord>): RunRecord {
  return {
    botId: "bot-1",
    routineId: "r1",
    runId: `run-${Math.random().toString(36).slice(2, 8)}`,
    state: "failed",
    startedAt: null,
    endedAt: "2026-12-09T00:00:00.000Z",
    writeOccurred: false,
    stopReason: "turn-failed",
    consecutiveFailures: 2,
    ...over,
  };
}

function memoryPort() {
  const files = new Map<string, string>();
  return {
    files,
    writePitfall: async (id: string, text: string) => {
      files.set(id, text);
    },
    listPitfalls: async () => [...files.keys()],
  };
}

test("无失败 → no-failures（不调模型）", async () => {
  let called = 0;
  const result = await runNightmare({
    botId: "bot-1",
    runs: [run({ state: "done" })],
    memory: memoryPort(),
    model: { complete: async () => { called++; return ""; } },
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "no-failures");
  assert.equal(called, 0);
});

test("模型异常 → model-error；输出不合格 → bad-output（不落盘）", async () => {
  const mem = memoryPort();
  const err = await runNightmare({
    botId: "bot-1",
    runs: [run({})],
    memory: mem,
    model: { complete: async () => { throw new Error("boom"); } },
  });
  assert.equal(err.reason, "model-error");
  const bad = await runNightmare({
    botId: "bot-1",
    runs: [run({})],
    memory: mem,
    model: { complete: async () => "太短" },
  });
  assert.equal(bad.reason, "bad-output");
  assert.equal(mem.files.size, 0);
});

test("成功：落 pitfall-<日期>-<hash>.md，含复盘正文与依据行", async () => {
  const mem = memoryPort();
  const result = await runNightmare({
    botId: "bot-1",
    runs: [
      run({ runId: "run-a", state: "interrupted", stopReason: "lease-expired" }),
      run({ runId: "run-b", state: "failed", stopReason: "turn-failed", bridgeStopReason: "provider:timeout" }),
      run({ runId: "run-c", state: "done" }),
    ],
    memory: mem,
    model: {
      complete: async () =>
        "## 症状\n例行任务在 provider 超时后失败，连续两次熔断计数上升。\n\n## 根因假设\n网络抖动或 provider 限流（待验证）。\n\n## 规避动作\n调大超时阈值、在失败后先检查 observatory 停因再重试，并记录到雷区地图。",
    },
    now: () => new Date("2026-12-09T10:00:00.000Z"),
  });
  assert.equal(result.ok, true);
  assert.equal(result.failures, 2);
  assert.match(result.pitfallId ?? "", /^pitfall-20261209-[0-9a-f]{1,8}$/);
  const text = mem.files.get(result.pitfallId!);
  assert.ok(text?.includes("## 症状"));
  assert.ok(text?.includes("run-a"));
  assert.ok(text?.includes("provider:timeout"));
  assert.ok(!text?.includes("run-c"), "done run 不进依据");
});

test("提示词只含失败事实（不喂历史输出）", () => {
  const prompt = buildNightmarePrompt("bot-1", [run({ runId: "run-x" })]);
  assert.ok(prompt.includes("run-x"));
  assert.ok(prompt.includes("失败事实"));
});
