/** F11 审计：append-only + prev-hash 哈希链（防意外/局部篡改；不对抗同 UID 恶意 agent，见 02 §3.1 隔离声明）。 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { appendLine, ensureDir } from "./storage.ts";

export interface AuditEntry {
  ts: string;
  actor: string;
  action: string;
  /** 变更类动作的审计口径（§3.4）：intent（动作前）+ result（回写 ok/error）。 */
  phase?: "intent" | "result";
  payload: unknown;
}

interface ChainedLine extends AuditEntry {
  prev: string;
  hash: string;
}

function sha256(input: string) {
  return crypto.createHash("sha256").update(input).digest("hex");
}

function canonical(entry: AuditEntry) {
  // v2：phase 纳入哈希（L1）；旧行用 canonicalV1 兜底校验（verifyChain 双口径）
  return JSON.stringify({ ts: entry.ts, actor: entry.actor, action: entry.action, phase: entry.phase, payload: entry.payload });
}

/** v1 口径（不含 phase）：历史行兼容校验用。 */
function canonicalV1(entry: AuditEntry) {
  return JSON.stringify({ ts: entry.ts, actor: entry.actor, action: entry.action, payload: entry.payload });
}

function dayFile(auditDir: string, ts: string) {
  const day = ts.slice(0, 10).replaceAll("-", "");
  return path.join(auditDir, day, `${day}.jsonl`);
}

function errCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code;
}

/** 审计行先于动作落盘（调用方保证顺序）；哈希链 prev 指向同日文件最后一行，哈希覆盖完整条目。
 * 进程内串行队列：并发 append 读到相同 prev 会断链，此处强制同一 auditDir 的写入线性化。 */
let appendChain: Promise<unknown> = Promise.resolve();

export async function appendAudit(auditDir: string, entry: AuditEntry) {
  const run = appendChain.then(() => appendAuditNow(auditDir, entry));
  appendChain = run.catch(() => {});
  return run;
}

async function appendAuditNow(auditDir: string, entry: AuditEntry) {
  const file = dayFile(auditDir, entry.ts);
  await ensureDir(path.dirname(file));
  const prev = await lastHash(file);
  const hash = sha256(`${prev}|${canonical(entry)}`);
  const line: ChainedLine = { ...entry, prev, hash };
  await appendLine(file, JSON.stringify(line));
  lastHashCache.set(file, hash);
  return { file, hash };
}

/** 进程内尾哈希缓存（单写者假设）：appendAudit 串行队列下避免每次全读日文件（O(n²)→O(1)）。
 * verifyChain 仍全读独立校验；reload 重启缓存会从文件重新播种。 */
const lastHashCache = new Map<string, string>();

async function lastHash(file: string): Promise<string> {
  const cached = lastHashCache.get(file);
  if (cached !== undefined) return cached;
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch (error) {
    // M11：仅 ENOENT 视为尚无审计；EACCES/EIO 等真实 I/O 错误上抛，绝不静默以 prev="" 续写断链。
    if (errCode(error) === "ENOENT") return "";
    throw error;
  }
  const lines = raw.split("\n").filter((l) => l.trim() !== "");
  if (lines.length === 0) return "";
  try {
    const last = JSON.parse(lines[lines.length - 1]) as ChainedLine;
    const hash = typeof last.hash === "string" ? last.hash : "";
    lastHashCache.set(file, hash);
    return hash;
  } catch {
    return "";
  }
}

/** 尾部 n 行（doctor/audit.tail 用；上限 200）。从最新日文件倒序限量收集，不跨全部历史 unshift 大数组。 */
export async function tailLines(auditDir: string, n: number): Promise<string[]> {
  const limit = Math.max(0, Math.min(200, Math.floor(n)));
  if (limit === 0) return [];
  let files: string[];
  try {
    files = (await fs.readdir(auditDir)).sort();
  } catch {
    return [];
  }
  /** 收集顺序为「最新行在前」，最后一次性 reverse 成时间正序（≤limit 个元素，绝不 unshift spread）。 */
  const newestFirst: string[] = [];
  for (let i = files.length - 1; i >= 0 && newestFirst.length < limit; i--) {
    const day = files[i]!;
    const dayPath = path.join(auditDir, day, `${day}.jsonl`);
    let raw: string;
    try {
      raw = await fs.readFile(dayPath, "utf8");
    } catch {
      continue;
    }
    if (raw === "") continue;
    const endsWithNewline = raw.endsWith("\n");
    const lines = raw.split("\n");
    // 末尾空串（结尾换行）或未完成写入的半行（无结尾换行）跳过，避免展示半条 JSON。
    if (lines.at(-1) === "") lines.pop();
    else if (!endsWithNewline) lines.pop();
    for (let j = lines.length - 1; j >= 0 && newestFirst.length < limit; j--) {
      const line = lines[j]!;
      if (line.trim() !== "") newestFirst.push(line);
    }
  }
  return newestFirst.reverse();
}

/** 哈希链校验：完好/尚无审计文件（ENOENT）返回 null；链断裂返回首条破坏行号（1-based number）；
 * EACCES/EIO/readdir 失败等真实读取错误返回描述性字符串（非 null——LR-2 与 Doctor 据此判不健康，绝不误报健康）。
 * 批间/文件间 setImmediate 让出事件循环，避免全量 SHA-256 同步阻塞。opts.maxDays 可限定只校验最近 N 个日文件。 */
export async function verifyChain(
  auditDir: string,
  opts: { maxDays?: number; yieldEvery?: number } = {},
): Promise<number | string | null> {
  let files: string[];
  try {
    files = (await fs.readdir(auditDir)).sort();
  } catch (error) {
    if (errCode(error) === "ENOENT") return null;
    return `审计目录读取失败：${errCode(error) ?? String(error).slice(0, 120)}`;
  }
  if (opts.maxDays !== undefined && opts.maxDays >= 0) {
    files = files.slice(Math.max(0, files.length - opts.maxDays));
  }
  const yieldEvery = Math.max(1, opts.yieldEvery ?? 2000);
  let lineNo = 0;
  const yieldLoop = () => new Promise<void>((resolve) => setImmediate(resolve));
  for (const day of files) {
    const dayPath = path.join(auditDir, day, `${day}.jsonl`);
    let raw: string;
    try {
      raw = await fs.readFile(dayPath, "utf8");
    } catch (error) {
      if (errCode(error) === "ENOENT") continue;
      return `审计文件读取失败（${day}）：${errCode(error) ?? String(error).slice(0, 120)}`;
    }
    let prev = ""; // 每日文件链独立：与 appendAudit 的 lastHash(file) 同口径（首行 prev=""）
    const lines = raw.split("\n").filter((l) => l.trim() !== "");
    for (const line of lines) {
      lineNo += 1;
      let parsed: ChainedLine;
      try {
        parsed = JSON.parse(line) as ChainedLine;
      } catch {
        return lineNo;
      }
      const expectV2 = sha256(`${parsed.prev}|${canonical(parsed)}`);
      const expectV1 = sha256(`${parsed.prev}|${canonicalV1(parsed)}`);
      // 双口径：新行按 v2（含 phase），历史行按 v1 兼容（L1 上线前写入的链不得误报断裂）
      if (parsed.prev !== prev || (parsed.hash !== expectV2 && parsed.hash !== expectV1)) return lineNo;
      prev = parsed.hash;
      if (lineNo % yieldEvery === 0) await yieldLoop();
    }
    await yieldLoop();
  }
  return null;
}
