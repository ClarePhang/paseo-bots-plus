/** 审批决定 + 业务执行协调器（服务端唯一入口：UI 与 IM 代批共用，保证批准 memory-write 必尝试写回且结果落卡持久化）。 */
import type { ApprovalService, PendingCard } from "./approvals.ts";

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

export async function decideAndApplyApproval(
  deps: ApprovalApplyDeps,
  input: { cardId: string; approve: boolean; note?: string },
): Promise<CoordinatedDecideResult> {
  const decision = await deps.approvals.decide(input.cardId, input.approve, input.note);
  if (input.approve === false || decision.status !== "applied") {
    return { applied: decision.applied, status: decision.status, applyState: "none", applyReason: null };
  }
  const card: PendingCard | null = await deps.approvals.findCard(input.cardId);
  if (!card || card.input.kind !== "memory-write") {
    // 通知/确认类提案：仅记录决定，不声称已执行动作
    return { applied: decision.applied, status: decision.status, applyState: "none", applyReason: null };
  }
  const botId = card.input.botId;
  const applied = await runMemoryApply(deps, botId, input.cardId);
  await deps.approvals.recordApplyResult(input.cardId, applied.ok, applied.reason);
  return {
    applied: applied.ok,
    status: "applied",
    applyState: applied.ok ? "applied" : "failed",
    applyReason: applied.reason,
  };
}
