/** P2b 第二步：decisions 读方（paseo-im 写的审批决策 → bots+ 代批）。
 *  防线落点（design §3.5 v1.7 增补+§3.14 P2c）：④watermark+decisionId 去重（**P1-6：processed 持久化落盘**，
 *  dataRoot/decisions-consumed.json 滚动保留最近 100——重启重放防线，11-16 实锤重复 receipt×2）；③notified-ref
 *  （进程内 notifiedRefs——notify 成功时登记 cardId/requestId；重启丢失 → fail-closed 拒）；⑤expiresAt 过期拒；
 *  ⑥每条决策（含被拒）审计行；P2-a：单条异常不中断整轮 consume（per-entry try）。读文件容错（坏 JSON → 视为无新决策，
 *  同 outbox 探针口径）。ref 前缀分流：`card-`=ProposalCard 代批（approvals.decide）；其余=permission requestId
 *  代批（respondPermission，P2c）。代批行为=用户本人在场等效，审计 actor="paseo-im-owner"。 */
import fs from "node:fs/promises";
import path from "node:path";
import type { z } from "zod";
import { decisionEntryV1 } from "../shared/bots-contract.ts";
import { appendAudit } from "./audit.ts";
import { writeJsonAtomic } from "./storage.ts";
import { contractDir } from "./paths.ts";

/** 跨插件契约文件：统一走 paths.contractDir（shadow 隔离 patch contractDir 后不再拼回生产目录）。 */
export function decisionsFile(_dataRoot?: string) {
  return path.join(contractDir, "paseo-im-decisions.json");
}

/** P1-6：已消费 decisionId 持久化（bots+ 自有簿记文件，非跨插件契约；paseo-im 写方另有 ref+behavior 防重=双保险之二）。 */
export function decisionsConsumedFile(dataRoot: string) {
  return path.join(dataRoot, "decisions-consumed.json");
}

/** 滚动保留最近 200（P2-2 cap 对齐；重启后更早的重放由 card already-decided / permission not-notified 兜底）。 */
const CONSUMED_CAP = 200; // P2-2：对齐 decisions 文件 32KiB 容量（~160 条），cap 200 留余量

export interface DecisionsDeps {
  dataRoot: string;
  auditDir: string;
  /** 代批（approvals.decide 闭包；返回 status 供 receipt/审计）。 */
  decide: (cardId: string, approve: boolean) => Promise<{ applied: boolean; status: "applied" | "rejected" | "already-decided" | "not-found" }>;
  /** P2c：permission requestId 代批（respondToPermission 闭包）——返回 ok+细分 reason（P2-4 审计分列）。 */
  respondPermission: (requestId: string, approve: boolean) => Promise<{ ok: boolean; reason: string }>;
  /** decision-receipt 回写 outbox（同第一步通知面；失败降级）。 */
  receipt: (input: { ref: string; behavior: "allow" | "deny"; applied: boolean }) => Promise<void>;
  /** botId 反查 bot 名（receipt 用）。 */
  botNameOf: (botId: string) => Promise<string>;
}

export interface DecisionsState {
  /** 已处理的 decisionId（进程内去重；decisions 文件 watermark v1 未启用（im 写方不推进、本侧不回写，恒 0），重启去重兜底=processed 集合+ref 防重+already-decided 三重去重）。 */
  processed: Set<string>;
  /** 已成功通知的审批卡（notifyApproval 成功登记；③防线数据源）。 */
  notifiedRefs: Map<string, string>;
  lastMtimeMs: number;
}

export function newDecisionsState(): DecisionsState {
  return { processed: new Set(), notifiedRefs: new Map(), lastMtimeMs: 0 };
}

/** P2c 补丁（生产实测：插件进程重启丢 notifiedRefs 内存登记 → owner 决策被 not-notified 拒）。
 *  notifiedRefs 落盘 0600（审批决策面口径）——重启 load 恢复；失败=空（fail-closed 同现状）。 */
function notifiedFile(dataRoot: string) {
  // 私有簿记文件（paseo-im/observatory 不读）——放 dataRoot 而非 bots-contract（D5）。
  return path.join(dataRoot, "decisions-notified.json");
}

export async function loadNotified(state: DecisionsState, dataRoot: string): Promise<void> {
  try {
    const raw = JSON.parse(await fs.readFile(notifiedFile(dataRoot), "utf8")) as Record<string, string>;
    for (const [ref, expires] of Object.entries(raw)) state.notifiedRefs.set(ref, expires);
  } catch (err) {
    // 仅新文件不存在（ENOENT）时回退读取 rc.5 及更早遗留的 ../bots-contract/decisions-notified.json 并迁移到 dataRoot；
    // 新文件存在但损坏则保持 fail-closed 空集，不复活陈旧遗留项。
    if (!err || typeof err !== "object" || !("code" in err) || err.code !== "ENOENT") return;
    try {
      const legacy = JSON.parse(await fs.readFile(path.join(dataRoot, "..", "bots-contract", "decisions-notified.json"), "utf8")) as Record<string, string>;
      for (const [ref, expires] of Object.entries(legacy)) state.notifiedRefs.set(ref, expires);
      if (state.notifiedRefs.size > 0) await persistNotified(state, dataRoot);
    } catch {
      // 无遗留文件或坏 JSON → 空集（fail-closed 同现状）
    }
  }
}

export async function persistNotified(state: DecisionsState, dataRoot: string): Promise<void> {
  const obj: Record<string, string> = {};
  for (const [ref, expires] of state.notifiedRefs) obj[ref] = expires;
  const file = notifiedFile(dataRoot);
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(tmp, JSON.stringify(obj, null, 2), { encoding: "utf8", mode: 0o600 });
  await fs.rename(tmp, file);
}

export function recordNotified(state: DecisionsState, cardId: string, expiresAt: string | null): void {
  state.notifiedRefs.set(cardId, expiresAt ?? "");
}

/** P1-6：启动/每轮把落盘的已消费 decisionId 并入进程内集合（缺文件/坏 JSON → 空集，容错口径同 decisions 探针）。 */
async function mergeConsumed(state: DecisionsState, dataRoot: string): Promise<void> {
  let raw: unknown;
  try {
    raw = JSON.parse(await fs.readFile(decisionsConsumedFile(dataRoot), "utf8"));
  } catch {
    return;
  }
  if (!Array.isArray(raw)) return;
  for (const id of raw) {
    if (typeof id === "string") state.processed.add(id);
  }
}

/** P1-6：滚动落盘最近 CONSUMED_CAP 条（Set 插入序≈消费序；原子写 0600——决策面文件口径）。 */
async function persistConsumed(state: DecisionsState, dataRoot: string): Promise<void> {
  const ids = [...state.processed].slice(-CONSUMED_CAP);
  await writeJsonAtomic(decisionsConsumedFile(dataRoot), ids, 0o600);
}

/** 单轮消费：读 decisions → 逐条四检 → 代批 → receipt → 审计。返回处理条数。
 *  L2（2026-11-30 全量审查）：mtime 只在成功读+解析后推进——瞬时读失败/坏 JSON 的文件
 *  下一轮会重试（此前先记 mtime 再读，失败后该版内容永不被消费）。 */
export async function consumeDecisions(state: DecisionsState, deps: DecisionsDeps): Promise<number> {
  const file = decisionsFile(deps.dataRoot);
  let mtime = 0;
  try {
    mtime = (await fs.stat(file)).mtimeMs;
  } catch {
    return 0;
  }
  if (mtime === state.lastMtimeMs) return 0;
  let parsed: Array<z.infer<typeof decisionEntryV1>> | null | undefined;
  try {
    const raw: unknown = JSON.parse(await fs.readFile(file, "utf8"));
    // decisions 外层信封由 paseo-im 写方保证（version/watermark/decisions）；读侧只取 decisions 字段，
    // 下行 decisionEntryV1 对其全量 schema 校验——cast 只承载取字段，不承载信任。
    const envelope = raw !== null && typeof raw === "object" && "decisions" in raw ? raw : null;
    const decisionsUnknown = envelope === null ? null : (envelope as { decisions: unknown }).decisions;
    parsed = decisionEntryV1.array().nullish().parse(decisionsUnknown);
  } catch (error) {
    // review 复核⑤：失败下轮重试，但必须可见——永久坏文件不能静默无限重读。
    console.warn(`[decisions] decisions 文件读/解析失败（下轮重试）：${error instanceof Error ? error.name : "unknown"}`);
    return 0; // 读/解析失败：mtime 不推进，下一轮重试
  }
  state.lastMtimeMs = mtime;
  // P1-6：先并入落盘去重集，再过滤本轮待处理（重启后同批决策不重放）。
  await mergeConsumed(state, deps.dataRoot);
  const pending = (parsed ?? []).filter((d) => !state.processed.has(d.decisionId));
  let handled = 0;
  for (const d of pending) {
    state.processed.add(d.decisionId);
    try {
      await handleDecisionEntry(state, deps, d);
    } catch (error) {
      // P2-a：单条异常不中断整轮 consume（余下条目继续）；本条已入 processed=不重放，fail-safe。
      console.warn(`[decisions] entry ${d.decisionId} failed: ${error instanceof Error ? error.name : "unknown"}`);
    }
    handled++;
  }
  if (handled > 0) {
    await persistConsumed(state, deps.dataRoot).catch((error) => {
      console.warn(`[decisions] consumed persist failed: ${error instanceof Error ? error.name : "unknown"}`);
    });
  }
  return handled;
}

/** 单条决策四检+代批（P2-a：调用方 per-entry try 包裹；本函数内 reject=审计 rejected+receipt applied=false）。 */
async function handleDecisionEntry(
  state: DecisionsState,
  deps: DecisionsDeps,
  d: z.infer<typeof decisionEntryV1>,
): Promise<void> {
  const reject = async (reason: string) => {
    await appendAudit(deps.auditDir, {
      ts: new Date().toISOString(),
      actor: "paseo-im-owner",
      action: "decision.rejected",
      payload: { ref: d.ref, behavior: d.behavior, reason, decisionId: d.decisionId, channelUser: d.channelUser },
    });
    await deps.receipt({ ref: d.ref, behavior: d.behavior, applied: false }).catch(() => {});
  };
  // ── P2c 分支：ref 非 card- 前缀 = permission requestId（design §3.14；omp:permission:<ns>:<seq> 含冒号）──
  if (!d.ref.startsWith("card-")) {
    // ③：ref 必须是本进程成功通知过的 requestId（未通知 → 拒，fail-closed）。
    if (!state.notifiedRefs.has(d.ref)) {
      await reject("not-notified-permission");
      return;
    }
    // ⑤：expiresAt 5min 短 TTL（超时=维持挂起转人工，迟到决策作废）。
    const expires = state.notifiedRefs.get(d.ref) ?? "";
    if (expires !== "" && Date.parse(expires) < Date.now()) {
      await reject("expired-permission");
      return;
    }
    // ⑥决策收到行（审计先于动作）。
    await appendAudit(deps.auditDir, {
      ts: new Date().toISOString(),
      actor: "paseo-im-owner",
      action: "decision.received",
      payload: { ref: d.ref, behavior: d.behavior, decisionId: d.decisionId, channelUser: d.channelUser, kind: "permission" },
    });
    // 代批：P1-4 载荷在 respondPermission 闭包内（permissionAllowResponse）；respond false/抛错=未代批（P2-4
    // reason 细分审计——not-pending/f33-off/no-approve-option 分列，防「挂起被抢答」与「策略拒绝」混淆）。
    let applied = false;
    try {
      const result = await deps.respondPermission(d.ref, d.behavior === "allow");
      if (!result.ok) {
        await reject(`permission-${result.reason}`);
        return;
      }
      applied = true;
    } catch {
      applied = false;
    }
    if (!applied) {
      await reject("not-pending");
      return;
    }
    await deps.receipt({ ref: d.ref, behavior: d.behavior, applied: true }).catch(() => {});
    return;
  }
  // ③ notified-ref：ref 必须是本进程实际通知过的审批卡（未通知 ref 一律拒绝——防线③）。
  if (!state.notifiedRefs.has(d.ref)) {
    await reject("not-notified-ref");
    return;
  }
  // ⑤ expiresAt 过期拒（TTL 同通知卡）。
  const expires = state.notifiedRefs.get(d.ref) ?? "";
  if (expires !== "" && Date.parse(expires) < Date.now()) {
    await reject("expired");
    return;
  }
  // 代批：approve/deny → decide（审计在 decide 内部——decideNow 先审计后动作）。⑥决策收到行。
  await appendAudit(deps.auditDir, {
    ts: new Date().toISOString(),
    actor: "paseo-im-owner",
    action: "decision.received",
    payload: { ref: d.ref, behavior: d.behavior, decisionId: d.decisionId, channelUser: d.channelUser },
  });
  const result = await deps.decide(d.ref, d.behavior === "allow");
  // M8② IM 回执必须同时看 applied===true 与 status==="applied"（sha 冲突/写回失败时 applied=false，不得报「已执行」）。
  const applied = result.applied === true && result.status === "applied";
  if (!applied) {
    await appendAudit(deps.auditDir, {
      ts: new Date().toISOString(),
      actor: "paseo-im-owner",
      action: "decision.apply-failed",
      payload: { ref: d.ref, behavior: d.behavior, decisionId: d.decisionId, decideStatus: result.status, decideApplied: result.applied },
    });
  }
  await deps.receipt({ ref: d.ref, behavior: d.behavior, applied }).catch(() => {});
}
