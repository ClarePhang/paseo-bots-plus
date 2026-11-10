/** F11 审计：append-only + prev-hash 哈希链（防意外/局部篡改；不对抗同 UID 恶意 agent，见 02 §3.1 隔离声明）。 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { appendLine, ensureDir } from "./storage.ts";

export interface AuditEntry {
  ts: string;
  actor: string;
  action: string;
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
  return JSON.stringify({ ts: entry.ts, actor: entry.actor, action: entry.action, payload: entry.payload });
}

function dayFile(auditDir: string, ts: string) {
  const day = ts.slice(0, 10).replaceAll("-", "");
  return path.join(auditDir, day, `${day}.jsonl`);
}

/** 审计行先于动作落盘（调用方保证顺序）；哈希链 prev 指向同日文件最后一行，哈希覆盖完整条目。 */
export async function appendAudit(auditDir: string, entry: AuditEntry) {
  const file = dayFile(auditDir, entry.ts);
  await ensureDir(path.dirname(file));
  const prev = await lastHash(file);
  const hash = sha256(`${prev}|${canonical(entry)}`);
  const line: ChainedLine = { ...entry, prev, hash };
  await appendLine(file, JSON.stringify(line));
  return { file, hash };
}

async function lastHash(file: string): Promise<string> {
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch {
    return "";
  }
  const lines = raw.split("\n").filter((l) => l.trim() !== "");
  if (lines.length === 0) return "";
  try {
    const last = JSON.parse(lines[lines.length - 1]) as ChainedLine;
    return typeof last.hash === "string" ? last.hash : "";
  } catch {
    return "";
  }
}

/** 尾部 n 行（doctor/audit.tail 用）。 */
export async function tailLines(auditDir: string, n: number): Promise<string[]> {
  let files: string[];
  try {
    files = (await fs.readdir(auditDir)).sort();
  } catch {
    return [];
  }
  const collected: string[] = [];
  for (const day of files.reverse()) {
    const dayPath = path.join(auditDir, day, `${day}.jsonl`);
    let raw: string;
    try {
      raw = await fs.readFile(dayPath, "utf8");
    } catch {
      continue;
    }
    collected.unshift(...raw.split("\n").filter((l) => l.trim() !== ""));
  }
  return collected.slice(-n);
}

/** 哈希链校验：返回首条被破坏的行号（1-based），完好返回 null。 */
export async function verifyChain(auditDir: string): Promise<number | null> {
  let files: string[];
  try {
    files = (await fs.readdir(auditDir)).sort();
  } catch {
    return null;
  }
  let prev = "";
  let lineNo = 0;
  for (const day of files) {
    const dayPath = path.join(auditDir, day, `${day}.jsonl`);
    let raw: string;
    try {
      raw = await fs.readFile(dayPath, "utf8");
    } catch {
      continue;
    }
    for (const line of raw.split("\n").filter((l) => l.trim() !== "")) {
      lineNo += 1;
      let parsed: ChainedLine;
      try {
        parsed = JSON.parse(line) as ChainedLine;
      } catch {
        return lineNo;
      }
      const expect = sha256(`${parsed.prev}|${canonical(parsed)}`);
      if (parsed.prev !== prev || parsed.hash !== expect) return lineNo;
      prev = parsed.hash;
    }
  }
  return null;
}
