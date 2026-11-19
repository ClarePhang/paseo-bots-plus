#!/usr/bin/env node
/**
 * C 批③增量迁移工具：为存量 bot 补建专用例行 chat（routineChatId），消除 primaryChat
 * 复用架构下 turn 归属的极窄竞态（docs/design.md §3.5 低危扫尾批注 2026-11-18 的根治实施）。
 *
 * 候选条件（C 批③口径「已有主聊天只补例行」）：!archived && primaryChatId 非空 && routineChatId 为空
 * && 存在 enabled routine。创建路径复用 provisionPrimaryChat 增量分支（与 bots.send/reprovision
 * 同一实现：idempotencyKey 幂等 + F33 relay per-chat 注入），registry 写走 updateBot（revision 乐观锁）。
 *
 * 审计先于动作（铁律 5）：每 bot appendAudit 双行——actor="migration"、action="routine-chat.migrated"、
 * phase="intent"（botId/revision）→ 动作 → phase="result"（botId/chatId/revision/ok）。
 *
 * 幂等：不满足候选条件的 bot 一律 skip 并标注原因；已迁移 bot 重复运行输出 already-migrated。
 * 缺省 dry-run 只打印计划；--apply 才落库；--bot <id> 只处理指定 bot（灰度/单点用）。
 *
 * 用法：node --experimental-strip-types scripts/migrate-routine-chat.mts [--apply] [--bot <botId>]
 */
import { connectLocalDaemon } from "../server/daemon-client.ts";
import { loadHostFlags, hostFlagsFile } from "../server/host-flags.ts";
import { registryDir, auditDir, relayStateFile, dataRoot } from "../server/paths.ts";
import { listBots, updateBot } from "../server/registry.ts";
import { provisionPrimaryChat } from "../server/executor.ts";
import { computeFlags } from "../server/flag-engine.ts";
import { appendAudit } from "../server/audit.ts";
import { readJson } from "../server/storage.ts";
import { chatToken, type McpServerConfig } from "../server/relay.ts";
import type { Bot } from "../shared/bot-schema.ts";

const APPLY = process.argv.includes("--apply");
const botIdx = process.argv.indexOf("--bot");
const ONLY_BOT = botIdx >= 0 ? process.argv[botIdx + 1] : null;
if (ONLY_BOT === undefined) {
  console.error("--bot 需要跟 botId");
  process.exit(2);
}

/** F33 relay 注入（mountTools 的无状态复刻：控制面 relay.json 持 port+secret，
 * per-chat bearer=chatToken(secret,botId,agentId)——token 构造单源复用 server/relay.ts）。
 * relay 未启动（port 缺失）→ 抛错 fail-closed，bot 记 skip/失败，不带缺注入的 chat 落库。 */
async function relayMcpFor(botId: string, agentId: string): Promise<McpServerConfig | null> {
  const state = await readJson<{ port: number | null; secret: string }>(relayStateFile);
  if (!state || typeof state.port !== "number" || state.port <= 0 || typeof state.secret !== "string") {
    throw new Error("relay 未启动（relay.json 无 port/secret）：F33 on 时不允许创建缺注入的例行 chat");
  }
  return {
    type: "http",
    url: `http://127.0.0.1:${state.port}/bots/${botId}/${agentId}`,
    headers: { Authorization: `Bearer ${chatToken(state.secret, botId, agentId)}` },
  };
}

interface PlanRow {
  botId: string;
  revision: number;
  enabledRoutines: number;
  decision: string;
  routineChatId: string | null;
  revisionAfter: number | null;
}

const home = process.env.PASEO_HOME || `${process.env.HOME}/.paseo`;
const conn = await connectLocalDaemon(home);
const host = await loadHostFlags(hostFlagsFile(dataRoot));
const rows = await listBots(registryDir, host);

const plans: PlanRow[] = [];
const failures: string[] = [];

for (const { bot, flags } of rows) {
  if (ONLY_BOT && bot.id !== ONLY_BOT) continue;
  const enabled = bot.routines.filter((rt: Bot["routines"][number]) => rt.enabled).length;
  const f10 = flags.find((f) => f.id === "F10")?.effective ?? true;
  const f33 = flags.find((f) => f.id === "F33")?.effective ?? false;
  const f25 = flags.find((f) => f.id === "F25")?.effective ?? false;
  const row: PlanRow = { botId: bot.id, revision: bot.revision, enabledRoutines: enabled, decision: "", routineChatId: null, revisionAfter: null };
  if (bot.archived) row.decision = "skip:archived";
  else if (!bot.primaryChatId) row.decision = "skip:no-primary-chat";
  else if (bot.routineChatId) row.decision = "skip:already-migrated";
  else if (enabled === 0) row.decision = "skip:no-enabled-routine";
  else row.decision = "MIGRATE";
  plans.push(row);
  if (row.decision !== "MIGRATE" || !APPLY) continue;

  await appendAudit(auditDir, {
    ts: new Date().toISOString(),
    actor: "migration",
    action: "routine-chat.migrated",
    phase: "intent",
    payload: { botId: bot.id, revision: bot.revision, f33 },
  });
  try {
    const provisioned = await provisionPrimaryChat(
      conn.api,
      bot,
      (id, patch) => updateBot(registryDir, { id, ...patch }, bot.revision),
      { f10, f33, f25 },
      f33 ? { mcp: (agentId) => relayMcpFor(bot.id, agentId) } : undefined,
    );
    row.routineChatId = provisioned.routineChatId;
    row.revisionAfter = provisioned.bot.revision;
    row.decision = "migrated";
    await appendAudit(auditDir, {
      ts: new Date().toISOString(),
      actor: "migration",
      action: "routine-chat.migrated",
      phase: "result",
      payload: { botId: bot.id, chatId: provisioned.routineChatId, revision: provisioned.bot.revision, ok: true },
    });
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error).slice(0, 160);
    row.decision = `failed:${message}`;
    failures.push(`${bot.id}: ${message}`);
    await appendAudit(auditDir, {
      ts: new Date().toISOString(),
      actor: "migration",
      action: "routine-chat.migrated",
      phase: "result",
      payload: { botId: bot.id, revision: bot.revision, ok: false, error: message },
    });
  }
}

await conn.close();

console.log(`routine-chat 迁移${APPLY ? "（--apply）" : "（dry-run）"}：${plans.length} 个 bot`);
console.log("botId | revision | enabledRoutines | 决定 | routineChatId | revisionAfter");
for (const r of plans) {
  console.log([r.botId, r.revision, r.enabledRoutines, r.decision, r.routineChatId ?? "-", r.revisionAfter ?? "-"].join(" | "));
}
const migrated = plans.filter((r) => r.decision === "migrated").length;
const skipped = plans.filter((r) => r.decision.startsWith("skip:")).length;
console.log(`汇总：migrated=${migrated} skipped=${skipped} failed=${failures.length}${APPLY ? "" : "（dry-run 未落库）"}`);
if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
