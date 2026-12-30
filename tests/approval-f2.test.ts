import assert from "node:assert/strict";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import test from "node:test";

// 隔离 PASEO_HOME 后再动态 import（cardsRoot 随进程环境固定）
process.env.PASEO_HOME = fsSync.mkdtempSync(path.join(os.tmpdir(), "bp-f2-home-"));
const { ApprovalService } = await import("../server/approvals.ts");
const { decideAndApplyApproval } = await import("../server/approval-coordinator.ts");
const { applyDream, dreamMemoryPort } = await import("../server/dream.ts");
const { memoryIndexFile, memoryPaths, ensureMemory } = await import("../server/memory.ts");
const { dataRoot } = await import("../server/paths.ts");
const { approvalsPendingRpc, approvalsDecideRpc } = await import("../shared/contracts.ts");

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

function makeStack() {
  const auditDir = fsSync.mkdtempSync(path.join(os.tmpdir(), "bp-f2-audit-"));
  const approvals = new ApprovalService({ auditDir });
  const applyMemoryReal = async (botId: string, cardId: string) => {
    const res = await applyDream(
      {
        memory: dreamMemoryPort(memoryPaths(botId, dataRoot)),
        approvals: { loadCard: async (cid: string) => (await approvals.findCard(cid)) as never },
      },
      { cardId },
    );
    return { applied: res.applied, reason: res.reason };
  };
  return { approvals, auditDir, applyMemoryReal };
}

async function seedMemoryAndCard(approvals: InstanceType<typeof ApprovalService>, botId: string, nextLines: string[]) {
  const mp = memoryPaths(botId, dataRoot);
  await ensureMemory(mp);
  const orig = await fs.readFile(memoryIndexFile(mp), "utf8");
  const card = await approvals.propose({
    botId,
    kind: "memory-write",
    title: "dream 记忆固化提案",
    body: "更新索引",
    data: { run: { shasumBefore: sha256(orig), nextIndexLines: nextLines, pruneSuggestions: [] } },
  } as never);
  return { mp, orig, cardId: card.cardId };
}

test("F2 服务端原子批准写回：单次 decide（如 IM 代批路径，无浏览器二次 RPC）即真实写回记忆", async () => {
  const { approvals, applyMemoryReal } = makeStack();
  const { mp, cardId } = await seedMemoryAndCard(approvals, "bot_f2_1", ["# MEMORY", "- 新索引条目甲"]);
  const r = await decideAndApplyApproval({ approvals, applyMemory: applyMemoryReal }, { cardId, approve: true, note: "via paseo-im" });
  assert.equal(r.status, "applied");
  assert.equal(r.applyState, "applied");
  assert.equal(r.applied, true);
  const disk = await fs.readFile(memoryIndexFile(mp), "utf8");
  assert.ok(disk.includes("新索引条目甲"), "一次协调器调用后磁盘 MEMORY.md 已更新");
  assert.equal((await approvals.pending()).length, 0);
  assert.equal((await approvals.pendingWithRetryableApplies()).length, 0);
});

test("F2 冲突失败不丢单：持久落卡，模拟 daemon 重启新实例仍可见可重试，修复后重试成功移除", async () => {
  const { approvals, applyMemoryReal } = makeStack();
  const { mp, orig, cardId } = await seedMemoryAndCard(approvals, "bot_f2_2", ["# MEMORY", "- 新条目乙"]);
  // 外部改动导致 sha 漂移 → 首次批准写回 conflict
  await fs.writeFile(memoryIndexFile(mp), `${orig}\n外部漂移行\n`, "utf8");
  const first = await decideAndApplyApproval({ approvals, applyMemory: applyMemoryReal }, { cardId, approve: true });
  assert.equal(first.status, "applied", "审批决定已记录");
  assert.equal(first.applyState, "failed");
  assert.equal(first.applyReason, "conflict");

  // 普通 pending 不再包含（向后兼容），但待重试列表包含
  assert.equal((await approvals.pending()).length, 0);
  const retryList = await approvals.pendingWithRetryableApplies();
  assert.equal(retryList.length, 1);
  assert.equal(retryList[0]!.applyError, "conflict");

  // 模拟 daemon 重启：全新 ApprovalService 实例从磁盘恢复，依然找到失败卡
  const { approvals: rebooted, applyMemoryReal: applyRebooted } = (() => {
    const s = makeStack();
    return { approvals: s.approvals, applyMemoryReal: s.applyMemoryReal };
  })();
  const afterReboot = await rebooted.pendingWithRetryableApplies();
  assert.equal(afterReboot.length, 1, "重启后应用失败卡仍在，不依赖浏览器内存");
  assert.equal(afterReboot[0]!.cardId, cardId);

  // 用户解决漂移（恢复索引到提案基准）→ 走重试路径（dreamApply 逻辑 + recordApplyResult）成功
  await fs.writeFile(memoryIndexFile(mp), orig, "utf8");
  const retried = await decideAndApplyRetry(rebooted, applyRebooted, cardId);
  assert.equal(retried.applied, true);
  assert.equal((await rebooted.pendingWithRetryableApplies()).length, 0, "重试成功后不再出现在待办");
  assert.ok((await fs.readFile(memoryIndexFile(mp), "utf8")).includes("新条目乙"));
});

/** 与 RPC dream.apply handler 相同的重试落卡逻辑 */
async function decideAndApplyRetry(approvals: InstanceType<typeof ApprovalService>, applyFn: (b: string, c: string) => Promise<{ applied: boolean; reason: string }>, cardId: string) {
  const card = await approvals.findCard(cardId);
  const r = await applyFn(card!.input.botId, cardId);
  await approvals.recordApplyResult(cardId, r.applied, r.reason);
  return r;
}

test("F2 执行器抛异常兜底：协调器捕获并落 failed 卡不裸抛；通知卡只记录不调用执行器", async () => {
  const { approvals } = makeStack();
  const bad = await approvals.propose({ botId: "bot_f2_3", kind: "memory-write", title: "异常卡", body: "x" });
  const r = await decideAndApplyApproval({
    approvals,
    applyMemory: async () => { throw new Error("disk exploded"); },
  }, { cardId: bad.cardId, approve: true });
  assert.equal(r.applyState, "failed");
  assert.ok(r.applyReason!.includes("disk exploded"));
  assert.equal((await approvals.pendingWithRetryableApplies()).length, 1);

  let calls = 0;
  const notify = await approvals.propose({ botId: "bot_f2_3", kind: "routine-disabled", title: "例行停用通知", body: "熔断" });
  const nr = await decideAndApplyApproval({ approvals, applyMemory: async () => { calls++; return { applied: true, reason: "applied" }; } }, { cardId: notify.cardId, approve: true });
  assert.equal(calls, 0, "非 memory-write 卡不触发执行器");
  assert.equal(nr.applyState, "none");
});

test("F2 契约向后兼容：pending 默认不带失败重试卡；decide 输出旧字段自动补默认", () => {
  assert.deepEqual(approvalsPendingRpc.input.parse({}), { includeFailedApplies: false });
  const parsed = approvalsDecideRpc.output.parse({ applied: true, status: "applied" });
  assert.equal(parsed.applyState, "none");
  assert.equal(parsed.applyReason, null);
});
