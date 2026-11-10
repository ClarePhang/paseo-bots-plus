import { defineSettings } from "@getpaseo/plugin";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import path from "node:path";
import { z } from "zod";
import {
  auditTailRpc,
  botsArchiveRpc,
  botsCreateRpc,
  botsGetRpc,
  botsListRpc,
  botsSendRpc,
  botsUpdateRpc,
  compatExportUpstreamRpc,
  compatImportUpstreamRpc,
  doctorRunRpc,
  flagsListRpc,
  flagsSetRpc,
} from "./shared/contracts.ts";
import { FLAGS, FLAG_BY_ID } from "./shared/flags.ts";
import { auditDir, dataRoot, registryDir, runsDir, journalDir, usageDir } from "./server/paths.ts";
import { appendAudit, tailLines } from "./server/audit.ts";
import { readJson } from "./server/storage.ts";
import { computeFlags, recordUsage } from "./server/flag-engine.ts";
import { archiveBot, createBot, getBot, listBots, updateBot } from "./server/registry.ts";
import { exportUpstream, importUpstream } from "./server/compat.ts";
import { collectDoctor } from "./server/doctor.ts";
import { loadHostFlags, saveHostFlag } from "./server/host-flags.ts";
import { sharedConnection } from "./server/daemon-client.ts";
import { decision } from "./server/policy-gate.ts";
import { provisionPrimaryChat, sendPrompt } from "./server/executor.ts";
import { Scheduler, type RoutineRef } from "./server/scheduler.ts";
import { ApprovalService } from "./server/approvals.ts";

const hostFlagsFile = path.join(dataRoot, "flags.json");

const botsPlusSettings = defineSettings({
  id: "bots-plus",
  scope: "host",
  version: 1,
  schema: z
    .object({
      botDefaults: z
        .object({ provider: z.string().default(""), model: z.string().nullable().default("") })
        .strict()
        .default({ provider: "", model: null }),
    })
    .strict(),
});

/** F10 开启时的创建/更新 clamp（v1.3 规则③；①modeId/②preapproved 的实现随 P1 补，此处为 providerOptions 规则）。 */
function clampProviderOptions(providerOptions: Record<string, unknown>, f10Effective: boolean) {
  if (!f10Effective) return;
  if ("approval_policy" in providerOptions && providerOptions.approval_policy === "never") {
    throw new Error("F10 开启：providerOptions.approval_policy='never' 会关闭审批网关，已拒绝（clamp 规则③）");
  }
}

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(botsPlusSettings);

  const hostFlags = () => loadHostFlags(hostFlagsFile);
  const bridgeHealth = async () => {
    const host = await hostFlags();
    const states = computeFlags({}, host);
    const on = (id: string) => (states.find((s) => s.id === id)?.effective ? "ready" : "未启用");
    return { "paseo-im(F20)": on("F20"), "observatory(F17)": on("F17") } as Record<string, string>;
  };

  server.handle(botsListRpc, async () => {
    const host = await hostFlags();
    const rows = await listBots(registryDir, host);
    return {
      bots: rows.map(({ bot, flags }) => ({
        id: bot.id,
        name: bot.name,
        title: bot.title,
        archived: bot.archived,
        effectiveFlags: Object.fromEntries(flags.map((f) => [f.id, f.effective])),
        unmetRequires: Object.fromEntries(flags.filter((f) => f.requiresUnmet.length > 0).map((f) => [f.id, f.requiresUnmet])),
        source: "registry",
      })),
    };
  });

  server.handle(botsGetRpc, async ({ id }) => {
    const host = await hostFlags();
    const row = await getBot(registryDir, id, host);
    if (!row) throw new Error(`bot 不存在：${id}`);
    return {
      bot: row.bot,
      effectiveFlags: Object.fromEntries(row.flags.map((f) => [f.id, f.effective])),
    };
  });

  server.handle(botsCreateRpc, async ({ bot: input }, context) => {
    const host = await hostFlags();
    const f10 = computeFlags({}, host).find((f) => f.id === "F10")?.effective ?? true;
    clampProviderOptions(input.providerOptions ?? {}, f10);
    const bot = await createBot(registryDir, input);
    await recordUsage(usageDir, { flag: "F01", botId: bot.id, event: "metric", value: "create" });
    await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action: "bots.create", payload: { botId: bot.id } });
    // walking skeleton：create 即幂等建主聊天（失败不回滚创建，doctor 可见）。
    try {
      const provisioned = await provisionPrimaryChat(context.paseo, bot, (botId, patch) =>
        updateBot(registryDir, { id: botId, ...patch }, bot.revision),
      );
      return { bot: provisioned.bot };
    } catch (error) {
      await appendAudit(auditDir, {
        ts: new Date().toISOString(),
        actor: "provision",
        action: "provision.failed",
        payload: { botId: bot.id, error: String(error) },
      });
      return { bot };
    }
  });

  server.handle(botsUpdateRpc, async ({ bot: patch, expectedRevision }) => {
    const host = await hostFlags();
    const f10 = computeFlags({}, host).find((f) => f.id === "F10")?.effective ?? true;
    if (patch.providerOptions) clampProviderOptions(patch.providerOptions, f10);
    const bot = await updateBot(registryDir, patch, expectedRevision);
    await recordUsage(usageDir, { flag: "F01", botId: bot.id, event: "metric", value: "update" });
    await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action: "bots.update", payload: { botId: bot.id, revision: bot.revision } });
    return { bot };
  });

  server.handle(botsArchiveRpc, async ({ id }) => {
    const ok = await archiveBot(registryDir, id);
    await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action: "bots.archive", payload: { botId: id, ok } });
    return { ok };
  });

  // walking skeleton：幂等建主聊天 → 发 prompt（执行=平台，插件只投递）。
  server.handle(botsSendRpc, async ({ botId, text }, context) => {
    const host = await hostFlags();
    const row = await getBot(registryDir, botId, host);
    if (!row) throw new Error(`bot 不存在：${botId}`);
    const provisioned = await provisionPrimaryChat(context.paseo, row.bot, (id, patch) =>
      updateBot(registryDir, { id, ...patch }, row.bot.revision),
    );
    await appendAudit(auditDir, {
      ts: new Date().toISOString(),
      actor: "user",
      action: "bots.send",
      payload: { botId, primaryChatId: provisioned.primaryChatId },
    });
    await sendPrompt(context.paseo, provisioned.primaryChatId, text);
    await recordUsage(usageDir, { flag: "F02", botId, event: "triggered", outcome: "ok" });
    return { workspaceId: provisioned.workspaceId, primaryChatId: provisioned.primaryChatId };
  });

  // F10/F08 执行点 v0：permission.before 分类→审计→白名单 read 自动 allow；其余留 UI。
  server.addHook("agent.permission.before", async ({ agent, request }) => {
    const host = await hostFlags();
    const f10 = computeFlags({}, host).find((f) => f.id === "F10")?.effective ?? true;
    const rows = await listBots(registryDir, host);
    const row = rows.find((r) => r.bot.primaryChatId === agent.id);
    const tool = "tool" in request && typeof request.tool === "object" && request.tool !== null && "name" in request.tool
      ? String((request.tool as { name: unknown }).name)
      : undefined;
    const serverName = "server" in request && typeof request.server === "string" ? request.server : undefined;
    if (!row) return;
    const d = decision(row.bot, serverName, tool, f10);
    await appendAudit(auditDir, {
      ts: new Date().toISOString(),
      actor: "policyGate",
      action: "permission.before",
      payload: { botId: row.bot.id, agentId: agent.id, tool, cls: d.cls, respond: d.respond },
    });
    if (d.respond === "allow") {
      const conn = await sharedConnection();
      await conn.api.agents.ref(agent.id).respondToPermission({
        requestId: "requestId" in request && typeof request.requestId === "string" ? request.requestId : "",
        response: { behavior: "allow" },
      });
    }
  });

  server.handle(flagsListRpc, async ({ botId }) => {
    const host = await hostFlags();
    const botFlags = botId ? (await getBot(registryDir, botId, host))?.bot.flags ?? {} : {};
    return {
      flags: computeFlags(botFlags, host, FLAGS).map((s) => ({
        id: s.id,
        effective: s.effective,
        source: s.source,
        requiresUnmet: s.requiresUnmet,
      })),
    };
  });

  server.handle(flagsSetRpc, async ({ scope, botId, id, value }) => {
    if (!FLAG_BY_ID.has(id)) throw new Error(`未知 flag：${id}`);
    if (scope === "host") {
      const updated = await saveHostFlag(hostFlagsFile, id, value);
      return { ok: id in updated };
    }
    if (!botId) throw new Error("scope=bot 需要 botId");
    const current = await getBot(registryDir, botId, {});
    if (!current) throw new Error(`bot 不存在：${botId}`);
    const flags = { ...current.bot.flags };
    if (value === null) delete flags[id];
    else flags[id] = value;
    const bot = await updateBot(registryDir, { id: botId, flags }, current.bot.revision);
    return { ok: bot.flags[id] === value };
  });

  server.handle(doctorRunRpc, async () => {
    const host = await hostFlags();
    const report = await collectDoctor({
      auditDir,
      botFlags: {},
      hostFlags: host,
      defs: FLAGS,
      bridgeHealth: await bridgeHealth(),
    });
    return {
      flags: report.flags,
      auditTail: report.auditTail,
      circuitStates: report.circuitStates,
      bridgeHealth: report.bridgeHealth,
    };
  });

  server.handle(compatImportUpstreamRpc, async ({ json }) => {
    const bot = await importUpstream(json);
    const created = await createBot(registryDir, bot);
    void settings;
    return { botId: created.id };
  });

  server.handle(compatExportUpstreamRpc, async ({ id }) => {
    const row = await getBot(registryDir, id, {});
    if (!row) throw new Error(`bot 不存在：${id}`);
    return { json: JSON.stringify(exportUpstream(row.bot), null, 2) };
  });

  server.handle(auditTailRpc, async ({ n }) => {
    return { lines: await tailLines(auditDir, n) };
  });

  // ── P1 集成：scheduler（铁律 5：不依赖 App；自建 tick）+ approvals ──
  const approvals = new ApprovalService({ auditDir, timelineAppend: undefined });
  const runStateFile = (botId: string, routineId: string) => path.join(runsDir, botId, routineId, "state.json");
  const scheduler = new Scheduler({
    runsDir,
    auditDir,
    usageDir,
    journalDir,
    proposals: { createProposal: (input) => approvals.propose(input) },
    enabledRoutines: async () => {
      const host = await hostFlags();
      const f05 = computeFlags({}, host).find((f) => f.id === "F05")?.effective ?? true;
      if (!f05) return [];
      const rows = await listBots(registryDir, host);
      return rows
        .filter((r) => !r.bot.archived && r.bot.primaryChatId)
        .flatMap((r) =>
          r.bot.routines
            .filter((rt) => rt.enabled)
            .map((rt) => ({
              botId: r.bot.id,
              botName: r.bot.name,
              routine: {
                id: rt.id,
                name: rt.name,
                prompt: rt.prompt,
                schedule: rt.schedule as unknown,
                enabled: rt.enabled,
                circuitBreaker: rt.circuitBreaker,
                lease: rt.lease,
              },
            })),
        );
    },
    execute: async (botId, _routineId, prompt) => {
      const conn = await sharedConnection();
      const row = await getBot(registryDir, botId, {});
      if (!row?.bot.primaryChatId) throw new Error(`bot ${botId} 无主聊天（未 provision）`);
      await sendPrompt(conn.api, row.bot.primaryChatId, prompt);
      await recordUsage(usageDir, { flag: "F05", botId, event: "triggered", outcome: "ok" });
      // writeOccurred 真值在 policyGate/对账三层置位接入后由 run 管线写入；当前返回 false。
      return { writeOccurred: false };
    },
    isRunning: async (botId, routineId) => {
      const state = await readJson<{ state: string }>(runStateFile(botId, routineId));
      return state?.state === "running";
    },
    now: () => new Date(),
  });
  scheduler.start();

  return async () => {
    await scheduler.stop();
  };
}

