// server/rpc/approvals.ts
/** A1 领域拆分：approvals.pending/propose/decide（F08 审批表面）——自 index.server.ts 纯移动。 */
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { approvalsDecideRpc, approvalsPendingRpc, approvalsProposeRpc } from "../../shared/contracts.ts";
import { decideAndApplyApproval } from "../approval-coordinator.ts";
import type { RpcHandlerDeps } from "./context.ts";
import { bizError } from "../../shared/biz-error.ts";

export function registerApprovalsRpc(server: PluginServerContext, deps: RpcHandlerDeps): void {
  const { approvals, applyMemoryForCard, usageWrite } = deps;

  // ── C⑦：approvals.pending/decide（F08 审批表面；SDK PaseoApi 层无 server 端 timeline append 面（pluginTimelineItems 为 client capability）；DaemonClient.appendAgentTimelineItem API 存在但受 plugin session 身份门控（clientId 需 plugin: 前缀）——P4 go/no-go spike，02 §3.9）──
  server.handle(approvalsPendingRpc, async ({ includeFailedApplies }) => {
    const cards = includeFailedApplies ? await approvals.pendingWithRetryableApplies() : await approvals.pending();
    return {
      cards: cards.map((c) => ({
        botId: c.input.botId,
        cardId: c.cardId,
        kind: c.input.kind,
        title: c.input.title,
        body: c.input.body,
        createdAt: c.createdAt,
        status: c.status,
        applyError: c.status === "approved" && c.applyState !== "applied" ? (c.applyError ?? "failed") : null,
      })),
    };
  });
  server.handle(approvalsProposeRpc, async ({ botId, kind, title, body }) => {
    if (!(await deps.f08On())) throw bizError("E_F08_OFF", "F08 未启用：提案卡面 fail-closed（开启后重试）");
    return deps.auditMutation("approvals.propose", { botId, kind, titleLength: title.length, bodyLength: body.length }, async () => {
      const card = await approvals.propose({ botId, kind, title, body });
      return { cardId: card.cardId, createdAt: card.createdAt };
    });
  });

  server.handle(approvalsDecideRpc, async ({ cardId, approve, note }) => {
    if (!(await deps.f08On())) throw bizError("E_F08_OFF", "F08 未启用：提案卡面 fail-closed（开启后重试）");
    return deps.auditMutation("approvals.decide", { cardId, approve, hasNote: note !== undefined }, async () => {
      const result = await decideAndApplyApproval({ approvals, applyMemory: applyMemoryForCard }, { cardId, approve, note });
      await usageWrite({ flag: "F08", botId: "__approvals__", event: "metric", outcome: result.applyState === "failed" ? "fail" : result.status === "applied" ? "ok" : "fail", value: { cardId, approve, status: result.status, applyState: result.applyState, applyReason: result.applyReason } });
      return result;
    });
  });
}
