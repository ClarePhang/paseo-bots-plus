/** 例行权限审批等待超时对账测试（注入时钟，零真实等待）。 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Scheduler, type RoutineRef, type SchedulerDeps } from "../server/scheduler.ts";
import { readJson } from "../server/storage.ts";

function AT(hh: number, mm = 0, ss = 0) {
  return new Date(2026, 11, 11, hh, mm, ss, 0);
}

const ref = (): RoutineRef => ({
  botId: "bot-1",
  botName: "Bot 一",
  agentId: "agent-main-1",
  routine: {
    id: "r1",
    name: "例行任务",
    prompt: "写日报",
    schedule: { daily: { time: "09:00", weekdays: [0, 1, 2, 3, 4, 5, 6] } },
    enabled: true,
    circuitBreaker: { maxConsecutiveFailures: 10 },
    lease: { interruptPolicy: "manualRetry" },
  },
} as unknown as RoutineRef);

async function harness(timeoutMs?: number) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bp-pw-"));
  let current = AT(9, 0);
  const runsDir = path.join(root, "runs");
  const auditDir = path.join(root, "audit");
  const deps: SchedulerDeps = {
    runsDir,
    auditDir,
    usageDir: path.join(root, "usage"),
    journalDir: path.join(root, "journal"),
    proposals: { createProposal: async () => ({ cardId: "c1", createdAt: current.toISOString() }) } as unknown as SchedulerDeps["proposals"],
    enabledRoutines: async () => [ref()],
    execute: async () => ({ writeOccurred: false }),
    isRunning: async () => false,
    now: () => current,
    ...(timeoutMs !== undefined ? { permissionWaitTimeoutMs: timeoutMs } : {}),
  };
  const scheduler = new Scheduler(deps);
  const stateFile = path.join(runsDir, "bot-1", "r1", "state.json");
  const state = () => readJson<{ state: string; stopReason: string | null; endedAt: string | null; consecutiveFailures: number; runId: string }>(stateFile);
  return { root, auditDir, scheduler, deps, state, setNow: (d: Date) => { current = d; }, freshScheduler: () => new Scheduler(deps) };
}

test("超阈值（默认 5min）且权限请求属于本 run：转 interrupted、释放单飞、审计与日志齐全，晚到 turn.after 被忽略", async () => {
  const h = await harness();
  await h.scheduler.tick();
  assert.equal((await h.state())?.state, "running");
  h.scheduler.notePermissionSeen("agent-main-1", "req-p1", AT(9, 0).getTime());

  h.setNow(AT(9, 4, 59));
  await h.scheduler.tick(); // 未到 5min 不动
  assert.equal((await h.state())?.state, "running");

  h.setNow(AT(9, 5, 0));
  const rep = await h.scheduler.tick();
  const st = await h.state();
  assert.equal(st?.state, "interrupted");
  assert.ok(st?.stopReason?.startsWith("permission-wait-timeout:"), st?.stopReason ?? "");
  assert.ok(st?.endedAt);
  assert.equal(st?.consecutiveFailures, 0, "等审批超时不计熔断失败次数");
  assert.equal(rep.toHuman, 1);

  const walk = async (d: string): Promise<string> => {
    let out = "";
    for (const e of await fs.readdir(d, { withFileTypes: true })) {
      if (e.isDirectory()) out += await walk(path.join(d, e.name));
      else out += await fs.readFile(path.join(d, e.name), "utf8");
    }
    return out;
  };
  const auditRaw = await walk(h.auditDir);
  assert.ok(auditRaw.includes("scheduler.permission-wait-timeout"), "审计含 permission-wait-timeout 事件");

  // 用户之后才点允许 → turn.after 到来，但 run 已终态 → 不改成 done
  assert.equal(await h.scheduler.reportTurnOutcome("agent-main-1", null, { kind: "completed" }), false);
  assert.equal((await h.state())?.state, "interrupted");

  await h.scheduler.stop();
});

test("超时前审批已完结（permission.after）→ 不误判；随后正常 turn.after 记 done", async () => {
  const h = await harness();
  await h.scheduler.tick();
  h.scheduler.notePermissionSeen("agent-main-1", "req-ok", AT(9, 0, 10).getTime());
  await h.scheduler.resolvePermissionOutcome("agent-main-1", "req-ok", "allow");

  h.setNow(AT(9, 20));
  await h.scheduler.tick();
  assert.equal((await h.state())?.state, "running", "权限已答复的不触发超时");
  assert.equal(await h.scheduler.reportTurnOutcome("agent-main-1", null, { kind: "completed" }), true);
  assert.equal((await h.state())?.state, "done");
  await h.scheduler.stop();
});

test("无权限请求的长思考 turn 即使跑 20 分钟也绝不误杀（只动真在等权限的）", async () => {
  const h = await harness();
  await h.scheduler.tick();
  h.setNow(AT(9, 20));
  await h.scheduler.tick();
  assert.equal((await h.state())?.state, "running");
  await h.scheduler.stop();
});

test("早于本 run 开始时间的权限登记不算本 run；插件 reload 丢失内存占位后不误杀磁盘 running；timeout<=0 禁用", async () => {
  // 1) 权限早于 run 开始
  const h1 = await harness(60_000);
  h1.scheduler.notePermissionSeen("agent-main-1", "req-old", AT(8, 50).getTime());
  await h1.scheduler.tick(); // 09:00 启动 run
  h1.setNow(AT(9, 10));
  await h1.scheduler.tick();
  assert.equal((await h1.state())?.state, "running", "旧权限请求不属于本 run");
  await h1.scheduler.stop();

  // 2) reload 丢内存占位
  const h2 = await harness(60_000);
  await h2.scheduler.tick();
  h2.scheduler.notePermissionSeen("agent-main-1", "req-live", AT(9, 0, 10).getTime());
  await h2.scheduler.stop();
  const fresh = h2.freshScheduler(); // 全新实例内存 pendingByAgent 为空
  h2.setNow(AT(9, 5));
  await fresh.tick();
  assert.equal((await h2.state())?.state, "running", "reload 后无内存占位不触碰 running 状态");

  // 3) <=0 禁用
  const h3 = await harness(0);
  await h3.scheduler.tick();
  h3.scheduler.notePermissionSeen("agent-main-1", "req-dis", AT(9, 0, 10).getTime());
  h3.setNow(AT(9, 29));
  await h3.scheduler.tick();
  assert.equal((await h3.state())?.state, "running", "显式禁用权限等待超时不生效");
  await h3.scheduler.stop();
});
