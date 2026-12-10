/** P2 F26：dream 四阶段（Orient/Gather/Consolidate/Prune）+ 硬闸门（确认前零写盘）+ undo 可回滚 + dream-failed 不写回 + F15 事件（dream.run）。 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  GATHER_MAX_TOPICS,
  applyDream,
  dreamMemoryPort,
  parseDreamReply,
  runDream,
  type DreamDeps,
  type DreamMemoryPort,
  type DreamUsageEvent,
} from "../server/dream.ts";
import type { DreamApplyResult, DreamRunResult } from "../shared/contracts.ts";
import { dreamApplyRpc, dreamRunRpc } from "../shared/contracts.ts";
import { ensureMemory, memoryIndexFile, memoryPaths, readMemoryIndex, undoLast } from "../server/memory.ts";
import { readJson, writeJsonAtomic } from "../server/storage.ts";
import type { ProposalCard, ProposalInput } from "../shared/ports.ts";

const DAY_MS = 24 * 3600 * 1000;
const NOW = new Date("2026-11-11T08:00:00Z");

function sha256(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

// ── 假注入 ──

interface FakeMemoryState {
  index: string;
  topics: Record<string, string>;
  refs: Record<string, string>;
  previewCalls: number;
  applyCalls: Array<{ lines: string[]; sha: string }>;
  pruneCalls: number;
  archiveResult: string[];
}

function fakeMemory(state: FakeMemoryState): DreamMemoryPort {
  return {
    async readIndex() {
      return state.index;
    },
    async listTopics() {
      return Object.keys(state.topics).sort().map((name) => ({ name, referencedAt: state.refs[`topics/${name}`] ?? null }));
    },
    async readTopic(name) {
      return state.topics[name] ?? "";
    },
    async previewIndex(nextLines) {
      state.previewCalls += 1;
      // 与 memory.ts writeMemoryIndex 同型：join + 尾换行（parseDreamReply 会剥掉尾空行）。
      const next = nextLines.length === 0 ? "" : nextLines.join("\n") + "\n";
      return next === state.index ? "" : `unified-diff(${nextLines.length} 行)`;
    },
    async applyIndex(nextLines, expectedShasumBefore) {
      if (sha256(state.index) !== expectedShasumBefore) return { applied: false, conflict: true };
      state.applyCalls.push({ lines: nextLines, sha: expectedShasumBefore });
      state.index = nextLines.join("\n") + "\n";
      return { applied: true, conflict: false };
    },
    async pruneArchive() {
      state.pruneCalls += 1;
      return state.archiveResult;
    },
  };
}

interface Harness {
  deps: DreamDeps;
  proposals: ProposalInput[];
  cards: Array<{ cardId: string; status: string; input?: { data?: unknown } }>;
  events: DreamUsageEvent[];
  promptLog: string[];
  memory: FakeMemoryState;
}

function makeHarness(init: { index: string; topics?: Record<string, string>; refs?: Record<string, string>; modelReply?: string | Error }): Harness {
  const memory: FakeMemoryState = {
    index: init.index,
    topics: init.topics ?? {},
    refs: init.refs ?? {},
    previewCalls: 0,
    applyCalls: [],
    pruneCalls: 0,
    archiveResult: [],
  };
  const proposals: ProposalInput[] = [];
  const cards: Array<{ cardId: string; status: string; input?: { data?: unknown } }> = [];
  const events: DreamUsageEvent[] = [];
  const promptLog: string[] = [];
  let seq = 0;
  const deps: DreamDeps = {
    botId: "bot-a",
    memory: fakeMemory(memory),
    model: {
      async complete(prompt: string) {
        promptLog.push(prompt);
        if (init.modelReply instanceof Error) throw init.modelReply;
        return init.modelReply ?? "";
      },
    },
    proposals: {
      async createProposal(input: ProposalInput): Promise<ProposalCard> {
        proposals.push(input);
        seq += 1;
        cards.push({ cardId: `card-${seq}`, status: "pending", input });
        return { cardId: `card-${seq}`, createdAt: NOW.toISOString() };
      },
    },
    approvals: {
      async loadCard(cardId: string) {
        return cards.find((card) => card.cardId === cardId) ?? null;
      },
    },
    now: () => NOW,
    record: (event) => {
      events.push(event);
    },
  };
  return { deps, proposals, cards, events, promptLog, memory };
}

const OLD_INDEX = [
  "# MEMORY",
  "",
  "## 纠错 Corrections",
  "- 用户要求简洁回复（详见 topics/a.md）",
  "",
  "## 偏好 Preferences",
  "- 用户要求简洁回复（详见 topics/a.md）",
  "",
  "## 事实 Facts",
  "- 项目 X 上周启动（详见 topics/b.md）",
  "",
].join("\n");

const MERGED_INDEX = [
  "# MEMORY",
  "",
  "## 纠错 Corrections",
  "",
  "## 偏好 Preferences",
  "- 用户要求简洁回复（详见 topics/a.md）",
  "",
  "## 事实 Facts",
  "- 项目 X 于 2026-11-04 启动（详见 topics/b.md）",
  "",
].join("\n");

async function tmpRoot(prefix: string): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

// ── 四阶段流水（假注入）──

test("runDream 四阶段流水：合并重复+相对日期转绝对，产出提案卡，确认前零写盘", async () => {
  const h = makeHarness({
    index: OLD_INDEX,
    topics: { "a.md": "用户多次要求简洁回复。", "b.md": "项目 X 启动纪要。", "c.md": "孤立笔记。" },
    refs: { "topics/a.md": new Date(NOW.getTime() - DAY_MS).toISOString(), "topics/b.md": new Date(NOW.getTime() - 100 * DAY_MS).toISOString() },
    modelReply: MERGED_INDEX,
  });
  const result = await runDream(h.deps);

  assert.equal(result.ok, true);
  assert.equal(result.reason, "proposed");
  assert.equal(result.cardId, "card-1");
  assert.equal(result.shasumBefore, sha256(OLD_INDEX));
  assert.ok(result.diff !== "", "应有非空 diff");
  assert.deepEqual(result.nextIndexLines, MERGED_INDEX.replace(/\n$/, "").split("\n"));
  // Prune：b.md 100 天未引用 → 归档建议；a.md 新鲜、c.md 无记录（未追踪）都不在列。
  assert.ok(result.pruneSuggestions.includes("b.md"));
  assert.ok(!result.pruneSuggestions.includes("c.md"), "无 refs 记录=未追踪，不得建议归档");
  assert.ok(!result.pruneSuggestions.includes("a.md"));

  // 提案卡：memory-write + diff/shasum 入卡体。
  assert.equal(h.proposals.length, 1);
  assert.equal(h.proposals[0]!.kind, "memory-write");
  assert.ok(h.proposals[0]!.title.includes("MEMORY 固化提案"));
  assert.ok(h.proposals[0]!.body.includes(result.shasumBefore));
  assert.ok(h.proposals[0]!.body.includes(result.diff));

  // Consolidate 提示词：红线 + 当前时间 + 矛盾标注要求。
  const prompt = h.promptLog[0]!;
  assert.ok(prompt.includes(NOW.toISOString()));
  assert.ok(prompt.includes("不得编造"));
  assert.ok(prompt.includes("⚠ 冲突"));
  assert.ok(prompt.includes("topics/a.md") && prompt.includes("用户多次要求简洁回复。"));

  // 硬闸门：确认前零写盘（无 applyIndex/pruneArchive 调用）。
  assert.equal(h.memory.previewCalls, 1);
  assert.equal(h.memory.applyCalls.length, 0);
  assert.equal(h.memory.pruneCalls, 0);

  // F15 事件：dream.run ok。
  assert.equal(h.events.length, 1);
  assert.equal(h.events[0]!.event, "dream.run");
  assert.equal(h.events[0]!.outcome, "ok");
  assert.ok(h.events[0]!.latencyMs >= 0);
});

test("Gather 定向读取：按 lastReferencedAt 降序截取上限，不全量读", async () => {
  const topics: Record<string, string> = {};
  const refs: Record<string, string> = {};
  for (let i = 0; i < 15; i++) {
    const name = `t${String(i).padStart(2, "0")}.md`;
    topics[name] = `内容 ${i}`;
    refs[`topics/${name}`] = new Date(NOW.getTime() - (i + 1) * DAY_MS).toISOString();
  }
  const h = makeHarness({ index: OLD_INDEX, topics, refs, modelReply: MERGED_INDEX });
  const result = await runDream(h.deps);

  assert.equal(result.topicsRead, GATHER_MAX_TOPICS);
  assert.equal(result.gatherCapped, true);
  const prompt = h.promptLog[0]!;
  assert.ok(prompt.includes("t00.md"), "最新引用的 topic 应被读取");
  assert.ok(!prompt.includes("t14.md"), "最旧的 topic 不应被读取（不全量）");
});

test("无变更且无归档建议 → no-changes，不建卡", async () => {
  const h = makeHarness({ index: OLD_INDEX, topics: { "a.md": "x" }, refs: { "topics/a.md": NOW.toISOString() }, modelReply: OLD_INDEX });
  const result = await runDream(h.deps);
  assert.equal(result.reason, "no-changes");
  assert.equal(result.cardId, null);
  assert.equal(result.nextIndexLines, null);
  assert.equal(h.proposals.length, 0);
  assert.equal(h.events[0]!.outcome, "ok");
});

test("dream-failed：模型失败 → 卡标记 dream-failed，不写回，F15 记 fail", async () => {
  const h = makeHarness({ index: OLD_INDEX, topics: { "a.md": "x" }, modelReply: new Error("模型炸了") });
  const result = await runDream(h.deps);

  assert.equal(result.ok, false);
  assert.equal(result.reason, "dream-failed");
  assert.equal(result.nextIndexLines, null);
  assert.equal(result.diff, "");
  assert.equal(h.proposals.length, 1);
  assert.equal(h.proposals[0]!.kind, "custom");
  assert.ok(h.proposals[0]!.title.includes("dream-failed"));
  assert.ok(h.proposals[0]!.body.includes("未写回任何文件"));
  assert.ok(h.proposals[0]!.body.includes("模型炸了"));
  assert.equal(h.memory.applyCalls.length, 0);
  assert.equal(h.memory.pruneCalls, 0);
  assert.equal(h.events[0]!.outcome, "fail");
  assert.equal(h.events[0]!.event, "dream.run");
});

// ── 真实 fs：零写盘 / 写回 undo 通道 / prune 归档 / 回滚 ──

test("真实 fs：确认前 MEMORY/journal/topics 零变更；批准后写回 undo journal 可回滚，90 天归档生效", async () => {
  const root = await tmpRoot("bp-dream-");
  const mp = memoryPaths("bot-dream", root);
  await ensureMemory(mp);
  const topicsDir = path.join(root, "bots", "bot-dream", "workspace", "memory", "topics");
  await fs.writeFile(path.join(topicsDir, "fresh.md"), "新鲜话题。", "utf8");
  await fs.writeFile(path.join(topicsDir, "stale.md"), "陈年话题。", "utf8");
  await writeJsonAtomic(mp.refsFile, {
    "topics/fresh.md": new Date(NOW.getTime() - DAY_MS).toISOString(),
    "topics/stale.md": new Date(NOW.getTime() - 100 * DAY_MS).toISOString(),
  });
  const original = await readMemoryIndex(mp);
  const newIndex = original.replace("## 事实 Facts\n", "## 事实 Facts\n- 项目 X 于 2026-11-04 启动（详见 topics/fresh.md）\n");

  const record: DreamUsageEvent[] = [];
  const cards = new Map<string, { status: string; input?: { data?: unknown } }>();
  const deps: DreamDeps = {
    botId: "bot-dream",
    memory: dreamMemoryPort(mp, () => NOW),
    model: { async complete() { return newIndex; } },
    proposals: {
      async createProposal(input) {
        const cardId = `card-${cards.size + 1}`;
        cards.set(cardId, { status: "pending", input });
        assert.ok(input.body.includes("stale.md"), "卡体应含归档建议");
        return { cardId, createdAt: NOW.toISOString() };
      },
    },
    approvals: { async loadCard(cardId) { return cards.get(cardId) ?? { status: "missing" }; } },
    now: () => NOW,
    record: (event) => {
      record.push(event);
    },
  };

  const run: DreamRunResult = await runDream(deps);
  assert.equal(run.reason, "proposed");
  const cardId = run.cardId!;
  // 确认前零写盘：MEMORY 不变、journal 未建、topics 未动。
  assert.equal(await readMemoryIndex(mp), original);
  await assert.rejects(fs.access(mp.journalFile), { code: "ENOENT" });
  assert.ok(await fs.access(path.join(topicsDir, "stale.md")).then(() => true, () => false), "stale topic 确认前不归档");

  // 未批准 → 拒绝写回。
  const refused: DreamApplyResult = await applyDream(deps, { cardId });
  assert.equal(refused.applied, false);
  assert.equal(refused.reason, "not-approved");

  // 批准 → 写回走 undo journal + prune 归档（服务端 data 绑定）。
  const approvedCard = cards.get(cardId)!;
  approvedCard.status = "approved";
  const applied = await applyDream(deps, { cardId });
  assert.equal(applied.applied, true);
  assert.deepEqual(applied.archived, ["stale.md"]);
  assert.equal(await readMemoryIndex(mp), newIndex);
  const archiveDir = path.join(root, "bots", "bot-dream", "workspace", "memory", "archive");
  assert.ok(await fs.access(path.join(archiveDir, "stale.md")).then(() => true, () => false), "stale 应移入 archive/");
  assert.ok(await fs.access(path.join(topicsDir, "fresh.md")).then(() => true, () => false), "fresh 应留在 topics/");
  const journalLines = (await fs.readFile(mp.journalFile, "utf8")).split("\n").filter((line) => line !== "");
  assert.equal(journalLines.length, 1);
  const entry = JSON.parse(journalLines[0]!) as { before: string; file: string; kind: string };
  assert.equal(entry.before, original, "journal 快照=变更前全文");
  assert.equal(entry.file, memoryIndexFile(mp));
  assert.equal(entry.kind, "memory-index");

  // undo 可回滚。
  assert.equal(await undoLast(mp, 1), true);
  assert.equal(await readMemoryIndex(mp), original);
  assert.equal(record[0]!.event, "dream.run");
});

test("applyDream 闸门：卡缺失/未批准/sha 漂移/无 data 一律拒绝写回", async () => {
  const h = makeHarness({ index: OLD_INDEX, topics: { "a.md": "x" }, refs: { "topics/a.md": NOW.toISOString() }, modelReply: MERGED_INDEX });
  const run = await runDream(h.deps);
  const cardId = run.cardId!;

  const base = { memory: h.deps.memory, approvals: h.deps.approvals };
  const entry = h.cards.find((c) => c.cardId === cardId)!;

  // 卡缺失
  const missing = await applyDream(base, { cardId: "card-404" });
  assert.equal(missing.applied, false);
  assert.equal(missing.reason, "card-missing");

  // 未批准 → 拒绝。
  const notApproved = await applyDream(base, { cardId });
  assert.equal(notApproved.applied, false);
  assert.equal(notApproved.reason, "not-approved");

  // 批准但卡片无 data（构造异常卡）→ dream-failed。
  entry.status = "approved";
  delete entry.input;
  const noData = await applyDream(base, { cardId });
  assert.equal(noData.applied, false);
  assert.equal(noData.reason, "dream-failed");

  // 批准但 sha 漂移（提案后用户改了 MEMORY）→ conflict，不写回。
  entry.status = "approved";
  entry.input = { data: { run: { shasumBefore: run.shasumBefore, nextIndexLines: run.nextIndexLines!, pruneSuggestions: run.pruneSuggestions } } };
  h.memory.index = "# MEMORY\n\n被人改过\n";
  const conflict = await applyDream(base, { cardId });
  assert.equal(conflict.applied, false);
  assert.equal(conflict.reason, "conflict");
  assert.equal(h.memory.applyCalls.length, 0);
});

test("applyDream 归档-only 卡（C⑦ L10 修复回归）：只归档不写索引", async () => {
  const root = await tmpRoot("bp-dream-arch-");
  const mp = memoryPaths("bot-dream", root);
  await ensureMemory(mp);
  const topicsDir = path.join(root, "bots", "bot-dream", "workspace", "memory", "topics");
  await fs.writeFile(path.join(topicsDir, "stale.md"), "陈年话题。", "utf8");
  await writeJsonAtomic(mp.refsFile, {
    "topics/stale.md": new Date(NOW.getTime() - 100 * DAY_MS).toISOString(),
  });
  const original = await readMemoryIndex(mp);
  const record: DreamUsageEvent[] = [];
  const cards = new Map<string, { status: string; input?: { data?: unknown } }>();
  const deps: DreamDeps = {
    botId: "bot-dream",
    memory: dreamMemoryPort(mp, () => NOW),
    model: { async complete() { return original; } }, // 模型无变更 → 仅归档建议卡
    proposals: {
      async createProposal(input) {
        const cardId = `card-${cards.size + 1}`;
        cards.set(cardId, { status: "pending", input });
        return { cardId, createdAt: NOW.toISOString() };
      },
    },
    approvals: { async loadCard(cardId) { return cards.get(cardId) ?? { status: "missing" }; } },
    now: () => NOW,
    record: (event) => {
      record.push(event);
    },
  };
  const run = await runDream(deps);
  assert.equal(run.nextIndexLines, null, "模型无变更 → 归档-only 卡");
  assert.ok(run.pruneSuggestions.length > 0, "90 天无引用 → 归档建议");
  cards.get(run.cardId!)!.status = "approved";
  const applied = await applyDream({ memory: deps.memory, approvals: deps.approvals }, { cardId: run.cardId! });
  assert.equal(applied.applied, true);
  assert.equal(applied.reason, "archived-only");
  assert.deepEqual(applied.archived, ["stale.md"]);
  const archiveDir = path.join(root, "bots", "bot-dream", "workspace", "memory", "archive");
  assert.ok(await fs.access(path.join(archiveDir, "stale.md")).then(() => true, () => false), "stale 移入 archive/");
  assert.equal(record[0]!.event, "dream.run");
});

test("applyDream nextIndexLines=[] 边界：不写索引、走归档路径", async () => {
  // B①：无 refs=未追踪不再产出归档建议——给 a.md 一个 100 天前的 refs 让 runDream 出卡
  const h = makeHarness({
    index: OLD_INDEX,
    topics: { "a.md": "x" },
    refs: { "topics/a.md": new Date(NOW.getTime() - 100 * DAY_MS).toISOString() },
    modelReply: OLD_INDEX,
  });
  const run = await runDream(h.deps);
  const entry = h.cards.find((c) => c.cardId === run.cardId)!;
  entry.status = "approved";
  entry.input = { data: { run: { shasumBefore: run.shasumBefore, nextIndexLines: [], pruneSuggestions: [] } } };
  const result = await applyDream({ memory: h.deps.memory, approvals: h.deps.approvals }, { cardId: run.cardId! });
  assert.equal(result.applied, true);
  assert.equal(result.reason, "archived-only");
  assert.deepEqual(result.archived, []);
});

// ── parseDreamReply 结构校验 ──

test("parseDreamReply：剥围栏 / 截断 200 行 / 空输出与条目归零拒绝", () => {
  assert.deepEqual(parseDreamReply(OLD_INDEX, "```markdown\n- a\n```"), ["- a"]);
  const big = Array.from({ length: 205 }, (_, i) => `- 条目 ${i}`).join("\n");
  assert.equal(parseDreamReply(OLD_INDEX, big).length, 200);
  assert.throws(() => parseDreamReply(OLD_INDEX, "   \n"), /输出为空/);
  assert.throws(() => parseDreamReply(OLD_INDEX, "纯散文回复没有条目行"), /不含任何条目行/);
  assert.deepEqual(parseDreamReply("", "- 首条"), ["- 首条"]);
});

// ── RPC 契约词表（P3-2：与 SAFE_ID 单源对齐）──

test("dream 契约 botId=SAFE_ID 口径：registry 合法 id 全过；穿越/空/超长/首字符非法拒", () => {
  for (const botId of ["bot_1", "bot-window-probe", "a.b-c_d", "x".repeat(128)]) {
    dreamRunRpc.input.parse({ botId });
    dreamApplyRpc.input.parse({ botId, cardId: "card-1" });
  }
  for (const bad of ["../evil", "/abs", "", "x".repeat(129), ".hidden", "-lead"]) {
    assert.throws(() => dreamRunRpc.input.parse({ botId: bad }), `dream.run 须拒：${JSON.stringify(bad)}`);
    assert.throws(() => dreamApplyRpc.input.parse({ botId: bad, cardId: "card-1" }));
  }
});

test("dream Gather 读取不刷新 refs（否则 90 天归档永不触发）", async () => {
  const root = await tmpRoot("bp-dream-touch-");
  const mp = memoryPaths("bot-touch", root);
  await ensureMemory(mp);
  const topicsDir = path.join(root, "bots", "bot-touch", "workspace", "memory", "topics");
  await fs.writeFile(path.join(topicsDir, "a.md"), "材料 A\n", "utf8");
  const port = dreamMemoryPort(mp, () => NOW);
  await port.readTopic("a.md");
  const refs = (await readJson<Record<string, string>>(mp.refsFile)) ?? {};
  assert.equal(refs["topics/a.md"], undefined, "consolidation 读取不是使用信号");
});
