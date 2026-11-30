import assert from "node:assert/strict";
import { test } from "node:test";
import { frameAt, glideAt, glidePieces, loopOf, nextChange, nextTick, restingAt, type Glide } from "../client/motion-model.ts";

const glide: Glide = { from: { x: 0, y: 0 }, to: { x: 10, y: 20 }, ms: 1000, at: 5_000 };

test("restingAt：零时长、起终点同一、锚定 now", () => {
  const rest = restingAt({ x: 3, y: 4 }, 42);
  assert.deepEqual(rest, { from: { x: 3, y: 4 }, to: { x: 3, y: 4 }, ms: 0, at: 42 });
});

test("glideAt：起点前取 from、中点插值、终点及以后取 to、零时长取 to", () => {
  assert.deepEqual(glideAt(glide, 4_000), { x: 0, y: 0 });
  assert.deepEqual(glideAt(glide, 5_500), { x: 5, y: 10 });
  assert.deepEqual(glideAt(glide, 6_000), { x: 10, y: 20 });
  assert.deepEqual(glideAt(glide, 9_999), { x: 10, y: 20 });
  assert.deepEqual(glideAt({ ...glide, ms: 0 }, 5_000), { x: 10, y: 20 });
});

test("glidePieces：结束/零时长返回单个零时长段", () => {
  assert.deepEqual(glidePieces(glide, 6_000, [], []), [{ to: { x: 10, y: 20 }, ms: 0 }]);
  assert.deepEqual(glidePieces({ ...glide, ms: -5 }, 0, [], []), [{ to: { x: 10, y: 20 }, ms: 0 }]);
});

test("glidePieces：无 knot 时是一整段剩余路径", () => {
  assert.deepEqual(glidePieces(glide, 5_000, [], []), [{ to: { x: 10, y: 20 }, ms: 1000 }]);
});

test("glidePieces：x/y knot 切段且时长与剩余时间成比例", () => {
  const pieces = glidePieces(glide, 5_000, [5], [15]);
  assert.equal(pieces.length, 3);
  // x=5 在 50%，y=15 在 75% 处。
  assert.deepEqual(pieces.map((p) => p.to), [
    { x: 5, y: 10 },
    { x: 7.5, y: 15 },
    { x: 10, y: 20 },
  ]);
  assert.deepEqual(pieces.map((p) => p.ms), [500, 250, 250]);
});

test("glidePieces：端点/越界 knot 被忽略，重复 knot 不产生零段", () => {
  const atEnds = glidePieces(glide, 5_000, [0, 10, -3, 30], []);
  assert.deepEqual(atEnds, [{ to: { x: 10, y: 20 }, ms: 1000 }]);
  const duplicate = glidePieces(glide, 5_000, [5, 5], []);
  assert.deepEqual(duplicate, [
    { to: { x: 5, y: 10 }, ms: 500 },
    { to: { x: 10, y: 20 }, ms: 500 },
  ]);
});

test("glidePieces：从中途起算，切片基于剩余路径", () => {
  const pieces = glidePieces(glide, 5_250, [5], []);
  assert.deepEqual(pieces.map((p) => p.to), [
    { x: 5, y: 10 },
    { x: 10, y: 20 },
  ]);
  // 浮点插值有 1e-14 级误差，按时长容差断言。
  const ms = pieces.map((p) => p.ms);
  assert.ok(Math.abs(ms[0]! - 250) < 1e-6 && Math.abs(ms[1]! - 500) < 1e-6, `unexpected ms: ${ms.join(", ")}`);
});

test("frameAt：空帧为 0，按 beat 取帧并循环", () => {
  assert.equal(frameAt({ frames: [], beatMs: 100 }, 123), 0);
  assert.equal(frameAt({ frames: [7, 8, 9], beatMs: 100 }, 0), 7);
  assert.equal(frameAt({ frames: [7, 8, 9], beatMs: 100 }, 150), 8);
  assert.equal(frameAt({ frames: [7, 8, 9], beatMs: 100 }, 300), 7);
  assert.equal(frameAt({ frames: [7, 8, 9], beatMs: 100 }, 1_000_000), 8);
});

test("loopOf：顺序帧、空循环", () => {
  assert.deepEqual(loopOf(3, 120), { frames: [0, 1, 2], beatMs: 120 });
  assert.deepEqual(loopOf(0, 120), { frames: [], beatMs: 120 });
});

test("nextChange：单帧为 null，逐拍找第一个不同帧", () => {
  assert.equal(nextChange({ frames: [1], beatMs: 100 }, 0), null);
  assert.equal(nextChange({ frames: [1, 1], beatMs: 100 }, 0), null);
  assert.equal(nextChange({ frames: [0, 1], beatMs: 100 }, 0), 100);
  assert.equal(nextChange({ frames: [0, 1], beatMs: 100 }, 50), 100);
  assert.equal(nextChange({ frames: [0, 1], beatMs: 100 }, 100), 200);
  // [0,0,1]：同一帧重复时跳过，直到第 3 拍。
  assert.equal(nextChange({ frames: [0, 0, 1], beatMs: 100 }, 0), 200);
});

test("nextTick：取最早变化，空/全静止为 null", () => {
  assert.equal(nextTick([], 0), null);
  assert.equal(nextTick([{ frames: [3, 3], beatMs: 100 }], 0), null);
  assert.equal(nextTick([{ frames: [0, 1], beatMs: 500 }, { frames: [0, 1], beatMs: 200 }], 0), 200);
});
