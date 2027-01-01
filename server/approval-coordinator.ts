/** 审批决定 + 业务执行协调器（服务端唯一入口：UI 与 IM 代批共用，保证批准 memory-write 必尝试写回且结果落卡持久化）。
 * M8① 断点恢复：status==="approved" 且 applyState !== "applied"（failed 或崩溃窗口 undefined）的卡，
 * 通过 approve:true 的 decide 重试路由进幂等写回；已 applyState==="applied" 的卡永不重复写回（withFileLock 串行复查）。 */
import { approvalCardFile, type ApprovalService, type PendingCard } from "./approvals.ts";
import { withFileLock } from "./storage.ts";

export interface ApprovalApplyDeps {
  approvals: Pick<ApprovalService, "decide" | "findCard" | "recordApplyResult">;
  /** 执行记忆写回（服务端绑定卡内 data，不读客户端内容；返回 { applied, reason }）。 */
  applyMemory(botId: string, cardId: string): Promise<{ applied: boolean; reason: string }>;
}

export interface CoordinatedDecideResult {
  applied: boolean;
  status: "applied" | "rejected" | "already-decided" | "not-found";
  /** none=非执行类卡或拒绝；applied=真实写回成功；failed=已批准但写回失败（卡已持久化可重试）。 */
  applyState: "applied" | "failed" | "none";
  applyReason: string | null;
}

async function runMemoryApply(deps: ApprovalApplyDeps, botId: string, cardId: string): Promise<{ ok: boolean; reason: string }> {
  try {
    const r = await deps.applyMemory(botId, cardId);
    return { ok: r.applied === true, reason: r.reason };
  } catch (e) {
    return { ok: false, reason: String(e instanceof Error ? e.message : e).slice(0, 200) || "apply-error" };
  }
}

/** 幂等写回已批准卡（卡文件锁内复查 applyState：已 applied 直接返回成功不重放写回；并发重试串行化）。 */
export async function applyApprovedCardIdempotent(
  deps: ApprovalApplyDeps,
  botId: string,
  cardId: string,
): Promise<CoordinatedDecideResult> {
  return withFileLock(approvalCardFile(botId, cardId), async () => {
    const fresh: PendingCard | null = await deps.approvals.findCard(cardId);
    if (!fresh) return { applied: false, status: "not-found", applyState: "none", applyReason: null };
    if (fresh.status !== "approved") {
      return { applied: false, status: fresh.status === "rejected" ? "rejected" : "already-decided", applyState: "none", applyReason: null };
    }
    if (fresh.applyState === "applied") {
      return { applied: true, status: "applied", applyState: "applied", applyReason: null };
    }
    const applied = await runMemoryApply(deps, botId, cardId);
    await deps.approvals.recordApplyResult(cardId, applied.ok, applied.reason);
    return {
      applied: applied.ok,
      status: "applied",
      applyState: applied.ok ? "applied" : "failed",
      applyReason: applied.reason,
    };
  });
}

export async function decideAndApplyApproval(
  deps: ApprovalApplyDeps,
  input: { cardId: string; approve: boolean; note?: string },
): Promise<CoordinatedDecideResult> {
  const existing = await deps.approvals.findCard(input.cardId);
  if (!existing) return { applied: false, status: "not-found", applyState: "none", applyReason: null };
  // 已批准但未写回完成的 memory-write 卡：approve:true 视为幂等写回重试（而非 already-decided 早退）。
  const isUnappliedApproved = existing.status === "approved" && input.approve === true && existing.applyState !== "applied";
  if (existing.status !== "pending") {
    if (!(isUnappliedApproved && existing.input.kind === "memory-write")) {
      return { applied: false, status: "already-decided", applyState: "none", applyReason: null };
    }
  } else {
    const decision = await deps.approvals.decide(input.cardId, input.approve, input.note);
    if (input.approve === false || decision.status !== "applied") {
      return { applied: decision.applied, status: decision.status, applyState: "none", applyReason: null };
    }
  }
  const card: PendingCard | null = await deps.approvals.findCard(input.cardId);
  if (!card || card.input.kind !== "memory-write") {
    // 通知/确认类提案：仅记录决定，不声称已执行动作
    return { applied: true, status: "applied", applyState: "none", applyReason: null };
  }
  return applyApprovedCardIdempotent(deps, card.input.botId, input.cardId);
}
