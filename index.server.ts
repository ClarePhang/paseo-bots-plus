import { defineSettings } from "@getpaseo/plugin";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { botSchema, type Bot } from "./shared/bot-schema.ts";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  auditTailRpc,
  BRIDGE_OFF_SENTINEL,
  approvalsPendingRpc,
  approvalsProposeRpc,
  approvalsDecideRpc,
  botsArchiveRpc,
  botsCreateRpc,
  botsGetRpc,
  botsListRpc,
  botsSendRpc,
  botsUpdateRpc,
  compatExportUpstreamRpc,
  compatImportUpstreamRpc,
  doctorRunRpc,
  dreamApplyRpc,
  dreamRunRpc,
  flagsListRpc,
  flagsSetRpc,
  libraryMcpAddRpc,
  libraryMcpEnableRpc,
  libraryMcpListRpc,
  libraryMcpProbeRpc,
  libraryMcpSecretSetRpc,
  libraryMcpReviewRpc,
  librarySkillsAddRpc,
  librarySkillsEnableRpc,
  librarySkillsLearnRpc,
  librarySkillsListRpc,
  librarySkillsReviewRpc,
  memoryListRpc,
  memoryLogsDeleteRpc,
  memoryLogsListRpc,
  memoryLogsReadRpc,
  memoryReadRpc,
  memoryUndoRpc,
  memoryWriteRpc,
  nightmareRunRpc,
  routinesRetryRpc,
  routinesStatusRpc,
  runsTailRpc,
  teamsArchiveRpc,
  teamsCreateRpc,
  teamsGetRpc,
  teamsImportPackRpc,
  teamsListRpc,
  teamsUpdateRpc,
  usageWeeklyRpc,
} from "./shared/contracts.ts";
import { FLAGS } from "./shared/flags.ts";
import { auditDir, dataRoot, registryDir, runsDir, journalDir, usageDir, secretsDir, observatoryExportFile, paseoImTargetsFile, workspaceDir, relayStateFile } from "./server/paths.ts";
import { memoryPaths, syncDiskMemoryJournal } from "./server/memory.ts";
import { applyDream, dreamMemoryPort } from "./server/dream.ts";
import { ObservatoryBridge } from "./server/bridges/observatory.ts";
import { PaseoImBridge } from "./server/bridges/paseo-im.ts";
import { WebhookServer, fileSecretsStore } from "./server/webhook.ts";
import { appendAudit } from "./server/audit.ts";
import { readJson } from "./server/storage.ts";
import { computeFlags, recordUsage } from "./server/flag-engine.ts";
import { getBot, listBots, updateBot } from "./server/registry.ts";
import { readTeamsSafe, teamOfBot } from "./server/teams.ts";
import { historyDir } from "./server/history.ts";
import { buildRoutineSuccessNotification } from "./server/routine-notify.ts";
import { loadHostFlags } from "./server/host-flags.ts";
import { sharedConnection, closeSharedConnection } from "./server/daemon-client.ts";
import { assertModeIdSafe, assertProviderOptionsSafe, resolvePermission, loadPolicyFile, type PolicyFile } from "./server/policy-gate.ts";
import { BOT_LABEL, ROUTINE_ID_LABEL, createFreshRoutineChat, provisionPrimaryChat, sendPrompt } from "./server/executor.ts";
import { Relay, type RelayBotEntry } from "./server/relay.ts";
import { notifyApproval, notifyDecisionReceipt, notifyPermission, notifyRoutineFailure, permissionRefOf } from "./server/outbox.ts";
import { consumeDecisions, loadNotified, newDecisionsState, persistNotified, recordNotified } from "./server/decisions.ts";
import { botTools, createDelegationPort, DelegatedChats, permissionAllowResponse, resolveDelegatedOwner } from "./server/askbot.ts";
import type { BotTargetEntry } from "./server/bridges/paseo-im.ts";
import { Scheduler, isWebhookSchedule } from "./server/scheduler.ts";
import { ApprovalService } from "./server/approvals.ts";
import { weeklyStats } from "./server/usage.ts";
import { materializeSkills } from "./server/library.ts";
import { appendChatLog, buildTurnLogSummary } from "./server/logs.ts";
import { redactSecrets } from "./server/logs.ts";
import { extractLastReplyText, foldRunSummary } from "./server/turn-text.ts";
import { decideAndApplyApproval } from "./server/approval-coordinator.ts";
import { listMcp } from "./server/library-mcp.ts";
import { mcpSecretsStore, type McpSecretNamespaces } from "./server/mcp-secrets.ts";
import { buildLibraryMcpServers, syncBotLibraryMcp, type ChatMcpServerSpec } from "./server/mcp-inject.ts";
import type { PaseoApi } from "./server/paseo-types.ts";
import { presetsSettings } from "./shared/settings-presets.ts";
import { registerBotsRpc } from "./server/rpc/bots.ts";
import { registerTeamsRpc } from "./server/rpc/teams.ts";
import { registerRoutinesRpc } from "./server/rpc/routines.ts";
import { registerFlagsRpc } from "./server/rpc/flags.ts";
import { registerLibraryRpc } from "./server/rpc/library.ts";
import { registerMemoryRpc } from "./server/rpc/memory.ts";
import { registerDreamRpc } from "./server/rpc/dream.ts";
import { registerApprovalsRpc } from "./server/rpc/approvals.ts";
import { registerSystemRpc } from "./server/rpc/system.ts";
import type { RpcHandlerDeps } from "./server/rpc/context.ts";
import { randomUUID } from "node:crypto";
import { bizError } from "./shared/biz-error.ts";

const hostFlagsFile = path.join(dataRoot, "flags.json");
const libraryDir = path.join(dataRoot, "library");
const mcpSecrets = mcpSecretsStore(secretsDir);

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

/** F10 clamp（v1.3 三条）已收敛到 policy-gate 纯函数：assertModeIdSafe/assertProviderOptionsSafe（配置边界拒绝）+ executor safeModeId（provider-aware 替换投影）。 */

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(botsPlusSettings);
  // L3 修复（2026-11-30 本机实装发现）：client 的 useSettings(presetsSettings) 需要 server 侧同 id
  // 注册文档，否则设置页恒 "文档不可用"（client-only defineSettings 不够）。schema 单源 shared。
  server.registerSettings(presetsSettings);

  const hostFlags = () => loadHostFlags(hostFlagsFile);

  // ── F25/F33：bots-plus relay 工具面 + delegated chat 归属表（02 §3.10）──
  // Relay 惰性启动（首次 mountTools 才 listen）：F33 off 的部署零端口零 token（kill-switch 语义）。
  const delegatedChats = new DelegatedChats();
  /** D2：fresh 模式例行 chat 归属（agentId → bot/routine）；plugin.load 由 label 重建，避免权限 hook 漏归属。 */
  const freshChats = new Map<string, { botId: string; routineId: string }>();
  const auditAskbot = async (action: string, payload: Record<string, unknown>): Promise<void> => {
    await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "askbot", action, payload });
  };
  const relayListBots = async (): Promise<RelayBotEntry[]> => {
    const rows = await listBots(registryDir, await hostFlags());
    // list_bots 附加字段：bot → 所属 team id（仅信息展示，未归档 team；不依赖 F24 开关）。
    // T7：投影读走 safe（teams.json 损坏不拖垮 relay）。
    const teams = await readTeamsSafe(dataRoot);
    return rows.map(({ bot }) => ({ id: bot.id, name: bot.name, title: bot.title, description: bot.description, provider: bot.provider, model: bot.model, archived: bot.archived, team: teamOfBot(teams, bot.id)?.id ?? null }));
  };
  /** 三态门 per-bot 工具可见性：F33 off→∅；F25 off→list_bots；contactBots=off→再隐 ask_bot。未知 bot→∅（fail-closed）。 */
  const relayVisibleTools = async (botId: string): Promise<ReadonlySet<string> | null> => {
    const row = await getBot(registryDir, botId, await hostFlags());
    if (!row) return new Set<string>();
    const eff = (id: string) => row.flags.find((f) => f.id === id)?.effective ?? false;
    if (!eff("F33")) return new Set<string>();
    const visible = new Set<string>(["list_bots"]);
    if (eff("F25")) {
      visible.add("check_chat");
      if (row.bot.contactBots !== "off") visible.add("ask_bot");
    }
    return visible;
  };
  const relay: Relay = new Relay(
    { statePath: relayStateFile, listBots: relayListBots, visibleTools: relayVisibleTools },
    botTools(
      createDelegationPort({
        api: async () => (await sharedConnection()).api,
        getRow: async (botId) => getBot(registryDir, botId, await hostFlags()),
        listRows: async () => listBots(registryDir, await hostFlags()),
        audit: auditAskbot,
        usage: (entry) => usageWrite(entry).catch(() => {}),
        delegated: delegatedChats,
        mountTools: (botId, agentId) => relay.mountTools(botId, agentId),
        libraryServers: async (botId) => {
          const row = await getBot(registryDir, botId, await hostFlags());
          return row ? libraryServersForBot(row.bot) : {};
        },
      }),
    ),
  );

  /** §3.4 审计口径：intent + result 两行。intent 落盘失败阻断业务动作（审计先于动作）；
   * 业务已执行后 result 审计 I/O 失败只告警不改报 ok:false、不抛错诱导调用方重试（M11）。 */
  const auditMutation = async <T>(action: string, payload: Record<string, unknown>, fn: () => Promise<T>): Promise<T> => {
    await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action, phase: "intent", payload });
    const writeResult = async (extra: Record<string, unknown>) => {
      try {
        await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action, phase: "result", payload: { ...payload, ...extra } });
      } catch (auditError) {
        console.warn(`[audit] ${action} result audit write failed: ${auditError instanceof Error ? auditError.name : "unknown"}`);
      }
    };
    try {
      const result = await fn();
      await writeResult({ ok: true });
      return result;
    } catch (error) {
      await writeResult({ ok: false, error: String(error).slice(0, 200) });
      throw error;
    }
  };

  // F10 策略文件（M4）：dataRoot/policy.json 存在时按 mtime 缓存加载；损坏/读取异常 fail-closed 为仅人工 ask（不自动 allow）。
  const policyFilePath = path.join(dataRoot, "policy.json");
  let policyCache: { mtimeMs: number | null; policy: PolicyFile; failClosed: boolean } = { mtimeMs: null, policy: { rules: [] }, failClosed: false };
  const loadActivePolicy = async (): Promise<{ policy: PolicyFile; failClosed: boolean }> => {
    let mtimeMs: number | null = null;
    try {
      mtimeMs = (await fs.stat(policyFilePath)).mtimeMs;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return { policy: { rules: [] }, failClosed: true };
      if (policyCache.mtimeMs !== null) policyCache = { mtimeMs: null, policy: { rules: [] }, failClosed: false };
      return { policy: { rules: [] }, failClosed: false };
    }
    if (policyCache.mtimeMs === mtimeMs) return { policy: policyCache.policy, failClosed: policyCache.failClosed };
    try {
      const policy = await loadPolicyFile(policyFilePath);
      policyCache = { mtimeMs, policy, failClosed: false };
      await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "policyGate", action: "policy.loaded", payload: { rules: policy.rules.length, autoDenySensitive: policy.autoDenySensitive === true } }).catch(() => {});
    } catch {
      policyCache = { mtimeMs, policy: { rules: [] }, failClosed: true };
      await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "policyGate", action: "policy.load-error", payload: { failClosed: true } }).catch(() => {});
    }
    return { policy: policyCache.policy, failClosed: policyCache.failClosed };
  };

  // ── M2（2026-11-30 全量审查）：F15/F17 off 语义落地（仅全局生效，host 生效值即最终值）──
  // F15 off → 不写 usage JSONL（周评审无数据）；F17 off → 不读 observatory 桥（停因不可见）。
  // 此前两个 flag off 完全 no-op，与 flags.md「运行时权威」相悖。
  const f15On = async (): Promise<boolean> => computeFlags({}, await hostFlags()).find((f) => f.id === "F15")?.effective ?? true;
  const f17On = async (): Promise<boolean> => computeFlags({}, await hostFlags()).find((f) => f.id === "F17")?.effective ?? false;
  // 接线批（2026-12-09）：library 面为 host 级共享库，按 host 生效值门控（fail-closed）。
  const f12On = async (): Promise<boolean> => computeFlags({}, await hostFlags()).find((f) => f.id === "F12")?.effective ?? true;
  const f13On = async (): Promise<boolean> => computeFlags({}, await hostFlags()).find((f) => f.id === "F13")?.effective ?? true;
  const f14On = async (): Promise<boolean> => computeFlags({}, await hostFlags()).find((f) => f.id === "F14")?.effective ?? true;
  const f24On = async (): Promise<boolean> => computeFlags({}, await hostFlags()).find((f) => f.id === "F24")?.effective ?? false;
  const f08On = async (): Promise<boolean> => computeFlags({}, await hostFlags()).find((f) => f.id === "F08")?.effective ?? true;
  /** F13 二期：只取条目 envKeys/headerKeys 白名单内的 secret 值组装注入表（内部内存使用，不落审计/日志）。 */
  const loadMcpSecretsMap = async (entries: Array<{ id: string }>): Promise<Record<string, McpSecretNamespaces>> => {
    const out: Record<string, McpSecretNamespaces> = {};
    for (const e of entries) {
      out[e.id] = await mcpSecrets.get(e.id);
    }
    return out;
  };
  /** F13 v2：bot 生效 F13（host ∧ bot 覆盖）→ 过滤后的库 MCP 注入表。 */
  const libraryServersForBot = async (bot: Bot): Promise<Record<string, ChatMcpServerSpec>> => {
    const host = await hostFlags();
    const f13 = computeFlags(bot.flags, host).find((f) => f.id === "F13")?.effective ?? true;
    if (!f13) return {};
    const entries = await listMcp(libraryDir);
    const secretsMap = await loadMcpSecretsMap(entries);
    return buildLibraryMcpServers(bot, entries, secretsMap).servers;
  };
  /** 库 MCP 配置同步状态检查（审计先于动作；新 chat 仍带最新配置，存量会话不虚报热同步成功）。 */
  const syncLibraryMcpSafe = async (api: PaseoApi, botId: string, trigger: string): Promise<void> => {
    const host = await hostFlags();
    const row = await getBot(registryDir, botId, host);
    if (!row) return;
    const eff = (id: string, dflt = false): boolean => computeFlags(row.bot.flags, host).find((f) => f.id === id)?.effective ?? dflt;
    const base = { botId, trigger };
    await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action: "library.mcp.sync", phase: "intent", payload: { ...base, mcpServerIds: row.bot.mcpServerIds } });
    try {
      const result = await syncBotLibraryMcp(
        {
          setOptions: (chatId, patch) => api.agents.ref(chatId).setOptions(patch),
          mountRelay: eff("F33") ? (bId, aId) => relay.mountTools(bId, aId) : undefined,
          listEntries: () => listMcp(libraryDir),
          loadSecrets: (entries) => loadMcpSecretsMap(entries),
        },
        row.bot,
        { f13: eff("F13", true), f33: eff("F33") },
      );
      await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action: "library.mcp.sync", phase: "result", payload: { ...base, ok: true, hotSynced: result.synced, reason: result.reason, requiresReprovision: result.requiresReprovision, serverNames: result.serverNames, skipped: result.skipped } });
    } catch (error) {
      await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action: "library.mcp.sync", phase: "result", payload: { ...base, ok: false, error: String(error).slice(0, 200) } });
      console.warn(`[mcp] 主聊天库注入热同步失败（新 chat 仍带配置）：bot=${botId} ${String(error).slice(0, 160)}`);
    }
  };
  const usageWrite = async (entry: Parameters<typeof recordUsage>[1]): Promise<void> => {
    if (!(await f15On())) return;
    await recordUsage(usageDir, entry);
  };
  /** clamp 拒绝必须留痕（F11）：危险配置被拒是最重要的安全事件。 */
  const auditClampRejected = async (payload: { botId: string; key: string; valueKind: string; provider: string }): Promise<never> => {
    await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "clamp", action: "clamp.rejected", payload });
    throw new Error(`F10 开启：${payload.key}=${payload.valueKind}（provider=${payload.provider}）可能放宽审批网关，已拒绝（clamp；详见审计 clamp.rejected）`);
  };
  const bridgeHealth = async () => {
    const host = await hostFlags();
    const states = computeFlags({}, host);
    const on = (id: string) => (states.find((s) => s.id === id)?.effective ? "ready" : BRIDGE_OFF_SENTINEL);
    // B1 评估收口：flag on ≠ 对端插件存在——契约文件 mtime 新鲜度（>24h 未更新 → stale 疑似未消费/未写）。
    const stale = async (file: string): Promise<string> => {
      try {
        const age = Date.now() - (await fs.stat(file)).mtimeMs;
        return age > 24 * 3600_000 ? `stale（${Math.round(age / 3600_000)}h 未更新，疑似对端未消费/未写）` : "ready";
      } catch {
        return "missing（契约文件不存在，对端未运行）";
      }
    };
    const f20 = on("F20");
    const f17 = on("F17");
    return {
      "paseo-im(F20)": f20 === "ready" ? `${f20}（targets: ${await stale(paseoImTargetsFile)}）` : f20,
      "observatory(F17)": f17 === "ready" ? `${f17}（export: ${await stale(observatoryExportFile)}）` : f17,
    } as Record<string, string>;
  };


  // ── L2：turn 生命周期——tick 只投递+登记 pending（scheduler 内）；turn.after 转发 scheduler 异步 finalize（advisor 1.4）──
  // turn.before/after 登记（L2 归属：dispatch 记 preTurnId，turn.after 按 turnId 判归属）
  // F04 记忆磁盘写捕获（B1）：归属本插件 bot 且 F04 生效时，turn 前后比对快照落 journal。
  // turn.before 必须 await（确保基线快照先于 bot 写盘落盘）；内部 per-bot 串行链保证顺序。
  const syncBotJournalSafe = async (agentId: string, cwd: string | undefined, source: "chat" | "disk"): Promise<void> => {
    const host = await hostFlags();
    const rows = await listBots(registryDir, host);
    const matched = rows.find((r) => r.bot.primaryChatId === agentId || r.bot.routineChatId === agentId)
      ?? (cwd ? rows.find((r) => workspaceDir(r.bot.id) === cwd) : undefined);
    if (!matched) return;
    const f04 = computeFlags(matched.bot.flags, host).find((f) => f.id === "F04")?.effective ?? false;
    if (!f04) return;
    await syncDiskMemoryJournal(memoryPaths(matched.bot.id, dataRoot), source);
  };

  server.addHook("agent.turn.before", async ({ agent, turnId }) => {
    scheduler.noteTurnStart(agent.id, turnId ?? null);
    await syncBotJournalSafe(agent.id, agent.cwd, "disk").catch((e) =>
      console.warn("[memory] turn 前快照失败：", String(e).slice(0, 120)),
    );
  });
  // F04 日志面：turn.after 异步落摘要（普通对话 + 例行；bot 生效 F04 门控；fire-and-forget 不阻塞 hook 返回）
  const recordTurnChatLogSafe = async (
    agentId: string,
    cwd: string | undefined,
    turnId: string | null,
    outcome: { kind: string; error?: { message?: string } },
    api: PaseoApi,
  ): Promise<void> => {
    const host = await hostFlags();
    const rows = await listBots(registryDir, host);
    const matched = rows.find((r) => r.bot.primaryChatId === agentId || r.bot.routineChatId === agentId)
      ?? (cwd ? rows.find((r) => workspaceDir(r.bot.id) === cwd) : undefined); // delegated chat 同处 bot workspace
    if (!matched) return; // 非本插件管理的聊天不记
    const f04 = computeFlags(matched.bot.flags, host).find((f) => f.id === "F04")?.effective ?? false;
    if (!f04) return;
    let reply: string | null = null;
    const tools: string[] = [];
    try {
      // SDK 官方指引：turn.after payload 不带 timeline，refetch tail wholeTurns=1 再按 turnId 过滤
      const page = await api.agents.ref(agentId).timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true });
      const entries = page?.entries ?? [];
      const mine = turnId ? entries.filter((e) => (e as { turnId?: string | null }).turnId === turnId) : entries;
      const use = mine.length > 0 ? mine : entries;
      const items = use.map((e) => e.item as { type?: string; text?: unknown; name?: unknown });
      let start = items.length;
      while (start > 0 && items[start - 1]?.type !== "user_message") start--;
      const segment = items.slice(start);
      const lastReply = [...segment].reverse().find((it) => it.type === "assistant_message" && typeof it.text === "string" && it.text.trim().length > 0);
      if (lastReply) reply = String(lastReply.text);
      const seenTool = new Set<string>();
      for (const it of segment) {
        if (it.type === "tool_call" && typeof it.name === "string" && !seenTool.has(it.name) && tools.length < 6) {
          seenTool.add(it.name);
          tools.push(it.name);
        }
      }
    } catch {
      // 拉不到 timeline 时降级写状态行，不丢 turn 痕迹
    }
    const summary = buildTurnLogSummary({
      scope: matched.bot.routineChatId === agentId || freshChats.has(agentId) ? "routine" : "chat",
      outcomeKind: outcome.kind,
      reply,
      tools,
      failure: outcome.kind === "failed" ? (outcome.error?.message ?? "failed") : null,
    });
    await appendChatLog(memoryPaths(matched.bot.id, dataRoot), summary);
  };
  server.addHook("agent.turn.after", async ({ agent, turnId, outcome }, context) => {
    let runSummary: string | null = null;
    if (scheduler.isRoutineTurnPending(agent.id, turnId ?? null)) {
      try {
        const page = await context.paseo.agents.ref(agent.id).timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true });
        runSummary = foldRunSummary(redactSecrets(extractLastReplyText(page?.entries ?? [], turnId ?? null) ?? ""), 600);
      } catch {
        runSummary = null; // 拉取失败不阻塞 run 终态收敛
      }
    }
    await scheduler.reportTurnOutcome(agent.id, turnId ?? null, outcome, runSummary);
    await syncBotJournalSafe(agent.id, agent.cwd, "chat").catch((e) =>
      console.warn("[memory] turn 后快照失败：", String(e).slice(0, 120)),
    );
    void recordTurnChatLogSafe(agent.id, agent.cwd, turnId ?? null, outcome, context.paseo).catch((e) =>
      console.warn("[logs] turn 日志写入失败：", String(e).slice(0, 120)),
    );
  });


  // ── P2b 第二步：decisions 读方 30s 轮询（防线③notified-ref/⑤expiresAt/④去重 → 代批 → receipt）──
  const decisionsTimer = setInterval(() => {
    void consumeDecisions(decisionsState, {
      dataRoot,
      auditDir,
      decide: async (cardId, approve) => {
        // 与 UI 共用服务端「决定+执行」协调器：IM 批准 memory-write 同样当场写回并把结果落卡（不再只改状态）
        const r = await decideAndApplyApproval({ approvals, applyMemory: applyMemoryForCard }, { cardId, approve, note: "via paseo-im" });
        return { applied: r.applied, status: r.status };
      },
      // P2c：requestId 代批——存活校验（pendingPermissions 挂起中，防线③）+F33 双查之二（C2：off=不代批）
      // +P1-4 应答载荷=既有 permissionAllowResponse（question→answers 载荷；tool→裸 allow；null=选项缺 Approve
      // 不猜应答落人工）。P2-a：false/抛错由读方统一补 rejected{reason:not-pending} 审计+receipt。
      respondPermission: async (notifiedRef, approve) => {
        const hit = permissionAgentByRequest.get(notifiedRef);
        if (!hit) return { ok: false, reason: "not-pending" };
        const host = await hostFlags();
        const f33 = computeFlags((await getBot(registryDir, hit.botId, host))?.bot.flags ?? {}, host).find((f) => f.id === "F33")?.effective ?? false;
        if (!f33) return { ok: false, reason: "f33-off" };
        const conn = await sharedConnection();
        const ref = conn.api.agents.ref(hit.agentId);
        const snap = await ref.refresh().catch(() => null);
        const requestId = hit.requestId;
        const pending = snap?.agent.pendingPermissions?.find((p) => p.id === requestId);
        if (pending) {
          const response = approve ? permissionAllowResponse(pending) : { behavior: "deny" as const };
          if (response === null) return { ok: false, reason: "no-approve-option" };
          await ref.respondToPermission({ requestId, response });
          return { ok: true, reason: "responded" };
        }
        // P2c v2（§3.14 增补）：挂起已收（question 超时）+owner 迟到批准 → **resume 联动**——非 closed 即
        // ref.send 续跑指令（daemon agent status 枚举无 interrupted；idle/running 均可续跑）。
        if (snap?.agent.status !== "closed") {
          await ref.send(approve ? "远程批准已授权，请继续执行未完成的操作。" : "远程已拒绝该操作，请中止并说明现状。");
          return { ok: true, reason: "resumed" };
        }
        return { ok: false, reason: "agent-closed" };
      },
      receipt: async ({ ref, behavior, applied }) => {
        const card = await approvals.findCard(ref);
        // P2c：非卡 ref=permission requestId——bot 名经 requestId 映射反查（receipt title 带正确 bot 名）。
        const botId = card?.input.botId ?? permissionAgentByRequest.get(ref)?.botId ?? "unknown";
        const botName = card ? ((await getBot(registryDir, card.input.botId, await hostFlags()))?.bot.name ?? card.input.botId) : ((await getBot(registryDir, botId, await hostFlags()))?.bot.name ?? botId); // P3-3：卡回执 botName 装名字非 id（botNameOf dep 由本行实现替代——死依赖声明移除待后续清理）
        await notifyDecisionReceipt(dataRoot, { botId, botName, ref, behavior, applied });
      },
      botNameOf: async (botId) => (await getBot(registryDir, botId, await hostFlags()))?.bot.name ?? botId,
    }).catch((error) => {
      console.warn(`[decisions] consume failed: ${error instanceof Error ? error.name : "unknown"}`);
    });
  }, 30_000);
  decisionsTimer.unref?.();




  // 幂等初始化专属 workspace 与主/例行聊天：per-bot 串行队列防并发撞 revision；每次重读最新 bot。
  const provisionChains = new Map<string, Promise<unknown>>();
  const provisionForBot = (botId: string, api: PaseoApi): Promise<Awaited<ReturnType<typeof provisionPrimaryChat>>> => {
    const prev = provisionChains.get(botId) ?? Promise.resolve();
    const task = prev.then(async () => {
      const host = await hostFlags();
      const row = await getBot(registryDir, botId, host);
      if (!row) throw bizError("E_BOT_NOT_FOUND", `bot 不存在：${botId}`, { id: botId });
      if (row.bot.archived) throw bizError("E_BOT_ARCHIVED_PROVISION", `bot 已归档，拒绝初始化聊天：${botId}`, { id: botId });
      const botFlags = computeFlags(row.bot.flags, host);
      const f10 = botFlags.find((f) => f.id === "F10")?.effective ?? true;
      const f33 = botFlags.find((f) => f.id === "F33")?.effective ?? false;
      const f25 = botFlags.find((f) => f.id === "F25")?.effective ?? false;
      const f09 = botFlags.find((f) => f.id === "F09")?.effective ?? true;
      const f12 = (computeFlags({}, host).find((f) => f.id === "F12")?.effective ?? true) && (botFlags.find((f) => f.id === "F12")?.effective ?? true);
      const provisioned = await provisionPrimaryChat(
        api,
        row.bot,
        (id, patch) => updateBot(registryDir, { id, ...patch }, row.bot.revision),
        { f10, f33, f25, f09, libraryMcp: await libraryServersForBot(row.bot) },
        f33 ? { mcp: (agentId) => relay.mountTools(botId, agentId) } : undefined,
        (dir) => (f12 ? materializeSkills(libraryDir, dir) : materializeSkills(libraryDir, dir, { onlyCleanup: true })).then(() => {}),
      );
      if (provisioned.f25Quiet) {
        await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "provision", action: "askbot.auto-allow", payload: { source: "f25-quiet", botId } });
      }
      return provisioned;
    });
    provisionChains.set(botId, task.catch(() => {}));
    return task.finally(() => {
      if (provisionChains.get(botId) === task) provisionChains.delete(botId);
    });
  };


  // F10/F08/F09 执行点：permission.before → resolvePermission（纯函数，policy-gate）→ 审计（先于应答）→ 仅 server 限定白名单命中才自动 allow。
  server.addHook("agent.permission.before", async ({ agent, request }) => {
    const host = await hostFlags();
    const rows = await listBots(registryDir, host);
    // D 批③：例行聊天事件同样归属到 bot（专用 chat 与主聊天都映射）
    const row = rows.find((r) => r.bot.primaryChatId === agent.id || r.bot.routineChatId === agent.id);
    // D2：fresh 模式例行 chat 归属（运行期 Map；plugin.load 由 labels 重建）
    const freshRow = row ? null : freshChats.has(agent.id) ? await getBot(registryDir, freshChats.get(agent.id)!.botId, host) : null;
    // P0-1（F25）：delegated chat 归属——hook payload 无 labels、registry 只存 primary/routine。
    // 运行期 Map 未命中 → refresh 回填（每 permission 事件 ≤1 RPC，负结果缓存防重放风暴）。
    const delegatedOwner = row || freshRow
      ? null
      : await resolveDelegatedOwner(agent.id, delegatedChats, async (id) => {
          const conn = await sharedConnection();
          const snap = await conn.api.agents.ref(id).refresh().catch(() => null);
          return snap?.agent ? { id, labels: snap.agent.labels ?? {} } : null;
        }, (botId) => getBot(registryDir, botId, host));
    const bot = row?.bot ?? freshRow?.bot ?? delegatedOwner;
    if (!bot) return;
    const f10Base = computeFlags(bot.flags, host).find((f) => f.id === "F10")?.effective ?? true;
    const { policy, failClosed: policyFailClosed } = await loadActivePolicy();
    const f10 = f10Base && !policyFailClosed;
    const d = resolvePermission(request, bot, f10, policy);
    const f33 = computeFlags(bot.flags, host).find((f) => f.id === "F33")?.effective ?? false;
    // P2c v3：question 未反解时记录原始 name/title 首行（原生工具 question 形态观测面——反解
    // 扩展的上线验证依据；title 截断防审计膨胀，禁记 input/metadata 正文）。
    const qTitle = d.isToolCall ? undefined : (request.title ?? "").split(/\r?\n/, 1)[0]?.trim().slice(0, 120) || undefined;
    // P2c v3：requestId→cls 登记（permission.after 归因 delegated 写置位用；cap 同 permissionAgentByRequest）。
    if (d.cls === "write" || d.cls === "sensitive") {
      permissionClsByRequest.set(d.requestId, d.cls);
      if (permissionClsByRequest.size > 200) {
        const oldestCls = permissionClsByRequest.keys().next().value;
        if (oldestCls !== undefined) permissionClsByRequest.delete(oldestCls);
      }
    }
    await appendAudit(auditDir, {
      ts: new Date().toISOString(),
      actor: "policyGate",
      action: "permission.before",
      payload: { botId: bot.id, agentId: agent.id, requestId: d.requestId, tool: d.tool, server: d.serverName, kind: request.kind, cls: d.cls, respond: d.respond,
        ...(qTitle !== undefined ? { qName: request.name, qTitle } : {}) },
    });
    // OMP question-kind 反解命中不计 F10 usage（isToolCall=false）=已知口径：question 面只有反解出的
    // bots-plus read 工具可能 autoAllow（F09 白名单），其放行经 answers 载荷、审计行已足额（cls/respond/tool 全在）。
    if (d.isToolCall) {
      await usageWrite({ flag: "F10", botId: bot.id, event: "triggered", value: { cls: d.cls, respond: d.respond } });
      if (d.autoAllow) {
        await usageWrite({ flag: "F09", botId: bot.id, event: "triggered", outcome: "ok", value: "whitelist-auto-allow" });
      }
    }
    // M4 auto-deny（可选 policy.json autoDenySensitive / deny-annotate 规则）：先审计（上方已落）后自动拒绝，
    // 不推远程代批、不转 interrupted（拒绝结果直接回给模型继续）。
    if (d.respond === "deny-annotate") {
      const conn = await sharedConnection();
      await conn.api.agents.ref(agent.id).respondToPermission({ requestId: d.requestId, response: { behavior: "deny" as const } });
      await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "policyGate", action: "permission.autoDeny", payload: { botId: bot.id, agentId: agent.id, requestId: d.requestId, tool: d.tool, server: d.serverName } });
      return;
    }
    // 铁律 3 置位：OMP ask 写审批 = kind:"question"（A 批烟测钉死）→ 例行期间等人工，立即 interrupted 转人工；
    // tool 型 write/sensitive → notePermission 登记，permission.after allow 才置位（deny 不置位，核销语义）。
    // interruptPendingByQuestion 对 delegated chat 无 pending（pending 仅例行 dispatch 登记）→ no-op 无害（P0-1 注记，防后人当缺陷修）。
    if (request.kind === "question") {
      const interrupted = await scheduler.interruptPendingByQuestion(agent.id, d.requestId);
      if (interrupted) {
        console.warn(`[policyGate] bot ${bot.id} 例行等待人工审批，已转 interrupted`);
      }
      // P2c（§3.14 重做）：question 挂起审批 → outbox permission-notify（TG owner「批/拒 <requestId>」→ decisions 代批）。
      // P1-2：挂起判定=question kind+工具反解命中+非自动应答（autoAllow 路径已答无需远程）——上轮 isToolCall
      // 在本分支恒假（isToolCall=kind==="tool"）=通知永不触发的根因。C3：仅 write/sensitive（read 挂起转人工不推 TG）。
      // 频控+写序在 notifyPermission（P2-b：先落盘后记频控）；P1-3：落盘成功才 recordNotified（decisions 放行依据，同序）。
      // 失败降级不阻塞审批主流程（审批卡仍可宿主 UI 批）。
      if (d.toolResolved && !d.autoAllow && (d.cls === "write" || d.cls === "sensitive") && f33) {
        // P2c v2：expiresAt=24h 长效通知（与 turn 挂起窗解耦——迟到批准走 resume 联动，见 respondPermission）。
        const expiresAt = new Date(Date.now() + 24 * 3600_000).toISOString();
        const permRef = permissionRefOf(d.requestId);
        permissionAgentByRequest.set(permRef, { agentId: agent.id, botId: bot.id, requestId: d.requestId });
        if (permissionAgentByRequest.size > 200) {
          const oldest = permissionAgentByRequest.keys().next().value;
          if (oldest !== undefined) permissionAgentByRequest.delete(oldest);
        }
        void notifyPermission(dataRoot, {
          botId: bot.id,
          botName: bot.name,
          agentId: agent.id,
          requestId: d.requestId,
          tool: d.tool ?? "unknown",
          // R2（advisor）：title 第 2 行起的首行（Path/Command）作通知 detail——bash 远程批准知情面。
          detail: d.isToolCall ? undefined : (request.title ?? "").split(/\r?\n/).slice(1).find((l) => l.trim())?.trim(),
          expiresAt,
        }).then((written) => {
          if (written) {
            recordNotified(decisionsState, permRef, expiresAt);
            void persistNotified(decisionsState, dataRoot).catch(() => {});
          }
        }).catch((error) => {
          console.warn(`[outbox] permission notify failed: ${error instanceof Error ? error.name : "unknown"}`);
        });
      }
    } else if (d.isToolCall && (d.cls === "write" || d.cls === "sensitive")) {
      scheduler.notePermission(agent.id, d.requestId, d.cls, Date.now(), bot.id);
    }
    if (d.isToolCall && request.kind !== "question") {
      scheduler.notePermissionSeen(agent.id, d.requestId, Date.now());
    }
    if (d.autoAllow) {
      const conn = await sharedConnection();
      // OMP question-kind（MCP 工具审批经 title 反解）：裸 {behavior:"allow"} 被判 cancelled——必须带 answers 载荷；
      // permissionAllowResponse=null（options 不含 Approve）→ 不自动应答，请求留给宿主 UI 人工（P2.6 保守门）。
      // P3 残余③：null 分支补审计行如实标注——前置行的 respond="allow" 是 policy 判断，实际未应答（落人工）。
      const response = permissionAllowResponse(request);
      if (response === null) {
        await appendAudit(auditDir, {
          ts: new Date().toISOString(),
          actor: "policyGate",
          action: "permission.autoAllow.unanswered",
          payload: { botId: bot.id, agentId: agent.id, requestId: d.requestId, reason: "options-missing-approve" },
        });
        return;
      }
      await conn.api.agents.ref(agent.id).respondToPermission({ requestId: d.requestId, response });
    }
  });

  // 铁律 3 第②层：permission.after allow（且该 agent 有例行 pending）→ 置位 writeOccurred；deny 不置位。
  server.addHook("agent.permission.after", async ({ agent, requestId, resolution }) => {
    await scheduler.resolvePermissionOutcome(agent.id, requestId, resolution?.behavior ?? "");
    // P2c v3：delegated chat 写审批 allow → asker bot 活动 run 的 writeOccurred 置位（铁律 3 归因补口：
    // 副作用发生在 delegated chat，例行内委派写的 run 禁 auto-retry）。cls 门防 read 放行误标；
    // permissionClsByRequest 重启丢失=不置位（bookkeeping fail-open，与 permissionAgentByRequest 同口径）。
    // M2（advisor）：deny/取消路径同样释放 Map 条目——泄漏会随时间挤压 cap 200 窗口。
    const cls = permissionClsByRequest.get(requestId);
    permissionClsByRequest.delete(requestId);
    if (resolution?.behavior !== "allow") return;
    if (cls !== "write" && cls !== "sensitive") return;
    const conn = await sharedConnection();
    const snap = await conn.api.agents.ref(agent.id).refresh().catch(() => null);
    // R3（advisor）：归因双 label 铁律（askbot.ts DelegationChains 同口径）——单 asked-by 可被
    // 非 本插件创建/手工打标的 agent 伪造，会误抑制任意 bot 的 auto-retry（跨 bot 副作用）。
    const labels = snap?.agent.labels ?? {};
    const askedBy = labels["bots-plus.asked-by"];
    const ownerBot = labels["bots-plus.bot"];
    if (typeof askedBy === "string" && askedBy && typeof ownerBot === "string" && ownerBot) {
      await scheduler.markWriteOccurredByBot(askedBy);
    }
  });


  /** F12 kill-switch 补全：F12 双生效（host∧bot）不再成立的 bot，清理先前物化进 workspace 的技能副本。 */
  const cleanupF12InactiveSkillsSafe = async (scope: "host" | "bot", botId: string | null, trigger: string): Promise<void> => {
    const host = await hostFlags();
    const hostF12 = computeFlags({}, host).find((f) => f.id === "F12")?.effective ?? true;
    const rows = scope === "host"
      ? await listBots(registryDir, host)
      : (botId ? await getBot(registryDir, botId, host).then((r) => (r ? [r] : [])) : []);
    let removed = 0;
    for (const r of rows) {
      const botF12 = computeFlags(r.bot.flags, host).find((f) => f.id === "F12")?.effective ?? true;
      if (hostF12 && botF12) continue;
      const res = await materializeSkills(libraryDir, workspaceDir(r.bot.id), { onlyCleanup: true });
      removed += res.removed;
    }
    if (removed > 0) {
      await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "provision", action: "library.skills.cleanup", payload: { trigger, scope, botId, removed } });
    }
  };










  // ── P1 集成：scheduler（铁律 5：不依赖 App；自建 tick）+ approvals ──
  // ── P2b 第二步：decisions 读方状态（notifiedRefs=防线③数据源；30s 轮询在 approvals 构造后启动）──
  // P2c：permission requestId→{agentId,botId} 映射（notify 时登记；重启丢失=fail-closed 不代批——挂起期短+rejected
  // 审计留痕，可接受）。botId 供 respondPermission 的 F33 双查（C2）与 receipt 反查 bot 名。
  const permissionAgentByRequest = new Map<string, { agentId: string; botId: string; requestId: string }>();
  // P2c v3：requestId→cls（permission.after 归因 delegated 写置位的门；重启丢失=不置位）。
  const permissionClsByRequest = new Map<string, string>();
  const decisionsState = newDecisionsState();
  void loadNotified(decisionsState, dataRoot).catch(() => {});
  const approvals = new ApprovalService({
    auditDir,
    timelineAppend: undefined,
    // P2b 第一步：审批卡 → outbox 单向通知（botName 从 registry 取；失败降级 breadcrumb——通知面 fail-open）。
    notifyOutbox: async ({ botId, cardId, title, expiresAt }) => {
      try {
        const row = await getBot(registryDir, botId, await hostFlags());
        await notifyApproval(dataRoot, { botId, botName: row?.bot.name ?? botId, cardId, title, expiresAt });
        // P2b 第二步防线③：投递成功（outbox 落盘即入队）登记 notifiedRefs——decisions 读方据此放行代批。
        recordNotified(decisionsState, cardId, expiresAt);
        void persistNotified(decisionsState, dataRoot).catch(() => {});
      } catch (error) {
        console.warn(`[outbox] approval notify failed: ${error instanceof Error ? error.name : "unknown"}`);
      }
    },
  });

  /** 供协调器与 RPC 共用的服务端记忆写回（只读写本地记忆与卡 data，零模型调用）。 */
  async function applyMemoryForCard(botId: string, cardId: string): Promise<{ applied: boolean; reason: string }> {
    const res = await applyDream(
      {
        memory: dreamMemoryPort(memoryPaths(botId, dataRoot)),
        approvals: { loadCard: (cid) => readJson(path.join(dataRoot, "approvals", botId, `${cid}.json`)) },
      },
      { cardId },
    );
    return { applied: res.applied, reason: res.reason };
  }
  const runStateFile = (botId: string, routineId: string) => path.join(runsDir, botId, routineId, "state.json");

  // ── P2 桥：F17 observatory 容错读 + F20/F23 targets 注册表（bots-contract/v1 文件契约） ──
  const observatoryBridge = new ObservatoryBridge(observatoryExportFile);
  const imBridge = new PaseoImBridge(paseoImTargetsFile);
  const syncImTargets = async (trigger: string): Promise<void> => {
    const host = await hostFlags();
    const rows = await listBots(registryDir, host);
    const entries: BotTargetEntry[] = rows.map((r) => {
      const states = computeFlags(r.bot.flags, host);
      return {
        bot: r.bot,
        f20: states.find((f) => f.id === "F20")?.effective ?? false,
        f23: states.find((f) => f.id === "F23")?.effective ?? false,
      };
    });
    await imBridge.writeFromBots(entries);
    const routed = entries.filter((e) => e.f20 && !e.bot.archived && e.bot.primaryChatId).length;
    await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "bridge", action: "im.targets-sync", payload: { trigger, routed, bots: rows.length } });
  };
  const syncImTargetsSafe = (trigger: string): void => {
    syncImTargets(trigger).catch((error) => console.warn("[bots-contract] targets 同步失败：", String(error).slice(0, 120)));
  };
  // kill-switch 启动一致性：F20 停机期间被关 → load 时写空表清掉 stale targets（P2 复核发现③同族）。
  syncImTargetsSafe("plugin.load");
  // P0-1：plugin.load 重建 delegated chat 归属（agents.list 按 asked-by+bot label 过滤回填；
  // 失败不阻断启动——未命中走 permission hook 的 refresh 按需回填兜底）。
  void (async () => {
    try {
      const conn = await sharedConnection();
      const page = await conn.api.agents.list({});
      const entries = page.entries.map((entry) => ({ id: entry.agent.id, labels: entry.agent.labels, archivedAt: (entry.agent as { archivedAt?: string | null }).archivedAt ?? null }));
      const rebuilt = delegatedChats.rebuild(entries);
      for (const entry of entries) {
        const owner = entry.labels?.[BOT_LABEL];
        const routineId = entry.labels?.[ROUTINE_ID_LABEL];
        if (!entry.archivedAt && owner && typeof routineId === "string" && routineId.length > 0) {
          freshChats.set(entry.id, { botId: owner, routineId });
        }
      }
      await auditAskbot("askbot.delegated-rebuild", { rebuilt, freshChats: freshChats.size });
    } catch (error) {
      console.warn("[askbot] delegated 归属重建失败（refresh 回填兜底）：", String(error).slice(0, 120));
    }
  })();
  // R18 分母基线：启动时对每个生效 flag 发 enabled 基线（host + 每 bot），weeklyStats 留存分母不再恒 0。
  void (async () => {
    try {
      const host = await hostFlags();
      for (const s of computeFlags({}, host, FLAGS)) {
        if (s.effective) await usageWrite({ flag: s.id, botId: "__host__", event: "enabled", value: { baseline: true, source: s.source } });
      }
      for (const r of await listBots(registryDir, host)) {
        for (const s of computeFlags(r.bot.flags, host, FLAGS)) {
          if (s.effective) await usageWrite({ flag: s.id, botId: r.bot.id, event: "enabled", value: { baseline: true, source: s.source } });
        }
      }
    } catch (error) {
      console.warn("[usage] 基线失败：", String(error).slice(0, 120));
    }
  })();

  const enabledRoutines = async () => {
    const host = await hostFlags();
    const rows = await listBots(registryDir, host);
    return rows
      .filter((r) => !r.bot.archived)
      .flatMap((r) => {
        const f05 = computeFlags(r.bot.flags, host).find((f) => f.id === "F05")?.effective ?? true;
        const f18 = computeFlags(r.bot.flags, host).find((f) => f.id === "F18")?.effective ?? true;
        const f06On = computeFlags(r.bot.flags, host).find((f) => f.id === "F06")?.effective ?? true;
        const f07On = computeFlags(r.bot.flags, host).find((f) => f.id === "F07")?.effective ?? true;
        if (!f05) {
          // paused：仍进 refs（present 集合）以保持熔断闩语义，但 tick 跳过触发（L7 修复）
          return r.bot.routines
            .filter((rt) => rt.enabled)
            .map((rt) => ({
              botId: r.bot.id,
              botName: r.bot.name,
              agentId: r.bot.routineChatId ?? r.bot.primaryChatId ?? null,
              paused: true,
              f18,
              f06On,
              f07On,
              routine: {
                id: rt.id,
                name: rt.name,
                prompt: rt.prompt,
                schedule: rt.schedule as unknown,
                enabled: rt.enabled,
                notifyOnSuccess: rt.notifyOnSuccess,
              deliveryMode: rt.deliveryMode,
                circuitBreaker: rt.circuitBreaker,
                lease: rt.lease,
              },
            }));
        }
        return r.bot.routines
          .filter((rt) => rt.enabled)
          .map((rt) => ({
            botId: r.bot.id,
            botName: r.bot.name,
            agentId: r.bot.routineChatId ?? r.bot.primaryChatId ?? null,
            paused: false,
            f18,
            f06On,
            f07On,
            routine: {
              id: rt.id,
              name: rt.name,
              prompt: rt.prompt,
              schedule: rt.schedule as unknown,
              enabled: rt.enabled,
              notifyOnSuccess: rt.notifyOnSuccess,
              deliveryMode: rt.deliveryMode,
              circuitBreaker: rt.circuitBreaker,
              lease: rt.lease,
            },
          }));
      });
  };

  // R3：routine 清单闭包提取——scheduler 清闩与 routines.status 的 stale 过滤共用。
  // registry 文件=受控边界 → botSchema.parse 一次拿全类型（不内联 cast 掏字段）。
  const routineInventoryOf = async (): Promise<Array<{ botId: string; routineId: string; enabled: boolean } | { botId: string; corrupt: true }>> => {
    let files: string[] = [];
    try {
      files = (await fs.readdir(registryDir)).filter((f) => f.endsWith(".json"));
    } catch {
      return [];
    }
    const out: Array<{ botId: string; routineId: string; enabled: boolean } | { botId: string; corrupt: true }> = [];
    for (const file of files) {
      const botId = path.basename(file, ".json");
      let bot: Bot;
      try {
        bot = botSchema.parse(JSON.parse(await fs.readFile(path.join(registryDir, file), "utf8")));
      } catch {
        out.push({ botId, corrupt: true });
        continue;
      }
      // R3 复验补：archived bot 的 stale run 状态不进状态板/置顶。
      if (bot.archived) continue;
      for (const rt of bot.routines) {
        out.push({ botId, routineId: rt.id, enabled: rt.enabled });
      }
    }
    return out;
  };
  const scheduler = new Scheduler({
    findRoutine: async (botId, routineId) => {
      const host = await hostFlags();
      const row = await getBot(registryDir, botId, host);
      if (!row || row.bot.archived) return null;
      const rt = row.bot.routines.find((r) => r.id === routineId);
      if (!rt) return null;
      const f05 = computeFlags(row.bot.flags, host).find((f) => f.id === "F05")?.effective ?? true;
      const f18 = computeFlags(row.bot.flags, host).find((f) => f.id === "F18")?.effective ?? true;
      const f06On = computeFlags(row.bot.flags, host).find((f) => f.id === "F06")?.effective ?? true;
      const f07On = computeFlags(row.bot.flags, host).find((f) => f.id === "F07")?.effective ?? true;
      return {
        botId: row.bot.id,
        botName: row.bot.name,
        agentId: row.bot.routineChatId ?? row.bot.primaryChatId ?? null,
        paused: !f05,
        f18,
        f06On,
        f07On,
        routine: {
          id: rt.id,
          name: rt.name,
          prompt: rt.prompt,
          schedule: rt.schedule as unknown,
          enabled: rt.enabled,
          notifyOnSuccess: rt.notifyOnSuccess,
          deliveryMode: rt.deliveryMode,
          circuitBreaker: rt.circuitBreaker,
          lease: rt.lease,
        },
      };
    },
    beforeRun: async (ref) => {
      const conn = await sharedConnection();
      const fresh = ref.routine.deliveryMode === "fresh";
      if (!fresh && ref.agentId) return ref;
      // 未初始化 bot 的例行在到点开环前自动完成初始化（幂等），不再被静默过滤或报无聊天失败
      const provisioned = await provisionForBot(ref.botId, conn.api);
      if (!fresh) return { ...ref, agentId: provisioned.routineChatId ?? provisioned.primaryChatId };
      // D2：fresh 模式每次运行创建独立例行会话（配置投影/注入与 provision 同源；归属见 freshChats + labels）
      const host = await hostFlags();
      const row = await getBot(registryDir, ref.botId, host);
      if (!row) throw new Error(`bot 不存在：${ref.botId}`);
      const botFlags = computeFlags(row.bot.flags, host);
      const eff = (id: string, fallback: boolean) => botFlags.find((f) => f.id === id)?.effective ?? fallback;
      const f33 = eff("F33", false);
      const agentId = randomUUID();
      const mcp = f33 ? await relay.mountTools(ref.botId, agentId) : null;
      const libraryMcp = await libraryServersForBot(row.bot).catch(() => ({}));
      const created = await createFreshRoutineChat(conn.api, row.bot, {
        routineId: ref.routine.id,
        routineName: ref.routine.name,
        agentId,
        mcp,
        f10: eff("F10", true),
        f33,
        f25: eff("F25", false),
        f09: eff("F09", true),
        ...(Object.keys(libraryMcp).length > 0 ? { libraryMcp } : {}),
      });
      freshChats.set(created.agentId, { botId: ref.botId, routineId: ref.routine.id });
      if (created.f25Quiet) {
        await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "provision", action: "askbot.auto-allow", payload: { source: "f25-quiet", botId: ref.botId, chatId: created.agentId } });
      }
      return { ...ref, agentId: created.agentId };
    },
    runsDir,
    auditDir,
    usageDir,
    journalDir,
    proposals: { createProposal: (input) => approvals.propose(input) },
    enabledRoutines,
    stopReasons: async (agentId) => {
      // M2：F17 off → 停因不可见（不读 observatory 桥），flags.md off 语义落地。
      if (!(await f17On())) return [];
      return (await observatoryBridge.stopReasons()).filter((r) => r.agentId === agentId);
    },
    routineInventory: routineInventoryOf,
    appendLog: async (botId, line) => {
      await appendChatLog(memoryPaths(botId, dataRoot), line);
    },
    notifyRoutineFailure: async ({ botId, routineId, failures }) => {
      const row = await getBot(registryDir, botId, await hostFlags());
      return notifyRoutineFailure(dataRoot, { botId, botName: row?.bot.name ?? botId, routineId, failures });
    },
    notifyRoutineSuccess: async ({ botId, routineId, runId, summary }) => {
      if (typeof server.notifications?.send !== "function") return;
      const row = await getBot(registryDir, botId, await hostFlags());
      const routine = row?.bot.routines.find((r) => r.id === routineId);
      await server.notifications.send(
        buildRoutineSuccessNotification({
          botId,
          routineId,
          runId,
          botName: row?.bot.name || botId,
          routineName: routine?.name || routineId,
          summary,
        }),
      );
    },
    archiveRunChat: async ({ botId, routineId, runId, agentId }) => {
      try {
        const conn = await sharedConnection();
        await auditMutation("scheduler.fresh-chat-archive", { botId, routineId, runId, agentId }, async () => {
          await conn.api.agents.ref(agentId).archive();
          return { archived: agentId };
        });
      } finally {
        freshChats.delete(agentId);
      }
    },
    usageCollector: (e) => {
      void usageWrite({ flag: e.flag, botId: e.botId, event: e.event, outcome: e.outcome, value: e.value }).catch(() => {});
    },
    execute: async (botId, _routineId, prompt, agentId) => {
      const conn = await sharedConnection();
      // D 批③：优先用 ref 归属的例行/主聊天 id（与 pendingByAgent 同一快照，防迁移窗口漂移）；无则回落 registry
      const row = agentId ? null : await getBot(registryDir, botId, {});
      const chatId = agentId ?? row?.bot.routineChatId ?? row?.bot.primaryChatId;
      if (!chatId) throw new Error(`bot ${botId} 无例行/主聊天（未 provision）`);
      await sendPrompt(conn.api, chatId, prompt);
      await usageWrite({ flag: "F05", botId, event: "triggered", outcome: "ok" });
      // turn 结果信号走 agent.turn.after → scheduler.reportTurnOutcome（异步 finalize）；send 失败直接抛进 failed 路径。
      return { writeOccurred: false };
    },
    isRunning: async (botId, routineId) => {
      const state = await readJson<{ state: string }>(runStateFile(botId, routineId));
      return state?.state === "running";
    },
    now: () => new Date(),
  });
  // ── P2：webhook（F21；127.0.0.1 随机高位端口；secret 一次性展示或经 webhook.rotate-secret 轮换）──
  // F21 两级语义（裁定 Q3）：host F21 off=不监听端口；bot F21=false=请求过 HMAC 后返回 403 不触发。
  const f21On = async (): Promise<boolean> => {
    const host = await hostFlags();
    return computeFlags({}, host).find((f) => f.id === "F21")?.effective ?? false;
  };
  const webhookBotEnabled = async (botId: string): Promise<boolean> => {
    const host = await hostFlags();
    const row = await getBot(registryDir, botId, host);
    if (!row || row.bot.archived) return false;
    return computeFlags(row.bot.flags, host).find((f) => f.id === "F21")?.effective ?? false;
  };
  const webhookSecrets = fileSecretsStore(secretsDir);
  const webhook = new WebhookServer({ scheduler, secrets: webhookSecrets, isBotEnabled: webhookBotEnabled });
  const rotateWebhookSecret: RpcHandlerDeps["rotateWebhookSecret"] = async (botId, routineId) => {
    const row = await getBot(registryDir, botId, await hostFlags());
    const rt = row?.bot.routines.find((r) => r.id === routineId);
    if (!row || row.bot.archived || !rt || !isWebhookSchedule(rt.schedule)) return null;
    const ensured = await webhookSecrets.ensure(botId, routineId);
    const rotated = await webhookSecrets.rotate(ensured.record.hookId);
    if (!rotated) return null;
    return { hookId: rotated.hookId, secret: rotated.secret, rotatedAt: rotated.createdAt };
  };
  let webhookStarted = false;
  const startWebhook = async (): Promise<void> => {
    if (webhookStarted) return;
    const hookable = (await enabledRoutines()).filter((ref) => !ref.paused && isWebhookSchedule(ref.routine.schedule));
    await auditMutation("webhook.start", { hooks: hookable.length }, async () => {
      for (const ref of hookable) {
        const { record, created } = await webhookSecrets.ensure(ref.botId, ref.routine.id);
        if (created) {
          // 审计先于展示文件落盘；secret 明文不写审计或持久化插件日志。
          await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "webhook", action: "webhook.secret-issued", payload: { hookId: record.hookId, botId: ref.botId, routineId: ref.routine.id } });
          const displayFile = path.join(secretsDir, "hooks", `${record.hookId}.display`);
          await fs.mkdir(path.dirname(displayFile), { recursive: true });
          await fs.writeFile(displayFile, `hookId=${record.hookId}\nbot=${ref.botId}\nroutine=${ref.routine.id}\nsecret=${record.secret}\n`, { encoding: "utf8", mode: 0o600 });
          console.warn(`[webhook] 新签发 hook ${record.hookId}（${ref.botId}/${ref.routine.id}）——secret 写入 ${displayFile}（0600，读取后请删除该文件）`);
        }
      }
      await webhook.start();
      webhookStarted = true;
      console.warn(`[webhook] listening 127.0.0.1:${webhook.port}（webhook 型 routine ${hookable.length} 个）`);
      return { ok: true };
    });
  };
  const stopWebhook = async (): Promise<void> => {
    if (!webhookStarted) return;
    await auditMutation("webhook.stop", {}, async () => {
      await webhook.close();
      webhookStarted = false;
      return { ok: true };
    });
  };
  void (async () => {
    try {
      if (!(await f21On())) {
        console.warn("[webhook] F21 未启用：webhook 触发面保持关闭（不建端口/不签发 secret）");
        return;
      }
      await startWebhook();
    } catch (error) {
      console.warn("[webhook] 启动失败：", String(error).slice(0, 120));
    }
  })();



  // ── A1 领域拆分：49 个 RPC handler 在 server/rpc/*（deps=共享闭包显式契约）──
  const rpcDeps: RpcHandlerDeps = {
    registryDir,
    dataRoot,
    auditDir,
    usageDir,
    runsDir,
    libraryDir,
    hostFlagsFile,
    historyDir,
    scheduler,
    approvals,
    relay,
    mcpSecrets,
    settings,
    hostFlags,
    auditMutation,
    usageWrite,
    auditClampRejected,
    provisionForBot,
    syncImTargetsSafe,
    syncLibraryMcpSafe,
    cleanupF12InactiveSkillsSafe,
    bridgeHealth,
    routineInventoryOf,
    applyMemoryForCard,
    f08On,
    f12On,
    f13On,
    f14On,
    f24On,
    startWebhook,
    stopWebhook,
    rotateWebhookSecret,
  };
  registerBotsRpc(server, rpcDeps);
  registerTeamsRpc(server, rpcDeps);
  registerRoutinesRpc(server, rpcDeps);
  registerFlagsRpc(server, rpcDeps);
  registerLibraryRpc(server, rpcDeps);
  registerMemoryRpc(server, rpcDeps);
  registerDreamRpc(server, rpcDeps);
  registerApprovalsRpc(server, rpcDeps);
  registerSystemRpc(server, rpcDeps);

  scheduler.start();

  return async () => {
    // M3b（advisor 11-18）：先停 decisions 轮询定时器再释放连接——否则 unload 后 ≤30s 内回调
    // 照跑，decisions 文件有变即经 sharedConnection() 重建一条永不关闭的连接（每次 reload 泄漏
    // 一条 socket + 新旧两个消费者并发）。
    clearInterval(decisionsTimer);
    await webhook.close();
    await scheduler.stop();
    await relay.close();
    // 共享 daemon 直连最后释放（advisor 11-11 低危）：close+置空，防 cleanup 后复用已关闭连接
    await closeSharedConnection();
  };
}

