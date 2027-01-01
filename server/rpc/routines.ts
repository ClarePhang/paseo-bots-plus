// server/rpc/routines.ts
/** A1 领域拆分：routines.status / runs.tail / routines.retry——自 index.server.ts 纯移动。 */
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { routinesRetryRpc, routinesStatusRpc, routinesTriggerRpc, runsTailRpc, webhookRotateSecretRpc } from "../../shared/contracts.ts";
import { computeFlags } from "../flag-engine.ts";
import { getBot, listBots } from "../registry.ts";
import { tailRuns, type RunRecord } from "../scheduler.ts";
import type { RpcHandlerDeps } from "./context.ts";
import { bizError } from "../../shared/biz-error.ts";

/** R2 复验补：全字段归一化——runId/state 合法即可保证整包可解析（client output.parseAsync 不再因缺字段 reject）。 */
function projectRun(s: RunRecord) {
  return {
    botId: s.botId,
    routineId: s.routineId,
    state: s.state,
    startedAt: s.startedAt ?? null,
    endedAt: s.endedAt ?? null,
    stopReason: s.stopReason ?? null,
    bridgeStopReason: s.bridgeStopReason ?? null,
    consecutiveFailures: typeof s.consecutiveFailures === "number" && Number.isFinite(s.consecutiveFailures) ? Math.max(0, Math.floor(s.consecutiveFailures)) : 0,
    lastFailureSig: s.lastFailureSig ?? null,
    writeOccurred: s.writeOccurred === true,
    summary: s.summary ?? null,
  };
}

export function registerRoutinesRpc(server: PluginServerContext, deps: RpcHandlerDeps): void {
  const { hostFlags, registryDir, runsDir, auditMutation } = deps;

  const routineAgentMap = async (botId?: string): Promise<Map<string, string | null>> => {
    const host = await hostFlags();
    const rows = await listBots(registryDir, host);
    const map = new Map<string, string | null>();
    for (const r of rows) {
      if (botId !== undefined && r.bot.id !== botId) continue;
      map.set(r.bot.id, r.bot.routineChatId ?? r.bot.primaryChatId ?? null);
    }
    return map;
  };

  server.handle(routinesStatusRpc, async ({ botId }) => {
    // R3：与 manifest 交集——routine 从 registry 删除后 state 文件仍在，投影面不给已删 routine 永久置顶/盖布。
    const inventory = await deps.routineInventoryOf();
    const live = new Set(
      inventory.flatMap((e) => ("routineId" in e ? [`${e.botId}/${e.routineId}`] : [])),
    );
    const rows = (await deps.scheduler.states()).filter(
      (s) => (botId === null || s.botId === botId) && live.has(`${s.botId}/${s.routineId}`),
    );
    const chatMap = await routineAgentMap();
    return { routines: rows.map((s) => ({ ...projectRun(s), agentId: chatMap.get(s.botId) ?? null })) };
  });

  server.handle(runsTailRpc, async ({ botId, routineId, limit }) => {
    const runs = await tailRuns(runsDir, botId, routineId, limit);
    const chatMap = await routineAgentMap(botId);
    return { runs: runs.map((r) => ({ ...projectRun(r), runId: r.runId, agentId: r.chatId ?? chatMap.get(botId) ?? null })) };
  });

  // ── routines.retry（F19 显式重试）：仅 interrupted；bot 生效值门控 + 审计双行 ──
  server.handle(routinesRetryRpc, async ({ botId, routineId }) => {
    const host = await hostFlags();
    const row = await getBot(registryDir, botId, host);
    if (!row) throw bizError("E_BOT_NOT_FOUND", `bot 不存在：${botId}`, { id: botId });
    const f19 = computeFlags(row.bot.flags, host).find((f) => f.id === "F19")?.effective ?? true;
    if (!f19) throw bizError("E_F19_OFF", "F19 未启用：Interrupted 显式重试 fail-closed（开启后重试）");
    return auditMutation("routines.retry", { botId, routineId }, async () => {
      const result = await deps.scheduler.retryInterrupted(botId, routineId);
      return { ok: result.ok, reason: result.reason };
    });
  });

  // 手动「立即运行一次」：F19 不门控（仅中断重试才用 F19），走 scheduler.triggerManual 同一闭环；先审计后执行。
  server.handle(routinesTriggerRpc, async ({ botId, routineId }) => {
    const host = await hostFlags();
    const row = await getBot(registryDir, botId, host);
    if (!row) throw bizError("E_BOT_NOT_FOUND", `bot 不存在：${botId}`, { id: botId });
    return auditMutation("routines.trigger", { botId, routineId }, async () => {
      const r = await deps.scheduler.triggerManual(botId, routineId);
      return { ok: r.ok, triggered: r.triggered, reason: r.reason };
    });
  });
  // L4 webhook.rotate-secret：审计仅记 {botId, routineId} 与 ok/hookId（外层 auditMutation 也只写 payload，不序列化 fn 返回值）；
  // secret 经闭包外带返回给已认证调用方，绝不进入 intent/result 审计行，也不写 .display 明文文件。
  server.handle(webhookRotateSecretRpc, async ({ botId, routineId }) => {
    const rotatedBox: { value: { hookId: string; secret: string; rotatedAt: string } | null } = { value: null };
    await auditMutation("webhook.rotate-secret", { botId, routineId }, async () => {
      const r = await deps.rotateWebhookSecret(botId, routineId);
      if (!r) throw new Error(`webhook hook 不存在或未启用：${botId}/${routineId}`);
      rotatedBox.value = r;
      return { ok: true, hookId: r.hookId };
    });
    return rotatedBox.value!;
  });
}
