/** UI 批 A（U1-1）：PollCoordinator 合并/补跑语义直测（复现手动 refresh 被 in-flight 吞掉的原 bug）。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PollCoordinator } from "../client/poll-coordinator.ts";

function deferred<T = void>() {
  let resolve!: (v: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

async function tick() {
  await new Promise((r) => setTimeout(r, 0));
}

test("手动 refresh 在 in-flight 期间到达 → 在途完成后立即补跑一次（不被丢弃）", async () => {
  const coord = new PollCoordinator();
  const first = deferred();
  const calls: string[] = [];
  let current = "v1";
  const task = async () => { calls.push(current); if (calls.length === 1) await first.promise; };

  coord.schedule("k", task, { force: true }); // 首次挂载
  // 在途未返回时用户点了操作并 refresh（原 bug 在这里直接 return 丢掉）
  coord.schedule("k", task, { force: true });
  await tick();
  assert.deepEqual(calls, ["v1"], "在途时不并发跑第二个");

  current = "v2";
  first.resolve();
  await tick();
  assert.deepEqual(calls, ["v1", "v2"], "在途完成后立即用新状态补跑一次");
});

test("连续多次 refresh 合并为一次补跑，周期 interval（force:false）不叠加空跑", async () => {
  const coord = new PollCoordinator();
  const first = deferred();
  let n = 0;
  const task = async () => { n += 1; if (n === 1) await first.promise; };
  coord.schedule("k", task, { force: true });
  coord.schedule("k", task, { force: true });
  coord.schedule("k", task, { force: true });
  coord.schedule("k", task, { force: false }); // interval 不额外排 rerun
  first.resolve();
  await tick();
  await tick();
  assert.equal(n, 2, "三次手动合并成 1 次补跑，interval 未再加码");

  await tick();
  assert.equal(n, 2, "空闲后无残留补跑");
});

test("补跑用最新 task 闭包（effect 重建后执行新 task）", async () => {
  const coord = new PollCoordinator();
  const first = deferred();
  const log: string[] = [];
  coord.schedule("k", async () => { log.push("old"); await first.promise; }, { force: true });
  coord.schedule("k", async () => { log.push("new"); }, { force: true });
  first.resolve();
  await tick();
  await tick();
  assert.deepEqual(log, ["old", "new"]);
});

test("cancel(key)：取消待补跑，且不同 key 互不阻塞", async () => {
  const coord = new PollCoordinator();
  const aFirst = deferred();
  const aLog: string[] = [];
  coord.schedule("a", async () => { aLog.push("run"); await aFirst.promise; }, { force: true });
  coord.schedule("a", async () => { aLog.push("rerun"); }, { force: true });
  coord.cancel("a");

  const bLog: string[] = [];
  coord.schedule("b", async () => { bLog.push("b"); }, { force: true });
  await tick();
  assert.deepEqual(bLog, ["b"], "其他 key 不被 a 的在途阻塞");

  aFirst.resolve();
  await tick();
  await tick();
  assert.deepEqual(aLog, ["run"], "cancel 后 a 的补跑被取消");
});

test("task 抛错不卡死 active 状态、不产生未处理 rejection，下一轮仍可执行", async () => {
  const coord = new PollCoordinator();
  let ok = false;
  let calls = 0;
  const flaky = async () => { calls += 1; if (!ok) throw new Error("boom"); };
  coord.schedule("e", flaky, { force: true });
  await tick();
  assert.equal(calls, 1);
  ok = true;
  coord.schedule("e", async () => { calls += 100; }, { force: true });
  await tick();
  assert.equal(calls, 101, "异常后 active 已释放可继续调度");
});
