// server/rpc/teams.ts
/** A1 领域拆分：teams.* 六个 handler（F24 团队 CRUD + F31 团队包导入）——自 index.server.ts 纯移动。 */
import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  teamsArchiveRpc,
  teamsCreateRpc,
  teamsGetRpc,
  teamsImportPackRpc,
  teamsListRpc,
  teamsUpdateRpc,
} from "../../shared/contracts.ts";
import { computeFlags } from "../flag-engine.ts";
import { createBot, deleteBotForRollback, getBot } from "../registry.ts";
import { archiveTeam, createTeam, readTeams, readTeamsSafe, updateTeam } from "../teams.ts";
import { parseTeamPack } from "../team-pack.ts";
import type { RpcHandlerDeps } from "./context.ts";
import { bizError } from "../../shared/biz-error.ts";

const F24_OFF = "F24 未启用：团队面 fail-closed（开启后重试）";

export function registerTeamsRpc(server: PluginServerContext, deps: RpcHandlerDeps): void {
  const { hostFlags, registryDir, dataRoot, auditMutation, usageWrite } = deps;

  server.handle(teamsCreateRpc, async ({ team }, context) => {
    if (!(await deps.f24On())) throw bizError("E_F24_OFF", F24_OFF);
    const created = await auditMutation("teams.create", { teamId: team.id, leadId: team.leadId }, async () => createTeam(dataRoot, team));
    await usageWrite({ flag: "F24", botId: created.leadId, event: "metric", value: "teams.create" });
    void context;
    return { team: created };
  });

  server.handle(teamsListRpc, async () => {
    if (!(await deps.f24On())) throw bizError("E_F24_OFF", F24_OFF);
    return { teams: (await readTeams(dataRoot)).teams };
  });

  server.handle(teamsGetRpc, async ({ id }) => {
    if (!(await deps.f24On())) throw bizError("E_F24_OFF", F24_OFF);
    const team = (await readTeams(dataRoot)).teams.find((t) => t.id === id);
    if (!team) throw bizError("E_TEAM_NOT_FOUND", `team 不存在：${id}`, { id });
    return { team };
  });

  server.handle(teamsUpdateRpc, async ({ team: patch, expectedRevision }) => {
    if (!(await deps.f24On())) throw bizError("E_F24_OFF", F24_OFF);
    const updated = await auditMutation("teams.update", { teamId: patch.id, revision: expectedRevision }, async () => updateTeam(dataRoot, patch, expectedRevision));
    return { team: updated };
  });

  server.handle(teamsArchiveRpc, async ({ id, archived }) => {
    if (!(await deps.f24On())) throw bizError("E_F24_OFF", F24_OFF);
    const ok = await auditMutation("teams.archive", { teamId: id, archived }, async () => archiveTeam(dataRoot, id, archived));
    return { ok };
  });

  // ── teams.import（F31 团队包）：全量预校验后一次性创建；非锁定 flags 显式 false + routines paused + channels={} 强制 ──
  server.handle(teamsImportPackRpc, async ({ json }) => {
    const host = await hostFlags();
    const f31 = computeFlags({}, host).find((f) => f.id === "F31")?.effective ?? false;
    if (!f31) throw bizError("E_F31_OFF", "F31 未启用：团队包导入 fail-closed（开启后重试）");
    const now = new Date().toISOString();
    const pack = parseTeamPack(json, now);
    // 预校验：全部 id 不得与现有 bot/team 冲突（整体拒绝，不留半成品）
    for (const bot of pack.bots) {
      if (await getBot(registryDir, bot.id, host)) throw bizError("E_BOT_EXISTS", `bot 已存在：${bot.id}`, { id: bot.id });
    }
    // 含归档 team 一并拒绝：createTeam 的 findTeam 不看归档，预检漏归档会在 bot 已建后失败（半成品）
    if ((await readTeamsSafe(dataRoot)).teams.some((team) => team.id === pack.team.id)) {
      throw bizError("E_TEAM_EXISTS_ARCHIVED", `team 已存在（含归档）：${pack.team.id}`, { id: pack.team.id });
    }
    return auditMutation("teams.import", { teamId: pack.team.id, botIds: pack.bots.map((b) => b.id) }, async () => {
      const created: string[] = [];
      try {
        for (const bot of pack.bots) {
          await createBot(registryDir, bot);
          created.push(bot.id);
        }
        await createTeam(dataRoot, pack.team);
      } catch (error) {
        // M12：失败回滚本次新建的 bot 文件，避免半成品与重试「已存在」死锁
        for (const id of created) await deleteBotForRollback(registryDir, id).catch(() => {});
        throw error;
      }
      return { teamId: pack.team.id, botIds: pack.bots.map((b) => b.id) };
    });
  });
}
