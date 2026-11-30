import assert from "node:assert/strict";
import { test } from "node:test";
import { AGE_SLACK_MS, WAKE_MAX_MS, nextWake, paneShown, wakeDelay } from "../client/wake.ts";

const NOW = 1_000_000;

test("nextWake：无 presence 且年龄全空 → null", () => {
  assert.equal(nextWake(null, [], NOW), null);
  assert.equal(nextWake(null, [null, null], NOW), null);
});

test("nextWake：只有 presence 时取 presenceAt", () => {
  assert.equal(nextWake(NOW + 5_000, [], NOW), NOW + 5_000);
});

test("nextWake：年龄早于 now+slack 被夹到 slack，之后取最近年龄", () => {
  assert.equal(nextWake(null, [NOW - 60_000], NOW), NOW + AGE_SLACK_MS);
  assert.equal(nextWake(null, [NOW + 2_000], NOW), NOW + AGE_SLACK_MS);
  assert.equal(nextWake(null, [NOW + 60_000], NOW), NOW + 60_000);
});

test("nextWake：presence 与年龄取更早者，忽略 null 项与顺序", () => {
  assert.equal(nextWake(NOW + 90_000, [null, NOW + 60_000, NOW + 120_000], NOW), NOW + 60_000);
  assert.equal(nextWake(NOW + 30_000, [NOW + 60_000], NOW), NOW + 30_000);
  assert.equal(nextWake(NOW + 60_000, [NOW - 1], NOW), NOW + AGE_SLACK_MS);
});

test("wakeDelay：null / 过去 / 未来 / 上限", () => {
  assert.equal(wakeDelay(null, NOW), null);
  assert.equal(wakeDelay(NOW, NOW), 20);
  assert.equal(wakeDelay(NOW - 500, NOW), 20);
  assert.equal(wakeDelay(NOW + 1_000, NOW), 1_020);
  assert.equal(wakeDelay(NOW + WAKE_MAX_MS * 2, NOW), WAKE_MAX_MS);
});

test("paneShown：任一维非正即隐藏", () => {
  assert.equal(paneShown(0, 100), false);
  assert.equal(paneShown(100, 0), false);
  assert.equal(paneShown(-1, 100), false);
  assert.equal(paneShown(0.5, 0.5), true);
});
