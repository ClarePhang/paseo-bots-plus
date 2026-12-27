/** Doctor 状态分类与汇总测试（不误把默认关 flag 或 done run 当故障）+ 两页与侧栏 Q38 A 门禁。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { bridgeStatusKind, circuitTone, flagStatusKind, summarizeDoctor } from "../client/doctor-model.ts";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");
const OFF = "未启用";

test("flagStatusKind：生效绿、开了未满足依赖为 unmet、普通未开启/出厂默认关为 off 而非故障", () => {
  assert.equal(flagStatusKind({ id: "F01", effective: true, requiresUnmet: [] }), "on");
  assert.equal(flagStatusKind({ id: "F23", effective: false, requiresUnmet: ["F20"] }), "unmet");
  assert.equal(flagStatusKind({ id: "F33", effective: false, requiresUnmet: [] }), "off");
});

test("circuitTone：done/skipped 归正常（旧版误标红），running/queued 进行中，failed/disabled 才需关注", () => {
  assert.equal(circuitTone("done"), "ok");
  assert.equal(circuitTone("skipped"), "ok");
  assert.equal(circuitTone("closed"), "ok");
  assert.equal(circuitTone("running"), "active");
  assert.equal(circuitTone("queued"), "active");
  assert.equal(circuitTone("failed"), "warn");
  assert.equal(circuitTone("disabled"), "warn");
  assert.equal(circuitTone("interrupted"), "warn");
});

test("bridgeStatusKind 与 summarizeDoctor：未启用桥和默认关 flag 不触发 hasIssues；stale/缺文件/熔断异常才触发", () => {
  const base = {
    flags: [
      { id: "F01", effective: true, requiresUnmet: [] },
      { id: "F33", effective: false, requiresUnmet: [] },
    ],
    circuitStates: { "bot-1/r1": "done" },
    bridgeHealth: { "paseo-im(F20)": OFF },
    bridgeOffSentinel: OFF,
  };
  const s0 = summarizeDoctor(base);
  assert.equal(s0.hasIssues, false, "默认关项与未启用桥不算异常");
  assert.equal(s0.effectiveCount, 1);
  assert.equal(s0.bridgeOffCount, 1);

  assert.equal(bridgeStatusKind("ready（targets: ready）", OFF), "ok");
  assert.equal(bridgeStatusKind(`ready（targets: stale）`, OFF), "warn");
  assert.equal(bridgeStatusKind("missing", OFF), "warn");

  const s1 = summarizeDoctor({ ...base, circuitStates: { "bot-1/r1": "disabled" }, bridgeHealth: { "observatory(F17)": "ready（export: stale（26h 未更新））" } });
  assert.equal(s1.circuitWarnCount, 1);
  assert.equal(s1.bridgeWarnCount, 1);
  assert.equal(s1.hasIssues, true);
});

test("Q38 A 源码门禁：侧栏仅一行，审批页语义说明+空态卡+名称+10s 轮询，Doctor 自动跑+F16 门控+摘要折叠", () => {
  const ap = read("client/approvals-screen.tsx");
  assert.ok(ap.includes("pollMs = 10_000") && !ap.includes("pollMs = 4_000"), "审批页仍为 4s 高频轮询");
  assert.ok(ap.includes('t("approvals.scopeNote")') && ap.includes('t("approvals.emptyTitle")') && ap.includes("botNameOf(card.botId)"), "审批页缺范围说明/空态卡/名称映射");

  const doc = read("client/doctor-screen.tsx");
  assert.ok(doc.includes('autoRanRef.current') && doc.includes("void run();"), "Doctor 未实现进页自动跑");
  assert.ok(doc.includes('flagId="F16"') && doc.includes("!f16On"), "Doctor 未接 F16 门控");
  assert.ok(doc.includes("summarizeDoctor(") && doc.includes("useState(false)"), "Doctor 未接摘要/默认折叠");
  assert.ok(!doc.includes("t(\"doctor.idle\")") && !doc.includes("t(\"approvals.empty\")"), "残留已删除的 idle/empty 旧文案键");
});
