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
