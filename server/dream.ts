/** F26 dream 记忆固化（四阶段 Orient→Gather→Consolidate→Prune）+ F15 usage 采样（事件名 dream.run）。
 *  纯模块（依赖注入，不 import paths/index.server）；硬闸门：产出经提案卡，用户确认前零写盘；
 *  写回走 memory.ts 既有 undo journal 通道（writeMemoryIndex confirm=true）；prune 走既有 pruneArchive。 */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { defineRpc } from "@getpaseo/plugin";
import type { ProposalsPort } from "../shared/ports.ts";
import { MAX_INDEX_LINES, memoryIndexFile, pruneArchive, readMemoryIndex, writeMemoryIndex, type MemoryPaths } from "./memory.ts";
import { readJson } from "./storage.ts";
import type { DaemonConnection } from "./daemon-client.ts";

/** Gather 定向读取上限（不全量读；按 lastReferencedAt 降序取前 N 个 topic）。 */
export const GATHER_MAX_TOPICS = 12;
/** 归档阈值（与 memory.ts ARCHIVE_AFTER_MS 同义：90 天无引用 → 归档建议）。 */
const STALE_AFTER_MS = 90 * 24 * 3600 * 1000;
/** dream 临时会话默认超时（daemon-client handle.run）。 */
export const DREAM_DEFAULT_TIMEOUT_MS = 120_000;

// ── 端口 ──

/** MEMORY 数据面端口（真实实现=dreamMemoryPort(mp)，测试注入假实现）。 */
export interface DreamMemoryPort {
  /** 当前 MEMORY.md 全文（缺失=空串）。 */
  readIndex(): Promise<string>;
  /** topics/*.md 清单 + lastReferencedAt（控制面 refs；缺失=null=未引用）。 */
  listTopics(): Promise<Array<{ name: string; referencedAt: string | null }>>;
  /** 定向读取单个 topic 文件（仅 topics/ 直下文件名，防穿越；缺失=空串）。 */
  readTopic(name: string): Promise<string>;
  /** diff 预览（writeMemoryIndex confirm=false 通道，零落盘）。 */
  previewIndex(nextLines: string[]): Promise<string>;
  /** 写回（undo journal 通道）：expectedShasumBefore ≠ 当前内容时拒绝（applied=false, conflict=true）。 */
  applyIndex(nextLines: string[], expectedShasumBefore: string): Promise<{ applied: boolean; conflict: boolean }>;
  /** 90 天归档（既有 pruneArchive：topics→archive 保留文件，返回归档清单）。 */
  pruneArchive(): Promise<string[]>;
}

/** dream 专用廉价模型端口（真实实现=daemonDreamModel 临时会话）。 */
export interface DreamModelPort {
  complete(prompt: string): Promise<string>;
}

/** 审批卡状态读取端口（硬闸门：非 approved 一律拒绝写回）。 */
export interface DreamApprovalsPort {
  loadCard(cardId: string): Promise<{ status: string; input?: { data?: unknown } } | null>;
}

/** F15 usage 采样事件（事件名固定 dream.run；接线映射 recordUsage flag=F15）。 */
export interface DreamUsageEvent {
  event: "dream.run";
  outcome: "ok" | "fail";
  latencyMs: number;
  value?: unknown;
}
export type DreamUsageRecorder = (event: DreamUsageEvent) => Promise<void> | void;

export interface DreamDeps {
  botId: string;
  memory: DreamMemoryPort;
  model: DreamModelPort;
  proposals: ProposalsPort;
  approvals: DreamApprovalsPort;
  now?: () => Date;
  record?: DreamUsageRecorder;
}

// ── 契约（dream.run / dream.apply；contracts.ts 归并为接线时再移动） ──

export const dreamRunResultSchema = z.object({
  ok: z.boolean(),
  reason: z.enum(["proposed", "no-changes", "dream-failed"]),
  cardId: z.string().nullable(),
  shasumBefore: z.string(),
  diff: z.string(),
  /** 批准后 dream.apply 的写回内容；null=无索引变更（仅归档建议）或 dream-failed。 */
  nextIndexLines: z.array(z.string()).nullable(),
  pruneSuggestions: z.array(z.string()),
  topicsRead: z.number().int(),
  gatherCapped: z.boolean(),
  latencyMs: z.number(),
});
export type DreamRunResult = z.output<typeof dreamRunResultSchema>;

export const dreamApplyResultSchema = z.object({
  applied: z.boolean(),
  reason: z.enum(["applied", "archived-only", "not-approved", "card-missing", "conflict", "dream-failed"]),
  archived: z.array(z.string()),
});
export type DreamApplyResult = z.output<typeof dreamApplyResultSchema>;

export const dreamRunRpc = defineRpc({
  name: "dream.run",
  input: z.object({ botId: z.string() }).strict(),
  output: dreamRunResultSchema,
});

export const dreamApplyRpc = defineRpc({
  name: "dream.apply",
  // C⑦：apply 只带 cardId——写回内容从服务端卡片 data 绑定读取，不信任客户端回传（advisor 复核 ⑧）。
  input: z.object({ botId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), cardId: z.string().regex(/^card-[a-z0-9]+$/) }).strict(),
  output: dreamApplyResultSchema,
});

/** 服务端卡片 data 载荷（ProposalInput.data 绑定）——zod 校验在 applyDream 入口强制（C·复核 ⑦.3）。 */
export const dreamCardDataSchema = z
  .object({
    run: z
      .object({
        shasumBefore: z.string(),
        nextIndexLines: z.array(z.string()).nullable(),
        pruneSuggestions: z.array(z.string()),
      })
      .strict(),
  })
  .strict();
export interface DreamCardData {
  run: {
    shasumBefore: string;
    nextIndexLines: string[] | null;
    pruneSuggestions: string[];
  };
}

// ── 真实实现（接线用；测试不经过这里） ──

function sha256Hex(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/** memory.ts 适配器：读零写盘，写回只走 writeMemoryIndex（undo journal）+ pruneArchive（既有通道）。 */
export function dreamMemoryPort(mp: MemoryPaths, now: () => Date = () => new Date()): DreamMemoryPort {
  // memory.ts 保持 MEMORY_DIR 私有；此处由索引路径派生 topics/ 同级目录（适配器自有约定）。
  const topicsDir = path.join(path.dirname(memoryIndexFile(mp)), "topics");
  return {
    async readIndex() {
      return readMemoryIndex(mp);
    },
    async listTopics() {
      const names = (await fs.readdir(topicsDir).catch(() => [] as string[]))
        .filter((name) => name.endsWith(".md"))
        .sort();
      const refs = (await readJson<Record<string, string>>(mp.refsFile)) ?? {};
      return names.map((name) => ({ name, referencedAt: refs[`topics/${name}`] ?? null }));
    },
    async readTopic(name) {
      if (!/^[A-Za-z0-9._-]+\.md$/.test(name)) return "";
      return fs.readFile(path.join(topicsDir, name), "utf8").catch(() => "");
    },
    async previewIndex(nextLines) {
      return (await writeMemoryIndex(mp, nextLines, false)).diffPreview;
    },
    async applyIndex(nextLines, expectedShasumBefore) {
      const current = await readMemoryIndex(mp);
      if (sha256Hex(current) !== expectedShasumBefore) return { applied: false, conflict: true };
      await writeMemoryIndex(mp, nextLines, true);
      return { applied: true, conflict: false };
    },
    async pruneArchive() {
      return pruneArchive(mp, now());
    },
  };
}

export const DREAM_SYSTEM_PROMPT =
  "你是 dream 记忆固化器：只整理既有记忆材料，不执行任何工具、不读写文件。";

function buildDreamPrompt(index: string, materials: Array<{ name: string; referencedAt: string | null; content: string }>, stale: string[], now: Date): string {
  const parts = [
    "任务：把旧 MEMORY.md 索引与 topics 片段整理成新的 MEMORY.md 全文。",
    `当前时间：${now.toISOString()}（把相对日期如"上周/3 天前"换算为绝对日期 YYYY-MM-DD）。`,
    "红线：不得编造事实，条目只能来自给定材料；发现矛盾条目时保留双方并加「⚠ 冲突：」标注，不得静默删除原证据；重复条目合并为一条。",
    "格式：保持小节标题（## 纠错 Corrections / ## 偏好 Preferences / ## 决策 Decisions / ## 模式 Patterns / ## 事实 Facts）；条目一行一条 `- <事实>（详见 topics/<文件名>.md）`；全文 ≤ 200 行。",
    "只输出新 MEMORY.md 全文，不要代码围栏、不要解释。",
    "--- MEMORY.md（当前索引）---",
    index,
    `--- topics（定向读取 ${materials.length} 个）---`,
    ...materials.map((m) => `### topics/${m.name}（lastReferencedAt=${m.referencedAt ?? "未引用"}）\n${m.content}`),
  ];
  if (stale.length > 0) parts.push(`--- 90 天无引用（归档由系统处理，不要从材料里删除相关事实）---\n${stale.join(", ")}`);
  return parts.join("\n");
}

/** 解析模型回复为 MEMORY 行（容忍围栏），截断 ≤200 行，结构校验（非空 + 条目不归零）。 */
export function parseDreamReply(oldIndex: string, reply: string): string[] {
  let text = reply.trim();
  const fence = /^```[^\n]*\n([\s\S]*?)\n?```$/.exec(text);
  if (fence) text = fence[1]!;
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === "") lines.pop();
  if (lines.length === 0) throw new Error("dream 模型输出为空");
  const entryCount = (all: string[]) => all.filter((line) => line.trimStart().startsWith("-")).length;
  const sliced = lines.slice(0, MAX_INDEX_LINES);
  if (entryCount(sliced) === 0 && entryCount(oldIndex.split("\n")) > 0) {
    throw new Error("dream 模型输出不含任何条目行（疑似未按 MEMORY 格式）");
  }
  return sliced;
}

/** dream 专用模型：daemon-client 临时会话（用后即弃 archive）；任何失败向上抛 → dream-failed 不写回。 */
export function daemonDreamModel(
  conn: DaemonConnection,
  opts: { provider: string; model: string; cwd: string; timeoutMs?: number },
): DreamModelPort {
  return {
    async complete(prompt: string) {
      const handle = await conn.api.agents.create({
        config: { provider: `${opts.provider}/${opts.model}`, systemPrompt: DREAM_SYSTEM_PROMPT },
        cwd: opts.cwd,
        title: "bots-plus · dream 临时会话",
        labels: { "bots-plus.dream": "temporary" },
      });
      try {
        const result = await handle.run(prompt, { timeoutMs: opts.timeoutMs ?? DREAM_DEFAULT_TIMEOUT_MS });
        if (result.status !== "idle" || result.lastMessage === null || result.lastMessage.trim() === "") {
          throw new Error(`dream 临时会话未完成：status=${result.status}${result.error ? ` error=${result.error}` : ""}`);
        }
        return result.lastMessage;
      } finally {
        await handle.archive().catch(() => {});
      }
    },
  };
}

function proposalBody(input: { botId: string; shasumBefore: string; diff: string; stale: string[]; topicsRead: number; gatherCapped: boolean }): string {
  const head = [
    `botId: ${input.botId}`,
    `shasumBefore: ${input.shasumBefore}`,
    `Gather：定向读取 ${input.topicsRead} 个 topic${input.gatherCapped ? `（达到上限 ${GATHER_MAX_TOPICS}，未全量）` : ""}`,
    input.stale.length > 0 ? `归档建议（90 天无引用）：${input.stale.join(", ")}` : "归档建议：无",
    "批准后经 dream.apply 写回（undo journal 可回滚）；确认前未写任何文件。",
  ];
  if (input.diff === "") return head.join("\n");
  return [...head, "统一 diff：", "```", input.diff, "```"].join("\n");
}

function isStale(referencedAt: string | null, nowMs: number): boolean {
  const ts = referencedAt !== null ? Date.parse(referencedAt) : Number.NaN;
  return Number.isNaN(ts) || nowMs - ts > STALE_AFTER_MS;
}

/** 四阶段流水：Orient（快照零写盘）→ Gather（定向 ≤12）→ Consolidate（模型+红线）→ Prune（建议）；产出提案卡。 */
export async function runDream(deps: DreamDeps): Promise<DreamRunResult> {
  const now = deps.now ?? (() => new Date());
  const t0 = Date.now();
  let outcome: "ok" | "fail" = "fail";
  let topicsRead = 0;
  let gatherCapped = false;
  let stale: string[] = [];
  let shasumBefore = "";
  // finally 读的事件负载：预置 dream-failed 语义，成功路径覆盖（避免读未赋值变量）。
  let reason: DreamRunResult["reason"] = "dream-failed";
  let cardId: string | null = null;
  try {
    // ── Orient：MEMORY 全文 + topics 清单 + shasum 快照（零写盘）──
    const index = await deps.memory.readIndex();
    shasumBefore = sha256Hex(index);
    const topics = await deps.memory.listTopics();
    const nowMs = now().getTime();
    stale = topics.filter((t) => isStale(t.referencedAt, nowMs)).map((t) => t.name);

    // ── Gather：按 lastReferencedAt 降序定向读取（未引用沉底），不全量 ──
    const sortKey = (referencedAt: string | null): number => {
      const ts = referencedAt !== null ? Date.parse(referencedAt) : Number.NaN;
      return Number.isNaN(ts) ? -1 : ts;
    };
    const ordered = [...topics].sort((a, b) => sortKey(b.referencedAt) - sortKey(a.referencedAt));
    const selected = ordered.slice(0, GATHER_MAX_TOPICS);
    gatherCapped = ordered.length > GATHER_MAX_TOPICS;
    const materials: Array<{ name: string; referencedAt: string | null; content: string }> = [];
    for (const topic of selected) {
      materials.push({ name: topic.name, referencedAt: topic.referencedAt, content: await deps.memory.readTopic(topic.name) });
    }
    topicsRead = materials.length;

    // ── Consolidate：模型合并产出新 MEMORY 全文（红线在提示词 + parseDreamReply 结构校验）──
    const reply = await deps.model.complete(buildDreamPrompt(index, materials, stale, now()));
    const nextLines = parseDreamReply(index, reply);
    const diff = await deps.memory.previewIndex(nextLines);

    let nextIndexLines: string[] | null = null;
    if (diff !== "" || stale.length > 0) {
      const card = await deps.proposals.createProposal({
        botId: deps.botId,
        kind: "memory-write",
        title: `[dream] MEMORY 固化提案 · ${deps.botId}`,
        body: proposalBody({ botId: deps.botId, shasumBefore, diff, stale, topicsRead, gatherCapped }),
        data: {
          run: { shasumBefore, nextIndexLines: diff !== "" ? nextLines : null, pruneSuggestions: stale },
        },
      });
      cardId = card.cardId;
    }
    reason = diff !== "" || stale.length > 0 ? "proposed" : "no-changes";
    if (diff !== "") nextIndexLines = nextLines;
    outcome = "ok";
    return {
      ok: true,
      reason,
      cardId,
      shasumBefore,
      diff,
      nextIndexLines,
      pruneSuggestions: stale,
      topicsRead,
      gatherCapped,
      latencyMs: Date.now() - t0,
    };
  } catch (error) {
    // dream-failed：提案卡标记，不写回（降级语义：不阻塞核心环）。
    try {
      const card = await deps.proposals.createProposal({
        botId: deps.botId,
        kind: "custom",
        title: `[dream] dream-failed · ${deps.botId}`,
        body: `dream 固化失败，未写回任何文件。\n\n${error instanceof Error ? error.message : String(error)}`,
      });
      cardId = card.cardId;
    } catch {
      cardId = null;
    }
    return {
      ok: false,
      reason: "dream-failed",
      cardId,
      shasumBefore,
      diff: "",
      nextIndexLines: null,
      pruneSuggestions: stale,
      topicsRead,
      gatherCapped,
      latencyMs: Date.now() - t0,
    };
  } finally {
    await deps.record?.({ event: "dream.run", outcome, latencyMs: Date.now() - t0, value: { reason, cardId } });
  }
}

/** 写回（用户批准后）：内容从服务端卡片 data 绑定（不信任客户端回传，advisor 复核 ⑧）。
 * 闸门：卡存在且 approved；MEMORY shasum 未漂移 → conflict；归档走既有 pruneArchive。
 * 归档-only 卡（nextIndexLines=null 且有 prune 建议）→ 只归档（C⑦ L10 修复）。 */
export async function applyDream(
  deps: Pick<DreamDeps, "memory" | "approvals">,
  input: { cardId: string },
): Promise<DreamApplyResult> {
  const card = await deps.approvals.loadCard(input.cardId);
  if (!card) return { applied: false, reason: "card-missing", archived: [] };
  if (card.status !== "approved") return { applied: false, reason: "not-approved", archived: [] };
  const raw = (card.input as { data?: unknown } | undefined)?.data;
  const parsedData = dreamCardDataSchema.safeParse(raw);
  if (!parsedData.success) return { applied: false, reason: "dream-failed", archived: [] };
  const data: DreamCardData = parsedData.data;
  const archived: string[] = [];
  if (data.run.nextIndexLines !== null && data.run.nextIndexLines.length > 0) {
    const applied = await deps.memory.applyIndex(data.run.nextIndexLines, data.run.shasumBefore);
    if (!applied.applied) return { applied: false, reason: "conflict", archived: [] };
  }
  if (data.run.pruneSuggestions.length > 0) {
    archived.push(...(await deps.memory.pruneArchive()));
  }
  if (data.run.nextIndexLines === null || data.run.nextIndexLines.length === 0) {
    return { applied: true, reason: "archived-only", archived };
  }
  return { applied: true, reason: "applied", archived };
}
