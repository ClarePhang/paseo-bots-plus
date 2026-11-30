import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { currentWeek, readWeek, verdict, weeklyStats } from "../server/usage.ts";
import type { FlagWeeklyStats, UsageEvent } from "../server/usage.ts";

function ev(p: Partial<UsageEvent> & Pick<UsageEvent, "flag" | "event" | "ts">): UsageEvent {
  return { botId: "bot-x", outcome: null, latencyMs: null, value: null, ...p };
}

const iso = (baseIso: string, addMs: number) => new Date(Date.parse(baseIso) + addMs).toISOString();
const H = 3600_000;
const D = 24 * H;

test("readWeek：坏行跳过，好行解析且字段归一", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "usage-readweek-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "2026-W47.jsonl");
  const content = [
    JSON.stringify(ev({ flag: "F15", botId: "bot-1", event: "enabled", ts: "2026-11-16T08:00:00Z" })),
    "not-json-at-all",
    "[1,2,3]",
    JSON.stringify(ev({ flag: "F15", botId: "bot-1", event: "bogus" as never, ts: "2026-11-16T09:00:00Z" })),
    JSON.stringify({ flag: 123 as never, botId: "bot-1", event: "enabled", outcome: null, latencyMs: null, value: null, ts: "2026-11-16T10:00:00Z" }),
    JSON.stringify(ev({ flag: "F15", botId: "bot-1", event: "enabled", ts: "not-a-date" })),
    JSON.stringify(ev({ flag: "F15", botId: "bot-1", event: "triggered", outcome: "weird" as never, latencyMs: "fast" as never, ts: "2026-11-16T11:00:00Z" })),
    JSON.stringify(ev({ flag: "F15", botId: "bot-1", event: "triggered", outcome: "fail", latencyMs: 42, value: { k: 1 }, ts: "2026-11-16T12:00:00Z" })),
    "",
    "",
  ].join("\n");
  await fs.writeFile(file, `${content}\n`, "utf8");

  const events = await readWeek(dir, "2026-W47");
  assert.equal(events.length, 3);
  assert.deepEqual(events[0], {
    flag: "F15", botId: "bot-1", event: "enabled", outcome: null, latencyMs: null, value: null, ts: "2026-11-16T08:00:00Z",
  });
  assert.deepEqual(events[1], {
    flag: "F15", botId: "bot-1", event: "triggered", outcome: null, latencyMs: null, value: null, ts: "2026-11-16T11:00:00Z",
  });
  assert.deepEqual(events[2], {
    flag: "F15", botId: "bot-1", event: "triggered", outcome: "fail", latencyMs: 42, value: { k: 1 }, ts: "2026-11-16T12:00:00Z",
  });

  assert.deepEqual(await readWeek(dir, "2026-W99"), []);
});

test("weeklyStats：三种 flag 场景聚合正确（留存窗口、失败数、latency 均值）", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "usage-stats-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const lines: string[] = [];
  // flag-a：10 enabled（1 个 11-09，9 个 11-14）；唯一 disabled 在 11-10 → 只命中 11-09 那条的 7 天窗口
  lines.push(JSON.stringify(ev({ flag: "flag-a", event: "enabled", ts: "2026-11-09T09:00:00Z" })));
  for (let i = 0; i < 9; i++) lines.push(JSON.stringify(ev({ flag: "flag-a", event: "enabled", ts: iso("2026-11-14T09:00:00Z", i * H) })));
  lines.push(JSON.stringify(ev({ flag: "flag-a", event: "disabled", ts: "2026-11-10T09:00:00Z" })));
  lines.push(JSON.stringify(ev({ flag: "flag-a", event: "triggered", outcome: "ok", latencyMs: 100, ts: "2026-11-12T10:00:00Z" })));
  lines.push(JSON.stringify(ev({ flag: "flag-a", event: "triggered", outcome: "fail", latencyMs: 300, ts: "2026-11-12T11:00:00Z" })));
  lines.push(JSON.stringify(ev({ flag: "flag-a", event: "triggered", ts: "2026-11-12T12:00:00Z" })));
  lines.push(JSON.stringify(ev({ flag: "flag-a", event: "metric", latencyMs: 200, ts: "2026-11-12T13:00:00Z" })));
  // flag-b：仅 2 条 enabled → 留存 null（样本 <8）；latency 均值只取非空
  lines.push(JSON.stringify(ev({ flag: "flag-b", event: "enabled", latencyMs: 50, ts: "2026-11-12T10:00:00Z" })));
  lines.push(JSON.stringify(ev({ flag: "flag-b", event: "enabled", ts: "2026-11-12T11:00:00Z" })));
  // flag-c：8 enabled（11-09 与 11-14 各 4）；disabled 均在 11-10 → 命中 11-09 的 4 条 → 留存 4/8；
  // 11-25 的 disabled 在所有 7 天窗口之外，不影响比例；唯一 metric 无 latency → 均值 null
  for (let i = 0; i < 4; i++) lines.push(JSON.stringify(ev({ flag: "flag-c", event: "enabled", ts: iso("2026-11-09T08:00:00Z", i * H) })));
  for (let i = 0; i < 4; i++) lines.push(JSON.stringify(ev({ flag: "flag-c", event: "enabled", ts: iso("2026-11-14T08:00:00Z", i * H) })));
  for (let i = 0; i < 4; i++) lines.push(JSON.stringify(ev({ flag: "flag-c", event: "disabled", ts: iso("2026-11-10T08:00:00Z", i * H) })));
  lines.push(JSON.stringify(ev({ flag: "flag-c", event: "disabled", ts: "2026-11-25T08:00:00Z" })));
  lines.push(JSON.stringify(ev({ flag: "flag-c", event: "metric", ts: "2026-11-12T09:00:00Z" })));

  const file = path.join(dir, "2026-W46.jsonl");
  await fs.writeFile(file, `${lines.join("\n")}\n`, "utf8");

  const stats = await weeklyStats(dir, "2026-W46");
  assert.deepEqual(stats, [
    { flag: "flag-a", enabledSamples: 10, retained7d: 0.9, triggered: 3, failures: 1, avgLatencyMs: 200 },
    { flag: "flag-b", enabledSamples: 2, retained7d: null, triggered: 0, failures: 0, avgLatencyMs: 50 },
    { flag: "flag-c", enabledSamples: 8, retained7d: 0.5, triggered: 0, failures: 0, avgLatencyMs: null },
  ]);
});

test("weeklyStats：value.baseline===true 的启用记录完全剔除（不进分母），非 baseline 照常", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "usage-baseline-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const lines: string[] = [];
  // flag-d：2 条 baseline 启用（11-09，index.server 启动快照形态）+10 条普通启用（11-14）+1 条 disabled（11-10）。
  // disabled 在 baseline 7 天窗口内、在普通启用之前：若误计 baseline → enabledSamples=12、retained=10/12；
  // 正确剔除 → enabledSamples=10、disabled 不命中任何普通启用 → retained7d=1。
  lines.push(JSON.stringify(ev({ flag: "flag-d", event: "enabled", value: { baseline: true, source: "default" }, ts: "2026-11-09T08:00:00Z" })));
  lines.push(JSON.stringify(ev({ flag: "flag-d", event: "enabled", value: { baseline: true, source: "default" }, ts: "2026-11-09T09:00:00Z" })));
  for (let i = 0; i < 10; i++) lines.push(JSON.stringify(ev({ flag: "flag-d", event: "enabled", ts: iso("2026-11-14T08:00:00Z", i * H) })));
  lines.push(JSON.stringify(ev({ flag: "flag-d", event: "disabled", ts: "2026-11-10T09:00:00Z" })));
  // flag-e：7 普通 + 5 baseline → 剔除后 7 < 8 → retained7d=null（baseline 不得撑起样本量下限）。
  for (let i = 0; i < 7; i++) lines.push(JSON.stringify(ev({ flag: "flag-e", event: "enabled", ts: iso("2026-11-09T08:00:00Z", i * H) })));
  for (let i = 0; i < 5; i++) lines.push(JSON.stringify(ev({ flag: "flag-e", event: "enabled", value: { baseline: true, source: "host" }, ts: iso("2026-11-10T08:00:00Z", i * H) })));

  const file = path.join(dir, "2026-W46.jsonl");
  await fs.writeFile(file, `${lines.join("\n")}\n`, "utf8");

  const stats = await weeklyStats(dir, "2026-W46");
  assert.deepEqual(stats, [
    { flag: "flag-d", enabledSamples: 10, retained7d: 1, triggered: 0, failures: 0, avgLatencyMs: null },
    { flag: "flag-e", enabledSamples: 7, retained7d: null, triggered: 0, failures: 0, avgLatencyMs: null },
  ]);
  // 分母口径传导到判定：flag-d 达标可晋级，flag-e 样本不足不下结论。
  assert.deepEqual(verdict(stats).map((v) => v.verdict), ["promote", "insufficient"]);
});

test("verdict：五档分支（样本不足 / 失败降级 / 晋级 / 保持 / 低留存降级）", () => {
  const stats: FlagWeeklyStats[] = [
    { flag: "f-low", enabledSamples: 3, retained7d: null, triggered: 0, failures: 0, avgLatencyMs: null },
    { flag: "f-fail", enabledSamples: 10, retained7d: 0.9, triggered: 0, failures: 2, avgLatencyMs: null },
    { flag: "f-fail-zero-sample", enabledSamples: 0, retained7d: null, triggered: 0, failures: 1, avgLatencyMs: null },
    { flag: "f-promote", enabledSamples: 10, retained7d: 0.9, triggered: 0, failures: 0, avgLatencyMs: null },
    { flag: "f-keep-hi", enabledSamples: 10, retained7d: 0.6, triggered: 0, failures: 0, avgLatencyMs: null },
    { flag: "f-keep-lo", enabledSamples: 10, retained7d: 0.2, triggered: 0, failures: 0, avgLatencyMs: null },
    { flag: "f-demote", enabledSamples: 10, retained7d: 0.1, triggered: 0, failures: 0, avgLatencyMs: null },
  ];
  const byFlag = new Map(verdict(stats).map((g) => [g.flag, g]));
  assert.equal(byFlag.get("f-low")?.verdict, "insufficient");
  assert.equal(byFlag.get("f-fail")?.verdict, "demote");
  // advisor-2 收口 2：失败证据独立于启用样本——baseline 剔除后默认开 flag 恒 0 样本仍可降级。
  assert.equal(byFlag.get("f-fail-zero-sample")?.verdict, "demote");
  assert.equal(byFlag.get("f-promote")?.verdict, "promote");
  assert.equal(byFlag.get("f-keep-hi")?.verdict, "keep");
  assert.equal(byFlag.get("f-keep-lo")?.verdict, "keep");
  assert.equal(byFlag.get("f-demote")?.verdict, "demote");
  for (const g of byFlag.values()) {
    assert.equal(typeof g.reason, "string");
    assert.ok(g.reason.length > 0);
  }
  // 稳定机器码：与五档分支一一对应（RPC 只暴露 code，不暴露中文 reason）。
  assert.equal(byFlag.get("f-low")?.code, "insufficient-samples");
  assert.equal(byFlag.get("f-fail")?.code, "failures");
  assert.equal(byFlag.get("f-fail-zero-sample")?.code, "failures");
  assert.equal(byFlag.get("f-promote")?.code, "promote-retention");
  assert.equal(byFlag.get("f-keep-hi")?.code, "keep-retention");
  assert.equal(byFlag.get("f-keep-lo")?.code, "keep-retention");
  assert.equal(byFlag.get("f-demote")?.code, "demote-retention");
  // 样本达标但 7 天窗口不可算（retained7d=null）走独立码，不与“样本不足”混用。
  assert.equal(verdict([{ flag: "f-window", enabledSamples: 8, retained7d: null, triggered: 0, failures: 0, avgLatencyMs: null }])[0]?.code, "insufficient-window");
  assert.deepEqual(verdict([]), []);
});

test("currentWeek：ISO 周（UTC），已知日期锚点", () => {
  assert.equal(currentWeek(new Date("2026-11-10T12:00:00Z")), "2026-W46");
  assert.equal(currentWeek(new Date("2026-01-01T00:00:00Z")), "2026-W01");
  assert.equal(currentWeek(new Date("2025-12-29T00:00:00Z")), "2026-W01");
  assert.equal(currentWeek(new Date("2026-12-31T00:00:00Z")), "2026-W53");
  assert.match(currentWeek(), /^\d{4}-W\d{2}$/);
});

test("M9：metric 事件 outcome=fail 不计入 failures（可观测性缺失≠特性失败）", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "usage-m9-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const lines = [
    JSON.stringify(ev({ flag: "F17", event: "triggered", outcome: "fail", ts: "2026-11-16T10:00:00Z" })),
    JSON.stringify(ev({ flag: "F17", event: "metric", outcome: "fail", ts: "2026-11-16T11:00:00Z" })),
    JSON.stringify(ev({ flag: "F17", event: "metric", outcome: "fail", ts: "2026-11-16T12:00:00Z" })),
  ];
  const file = path.join(dir, "2026-W47.jsonl");
  await fs.writeFile(file, `${lines.join("\n")}\n`, "utf8");
  const [stat] = await weeklyStats(dir, "2026-W47");
  assert.equal(stat?.failures, 1, "只计 triggered fail；metric fail 不算");
});

test("L3：留存窗口跨周界——下一周文件里的 disable 参与判定", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "usage-l3-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const lines = Array.from({ length: 8 }, () => JSON.stringify(ev({ flag: "F15", event: "enabled", ts: "2026-11-20T09:00:00Z" })));
  await fs.writeFile(path.join(dir, "2026-W47.jsonl"), `${lines.join("\n")}\n`, "utf8");
  // disable 在下一周（W48）：只读本周文件会漏掉 → 留存虚高
  await fs.writeFile(path.join(dir, "2026-W48.jsonl"), `${JSON.stringify(ev({ flag: "F15", event: "disabled", ts: "2026-11-23T09:00:00Z" }))}\n`, "utf8");
  const [stat] = await weeklyStats(dir, "2026-W47");
  assert.equal(stat?.retained7d, 0, "周界后的 disable 计入 7 天窗口");
});
