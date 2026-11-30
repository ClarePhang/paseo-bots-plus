import assert from "node:assert/strict";
import { test } from "node:test";
import { rankByTriggered, splitVerdicts, type VerdictRow } from "../client/usage-model.ts";

test("rankByTriggered：触发降序、并列按 flag、零触发剔除、limit 生效", () => {
  const stats = [
    { flag: "F05", triggered: 3 },
    { flag: "F01", triggered: 9 },
    { flag: "F09", triggered: 0 },
    { flag: "F03", triggered: 3 },
    { flag: "F10", triggered: 7 },
  ];
  assert.deepEqual(rankByTriggered(stats).map((s) => s.flag), ["F01", "F10", "F03", "F05"]);
  assert.deepEqual(rankByTriggered(stats, 2).map((s) => s.flag), ["F01", "F10"]);
  assert.deepEqual(rankByTriggered(stats, 0), []);
  // 输入不被原地排序（纯函数）。
  assert.equal(stats[0]!.flag, "F05");
});

test("rankByTriggered：全零触发/空集返回空", () => {
  assert.deepEqual(rankByTriggered([]), []);
  assert.deepEqual(rankByTriggered([{ flag: "F01", triggered: 0 }]), []);
});

test("splitVerdicts：五档分桶，retire 并入 demotions", () => {
  const rows: VerdictRow[] = [
    { flag: "F01", verdict: "promote", code: "promote-retention" },
    { flag: "F02", verdict: "keep", code: "keep-retention" },
    { flag: "F03", verdict: "demote", code: "demote-retention" },
    { flag: "F04", verdict: "retire", code: "demote-retention" },
    { flag: "F05", verdict: "insufficient", code: "insufficient-samples" },
    { flag: "F06", verdict: "insufficient", code: "failures" },
  ];
  const split = splitVerdicts(rows);
  assert.deepEqual(split.promotions.map((r) => r.flag), ["F01"]);
  assert.deepEqual(split.demotions.map((r) => r.flag), ["F03", "F04"]);
  assert.deepEqual(split.keeps.map((r) => r.flag), ["F02"]);
  assert.deepEqual(split.insufficient.map((r) => r.flag), ["F05", "F06"]);
});

test("splitVerdicts：空输入四桶皆空", () => {
  assert.deepEqual(splitVerdicts([]), { promotions: [], demotions: [], keeps: [], insufficient: [] });
});
