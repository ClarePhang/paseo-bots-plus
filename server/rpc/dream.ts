// server/rpc/dream.ts
/** A1 领域拆分：dream.run/apply（F26）与 nightmare.run（F34）——两个模型驱动面，自 index.server.ts 纯移动。 */
import type { PluginServerContext } from "@getpaseo/plugin/server";
import fs from "node:fs/promises";
import path from "node:path";
import { dreamApplyRpc, dreamRunRpc, nightmareRunRpc } from "../../shared/contracts.ts";
import { computeFlags } from "../flag-engine.ts";
import { getBot } from "../registry.ts";
import { tailRuns, type RunRecord } from "../scheduler.ts";
import { runDream, applyDream, dreamMemoryPort, daemonDreamModel, type DreamDeps } from "../dream.ts";
import { runNightmare } from "../nightmare.ts";
import { memoryPaths } from "../memory.ts";
import { readJson, withFileLock } from "../storage.ts";
import { sharedConnection } from "../daemon-client.ts";
import { workspaceDir } from "../paths.ts";
import { approvalCardFile } from "../approvals.ts";
import type { RpcHandlerDeps } from "./context.ts";
import { bizError } from "../../shared/biz-error.ts";

export function registerDreamRpc(server: PluginServerContext, deps: RpcHandlerDeps): void {
  const { hostFlags, registryDir, dataRoot, runsDir, auditMutation, usageWrite, approvals } = deps;

  const f26On = async (botId: string): Promise<boolean> => {
    const host = await hostFlags();
    const row = await getBot(registryDir, botId, {});
    const botFlags = row?.bot.flags ?? {};
    return computeFlags(botFlags, host).find((f) => f.id === "F26")?.effective ?? false;
  };
  const dreamDepsFor = async (botId: string): Promise<DreamDeps> => {
    const row = await getBot(registryDir, botId, {});
    if (!row) throw bizError("E_BOT_NOT_FOUND", `bot 不存在：${botId}`, { id: botId });
    const modelSpec = { provider: row.bot.provider, model: row.bot.dreamModel ?? row.bot.model ?? "", cwd: workspaceDir(botId) };
    return {
      botId,
      memory: dreamMemoryPort(memoryPaths(botId, dataRoot)),
      // 模型连接惰性建立：applyDream 只用 memory/approvals（不经 daemon），runDream 真正调模型时才连。
      model: {
        complete: async (prompt: string) => daemonDreamModel(await sharedConnection(), modelSpec).complete(prompt),
      },
      proposals: { createProposal: (input) => approvals.propose(input) },
      approvals: { loadCard: (cardId) => readJson(path.join(dataRoot, "approvals", botId, `${cardId}.json`)) },
      record: (e) => usageWrite({ flag: "F15", botId, event: "triggered", outcome: e.outcome, latencyMs: e.latencyMs, value: "dream.run" }),
    };
  };
  server.handle(dreamRunRpc, async ({ botId }) => {
    if (!(await f26On(botId))) throw bizError("E_F26_OFF", "F26 未启用（dream 默认关，手动开验证）");
    return auditMutation("dream.run", { botId }, async () => runDream(await dreamDepsFor(botId)));
  });
  server.handle(dreamApplyRpc, async ({ botId, cardId }) => {
    if (!(await f26On(botId))) throw bizError("E_F26_OFF", "F26 未启用（dream 默认关，手动开验证）");
    // M18 / Q1：dream.apply 经 auditMutation 双行（intent 先于动作，result 在后），内部 apply.result 为补充行。
    return auditMutation("dream.apply", { botId, cardId }, () =>
      withFileLock(approvalCardFile(botId, cardId), async () => {
        const existing = await readJson<{ status?: string; applyState?: string }>(path.join(dataRoot, "approvals", botId, `${cardId}.json`));
        // 幂等门：已 applied 卡重试直接回报成功，绝不二次写回/归档搬移
        if (existing?.status === "approved" && existing.applyState === "applied") {
          return { applied: true, reason: "applied", archived: [] };
        }
        try {
          const r = await applyDream(await dreamDepsFor(botId), { cardId });
          if (existing?.status === "approved" || r.applied) {
            await approvals.recordApplyResult(cardId, r.applied, r.reason);
          }
          return r;
        } catch (error) {
          // 异常也落 applyState:"failed"（供审批页重试与恢复）后原样上抛（auditMutation 记 ok:false result）。
          if (existing?.status === "approved") {
            const message = (error instanceof Error ? error.message : String(error)).slice(0, 200) || "apply-error";
            await approvals.recordApplyResult(cardId, false, message).catch(() => {});
          }
          throw error;
        }
      }),
    );
  });

  // ── nightmare.run（F34 失败复盘）：手动触发；requires F04+F17 由 flag 闭包保证 ──
  server.handle(nightmareRunRpc, async ({ botId }) => {
    const host = await hostFlags();
    const row = await getBot(registryDir, botId, host);
    if (!row) throw bizError("E_BOT_NOT_FOUND", `bot 不存在：${botId}`, { id: botId });
    const f34 = computeFlags(row.bot.flags, host).find((f) => f.id === "F34")?.effective ?? false;
    if (!f34) throw bizError("E_F34_OFF", "F34 未启用：nightmare 复盘 fail-closed（开启后重试）");
    const model = row.bot.dreamModel ?? row.bot.model;
    if (!model) throw bizError("E_NIGHTMARE_NO_MODEL", `bot ${botId} 缺少模型，无法复盘`, { id: botId });
    const conn = await sharedConnection();
    const modelPort = daemonDreamModel(conn, { provider: row.bot.provider, model, cwd: (await import("../paths.ts")).workspaceDir(botId) });
    const pitfallDir = path.join(memoryPaths(botId, dataRoot).workspaceDir, "memory", "pitfalls");
    const memory = {
      writePitfall: async (id: string, text: string) => {
        await fs.mkdir(pitfallDir, { recursive: true });
        await fs.writeFile(path.join(pitfallDir, `${id}.md`), text, "utf8");
      },
      listPitfalls: async () => {
        try {
          return (await fs.readdir(pitfallDir)).filter((f) => f.endsWith(".md"));
        } catch {
          return [];
        }
      },
    };
    const runs: RunRecord[] = [];
    for (const routine of row.bot.routines) {
      runs.push(...(await tailRuns(runsDir, botId, routine.id, 10)));
    }
    return auditMutation("nightmare.run", { botId }, async () => {
      const result = await runNightmare({ botId, runs, memory, model: modelPort });
      await usageWrite({ flag: "F34", botId, event: "triggered", outcome: result.ok ? "ok" : "fail", latencyMs: result.latencyMs, value: result.reason ?? "pitfall" });
      return result;
    });
  });
}
