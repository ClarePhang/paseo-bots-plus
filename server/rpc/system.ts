// server/rpc/system.ts
/** A1 领域拆分：doctor.run / compat.import|export / audit.tail / usage.weekly——自 index.server.ts 纯移动。 */
import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  auditTailRpc,
  compatExportUpstreamRpc,
  compatImportUpstreamRpc,
  doctorRunRpc,
  usageWeeklyRpc,
} from "../../shared/contracts.ts";
import { FLAGS } from "../../shared/flags.ts";
import { computeFlags } from "../flag-engine.ts";
import { createBot, getBot } from "../registry.ts";
import { exportUpstream, importUpstream } from "../compat.ts";
import { collectDoctor } from "../doctor.ts";
import { collectDaemonExposure } from "../daemon-exposure.ts";
import { appendAudit, tailLines } from "../audit.ts";
import { assertModeIdSafe } from "../policy-gate.ts";
import { currentWeek, verdict, weeklyStats } from "../usage.ts";
import type { RpcHandlerDeps } from "./context.ts";

export function registerSystemRpc(server: PluginServerContext, deps: RpcHandlerDeps): void {
  const { hostFlags, registryDir, auditDir, usageDir, auditMutation, usageWrite } = deps;

  server.handle(doctorRunRpc, async () => {
    const host = await hostFlags();
    const circuitStates: Record<string, string> = {};
    for (const s of await deps.scheduler.states()) {
      circuitStates[`${s.botId}/${s.routineId}`] = s.state;
    }
    const report = await collectDoctor({
      auditDir,
      botFlags: {},
      hostFlags: host,
      defs: FLAGS,
      circuitStates,
      bridgeHealth: await deps.bridgeHealth(),
      environment: await collectDaemonExposure(),
    });
    await usageWrite({ flag: "F16", botId: "__doctor__", event: "triggered", outcome: "ok" });
    await usageWrite({ flag: "F11", botId: "__doctor__", event: "metric", outcome: report.bridgeHealth.audit ? "fail" : "ok", value: { chainBrokenAt: report.bridgeHealth.audit ?? null } });
    return {
      flags: report.flags,
      auditTail: report.auditTail,
      circuitStates: report.circuitStates,
      bridgeHealth: report.bridgeHealth,
      unimplementedFlags: report.unimplementedFlags,
      environment: report.environment,
    };
  });

  server.handle(compatImportUpstreamRpc, async ({ json }, context) => {
    const bot = await importUpstream(json);
    const host = await hostFlags();
    const f10 = computeFlags({}, host).find((f) => f.id === "F10")?.effective ?? true;
    try {
      assertModeIdSafe(bot.provider, bot.modeId, f10);
    } catch {
      // 上游危险 modeId：归一化为 null（provision 走 provider 安全兜底），拒绝理由入审计
      bot.modeId = null;
      await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "clamp", action: "clamp.rejected", payload: { botId: bot.id, key: "modeId(import)", valueKind: "上游导入档位", provider: bot.provider } });
    }
    // L8（2026-11-30 全量审查）：compat.import 与其他变更类动作同走 intent+result 双行审计（§3.4 口径）。
    const created = await auditMutation("compat.import", { botId: bot.id }, () => createBot(registryDir, bot));
    void deps.settings;
    deps.syncImTargetsSafe("compat.import");
    void context;
    return { botId: created.id };
  });

  server.handle(compatExportUpstreamRpc, async ({ id }) => {
    const row = await getBot(registryDir, id, {});
    if (!row) throw new Error(`bot 不存在：${id}`);
    // 单次编码：exportUpstream 返回对象（C·复核 ⑨.1 双重编码修复）
    return { json: JSON.stringify(exportUpstream(row.bot), null, 2) };
  });

  server.handle(auditTailRpc, async ({ n }) => {
    return { lines: await tailLines(auditDir, n) };
  });

  // P4·F15 周评审：宿主级只读聚合（无审计/无写路径）；week 缺省=当前 ISO 周。
  server.handle(usageWeeklyRpc, async ({ week }) => {
    const target = week ?? currentWeek();
    const stats = await weeklyStats(usageDir, target);
    return {
      week: target,
      stats,
      verdicts: verdict(stats).map(({ flag, verdict: v, code }) => ({ flag, verdict: v, code })),
    };
  });
}
