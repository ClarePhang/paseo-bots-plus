/** F04/F26：记忆（MEMORY.md ≤200 行 + topics + 90 天归档）+ undo journal（控制面 KEEP=200）+ lastReferencedAt（终审：前移控制面 refs/）。 */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { ensureDir, readJson, writeJsonAtomic } from "./storage.ts";
import { nowIso } from "./time.ts";

/** MEMORY.md 行数哨兵（dream-skill 策略：索引 ≤200 行）。 */
export const MAX_INDEX_LINES = 200;
/** undo journal 控制面容量（沿上游 server/journal.ts，KEEP=200 裁掉最旧）。 */
const JOURNAL_KEEP = 200;
/** 归档阈值：lastReferencedAt 早于 90 天 → memory/archive/（F26 Prune/Index）。 */
const ARCHIVE_AFTER_MS = 90 * 24 * 3600 * 1000;
/** unified diff 上下文行数。 */
const DIFF_CONTEXT = 3;
/** workspace 内记忆子目录（数据面，bot 可编辑）。 */
const MEMORY_DIR = "memory";

/** 进程内 per-bot 串行链：journal/refs 均为 read-modify-write，并发写会丢条目
 * （沿 teams.ts / library.ts 先例；插件为单实例，reload 换进程后旧链自然释放）。 */
const chains = new Map<string, Promise<unknown>>();
function serialized<T>(mp: MemoryPaths, fn: () => Promise<T>): Promise<T> {
  const key = mp.journalFile;
  const prev = chains.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  chains.set(key, next.then(() => undefined, () => undefined));
  return next;
}

export interface MemoryPaths {
  /** bot workspace cwd（数据面，bot 可编辑）。 */
  workspaceDir: string;
  /** 控制面 undo journal 文件（journal/<botId>.ndjson）。 */
  journalFile: string;
  /** 控制面 lastReferencedAt 文件（refs/<botId>.json，终审注：P3 前移）。 */
  refsFile: string;
}

export interface JournalEntry {
  ts: string;
  kind: "memory-index" | "topics" | "manual";
  summary: string;
  beforeSha256: string;
  /** 变更前全文快照（W2 扩展 stub：undo 据此真实回滚）。 */
  before: string;
  /** 变更目标文件绝对路径；缺省/为空时该条不可回滚（undo 跳过）。 */
  file?: string;
}

/** 控制面 refs 的键约定：memory/ 目录下的相对路径（如 `topics/<file>.md`）。 */
export function memoryIndexFile(mp: MemoryPaths): string {
  return path.join(mp.workspaceDir, MEMORY_DIR, "MEMORY.md");
}

/** §3.1 存储布局：workspace 数据面 + journal/refs 控制面。 */
export function memoryPaths(botId: string, dataRoot: string): MemoryPaths {
  return {
    workspaceDir: path.join(dataRoot, "bots", botId, "workspace"),
    journalFile: path.join(dataRoot, "journal", `${botId}.ndjson`),
    refsFile: path.join(dataRoot, "refs", `${botId}.json`),
  };
}

const MEMORY_TEMPLATE = [
  "# MEMORY",
  "",
  `长期记忆索引（本文件 ≤ ${MAX_INDEX_LINES} 行；dream 固化时重建，90 天无引用条目归档至 ${MEMORY_DIR}/archive/）。`,
  "条目一行一条：`- <一句话事实>（详见 topics/<文件名>.md）`",
  "",
  "## 纠错 Corrections",
  "",
  "## 偏好 Preferences",
  "",
  "## 决策 Decisions",
  "",
  "## 模式 Patterns",
  "",
  "## 事实 Facts",
  "",
].join("\n");

function sha256Hex(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/** 原子写文本（tmp+rename，与 storage.writeJsonAtomic 同型；R8 所有服务端写路径共用）。 */
async function writeTextAtomic(file: string, data: string): Promise<void> {
  await ensureDir(path.dirname(file));
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  await fs.writeFile(tmp, data, "utf8");
  await fs.rename(tmp, file);
}

async function pathExists(file: string): Promise<boolean> {
  return fs.access(file).then(
    () => true,
    () => false,
  );
}

/** 初始化 MEMORY.md（≤200 行模板）/topics/、控制面 refs、journal 目录；幂等（不覆盖已有内容）。 */
export async function ensureMemory(mp: MemoryPaths): Promise<void> {
  await ensureDir(path.join(mp.workspaceDir, MEMORY_DIR, "topics"));
  await ensureDir(path.dirname(mp.journalFile));
  const indexFile = memoryIndexFile(mp);
  if (!(await pathExists(indexFile))) {
    await writeTextAtomic(indexFile, MEMORY_TEMPLATE);
  }
  if ((await readJson<Record<string, string>>(mp.refsFile)) === null) {
    await writeJsonAtomic(mp.refsFile, {});
  }
}

/** 读当前索引全文；缺失返回空串。 */
export async function readMemoryIndex(mp: MemoryPaths): Promise<string> {
  return fs.readFile(memoryIndexFile(mp), "utf8").catch(() => "");
}

async function readJournalLines(mp: MemoryPaths): Promise<string[]> {
  const raw = await fs.readFile(mp.journalFile, "utf8").catch(() => "");
  return raw.split("\n").filter((line) => line !== "");
}

/** journal 追加一条（before 全文 + sha 完整性校验），超 KEEP=200 裁掉最旧。 */
export async function appendJournal(mp: MemoryPaths, entry: JournalEntry): Promise<void> {
  return serialized(mp, () => appendJournalUnlocked(mp, entry));
}

/** 串行链内版本（writeIndexLocked 调用，避免嵌套等待同一链）。 */
async function appendJournalUnlocked(mp: MemoryPaths, entry: JournalEntry): Promise<void> {
  const actualSha = sha256Hex(entry.before);
  if (actualSha !== entry.beforeSha256) {
    throw new Error(`appendJournal：beforeSha256 与 before 不一致（${entry.beforeSha256} ≠ ${actualSha}）`);
  }
  const lines = await readJournalLines(mp);
  lines.push(
    JSON.stringify({
      ts: entry.ts,
      kind: entry.kind,
      summary: entry.summary,
      beforeSha256: entry.beforeSha256,
      before: entry.before,
      file: entry.file ?? null,
    }),
  );
  await writeTextAtomic(mp.journalFile, lines.slice(-JOURNAL_KEEP).join("\n") + "\n");
}

interface UndoableEntry {
  before: string;
  beforeSha256: string;
  file?: string;
}

function parseUndoable(line: string): UndoableEntry | null {
  try {
    const parsed = JSON.parse(line) as Record<string, unknown>;
    const { before, beforeSha256, file } = parsed;
    if (typeof before !== "string" || typeof beforeSha256 !== "string") return null;
    return { before, beforeSha256, file: typeof file === "string" && file !== "" ? file : undefined };
  } catch {
    return null;
  }
}

/** 从 journal 倒序回滚最近 n 次变更（F04 undo）：恢复每条 before 全文并弹出已消费快照；无可用快照返回 false。 */
export async function undoLast(mp: MemoryPaths, n = 1): Promise<boolean> {
  return serialized(mp, () => undoLastUnlocked(mp, n));
}

async function undoLastUnlocked(mp: MemoryPaths, n: number): Promise<boolean> {
  const budget = Math.max(0, Math.floor(n));
  const lines = await readJournalLines(mp);
  if (budget === 0 || lines.length === 0) return false;
  const window = lines.slice(-budget);
  const kept = lines.slice(0, lines.length - window.length);
  const consumed: string[] = [];
  for (let i = window.length - 1; i >= 0; i--) {
    const entry = parseUndoable(window[i]);
    if (!entry || sha256Hex(entry.before) !== entry.beforeSha256 || !entry.file) continue;
    await writeTextAtomic(entry.file, entry.before);
    consumed.push(window[i]);
  }
  if (consumed.length === 0) return false;
  // 已消费的快照弹出（undo 不重放）；不可回滚条目保留以便排查。
  const rest = window.filter((line) => !consumed.includes(line));
  await writeTextAtomic(mp.journalFile, [...kept, ...rest].join("\n") + "\n");
  return true;
}

/** memory 注入/读取时更新 lastReferencedAt（控制面 refs 原子合并写；keys 为 memory/ 相对路径）。 */
export async function touchRefs(mp: MemoryPaths, keys: string[], now: Date): Promise<void> {
  if (keys.length === 0) return;
  return serialized(mp, async () => {
    const refs = (await readJson<Record<string, string>>(mp.refsFile)) ?? {};
    for (const key of keys) {
      refs[key] = now.toISOString();
    }
    await writeJsonAtomic(mp.refsFile, refs);
  });
}

/** 记忆文件名校验：仅 MEMORY.md 与 topics/<安全文件名>.md（路径段白名单，杜绝穿越）。 */
export function resolveMemoryFile(mp: MemoryPaths, name: string): string {
  if (name === "MEMORY.md") return memoryIndexFile(mp);
  const match = /^topics\/([A-Za-z0-9][A-Za-z0-9._-]{0,63}\.md)$/.exec(name);
  if (!match) throw new Error(`非法记忆文件名：${name}`);
  return path.join(mp.workspaceDir, MEMORY_DIR, "topics", match[1]);
}

export interface MemoryFileInfo {
  name: string;
  bytes: number;
  lines: number;
}

/** 记忆文件清单（MEMORY.md + topics/*.md；与注入预算同口径展示行数/字节）。 */
export async function listMemoryFiles(mp: MemoryPaths): Promise<MemoryFileInfo[]> {
  const files: MemoryFileInfo[] = [];
  const push = (name: string, text: string) => {
    files.push({ name, bytes: Buffer.byteLength(text, "utf8"), lines: text === "" ? 0 : text.split("\n").length });
  };
  push("MEMORY.md", await readMemoryIndex(mp));
  const topicsDir = path.join(mp.workspaceDir, MEMORY_DIR, "topics");
  const names = (await fs.readdir(topicsDir).catch(() => [] as string[])).filter((n) => n.endsWith(".md")).sort();
  for (const name of names) {
    push(`topics/${name}`, await fs.readFile(path.join(topicsDir, name), "utf8").catch(() => ""));
  }
  return files;
}

export async function readMemoryFile(mp: MemoryPaths, name: string): Promise<string> {
  const file = resolveMemoryFile(mp, name);
  return fs.readFile(file, "utf8").catch(() => "");
}

/** 手动写记忆（F04）：journal 先于写（可 undo）；MEMORY.md 仍受 200 行预算约束。 */
export async function writeMemoryFile(mp: MemoryPaths, name: string, text: string): Promise<void> {
  const file = resolveMemoryFile(mp, name);
  const capped = name === "MEMORY.md" ? text.split("\n").slice(0, MAX_INDEX_LINES).join("\n") : text;
  return serialized(mp, async () => {
    const before = await fs.readFile(file, "utf8").catch(() => "");
    await appendJournalUnlocked(mp, {
      ts: nowIso(),
      kind: "manual",
      summary: `memory.write: ${name}`,
      beforeSha256: sha256Hex(before),
      before,
      file,
    });
    await ensureDir(path.dirname(file));
    await writeTextAtomic(file, capped);
  });
}

/** Prune/Index：topics/*.md 中 lastReferencedAt 早于 90 天（含 refs 无记录=未引用）→ 移入 memory/archive/（保留文件），返回归档清单。 */
export async function pruneArchive(mp: MemoryPaths, now: Date): Promise<string[]> {
  return serialized(mp, () => pruneArchiveUnlocked(mp, now));
}

/** 90 天归档。B① 语义修正：refs 无记录 = **未追踪**（不是未引用）→ 不归档。
 * 记忆注入面接通、touchRefs 有真实调用点之前，"无记录"不能当作"过期"——否则首次
 * dream.apply 会把全部 topics 归档（2026-12-09 全量审查发现）。 */
async function pruneArchiveUnlocked(mp: MemoryPaths, now: Date): Promise<string[]> {
  const topicsDir = path.join(mp.workspaceDir, MEMORY_DIR, "topics");
  const archiveDir = path.join(mp.workspaceDir, MEMORY_DIR, "archive");
  const names = await fs.readdir(topicsDir).catch(() => [] as string[]);
  const refs = (await readJson<Record<string, string>>(mp.refsFile)) ?? {};
  const archived: string[] = [];
  for (const name of names) {
    if (!name.endsWith(".md")) continue;
    const raw = refs[`topics/${name}`];
    if (raw === undefined) continue; // 未追踪：保持现状（安全默认）
    const referencedAt = Date.parse(raw);
    if (Number.isNaN(referencedAt) || now.getTime() - referencedAt <= ARCHIVE_AFTER_MS) continue;
    await ensureDir(archiveDir);
    let dest = path.join(archiveDir, name);
    if (await pathExists(dest)) {
      dest = path.join(archiveDir, name.replace(/\.md$/, `-archived-${now.getTime()}.md`));
    }
    await fs.rename(path.join(topicsDir, name), dest);
    archived.push(name);
  }
  return archived;
}

interface DiffOp {
  type: "eq" | "del" | "add";
  line: string;
}

function toLines(content: string): string[] {
  return content === "" ? [] : content.replace(/\n$/, "").split("\n");
}

/** 简单行级 LCS diff（≤200 行规模；超界退化为整文件替换）。 */
function lineDiff(a: string[], b: string[]): DiffOp[] {
  const ops: DiffOp[] = [];
  if (a.length * b.length > 4_000_000) {
    for (const line of a) ops.push({ type: "del", line });
    for (const line of b) ops.push({ type: "add", line });
    return ops;
  }
  const dp: Uint32Array[] = new Array(a.length + 1);
  for (let i = 0; i <= a.length; i++) dp[i] = new Uint32Array(b.length + 1);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      ops.push({ type: "eq", line: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: "del", line: a[i] });
      i++;
    } else {
      ops.push({ type: "add", line: b[j] });
      j++;
    }
  }
  while (i < a.length) ops.push({ type: "del", line: a[i++] });
  while (j < b.length) ops.push({ type: "add", line: b[j++] });
  return ops;
}

/** 行级 unified 文本（@@ 头 + 3 行上下文；无差异返回空串）。 */
function unifiedDiff(current: string, next: string, name: string): string {
  const ops = lineDiff(toLines(current), toLines(next));
  if (ops.every((op) => op.type === "eq")) return "";
  const changed: number[] = [];
  ops.forEach((op, index) => {
    if (op.type !== "eq") changed.push(index);
  });
  const ranges: Array<{ start: number; end: number }> = [];
  for (const index of changed) {
    const start = Math.max(0, index - DIFF_CONTEXT);
    const end = Math.min(ops.length - 1, index + DIFF_CONTEXT);
    const last = ranges[ranges.length - 1];
    if (last && start <= last.end + 1) last.end = Math.max(last.end, end);
    else ranges.push({ start, end });
  }
  const hunks = ranges.map((range) => {
    const slice = ops.slice(range.start, range.end + 1);
    const before = ops.slice(0, range.start);
    const aCount = slice.filter((op) => op.type !== "add").length;
    const bCount = slice.filter((op) => op.type !== "del").length;
    const aPos = before.filter((op) => op.type !== "add").length;
    const bPos = before.filter((op) => op.type !== "del").length;
    const aHead = aCount === 0 ? aPos : aPos + 1;
    const bHead = bCount === 0 ? bPos : bPos + 1;
    const body = slice.map((op) => (op.type === "eq" ? ` ${op.line}` : op.type === "del" ? `-${op.line}` : `+${op.line}`));
    return `@@ -${aHead},${aCount} +${bHead},${bCount} @@\n${body.join("\n")}`;
  });
  return `--- a/${name}\n+++ b/${name}\n${hunks.join("\n")}`;
}

/** 重建 ≤200 行索引（超界截断）；confirm=false 只返回 diff 预览不落盘；confirm=true 先 appendJournal(before) 再原子写回。 */
export async function writeMemoryIndex(
  mp: MemoryPaths,
  nextLines: string[],
  confirm: boolean,
): Promise<{ diffPreview: string; applied: boolean }> {
  const next = nextLines.slice(0, MAX_INDEX_LINES);
  const nextContent = next.length === 0 ? "" : next.join("\n") + "\n";
  const current = await readMemoryIndex(mp);
  const currentLines = toLines(current);
  const diffPreview = unifiedDiff(current, nextContent, "MEMORY.md");
  if (!confirm) {
    return { diffPreview, applied: false };
  }
  // 写入走串行链（锁内重读 current，防止预览到写入之间的并发漂移）
  return serialized(mp, async () => {
    const latest = await readMemoryIndex(mp);
    const latestLines = toLines(latest);
    await appendJournalUnlocked(mp, {
      ts: nowIso(),
      kind: "memory-index",
      summary: `MEMORY.md 重建：${latestLines.length} 行 → ${next.length} 行（≤${MAX_INDEX_LINES} 截断）`,
      beforeSha256: sha256Hex(latest),
      before: latest,
      file: memoryIndexFile(mp),
    });
    await writeTextAtomic(memoryIndexFile(mp), nextContent);
    return { diffPreview, applied: true };
  });
}

/** dream.apply 的 CAS 写回：sha 校验与写入在同一串行链内（并发 apply 必有一个 conflict）。 */
export async function applyIndexIfUnchanged(
  mp: MemoryPaths,
  nextLines: string[],
  expectedShasumBefore: string,
): Promise<{ applied: boolean; conflict: boolean }> {
  return serialized(mp, async () => {
    const current = await readMemoryIndex(mp);
    if (sha256Hex(current) !== expectedShasumBefore) return { applied: false, conflict: true };
    const next = nextLines.slice(0, MAX_INDEX_LINES);
    const nextContent = next.length === 0 ? "" : next.join("\n") + "\n";
    await appendJournalUnlocked(mp, {
      ts: nowIso(),
      kind: "memory-index",
      summary: `MEMORY.md 重建：${toLines(current).length} 行 → ${next.length} 行（≤${MAX_INDEX_LINES} 截断）`,
      beforeSha256: sha256Hex(current),
      before: current,
      file: memoryIndexFile(mp),
    });
    await writeTextAtomic(memoryIndexFile(mp), nextContent);
    return { applied: true, conflict: false };
  });
}
