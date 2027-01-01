import assert from "node:assert/strict";
import { test } from "node:test";
import { effectiveFlags } from "../shared/flags.ts";
import { computeFlags } from "../server/flag-engine.ts";
import { FLAGS } from "../shared/flags.ts";

test("默认全开环：core/guard 生效，channel/smart 不生效", () => {
  const eff = effectiveFlags({}, FLAGS).effective;
  assert.equal(eff.F01, true);
  assert.equal(eff.F17, true);
  assert.equal(eff.F20, false);
  assert.equal(eff.F33, false);
});

test("解析序：bot 覆盖 host，host 覆盖默认", () => {
  const states = computeFlags({ F17: false }, { F17: true, F20: true });
  const f17 = states.find((s) => s.id === "F17");
  const f20 = states.find((s) => s.id === "F20");
  assert.equal(f17?.effective, false);
  assert.equal(f17?.source, "bot");
  assert.equal(f20?.effective, true);
  assert.equal(f20?.source, "host");
  const f05 = states.find((s) => s.id === "F05");
  assert.equal(f05?.source, "default");
});

test("requires 闭包：关 F11 时 F08/F09 不生效并报 unmet", () => {
  const { effective, unmet } = effectiveFlags({ F11: false }, FLAGS);
  assert.equal(effective.F08, false);
  assert.equal(effective.F09, false);
  assert.deepEqual(unmet.F08, ["F11"]);
  assert.deepEqual(unmet.F09, ["F11"]);
});

test("requires 级联：F33 默认关 → F24/F25 请求开也不生效", () => {
  const { effective, unmet } = effectiveFlags({ F24: true, F25: true }, FLAGS);
  assert.equal(effective.F24, false);
  assert.equal(effective.F25, false);
  assert.deepEqual(unmet.F24, ["F33"]);
});

test("34 项定义无重复 id 且 requires 均为已知 flag", () => {
  const ids = FLAGS.map((f) => f.id);
  assert.equal(new Set(ids).size, FLAGS.length);
  const known = new Set(ids);
  for (const f of FLAGS) for (const r of f.requires) assert.ok(known.has(r), `${f.id} 依赖未知 flag ${r}`);
});

test("F3 委派解耦：F25 直接依赖 F33 不依赖团队 F24，不开团队也能开 ask_bot 委派", async () => {
  const { computeFlags } = await import("../server/flag-engine.ts");
  const { FLAG_BY_ID } = await import("../shared/flags.ts");
  const onlyF33AndF25 = computeFlags({}, { F33: true, F25: true, F24: false });
  const f25 = onlyF33AndF25.find((f) => f.id === "F25")!;
  assert.equal(f25.effective, true, "F33+F25 开、F24 团队关时 F25 生效");
  assert.deepEqual(f25.requiresUnmet, []);
  assert.equal(FLAG_BY_ID.has("F29"), false, "D1-A：占位 flag 已退役出矩阵");
  const residue = computeFlags({ F22: true }, {});
  assert.ok(!residue.some((f) => f.id === "F22"), "历史配置中的退役 flag key 被忽略");
});

test("M14：默认未请求 flag 不报 requiresUnmet；显式请求开且缺依赖才报 unmet", () => {
  const defaults = computeFlags({}, {});
  assert.ok(defaults.every((s) => s.requiresUnmet.length === 0), "默认 computeFlags 所有 flag requiresUnmet 应为空");
  assert.deepEqual(effectiveFlags({}, FLAGS).unmet, {});
  // 显式关（value=false）也不报 unmet
  assert.deepEqual(effectiveFlags({ F23: false, F24: false, F25: false, F31: false }, FLAGS).unmet, {});
  // 显式请求开且缺依赖 → 报 unmet
  const onMissing = computeFlags({ F23: true, F24: true }, {});
  assert.deepEqual(onMissing.find((s) => s.id === "F23")!.requiresUnmet, ["F20"]);
  assert.deepEqual(onMissing.find((s) => s.id === "F24")!.requiresUnmet, ["F33"]);
  assert.equal(onMissing.find((s) => s.id === "F24")!.effective, false);
});
