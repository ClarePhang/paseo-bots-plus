/** F08 提案卡/审批（timeline row + 控制面 pending 存储）。F09 白名单自动放行配合 policy-gate。 */
import fs from "node:fs/promises";
import path from "node:path";
import type { ProposalInput, ProposalCard } from "../shared/ports.ts";
import { dataRoot, assertSafeId } from "./paths.ts";
import { readJson, writeJsonAtomic } from "./storage.ts";
import { appendAudit } from "./audit.ts";
import { nowIso } from "./time.ts";

export interface ApprovalDeps {
  auditDir: string;
  /** timeline row append（pluginTimelineItems）；缺省=仅控制面存储不落时间线。 */
  timelineAppend?: (input: { botId: string; cardId: string; title: string; body: string }) => Promise<void>;
  /** P2b outbox 通知（可选）：卡落盘后写 outbox 单向通知（paseo-im 消费）。失败降级 breadcrumb，不阻塞审批主流程。 */
  notifyOutbox?: (input: { botId: string; cardId: string; title: string; expiresAt: string | null }) => Promise<void>;
}

export interface PendingCard extends ProposalCard {
  input: ProposalInput;
  status: "pending" | "approved" | "rejected";
  decidedAt?: string;
  note?: string;
  /** 服务端持久化执行状态（memory-write 等真实执行类提案）：applied=已写回，failed=写回失败待重试（刷新/重启不丢）。 */
  applyState?: "applied" | "failed";
  applyError?: string | null;
  appliedAt?: string;
}

/** 控制面存储（02 §3.1）：approvals/<botId>/<cardId>.json，与 registry/audit 同层，bot cwd 外。 */
const cardsRoot = path.join(dataRoot, "approvals");

/** 审批卡落盘路径（withFileLock 幂等写回锁键）。 */
export function approvalCardFile(botId: string, cardId: string): string {
  return path.join(cardsRoot, botId, `${cardId}.json`);
}

async function listBotDirs(): Promise<string[]> {
  try {
    const entries = await fs.readdir(cardsRoot, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory()).map((e) => e.name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export class ApprovalService {
  private deps: ApprovalDeps;
  private lastCardTs = 0;

  constructor(deps: ApprovalDeps) {
    this.deps = deps;
  }

  /** 进程内 decide 串行锁（C⑦）：并发 decide 同卡时第二个读到 approved → applied=false（advisor 指出的竞态）。 */
  private decideChain: Promise<unknown> = Promise.resolve();

  /** 进程内单调时间戳：同毫秒连续 propose 不撞 cardId（仍保持 card-<ts36> 形态）。 */
  private nextCardTs(): number {
    const ts = Math.max(Date.now(), this.lastCardTs + 1);
    this.lastCardTs = ts;
    return ts;
  }

  /** 提案卡：状态 pending 落控制面；timelineAppend 缺省跳过；审计行先于动作（F11）。
   *  botId 即路径段（approvals/<botId>/<cardId>.json）——入口消毒（advisor 11-11 低危·防御纵深）。 */
  async propose(input: ProposalInput): Promise<ProposalCard> {
    assertSafeId(input.botId, "botId");
    const cardId = `card-${this.nextCardTs().toString(36)}`;
    const createdAt = nowIso();
    await appendAudit(this.deps.auditDir, {
      ts: createdAt,
      actor: "approvals",
      action: "propose",
      payload: { botId: input.botId, cardId, kind: input.kind, title: input.title },
    });
    const card: PendingCard = { cardId, createdAt, input, status: "pending" };
    await writeJsonAtomic(path.join(cardsRoot, input.botId, `${cardId}.json`), card);
    if (this.deps.timelineAppend) {
      await this.deps.timelineAppend({ botId: input.botId, cardId, title: input.title, body: input.body });
    }
    // P2b：卡落盘后写 outbox 单向通知（防线⑦ allowlist 字段构造；expiresAt=24h TTL[INFERENCE]；失败降级不阻塞审批）。
    if (this.deps.notifyOutbox) {
      const expiresAt = new Date(Date.parse(createdAt) + 24 * 3600_000).toISOString();
      await this.deps.notifyOutbox({ botId: input.botId, cardId, title: input.title, expiresAt }).catch(() => {});
    }
    return { cardId, createdAt };
  }

  /** 审批：仅 pending 可决；approve→applied，reject→applied=false；重复/不存在 → status 区分（不追加审计）。
   * 单张坏卡 JSON 只跳过该卡（warn），不炸整个 pending/decide 面。decide 走进程内串行锁。 */
  decide(cardId: string, approve: boolean, note?: string): Promise<{ applied: boolean; status: "applied" | "rejected" | "already-decided" | "not-found" }> {
    const run = this.decideChain.then(() => this.decideNow(cardId, approve, note));
    this.decideChain = run.catch(() => {});
    return run;
  }

  /** P2b 第二步：卡片查找（botId 反查给 decision-receipt）——decisions 读方 receipt 用。 */
  async findCard(cardId: string): Promise<PendingCard | null> {
    for (const dir of await listBotDirs()) {
      try {
        const found = await readJson<PendingCard>(path.join(cardsRoot, dir, `${cardId}.json`));
        if (found) return found;
      } catch {
        continue;
      }
    }
    return null;
  }

  private async locateCard(cardId: string): Promise<{ botId: string; card: PendingCard } | null> {
    for (const dir of await listBotDirs()) {
      try {
        const found = await readJson<PendingCard>(path.join(cardsRoot, dir, `${cardId}.json`));
        if (found) return { botId: dir, card: found };
      } catch (error) {
        console.warn(`[approvals] 坏卡跳过：${dir}/${cardId}：${String(error).slice(0, 120)}`);
        continue;
      }
    }
    return null;
  }

  private async decideNow(cardId: string, approve: boolean, note?: string): Promise<{ applied: boolean; status: "applied" | "rejected" | "already-decided" | "not-found" }> {
    const located = await this.locateCard(cardId);
    const botId = located?.botId;
    const card = located?.card ?? null;
    if (!card || !botId) return { applied: false, status: "not-found" };
    if (card.status !== "pending") return { applied: false, status: "already-decided" };
    await appendAudit(this.deps.auditDir, {
      ts: nowIso(),
      actor: "approvals",
      action: "decide",
      payload: { botId, cardId, approve, note: note ?? null },
    });
    const updated: PendingCard = {
      ...card,
      status: approve ? "approved" : "rejected",
      decidedAt: nowIso(),
      note,
    };
    await writeJsonAtomic(path.join(cardsRoot, botId, `${cardId}.json`), updated);
    return { applied: approve, status: approve ? "applied" : "rejected" };
  }

  /** 记录一次写回执行结果（先写审计后落卡；走同一串行链防与并发 decide 覆盖）。成功时清 applyError。 */
  recordApplyResult(cardId: string, ok: boolean, reason?: string | null): Promise<void> {
    const run = this.decideChain.then(async () => {
      const located = await this.locateCard(cardId);
      if (!located) return;
      await appendAudit(this.deps.auditDir, {
        ts: nowIso(),
        actor: "approvals",
        action: "apply.result",
        payload: { botId: located.botId, cardId, ok, reason: reason ?? null },
      });
      const next: PendingCard = {
        ...located.card,
        applyState: ok ? "applied" : "failed",
        applyError: ok ? null : (reason ?? "failed"),
        ...(ok ? { appliedAt: nowIso() } : {}),
      };
      await writeJsonAtomic(path.join(cardsRoot, located.botId, `${cardId}.json`), next);
    });
    this.decideChain = run.catch(() => {});
    return run;
  }

  /** 全部 pending 卡（跨 bot；按 createdAt 升序）。单张坏卡 JSON 跳过 + warn，不炸整个面（C⑦ 容错）。 */
  async pending(): Promise<PendingCard[]> {
    return this.listWhere((c) => c.status === "pending");
  }

  /** 待行动卡全集：未决提案 + 已批准但写回未完成（failed 或崩溃窗口缺 applyState）的提案（服务端状态驱动可重试）。 */
  async pendingWithRetryableApplies(): Promise<PendingCard[]> {
    return this.listWhere((c) => c.status === "pending" || (c.status === "approved" && c.applyState !== "applied"));
  }

  private async listWhere(pred: (c: PendingCard) => boolean): Promise<PendingCard[]> {
    const pending: PendingCard[] = [];
    for (const dir of await listBotDirs()) {
      const botDir = path.join(cardsRoot, dir);
      for (const name of await fs.readdir(botDir)) {
        if (!name.endsWith(".json")) continue;
        let card: PendingCard | null = null;
        try {
          card = await readJson<PendingCard>(path.join(botDir, name));
        } catch (error) {
          console.warn(`[approvals] 坏卡跳过：${dir}/${name}：${String(error).slice(0, 120)}`);
          continue;
        }
        if (card && pred(card)) pending.push(card);
      }
    }
    return pending.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
}
