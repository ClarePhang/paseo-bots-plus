// server/rpc/library.ts
/** A1 领域拆分：library.skills.*（F12/F14）与 library.mcp.*（F13）十二个 handler——自 index.server.ts 纯移动后增量。 */
import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  libraryMcpAddRpc,
  libraryMcpEnableRpc,
  libraryMcpListRpc,
  libraryMcpProbeRpc,
  libraryMcpSecretSetRpc,
  libraryMcpReviewRpc,
  librarySkillsAddRpc,
  librarySkillsImportRpc,
  librarySkillsEnableRpc,
  librarySkillsLearnRpc,
  librarySkillsListRpc,
  librarySkillsReviewRpc,
} from "../../shared/contracts.ts";
import { addSkill, disableSkill, enableSkill, learnCapture, listSkills, listSkillsDetailed, reviewSkill } from "../library.ts";
import { addMcp, listMcp, mcpReviewCurrent, reviewMcp, setMcpEnabled, setMcpToolsSnapshot } from "../library-mcp.ts";
import { configuredSecretKeys, maskSecretValues } from "../mcp-secrets.ts";
import { probeMcpTools } from "../mcp-probe.ts";
import { listBots } from "../registry.ts";
import { appendAudit } from "../audit.ts";
import { fetchSkillSource } from "../skill-import.ts";
import type { RpcHandlerDeps } from "./context.ts";
import { bizError, clipBizMessage } from "../../shared/biz-error.ts";

const requireFlag = (on: boolean, id: string) => {
  if (!on) throw bizError("E_LIB_FLAG_OFF", `${id} 未启用：library 面 fail-closed（开启后重试）`, { flag: id });
};

export function registerLibraryRpc(server: PluginServerContext, deps: RpcHandlerDeps): void {
  const { libraryDir, auditMutation, mcpSecrets } = deps;

  // ── library.skills.*（F12/F14 接线批，2026-12-09）：评审门 + 注入扫描 + 审计双行 ──
  server.handle(librarySkillsListRpc, async () => {
    requireFlag(await deps.f12On(), "F12");
    return { skills: await listSkillsDetailed(libraryDir) };
  });
  server.handle(librarySkillsAddRpc, async (input) => {
    requireFlag(await deps.f12On(), "F12");
    return auditMutation("library.skills.add", { id: input.id, origin: input.origin }, async () => ({
      skill: await addSkill(libraryDir, input),
    }));
  });
  server.handle(librarySkillsReviewRpc, async ({ id }) => {
    requireFlag(await deps.f12On(), "F12");
    return auditMutation("library.skills.review", { id }, async () => reviewSkill(libraryDir, id));
  });
  server.handle(librarySkillsEnableRpc, async ({ id, enabled }) => {
    requireFlag(await deps.f12On(), "F12");
    return auditMutation("library.skills.enable", { id, enabled }, async () => {
      if (enabled) await enableSkill(libraryDir, id);
      else await disableSkill(libraryDir, id);
      const skill = (await listSkills(libraryDir)).find((e) => e.id === id);
      if (!skill) throw bizError("E_SKILL_NOT_FOUND", `skill 不存在：${id}`, { id });
      return { skill };
    });
  });
  // C2：技能来源导入——绝不免审：addSkill 落库即 enabled=false/reviewedSha=null，须 review+enable 后才可注入。
  server.handle(librarySkillsImportRpc, async ({ source, selected }) => {
    requireFlag(await deps.f12On(), "F12");
    await appendAudit(deps.auditDir, { ts: new Date().toISOString(), actor: "user", action: "library.skills.fetch", phase: "intent", payload: { source, selected: selected ?? null } });
    try {
      const fetched = await fetchSkillSource(source);
      const wanted = selected && selected.length > 0 ? new Set(selected) : null;
      const skipped = [...fetched.skipped];
      const imported = [];
      const existing = new Set((await listSkills(libraryDir)).map((e) => e.id));
      for (const c of fetched.candidates) {
        if (wanted && !wanted.has(c.id)) continue;
        if (existing.has(c.id)) {
          skipped.push({ id: c.id, reason: bizError("E_SKILL_SKIP_EXISTS", "技能 id 已存在，未覆盖").message });
          continue;
        }
        try {
          const entry = await auditMutation("library.skills.import", { id: c.id, source, revision: fetched.revision }, async () =>
            addSkill(libraryDir, { id: c.id, title: c.id, description: c.description, body: c.body, origin: "import", resources: c.resources.map((r) => ({ path: r.path, data: r.data })) }));
          imported.push(entry);
          existing.add(c.id);
        } catch (error) {
          skipped.push({ id: c.id, reason: error instanceof Error ? clipBizMessage(error.message, 160) : bizError("E_SKILL_SKIP_ITEM_FAILED", "导入失败").message });
        }
      }
      if (wanted) {
        const foundIds = new Set(fetched.candidates.map((c) => c.id));
        for (const id of wanted) if (!foundIds.has(id)) skipped.push({ id, reason: bizError("E_SKILL_SKIP_NOT_FOUND", "来源中未发现该技能").message });
      }
      await appendAudit(deps.auditDir, {
        ts: new Date().toISOString(),
        actor: "user",
        action: "library.skills.fetch",
        phase: "result",
        payload: { source, ok: true, importedCount: imported.length, skippedCount: skipped.length, revision: fetched.revision },
      });
      return { imported, skipped, revision: fetched.revision };
    } catch (error) {
      await appendAudit(deps.auditDir, { ts: new Date().toISOString(), actor: "user", action: "library.skills.fetch", phase: "result", payload: { source, ok: false, error: String(error instanceof Error ? error.message : error).slice(0, 200) } });
      throw error;
    }
  });

  server.handle(librarySkillsLearnRpc, async ({ botId, title, description, body }) => {
    requireFlag(await deps.f14On(), "F14");
    return auditMutation("library.skills.learn", { botId, title }, async () => ({
      skill: await learnCapture(libraryDir, { botId, title, description, body }),
    }));
  });

  // ── library.mcp.*（F13）：pin/工具描述快照/变更重审；v1 不联网探测 ──
  server.handle(libraryMcpListRpc, async () => {
    requireFlag(await deps.f13On(), "F13");
    const list = await listMcp(libraryDir);
    const servers = [];
    for (const srv of list) {
      const doc = await mcpSecrets.get(srv.id);
      servers.push({ ...srv, reviewCurrent: mcpReviewCurrent(srv), secretConfigured: configuredSecretKeys(srv, doc) });
    }
    return { servers };
  });
  server.handle(libraryMcpAddRpc, async (input) => {
    requireFlag(await deps.f13On(), "F13");
    return auditMutation("library.mcp.add", { id: input.id, transport: input.transport }, async () => ({
      server: await addMcp(libraryDir, input),
    }));
  });
  /** 库条目评审/启停后，把引用了该 id 的 bot 主聊天热同步（一次 listBots）。 */
  const resyncBotsUsingMcp = async (api: import("../paseo-types.ts").PaseoApi, mcpId: string, trigger: string): Promise<void> => {
    const rows = await listBots(deps.registryDir, await deps.hostFlags());
    for (const r of rows) {
      if (r.bot.mcpServerIds.includes(mcpId)) await deps.syncLibraryMcpSafe(api, r.bot.id, trigger);
    }
  };
  server.handle(libraryMcpReviewRpc, async ({ id }, context) => {
    requireFlag(await deps.f13On(), "F13");
    const out = await auditMutation("library.mcp.review", { id }, async () => reviewMcp(libraryDir, id));
    await resyncBotsUsingMcp(context.paseo, id, "library.mcp.review");
    return out;
  });
  server.handle(libraryMcpProbeRpc, async ({ id }) => {
    requireFlag(await deps.f13On(), "F13");
    const entry = (await listMcp(libraryDir)).find((srv) => srv.id === id);
    if (!entry) throw bizError("E_MCP_NOT_FOUND", `MCP 不存在：${id}`, { id });
    const doc = await mcpSecrets.get(id);
    const missingEnv = entry.envKeys.filter((k) => !doc.env[k]);
    const missingHdr = (entry.headerKeys ?? []).filter((k) => !doc.headers[k]);
    if (missingEnv.length > 0 || missingHdr.length > 0) {
      throw bizError("E_MCP_SECRET_INCOMPLETE", `秘密值未配置齐（缺 env: ${missingEnv.join(",") || "无"}；header: ${missingHdr.join(",") || "无"}）——请先在「密钥」中填写`, { env: missingEnv.join(",") || "-", hdr: missingHdr.join(",") || "-" });
    }
    const env = Object.fromEntries(entry.envKeys.map((k) => [k, doc.env[k]]));
    const headers = Object.fromEntries((entry.headerKeys ?? []).map((k) => [k, doc.headers[k]]));
    // 审计先于动作：intent 先落盘再 spawn/联网探测；错误信息先过 maskSecretValues 再进审计与抛出
    return auditMutation("library.mcp.probe", { id, transport: entry.transport }, async () => {
      try {
        const tools = await probeMcpTools({
          transport: entry.transport,
          command: entry.command,
          url: entry.url,
          env,
          headers,
          egress: entry.egress,
        });
        const server = await setMcpToolsSnapshot(libraryDir, id, tools);
        return { server, toolCount: tools.length };
      } catch (error) {
        throw new Error(maskSecretValues(error instanceof Error ? error.message : String(error), { ...env, ...headers }));
      }
    });
  });
  server.handle(libraryMcpEnableRpc, async ({ id, enabled }, context) => {
    requireFlag(await deps.f13On(), "F13");
    const out = await auditMutation("library.mcp.enable", { id, enabled }, async () => ({
      server: await setMcpEnabled(libraryDir, id, enabled),
    }));
    await resyncBotsUsingMcp(context.paseo, id, "library.mcp.enable");
    return out;
  });

  server.handle(libraryMcpSecretSetRpc, async ({ id, env, headers }, context) => {
    requireFlag(await deps.f13On(), "F13");
    // auditMutation 包内做白名单校验与值校验：intent/result 只记键名，绝不记录密钥值
    const out = await auditMutation(
      "library.mcp.secret.set",
      { id, envKeys: Object.keys(env ?? {}).sort(), headerKeys: Object.keys(headers ?? {}).sort() },
      async () => {
        const entry = (await listMcp(libraryDir)).find((srv) => srv.id === id);
        if (!entry) throw bizError("E_MCP_NOT_FOUND", `MCP 不存在：${id}`, { id });
        const badEnv = Object.keys(env ?? {}).filter((k) => !entry.envKeys.includes(k));
        const badHdr = Object.keys(headers ?? {}).filter((k) => !(entry.headerKeys ?? []).includes(k));
        if (badEnv.length > 0 || badHdr.length > 0) {
          throw bizError("E_MCP_SECRET_KEY_DENIED", `密钥键不在条目白名单（envKeys/headerKeys）内，已拒绝：${[...badEnv, ...badHdr].join(", ")}`, { keys: [...badEnv, ...badHdr].join(", ") });
        }
        const saved = await mcpSecrets.set(id, { ...(env !== undefined ? { env } : {}), ...(headers !== undefined ? { headers } : {}) });
        return { ok: true as const, configured: configuredSecretKeys(entry, saved) };
      },
    );
    await resyncBotsUsingMcp(context.paseo, id, "library.mcp.secret.set");
    return out;
  });
}
