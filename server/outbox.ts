/** P2b 第一步：outbox 单向通知写层（bots+ → paseo-im；decisions 回写=第二步另行设计）。
 *  契约=bots-plus-outbox/v1（shared/bots-contract.ts）；seq 单调+有界保留（200 条/7 天）+原子写 **0600**
 *  （design §3.5 B1 评估收口：决策面文件不依赖目录兜底）。
 *  防线⑦ allowlist：构造时只挑白名单字段（bot 名/短码/截断 title/routineId/失败数/expiresAt）——
 *  body/input/命令文本/工具输出**从不进入本模块**；通知失败降级 breadcrumb（审批卡仍在 UI，fail-open 合理）。 */
import { createHash } from "node:crypto";
import path from "node:path";
import {
  OUTBOX_CONTRACT_VERSION,
  OUTBOX_MAX_AGE_MS,
  OUTBOX_MAX_ENTRIES,
  botsPlusOutboxV1,
  type OutboxEntry,
} from "../shared/bots-contract.ts";
import { readJson, withFileLock, writeJsonAtomic } from "./storage.ts";
import { contractDir } from "./paths.ts";
import { nowIso } from "./time.ts";

/** 跨插件契约文件：统一走 paths.contractDir（shadow patch 隔离生效，D5）。 */
export function outboxFile(_dataRoot?: string) {
  return path.join(contractDir, "bots-plus-outbox.json");
}

/** permission ref 契约映射（bots-plus-outbox/decisions ref 均 max 64）：>64 时确定性哈希摘要，永不截断成不同请求碰撞。 */
export function permissionRefOf(requestId: string): string {
  return requestId.length <= 64 ? requestId : `perm_${createHash("sha256").update(requestId, "utf8").digest("hex").slice(0, 40)}`;
}

const TITLE_MAX = 120;
/** 同 bot/routine 失败通知频控（1h 一次；防连败刷屏）。
 *  L4（2026-11-30 全量审查）：键=botId/routineId（与注释语义一致）——此前的全局单时间戳会让
 *  一个 routine 的失败吞掉 1h 内其他 bot 的失败通知。Map 有界（>200 清最旧，插入序）。 */
const FAILURE_DEDUPE_MS = 3600_000;
const FAILURE_DEDUPE_CAP = 200;
const failureNotifyAt = new Map<string, number>();

async function readOutbox(file: string): Promise<{ seq: number; entries: OutboxEntry[] }> {
  const parsed = await readJson<unknown>(file);
  if (parsed === null) {
    // P3-3：{seq:0} 回退必须告警——读方 paseo-im 有持久化 watermark，seq 回退后其会静默吞掉新条目
    // （缺文件在首次写入前属正常态；若此前已有通知则说明文件被外力删除，正好由此暴露）。
    console.warn(`[outbox] ${file} 缺失，seq 从 0 重建——若此前已有通知，读方 watermark 会静默吞回退后的条目`);
    return { seq: 0, entries: [] };
  }
  const doc = botsPlusOutboxV1.parse(parsed);
  return { seq: doc.seq, entries: [...doc.entries] };
}

/** 契约 schema 会拒超限 entries——写前按保留策略修剪（seq 最旧先出+过期丢弃）。 */
function prune(entries: OutboxEntry[], now: number): OutboxEntry[] {
  const fresh = entries.filter((e) => now - Date.parse(e.ts) < OUTBOX_MAX_AGE_MS);
  return fresh.length > OUTBOX_MAX_ENTRIES ? fresh.slice(fresh.length - OUTBOX_MAX_ENTRIES) : fresh;
}

/** H1：appendEntry 临界区本体（调用方必须已持有 file 锁，禁止在锁内再调 appendEntry 自死锁）。 */
async function appendEntryUnlocked(file: string, entry: Omit<OutboxEntry, "seq">): Promise<OutboxEntry> {
  const doc = await readOutbox(file);
  const seq = doc.seq + 1;
  const full: OutboxEntry = { ...entry, seq };
  const kept = prune([...doc.entries, full], Date.parse(entry.ts));
  await writeJsonAtomic(file, { version: OUTBOX_CONTRACT_VERSION, seq, entries: kept }, 0o600);
  return full;
}

/** H1（2026-11-30 全量审查）：appendEntry 是 read-modify-write，通知可并发——withFileLock per-file 串行防覆盖/seq 回退。 */
async function appendEntry(file: string, entry: Omit<OutboxEntry, "seq">): Promise<OutboxEntry> {
  return withFileLock(file, () => appendEntryUnlocked(file, entry));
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
    botName: sanitizeNotifyText(input.botName).slice(0, 80),
    ref: input.cardId.slice(0, 64),
    title: sanitizeNotifyText(input.title).slice(0, TITLE_MAX),
    routineId: null,
    failures: null,
    expiresAt: input.expiresAt,
    ts: nowIso(),
  });
}

export async function notifyRoutineFailure(dataRoot: string, input: { botId: string; botName: string; routineId: string; failures: number }): Promise<boolean> {
  const now = Date.now();
  const key = `${input.botId}/${input.routineId}`;
  if (now - (failureNotifyAt.get(key) ?? 0) < FAILURE_DEDUPE_MS) return false;
  failureNotifyAt.set(key, now);
  if (failureNotifyAt.size > FAILURE_DEDUPE_CAP) {
    const oldest = failureNotifyAt.keys().next().value;
    if (oldest !== undefined) failureNotifyAt.delete(oldest);
  }
  await appendEntry(outboxFile(dataRoot), {
    kind: "routine-failure",
    agentId: null,
    botId: input.botId,
    botName: sanitizeNotifyText(input.botName).slice(0, 80),
    ref: null,
    title: `routine ${input.routineId.slice(0, 60)} 连续失败 ${input.failures} 次`,
    routineId: input.routineId.slice(0, 128),
    failures: input.failures,
    expiresAt: null,
    ts: nowIso(),
  });
  return true;
}

/** P2b 第二步：decision-receipt（代批结果回执；paseo-im 消费后编辑/回执 Telegram）。
 *  C1 文案语义：deny 恒 applied=false（decideNow rejected 不算 applied）——回执必须写「已拒绝」而非
 *  「未生效」（否则 owner 读成「我的拒绝没生效」）；allow 未 applied（卡已决/不存在）才是真「未生效」。 */
export async function notifyDecisionReceipt(dataRoot: string, input: { botId: string; botName: string; ref: string; behavior: "allow" | "deny"; applied: boolean }): Promise<void> {
  const suffix = input.applied ? "（已执行）" : input.behavior === "deny" ? "（已拒绝）" : "（未生效）";
  const ref = sanitizeNotifyText(input.ref).slice(0, 64);
  await appendEntry(outboxFile(dataRoot), {
    kind: "decision-receipt",
    agentId: null,
    botId: input.botId,
    botName: sanitizeNotifyText(input.botName).slice(0, 80),
    ref,
    title: `${input.behavior === "allow" ? "批准" : "拒绝"} ${ref}${suffix}`,
    routineId: null,
    failures: null,
    expiresAt: null,
    ts: nowIso(),
  });
}

/** doctor/自检用：outbox 可读性探针（坏文件返回 null，不抛）。 */
export async function readOutboxSafe(dataRoot: string): Promise<{ seq: number; entries: OutboxEntry[] } | null> {
  try {
    return await readOutbox(outboxFile(dataRoot));
  } catch (error) {
    // P3-3：损坏/不可解析在此原本静默变 null——至少告警（写路径仍 fail-fast 由调用方降级，不回退 {seq:0}）。
    console.warn("[outbox] outbox 文件损坏或不可解析（探针返回 null）：", error instanceof Error ? error.message : error);
    return null;
  }
}

/** 测试隔离：重置进程内频控状态（node:test 每文件独立进程，生产不调用）。 */
export function _resetFailureDedupeForTest() {
  failureNotifyAt.clear();
}

/** P2c：permission question 挂起通知（outbox 单向；TG owner「批/拒 <requestId>」→ decisions 读方代批）。
 *  TTL **24h**（实时审批——agent turn 挂起窗，超时=维持挂起转人工，迟到决策作废——design §3.14；expiresAt 由调用方传入）。
 *  频控：同 requestId 只发一次（hook 可能对同一 request 多次触发）。P2-b：**先写盘成功后记频控**（写失败可重试），
 *  集合有界（>100 清最旧，插入序）。P2-c：botName/tool 去换行与控制字符（allowlist 元数据不携带不可见字符）。 */
const permissionNotified = new Set<string>();
const PERMISSION_NOTIFIED_CAP = 100;

/** 通知文本清洗（P2-c）：去换行/制表/控制字符。P3-9 扩全：approval-notify/decision-receipt/routine-failure
 *  的 botName/title/ref 同过本清洗（botName 为用户自由文本，换行/控制字符会破坏 TG 消息形态）。 */
function sanitizeNotifyText(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, "");
}

/** 落盘成功返回 true；同 requestId 频控命中返回 false（调用方据此跳过 recordNotified，防 TTL 无谓顺延）。
 *  R2（advisor）：detail=title 第 2 行起的首行（如 Path/Command）——bash 远程批准的知情同意面，
 *  脱敏截断单行；缺省=仅工具名（既有形态）。 */
export async function notifyPermission(dataRoot: string, input: {
  botId: string; botName: string; agentId: string; requestId: string; tool: string; detail?: string; expiresAt: string;
}): Promise<boolean> {
  const file = outboxFile(dataRoot);
  return withFileLock(file, async () => {
    // L1：查频控 + 落盘 + 记频控在同一 per-file 临界区（并发同 requestId 不双写）；落盘失败不记频控。
    if (permissionNotified.has(input.requestId)) return false;
    const detail = input.detail ? ` · ${sanitizeNotifyText(input.detail).replace(/\s+/g, " ").slice(0, 60)}` : "";
    await appendEntryUnlocked(file, {
      kind: "permission-notify",
      agentId: input.agentId.slice(0, 64),
      botId: input.botId,
      botName: sanitizeNotifyText(input.botName).slice(0, 80),
      ref: permissionRefOf(input.requestId),
      title: `Allow tool: ${sanitizeNotifyText(input.tool)}${detail}`.slice(0, TITLE_MAX),
      routineId: null,
      failures: null,
      expiresAt: input.expiresAt,
      ts: nowIso(),
    });
    permissionNotified.add(input.requestId);
    if (permissionNotified.size > PERMISSION_NOTIFIED_CAP) {
      const oldest = permissionNotified.values().next().value;
      if (oldest !== undefined) permissionNotified.delete(oldest);
    }
    return true;
  });
}

/** 测试隔离：清 permission 通知频控。 */
export function _resetPermissionNotifiedForTest() {
  permissionNotified.clear();
}

export const _prune = prune;
export const _appendEntry = appendEntry;
export const _readOutboxAt = async (file: string) => readOutbox(file);
