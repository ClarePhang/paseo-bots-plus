// server/rpc/bots.ts
/** A1 领域拆分：bots.* 六个 handler（list/get/create/update/archive/send）——自 index.server.ts 纯移动。 */
import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  botsArchiveRpc,
  botsCreateRpc,
  botsGetRpc,
  botsListRpc,
  botsSendRpc,
  botsUpdateRpc,
} from "../../shared/contracts.ts";
import { computeFlags } from "../flag-engine.ts";
import { archiveBot, createBot, getBot, listBots, updateBot } from "../registry.ts";
import { readTeamsSafe } from "../teams.ts";
import { teamOfBot } from "../teams.ts";
import { appendAudit } from "../audit.ts";
import { captureBotSnapshot } from "../history.ts";
import { assertModeIdSafe, assertProviderOptionsSafe } from "../policy-gate.ts";
import { sendPrompt } from "../executor.ts";
import type { RpcHandlerDeps } from "./context.ts";
import { bizError } from "../../shared/biz-error.ts";

export function registerBotsRpc(server: PluginServerContext, deps: RpcHandlerDeps): void {
  const { hostFlags, registryDir, dataRoot, auditMutation, usageWrite, auditClampRejected, auditDir } = deps;

  server.handle(botsListRpc, async () => {
    const host = await hostFlags();
    const rows = await listBots(registryDir, host);
    const teams = await readTeamsSafe(dataRoot);
    return {
      bots: rows.map(({ bot, flags }) => ({
        id: bot.id,
        name: bot.name,
        title: bot.title,
        description: bot.description,
        archived: bot.archived,
        avatar: bot.avatar,
        effectiveFlags: Object.fromEntries(flags.map((f) => [f.id, f.effective])),
        unmetRequires: Object.fromEntries(flags.filter((f) => f.requiresUnmet.length > 0).map((f) => [f.id, f.requiresUnmet])),
        source: "registry",
        team: teamOfBot(teams, bot.id)?.id ?? null,
      })),
    };
  });

  server.handle(botsGetRpc, async ({ id }) => {
    const host = await hostFlags();
    const row = await getBot(registryDir, id, host);
    if (!row) throw bizError("E_BOT_NOT_FOUND", `bot 不存在：${id}`, { id });
    return {
      bot: row.bot,
      effectiveFlags: Object.fromEntries(row.flags.map((f) => [f.id, f.effective])),
    };
  });

  server.handle(botsCreateRpc, async ({ bot: input }, context) => {
    const host = await hostFlags();
    // server-owned 字段（provision 管辖）不接受客户端写入
    delete (input as Record<string, unknown>).workspaceId;
    delete (input as Record<string, unknown>).primaryChatId;
    delete (input as Record<string, unknown>).routineChatId;
    const f10 = computeFlags(input.flags ?? {}, host).find((f) => f.id === "F10")?.effective ?? true;
    // review 复核①：F11 锁死同样约束 bots.create 的 flags 载荷（仅拦显式 false；历史存储值不在此拦）。
    if ((input.flags ?? {})["F11"] === false) throw bizError("E_F11_FORCE_OFF", "F11 审计为铁律（先于动作+哈希链），不允许显式关闭");
    const poCheck = assertProviderOptionsSafe(input.provider, input.providerOptions, f10);
    if (poCheck.strippedKeys.length > 0) {
      await auditClampRejected({ botId: input.id, key: "providerOptions", valueKind: poCheck.strippedKeys.join(","), provider: input.provider });
    }
    try {
      assertModeIdSafe(input.provider, input.modeId ?? null, f10);
    } catch (error) {
      await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "clamp", action: "clamp.rejected", payload: { botId: input.id, key: "modeId", valueKind: input.modeId ?? "null", provider: input.provider } });
      throw error;
    }
    await auditMutation("bots.create", { botId: input.id }, async () => createBot(registryDir, input));
    const bot = await getBot(registryDir, input.id, {});
    if (!bot) throw new Error(`bot 创建后读取失败：${input.id}`);
    await usageWrite({ flag: "F01", botId: bot.bot.id, event: "metric", value: "create" });
    // create 即幂等建主聊天（失败不回滚创建，doctor 与详情页「初始化并打开主聊天」可重试）；provision 成败都有审计。
    try {
      const provisioned = await deps.provisionForBot(input.id, context.paseo);
      deps.syncImTargetsSafe("bots.create");
      return { bot: provisioned.bot, routineChatId: provisioned.routineChatId };
    } catch (error) {
      deps.syncImTargetsSafe("bots.create");
      await appendAudit(auditDir, {
        ts: new Date().toISOString(),
        actor: "provision",
        action: "provision.failed",
        payload: { botId: input.id, error: String(error) },
      });
      return { bot: bot.bot };
    }
  });

  server.handle(botsUpdateRpc, async ({ bot: patch, expectedRevision }, context) => {
    const host = await hostFlags();
    const current = await getBot(registryDir, patch.id, {});
    if (!current) throw bizError("E_BOT_NOT_FOUND", `bot 不存在：${patch.id}`, { id: patch.id });
    // server-owned 字段不接受客户端写入（provision 管辖）
    delete (patch as Record<string, unknown>).workspaceId;
    delete (patch as Record<string, unknown>).primaryChatId;
    delete (patch as Record<string, unknown>).routineChatId;
    const mergedFlags = { ...current.bot.flags, ...(patch.flags ?? {}) };
    // review 复核①：F11 锁死同样约束 bots.update 的 flags patch（仅拦 patch 显式引入的 false；
    // 历史存储值不拦——否则会让遗留 bot 的所有编辑失败）。
    if (patch.flags && patch.flags["F11"] === false) throw bizError("E_F11_FORCE_OFF", "F11 审计为铁律（先于动作+哈希链），不允许显式关闭");
    const f10 = computeFlags(mergedFlags, host).find((f) => f.id === "F10")?.effective ?? true;
    // M7（2026-11-30 全量审查）：provider 切换时 clamp 基准必须是目标 provider——用旧 provider 校验
    // 会错误拒绝合法配置（omp→codex 带 approval_policy），也可能放过对旧 provider 危险的值。
    const targetProvider = patch.provider ?? current.bot.provider;
    const poCheck = assertProviderOptionsSafe(targetProvider, patch.providerOptions, f10);
    if (poCheck.strippedKeys.length > 0) {
      await auditClampRejected({ botId: patch.id, key: "providerOptions", valueKind: poCheck.strippedKeys.join(","), provider: targetProvider });
    }
    if ("modeId" in patch) {
      const mergedModeId = patch.modeId ?? null;
      try {
        assertModeIdSafe(targetProvider, mergedModeId, f10);
      } catch (error) {
        await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "clamp", action: "clamp.rejected", payload: { botId: patch.id, key: "modeId", valueKind: mergedModeId ?? "null", provider: targetProvider } });
        throw error;
      }
    }
    // History 快照（02-design §3.9 ③）：仅 RPC 更新路径计；executor/compat 直调 updateBot 不经过此处。
    // U 批修正：updateBot **成功之后**才捕获（失败的更新不留快照——快照记录的是 update 前状态，
    // update 失败则该状态并未被改写，无需版本），且 best-effort——快照故障不得阻断编辑。
    const bot = await auditMutation("bots.update", { botId: patch.id, revision: expectedRevision }, async () => {
      const updated = await updateBot(registryDir, patch, expectedRevision);
      if (patch.flags && "F12" in patch.flags) {
        await deps.cleanupF12InactiveSkillsSafe("bot", updated.id, "bots.update.F12").catch((e) =>
          console.warn("[skills] F12 关闭清理副本失败：", String(e).slice(0, 120)),
        );
      }
      return updated;
    });
    try {
      await captureBotSnapshot(deps.historyDir, current.bot, Date.now());
    } catch (error) {
      console.warn(`[history] 快照落盘失败（best-effort 跳过）：bot=${patch.id}：${String(error).slice(0, 160)}`);
    }
    await usageWrite({ flag: "F01", botId: bot.id, event: "metric", value: "update" });
    if (patch.mcpServerIds !== undefined) await deps.syncLibraryMcpSafe(context.paseo, bot.id, "bots.update");
    deps.syncImTargetsSafe("bots.update");
    return { bot };
  });

  server.handle(botsArchiveRpc, async ({ id, archived }) => {
    const ok = await auditMutation("bots.archive", { botId: id, archived }, async () => archiveBot(registryDir, id, archived));
    deps.syncImTargetsSafe("bots.archive");
    return { ok };
  });

  // walking skeleton：幂等建主聊天（text 可选：不传 text 仅初始化不发消息）→ 发 prompt。
  // M18：整个 body 包 auditMutation——intent 先于 provisionForBot 落盘；无 text 纯初始化也有 intent+result 双行；审计不含 prompt 原文。
  server.handle(botsSendRpc, async ({ botId, text }, context) => {
    return auditMutation("bots.send", { botId, hasText: text !== undefined }, async () => {
      const provisioned = await deps.provisionForBot(botId, context.paseo);
      if (!text || text.trim().length === 0) {
        return { workspaceId: provisioned.workspaceId, primaryChatId: provisioned.primaryChatId };
      }
      await sendPrompt(context.paseo, provisioned.primaryChatId, text);
      await usageWrite({ flag: "F02", botId, event: "triggered", outcome: "ok" });
      return { workspaceId: provisioned.workspaceId, primaryChatId: provisioned.primaryChatId };
    });
  });
}
