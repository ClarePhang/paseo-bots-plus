/** P2b 第二步：decisions 读方（paseo-im 写的审批决策 → bots+ 代批）。
 *  防线落点（design §3.5 v1.7 增补）：④watermark+decisionId 去重；③notified-ref（进程内 notifiedRefs——
 *  notifyApproval 成功时登记 cardId；重启丢失 → fail-closed 拒（通知已发过，卡可 UI 批））；⑤expiresAt 过期拒；
 *  ⑥每条决策（含被拒）审计行。读文件容错（坏 JSON → 视为无新决策，同 outbox 探针口径）。
 *  代批=approvals.decide（行为=用户本人在场等效），审计 actor="paseo-im-owner"。 */
import fs from "node:fs/promises";
import path from "node:path";
import { decisionEntryV1 } from "../shared/bots-contract.ts";
import { appendAudit } from "./audit.ts";

export function decisionsFile(dataRoot: string) {
  return path.join(dataRoot, "..", "bots-contract", "paseo-im-decisions.json");
}

export interface DecisionsDeps {
  dataRoot: string;
  auditDir: string;
  /** 代批（approvals.decide 闭包；返回 status 供 receipt/审计）。 */
  decide: (cardId: string, approve: boolean) => Promise<{ applied: boolean; status: "applied" | "rejected" | "already-decided" | "not-found" }>;
  /** decision-receipt 回写 outbox（同第一步通知面；失败降级）。 */
  receipt: (input: { ref: string; behavior: "allow" | "deny"; applied: boolean }) => Promise<void>;
  /** botId 反查 bot 名（receipt 用）。 */
  botNameOf: (botId: string) => Promise<string>;
  /** P2c：permission requestId 代批（respondToPermission 闭包）——返回是否成功应答。 */
  respondPermission: (requestId: string, approve: boolean) => Promise<boolean>;
}

export interface DecisionsState {
  /** 已处理的 decisionId（进程内去重；重启后靠 decisions 文件 watermark 语义兜底——重放决策被 already-decided 吸收）。 */
  processed: Set<string>;
  /** 已成功通知的审批卡（notifyApproval 成功登记；③防线数据源）。 */
  notifiedRefs: Map<string, string>;
  lastMtimeMs: number;
}

export function newDecisionsState(): DecisionsState {
  return { processed: new Set(), notifiedRefs: new Map(), lastMtimeMs: 0 };
}

export function recordNotified(state: DecisionsState, cardId: string, expiresAt: string | null): void {
  state.notifiedRefs.set(cardId, expiresAt ?? "");
}

/** 单轮消费：读 decisions → 逐条四检 → 代批 → receipt → 审计。返回处理条数。 */
export async function consumeDecisions(state: DecisionsState, deps: DecisionsDeps): Promise<number> {
  const file = decisionsFile(deps.dataRoot);
  let mtime = 0;
  try {
    mtime = (await fs.stat(file)).mtimeMs;
  } catch {
    return 0;
  }
  if (mtime === state.lastMtimeMs) return 0;
  state.lastMtimeMs = mtime;
  let raw: unknown;
  try {
    raw = JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    return 0;
  }
  const parsed = decisionEntryV1.array().nullish().parse((raw as { decisions?: unknown })?.decisions ?? null);
  const pending = (parsed ?? []).filter((d) => !state.processed.has(d.decisionId));
  let handled = 0;
  for (const d of pending) {
    state.processed.add(d.decisionId);
    const reject = async (reason: string) => {
      await appendAudit(deps.auditDir, {
        ts: new Date().toISOString(),
        actor: "paseo-im-owner",
        action: "decision.rejected",
        payload: { ref: d.ref, behavior: d.behavior, reason, decisionId: d.decisionId, channelUser: d.channelUser },
      });
      await deps.receipt({ ref: d.ref, behavior: d.behavior, applied: false }).catch(() => {});
    };
    // P2c 分支：ref 非 card- 短码 = permission requestId（design §3.14）——防线：③requestId 存活（挂起中）+⑤expiresAt TTL。
    if (!d.ref.startsWith("card-")) {
      if (!state.notifiedRefs.has(d.ref)) {
        await reject("not-notified-permission");
        handled++;
        continue;
      }
      const expires = state.notifiedRefs.get(d.ref) ?? "";
      if (expires !== "" && Date.parse(expires) < Date.now()) {
        await reject("expired-permission");
        handled++;
        continue;
      }
      await appendAudit(deps.auditDir, {
        ts: new Date().toISOString(),
        actor: "paseo-im-owner",
        action: "decision.received",
        payload: { ref: d.ref, behavior: d.behavior, decisionId: d.decisionId, channelUser: d.channelUser, kind: "permission" },
      });
      const result = await deps.respondPermission(d.ref, d.behavior === "allow");
      await deps.receipt({ ref: d.ref, behavior: d.behavior, applied: result }).catch(() => {});
      handled++;
      continue;
    }
    // ③ notified-ref：ref 必须是本进程实际通知过的审批卡（未通知 ref 一律拒绝——防线③）。
    if (!state.notifiedRefs.has(d.ref)) {
      await reject("not-notified-ref");
      handled++;
      continue;
    }
    // ⑤ expiresAt 过期拒（TTL 同通知卡）。
    const expires = state.notifiedRefs.get(d.ref) ?? "";
    if (expires !== "" && Date.parse(expires) < Date.now()) {
      await reject("expired");
      handled++;
      continue;
    }
    // 代批：approve/deny → decide（审计在 decide 内部——decideNow 先审计后动作）。⑥决策收到行。
    await appendAudit(deps.auditDir, {
      ts: new Date().toISOString(),
      actor: "paseo-im-owner",
      action: "decision.received",
      payload: { ref: d.ref, behavior: d.behavior, decisionId: d.decisionId, channelUser: d.channelUser },
    });
    const result = await deps.decide(d.ref, d.behavior === "allow");
    await deps.receipt({ ref: d.ref, behavior: d.behavior, applied: result.status === "applied" }).catch(() => {});
    handled++;
  }
  return handled;
}
