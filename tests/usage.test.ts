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

test("verdict：五档分支（样本不足 / 失败降级 / 晋级 / 保持 / 低留存降级）", () => {
  const stats: FlagWeeklyStats[] = [
    { flag: "f-low", enabledSamples: 3, retained7d: null, triggered: 0, failures: 0, avgLatencyMs: null },
    { flag: "f-fail", enabledSamples: 10, retained7d: 0.9, triggered: 0, failures: 2, avgLatencyMs: null },
    { flag: "f-promote", enabledSamples: 10, retained7d: 0.9, triggered: 0, failures: 0, avgLatencyMs: null },
    { flag: "f-keep-hi", enabledSamples: 10, retained7d: 0.6, triggered: 0, failures: 0, avgLatencyMs: null },
    { flag: "f-keep-lo", enabledSamples: 10, retained7d: 0.2, triggered: 0, failures: 0, avgLatencyMs: null },
    { flag: "f-demote", enabledSamples: 10, retained7d: 0.1, triggered: 0, failures: 0, avgLatencyMs: null },
  ];
  const byFlag = new Map(verdict(stats).map((g) => [g.flag, g]));
  assert.equal(byFlag.get("f-low")?.verdict, "insufficient");
  assert.equal(byFlag.get("f-fail")?.verdict, "demote");
  assert.equal(byFlag.get("f-promote")?.verdict, "promote");
  assert.equal(byFlag.get("f-keep-hi")?.verdict, "keep");
  assert.equal(byFlag.get("f-keep-lo")?.verdict, "keep");
  assert.equal(byFlag.get("f-demote")?.verdict, "demote");
  for (const g of byFlag.values()) {
    assert.equal(typeof g.reason, "string");
    assert.ok(g.reason.length > 0);
  }
  assert.deepEqual(verdict([]), []);
});

test("currentWeek：ISO 周（UTC），已知日期锚点", () => {
  assert.equal(currentWeek(new Date("2026-11-10T12:00:00Z")), "2026-W46");
  assert.equal(currentWeek(new Date("2026-01-01T00:00:00Z")), "2026-W01");
  assert.equal(currentWeek(new Date("2025-12-29T00:00:00Z")), "2026-W01");
  assert.equal(currentWeek(new Date("2026-12-31T00:00:00Z")), "2026-W53");
  assert.match(currentWeek(), /^\d{4}-W\d{2}$/);
});
