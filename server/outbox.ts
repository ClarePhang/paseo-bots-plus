/** P2b 第一步：outbox 单向通知写层（bots+ → paseo-im；decisions 回写=第二步另行设计）。
 *  契约=bots-plus-outbox/v1（shared/bots-contract.ts）；seq 单调+有界保留（200 条/7 天）+原子写 **0600**
 *  （design §3.5 B1 评估收口：决策面文件不依赖目录兜底）。
 *  防线⑦ allowlist：构造时只挑白名单字段（bot 名/短码/截断 title/routineId/失败数/expiresAt）——
 *  body/input/命令文本/工具输出**从不进入本模块**；通知失败降级 breadcrumb（审批卡仍在 UI，fail-open 合理）。 */
import path from "node:path";
import {
  OUTBOX_CONTRACT_VERSION,
  OUTBOX_MAX_AGE_MS,
  OUTBOX_MAX_ENTRIES,
  botsPlusOutboxV1,
  type OutboxEntry,
} from "../shared/bots-contract.ts";
import { readJson, writeJsonAtomic } from "./storage.ts";
import { nowIso } from "./time.ts";

export function outboxFile(dataRoot: string) {
  return path.join(dataRoot, "..", "bots-contract", "bots-plus-outbox.json");
}

const TITLE_MAX = 120;
/** 同 bot/routine 失败通知频控（1h 一次；防连败刷屏——沿 askbot 频控先例）。 */
const FAILURE_DEDUPE_MS = 3600_000;

let lastFailureNotifyAt = 0;

async function readOutbox(file: string): Promise<{ seq: number; entries: OutboxEntry[] }> {
  const parsed = await readJson<unknown>(file);
  if (parsed === null) return { seq: 0, entries: [] };
  const doc = botsPlusOutboxV1.parse(parsed);
  return { seq: doc.seq, entries: [...doc.entries] };
}

/** 契约 schema 会拒超限 entries——写前按保留策略修剪（seq 最旧先出+过期丢弃）。 */
function prune(entries: OutboxEntry[], now: number): OutboxEntry[] {
  const fresh = entries.filter((e) => now - Date.parse(e.ts) < OUTBOX_MAX_AGE_MS);
  return fresh.length > OUTBOX_MAX_ENTRIES ? fresh.slice(fresh.length - OUTBOX_MAX_ENTRIES) : fresh;
}

async function appendEntry(file: string, entry: Omit<OutboxEntry, "seq">): Promise<OutboxEntry> {
  const doc = await readOutbox(file);
  const seq = doc.seq + 1;
  const full: OutboxEntry = { ...entry, seq };
  const kept = prune([...doc.entries, full], Date.parse(entry.ts));
  await writeJsonAtomic(file, { version: OUTBOX_CONTRACT_VERSION, seq, entries: kept }, 0o600);
  return full;
}

export interface ApprovalNotifyInput {
  botId: string;
  botName: string;
  cardId: string;
  title: string;
  expiresAt: string | null;
}

export async function notifyApproval(dataRoot: string, input: ApprovalNotifyInput): Promise<void> {
  await appendEntry(outboxFile(dataRoot), {
    kind: "approval-notify",
    agentId: null,
    botId: input.botId,
    botName: input.botName.slice(0, 80),
    ref: input.cardId.slice(0, 64),
    title: input.title.slice(0, TITLE_MAX),
    routineId: null,
    failures: null,
    expiresAt: input.expiresAt,
    ts: nowIso(),
  });
}

export async function notifyRoutineFailure(dataRoot: string, input: { botId: string; botName: string; routineId: string; failures: number }): Promise<boolean> {
  const now = Date.now();
  if (now - lastFailureNotifyAt < FAILURE_DEDUPE_MS) return false;
  lastFailureNotifyAt = now;
  await appendEntry(outboxFile(dataRoot), {
    kind: "routine-failure",
    agentId: null,
    botId: input.botId,
    botName: input.botName.slice(0, 80),
    ref: null,
    title: `routine ${input.routineId.slice(0, 60)} 连续失败 ${input.failures} 次`,
    routineId: input.routineId.slice(0, 128),
    failures: input.failures,
    expiresAt: null,
    ts: nowIso(),
  });
  return true;
}

/** P2b 第二步：decision-receipt（代批结果回执；paseo-im 消费后编辑/回执 Telegram）。 */
export async function notifyDecisionReceipt(dataRoot: string, input: { botId: string; botName: string; ref: string; behavior: "allow" | "deny"; applied: boolean }): Promise<void> {
  await appendEntry(outboxFile(dataRoot), {
    kind: "decision-receipt",
    agentId: null,
    botId: input.botId,
    botName: input.botName.slice(0, 80),
    ref: input.ref.slice(0, 64),
    title: `${input.behavior === "allow" ? "批准" : "拒绝"} ${input.ref}${input.applied ? "（已执行）" : "（未生效：卡已决策/不存在）"}`,
    routineId: null,
    failures: null,
    expiresAt: null,
    ts: nowIso(),
  });
}

/** P2c：permission question 挂起通知（outbox 单向；TG owner「批/拒 <requestId>」→ decisions 读方代批）。
 *  TTL **5 分钟**（实时审批——agent turn 挂起窗，超时=维持挂起转人工，迟到决策作废——design §3.14）。
 *  频控：同 requestId 只发一次（hook 可能对同一 request 多次触发）。 */
const permissionNotified = new Set<string>();

export async function notifyPermission(dataRoot: string, input: {
  botId: string; botName: string; agentId: string; requestId: string;
  tool: string; server: string | null; cls: string; expiresAt: string;
}): Promise<void> {
  if (permissionNotified.has(input.requestId)) return;
  permissionNotified.add(input.requestId);
  await appendEntry(outboxFile(dataRoot), {
    kind: "permission-notify",
    botId: input.botId,
    botName: input.botName.slice(0, 80),
    ref: input.requestId.slice(0, 64),
    title: `Allow tool: ${input.tool}`.slice(0, TITLE_MAX),
    agentId: input.agentId.slice(0, 64),
    routineId: null,
    failures: null,
    expiresAt: input.expiresAt,
    ts: nowIso(),
  });
}

/** 测试隔离：清 permission 通知频控。 */
export function _resetPermissionNotifiedForTest() {
  permissionNotified.clear();
}

/** doctor/自检用：outbox 可读性探针（坏文件返回 null，不抛）。 */
export async function readOutboxSafe(dataRoot: string): Promise<{ seq: number; entries: OutboxEntry[] } | null> {
  try {
    return await readOutbox(outboxFile(dataRoot));
  } catch {
    return null;
  }
}

/** 测试隔离：重置进程内频控状态（node:test 每文件独立进程，生产不调用）。 */
export function _resetFailureDedupeForTest() {
  lastFailureNotifyAt = 0;
}

export const _prune = prune;
export const _appendEntry = appendEntry;
export const _readOutboxAt = async (file: string) => readOutbox(file);
