// server/rpc/memory.ts
/** A1 领域拆分：memory.* 七个 handler（F04 记忆/日志/撤销）——自 index.server.ts 纯移动。 */
import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  memoryListRpc,
  memoryLogsDeleteRpc,
  memoryLogsListRpc,
  memoryLogsReadRpc,
  memoryReadRpc,
  memoryUndoRpc,
  memoryWriteRpc,
} from "../../shared/contracts.ts";
import { computeFlags } from "../flag-engine.ts";
import { getBot } from "../registry.ts";
import { listJournalSummaries, listMemoryFiles, memoryPaths, memorySha256, readMemoryFile, undoLast, undoMemoryEntry, writeMemoryFile } from "../memory.ts";
import { appendChatLog, deleteChatLog, listChatLogDays, readChatLog } from "../logs.ts";
import type { RpcHandlerDeps } from "./context.ts";
import { bizError } from "../../shared/biz-error.ts";

export function registerMemoryRpc(server: PluginServerContext, deps: RpcHandlerDeps): void {
  const { hostFlags, registryDir, dataRoot, auditMutation } = deps;

  // ── memory.*（F04）：bot 生效值门控；写路径 journal 先于写 + 审计双行 ──
  const memoryGate = async (botId: string) => {
    const host = await hostFlags();
    const row = await getBot(registryDir, botId, host);
    if (!row) throw bizError("E_BOT_NOT_FOUND", `bot 不存在：${botId}`, { id: botId });
    const f04 = computeFlags(row.bot.flags, host).find((f) => f.id === "F04")?.effective ?? true;
    if (!f04) throw bizError("E_F04_OFF", "F04 未启用：记忆面 fail-closed（开启后重试）");
    return memoryPaths(botId, dataRoot);
  };
  server.handle(memoryListRpc, async ({ botId }) => {
    const mp = await memoryGate(botId);
    return { files: await listMemoryFiles(mp), journal: await listJournalSummaries(mp, 12) };
  });
  server.handle(memoryReadRpc, async ({ botId, name }) => {
    const text = await readMemoryFile(await memoryGate(botId), name);
    return { text, revision: memorySha256(text) };
  });
  server.handle(memoryWriteRpc, async ({ botId, name, text, expectedSha256 }) => {
    const mp = await memoryGate(botId);
    return auditMutation("memory.write", { botId, name, cas: expectedSha256 !== undefined }, async () => {
      await writeMemoryFile(mp, name, text, expectedSha256 !== undefined ? { expectedSha256 } : undefined);
      return { ok: true };
    });
  });
  server.handle(memoryLogsListRpc, async ({ botId }) => ({ days: await listChatLogDays(await memoryGate(botId)) }));
  server.handle(memoryLogsReadRpc, async ({ botId, day }) => ({ text: await readChatLog(await memoryGate(botId), day) }));
  server.handle(memoryLogsDeleteRpc, async ({ botId, day }) => {
    const mp = await memoryGate(botId);
    return auditMutation("memory.logs.delete", { botId, day }, async () => ({ ok: await deleteChatLog(mp, day) }));
  });

  server.handle(memoryUndoRpc, async ({ botId, n, entryId }) => {
    const mp = await memoryGate(botId);
    if (entryId) {
      return auditMutation("memory.undo", { botId, entryId }, () => undoMemoryEntry(mp, entryId));
    }
    return auditMutation("memory.undo", { botId, n }, async () => ({ ok: await undoLast(mp, n) }));
  });
}
