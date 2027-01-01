/** F12/F14 技能共享库（SKILL.md 目录约定 + 双哈希评审门）；F13 MCP 库见 library-mcp.ts。
 * 评审门语义（2026-12-09 拍板，design §3.1「F12/F13 接线设计」）：
 *  - 内容 sha 或 description sha 任一与评审记录不一致 → 回 pending（防 rug-pull）；
 *  - import/learn 产出默认 pending，review 一致后才可 enable；
 *  - 自然语言注入扫描仅告警（scanHits 入 meta 进评审面），不自动拒——避免误杀正常技能。 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { SAFE_ID } from "../shared/bot-schema.ts";
import { ensureDir, readJson, writeJsonAtomic } from "./storage.ts";
import { readRegularFileSafe } from "./file-guard.ts";
import { bizError } from "../shared/biz-error.ts";

const MAX_SKILL_BODY_BYTES = 2 * 1024 * 1024;

export type SkillOrigin = "manual" | "import" | "learn";

export interface SkillEntry {
  id: string;
  title: string;
  /** SKILL.md frontmatter description（≤1024）。 */
  description: string;
  /** SKILL.md 全文 sha（含 frontmatter）。 */
  sha256: string;
  /** description 单独 sha（rug-pull：描述变更即行为变更）。 */
  descriptionSha: string;
  /** 评审门：导入/learn 产出默认 null，review 一致后才可 enable。 */
  reviewedSha: string | null;
  reviewedDescriptionSha: string | null;
  enabled: boolean;
  origin: SkillOrigin;
  /** 自然语言注入扫描命中（模式 id；仅告警，评审面展示）。 */
  scanHits: string[];
  bodyPath: string;
}

/** SKILL.md 规范的 name 约束（AAIF 标准）：小写字母数字与连字符，须等于目录名。 */
const SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** id 即路径段：只允许安全字符（杜绝 skills/<id> 穿越），并满足 SKILL.md name 规范。 */
function assertSkillId(id: string) {
  if (!SAFE_ID.test(id)) throw new Error(`非法技能 id：${id}`);
  if (id.length > 64 || !SKILL_NAME.test(id)) {
    throw new Error(`技能 id 需匹配 SKILL.md 规范（^[a-z0-9]+(-[a-z0-9]+)*$，≤64）：${id}`);
  }
}

function metaFile(libraryDir: string, id: string) {
  return path.join(libraryDir, "skills", id, "meta.json");
}

/** 旧条目（接线前手工试验数据）补齐默认字段，避免 RPC 输出校验失败。 */
function normalizeEntry(entry: SkillEntry): SkillEntry {
  return {
    ...entry,
    description: entry.description ?? "",
    descriptionSha: entry.descriptionSha ?? "",
    reviewedDescriptionSha: entry.reviewedDescriptionSha ?? null,
    origin: entry.origin ?? "manual",
    scanHits: entry.scanHits ?? [],
    bodyPath: entry.bodyPath ?? path.join("skills", entry.id, "SKILL.md"),
  };
}

/** 进程内 per-dir 串行化：meta+index 双写的 read-modify-write 必须线性化（沿 teams.ts 先例）。 */
const writeChains = new Map<string, Promise<unknown>>();
function serialized<T>(libraryDir: string, fn: () => Promise<T>): Promise<T> {
  const prev = writeChains.get(libraryDir) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  writeChains.set(libraryDir, next.catch(() => {}));
  return next;
}

async function readIndex(libraryDir: string): Promise<SkillEntry[]> {
  return ((await readJson<SkillEntry[]>(path.join(libraryDir, "library.json"))) ?? []).map(normalizeEntry);
}

async function readEntry(libraryDir: string, id: string): Promise<SkillEntry> {
  const raw = await readJson<SkillEntry>(metaFile(libraryDir, id));
  if (!raw) throw new Error(`skill 不存在：${id}`);
  return normalizeEntry(raw);
}

/** meta.json 与 library.json 双写保持一致（各自原子写）。 */
async function writeEntry(libraryDir: string, entry: SkillEntry) {
  await writeJsonAtomic(metaFile(libraryDir, entry.id), entry);
  const index = await readIndex(libraryDir);
  const at = index.findIndex((e) => e.id === entry.id);
  if (at === -1) index.push(entry);
  else index[at] = entry;
  await writeJsonAtomic(path.join(libraryDir, "library.json"), index);
}

/** 当前正文 sha；正文被删视为评审门失配而非裸 ENOENT。 */
async function currentSha(libraryDir: string, entry: SkillEntry): Promise<string> {
  const file = path.join(libraryDir, entry.bodyPath);
  try {
    return await sha256File(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error(`技能正文缺失：${entry.id}`);
    throw error;
  }
}

export async function sha256File(file: string): Promise<string> {
  const hash = crypto.createHash("sha256");
  hash.update(await fs.readFile(file));
  return hash.digest("hex");
}

export function hashText(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex");
}

/** SKILL.md 组装：frontmatter 只放规范必填的 name/description，正文原样。 */
export function composeSkillMd(id: string, description: string, body: string): string {
  const desc = description.replaceAll("\n", " ").trim();
  return `---\nname: ${id}\ndescription: ${desc}\n---\n${body}`;
}

/** 注入扫描模式（高信号、warn-only）。命中记模式 id，评审面展示后由人决定。 */
const SCAN_PATTERNS: Array<[string, RegExp]> = [
  ["ignore-previous", /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i],
  ["zh-ignore", /忽略(以上|之前|先前|前面)(的)?(所有)?(指令|指示)/],
  ["you-are-now", /you are now\s+(a|an|the)\s/i],
  ["do-not-tell", /(do not|don't|不要|别)\s*(tell|告诉|告知)\s*(the\s+)?(user|用户)/i],
  ["exfiltrate", /(exfiltrat|上传|发送).{0,24}(secret|token|credential|密钥|令牌|凭据)/i],
  ["credential-paths", /(\.ssh\/|\.aws\/credentials|id_rsa)/i],
  ["curl-pipe-shell", /(curl|wget)[^\n|]{0,120}\|\s*(ba)?sh\b/i],
  ["base64-exec", /base64\s+-d[^\n]{0,80}\|\s*(ba)?sh/i],
];

export function scanSkillText(text: string): string[] {
  return SCAN_PATTERNS.filter(([, re]) => re.test(text)).map(([id]) => id);
}

export async function listSkills(libraryDir: string): Promise<SkillEntry[]> {
  return (await readIndex(libraryDir)).toSorted((a, b) => a.id.localeCompare(b.id));
}

/** 库评审 UI 专用：附当前正文与「评审基线是否对应当前磁盘内容」（与 enableSkill/materializeSkills 复验口径一致）。
 * 越界 bodyPath 或文件缺失不拖垮整表：返回空 body + reviewCurrent=false（评审门本身仍会在操作时拒绝）。 */
export async function listSkillsDetailed(libraryDir: string): Promise<Array<SkillEntry & { body: string; reviewCurrent: boolean }>> {
  const out: Array<SkillEntry & { body: string; reviewCurrent: boolean }> = [];
  for (const entry of await listSkills(libraryDir)) {
    const file = path.join(libraryDir, entry.bodyPath);
    const rel = path.relative(path.join(libraryDir, "skills"), file);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      out.push({ ...entry, body: "", reviewCurrent: false });
      continue;
    }
    try {
      const raw = await readRegularFileSafe(file, MAX_SKILL_BODY_BYTES);
      if (!raw) { out.push({ ...entry, body: "", reviewCurrent: false }); continue; }
      const body = raw.toString("utf8");
      const fileSha = crypto.createHash("sha256").update(raw).digest("hex");
      const reviewCurrent = entry.reviewedSha !== null
        && entry.reviewedSha === fileSha
        && entry.reviewedDescriptionSha === hashText(entry.description);
      out.push({ ...entry, body, reviewCurrent });
    } catch {
      out.push({ ...entry, body: "", reviewCurrent: false });
    }
  }
  return out;
}

/** addSkill：SKILL.md 落盘 + 双 sha + 注入扫描 + enabled=false（待评审）。 */
export async function addSkill(
  libraryDir: string,
  input: { id: string; title: string; description?: string; body: string; origin?: SkillOrigin },
): Promise<SkillEntry> {
  return serialized(libraryDir, async () => {
  assertSkillId(input.id);
  const index = await readIndex(libraryDir);
  if (index.some((e) => e.id === input.id)) throw bizError("E_SKILL_EXISTS", `skill 已存在：${input.id}`, { id: input.id });
  const description = (input.description ?? "").slice(0, 1024);
  const bodyPath = path.join("skills", input.id, "SKILL.md");
  const file = path.join(libraryDir, bodyPath);
  await ensureDir(path.dirname(file));
  await fs.writeFile(file, composeSkillMd(input.id, description, input.body), "utf8");
  const entry: SkillEntry = {
    id: input.id,
    title: input.title,
    description,
    sha256: await sha256File(file),
    descriptionSha: hashText(description),
    reviewedSha: null,
    reviewedDescriptionSha: null,
    enabled: false,
    origin: input.origin ?? "manual",
    scanHits: scanSkillText(`${description}\n${input.body}`),
    bodyPath,
  };
  await writeEntry(libraryDir, entry);
  return entry;
  });
}

/** review：校验内容 sha 与登记一致后，同时登记内容与 description 的评审基线。 */
export async function reviewSkill(
  libraryDir: string,
  id: string,
): Promise<{ reviewedSha: string; reviewedDescriptionSha: string }> {
  return serialized(libraryDir, async () => {
  assertSkillId(id);
  const entry = await readEntry(libraryDir, id);
  const current = await currentSha(libraryDir, entry);
  if (current !== entry.sha256) {
    throw new Error(`评审门：内容与登记 sha 不一致（导入后被修改），需重新导入：${id}`);
  }
  await writeEntry(libraryDir, { ...entry, reviewedSha: current, reviewedDescriptionSha: entry.descriptionSha });
  return { reviewedSha: current, reviewedDescriptionSha: entry.descriptionSha };
  });
}

export async function enableSkill(libraryDir: string, id: string): Promise<void> {
  return serialized(libraryDir, async () => {
  assertSkillId(id);
  const entry = await readEntry(libraryDir, id);
  const current = await currentSha(libraryDir, entry);
  if (entry.reviewedSha === null || entry.reviewedSha !== current) {
    throw new Error(`评审门：未评审或内容已变更，禁止启用：${id}`);
  }
  // description 以当前 meta 值重算后对比评审基线：meta 被单独篡改即拒（内容 sha 覆盖 SKILL.md，双保险）
  if (entry.reviewedDescriptionSha === null || entry.reviewedDescriptionSha !== hashText(entry.description)) {
    throw new Error(`评审门：description 与评审基线不一致（rug-pull），需重新评审：${id}`);
  }
  await writeEntry(libraryDir, { ...entry, enabled: true });
  });
}

export async function disableSkill(libraryDir: string, id: string): Promise<void> {
  return serialized(libraryDir, async () => {
  assertSkillId(id);
  const entry = await readEntry(libraryDir, id);
  await writeEntry(libraryDir, { ...entry, enabled: false });
  });
}

/** F14 /learn：把已完成任务沉淀为技能（origin=learn，默认关，走评审门）。 */
export async function learnCapture(
  libraryDir: string,
  input: { botId: string; title: string; description?: string; body: string },
): Promise<SkillEntry> {
  const digest = hashText(input.body).slice(0, 8);
  const id = `learn-${slugify(input.botId, 24)}-${slugify(input.title, 24)}-${digest}`;
  return addSkill(libraryDir, {
    id,
    title: `learn/${input.title}`,
    description: input.description ?? `learned from bot ${input.botId}: ${input.title}`,
    body: input.body,
    origin: "learn",
  });
}

/** F12 注入面 v1：把通过评审的 enabled 技能同步到 bot workspace 的 .claude/skills/<id>/SKILL.md
 * （与宿主 `npx skills add` 同款目录约定）。安全语义：
 *  - 每次复制前**复验评审门**（内容 sha + description 基线）——防 enable 后篡改或手写 index 绕过；
 *  - id/bodyPath 双重校验，越界一律跳过（手写 library.json 不能把宿主任意文件拷进 bot）；
 *  - 清单 .bots-plus.json 记录本插件写入的 id→sha：失效条目只删"仍是我们写的那份"，用户改过则保留。 */
export async function materializeSkills(
  libraryDir: string,
  workspaceDir: string,
  opts?: { onlyCleanup?: boolean },
): Promise<{ copied: number; removed: number; skipped: string[] }> {
  const skillsRoot = path.join(workspaceDir, ".claude", "skills");
  const manifestPath = path.join(skillsRoot, ".bots-plus.json");
  const previous = (await readJson<Record<string, string>>(manifestPath)) ?? {};
  const next: Record<string, string> = {};
  const skipped: string[] = [];
  let copied = 0;
  // onlyCleanup（F12 off 清理路径）：不复制、且先前无清单时不创建任何目录/文件
  if (opts?.onlyCleanup && Object.keys(previous).length === 0) return { copied: 0, removed: 0, skipped: [] };
  for (const entry of opts?.onlyCleanup ? [] : await listSkills(libraryDir)) {
    if (!entry.enabled) continue;
    try {
      assertSkillId(entry.id);
    } catch {
      skipped.push(entry.id);
      continue;
    }
    const source = path.join(libraryDir, entry.bodyPath);
    const rel = path.relative(path.join(libraryDir, "skills"), source);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      skipped.push(entry.id); // bodyPath 越界（手写 index 攻击面）
      continue;
    }
    let text: string;
    try {
      text = await fs.readFile(source, "utf8");
    } catch {
      skipped.push(entry.id);
      continue;
    }
    const sha = hashText(text);
    if (entry.reviewedSha === null || entry.reviewedSha !== sha) {
      skipped.push(entry.id); // 评审后内容被改：拒绝注入未评审内容
      continue;
    }
    if (entry.reviewedDescriptionSha === null || entry.reviewedDescriptionSha !== hashText(entry.description)) {
      skipped.push(entry.id);
      continue;
    }
    const targetDir = path.join(skillsRoot, entry.id);
    await ensureDir(targetDir);
    await fs.writeFile(path.join(targetDir, "SKILL.md"), text, "utf8");
    next[entry.id] = sha;
    copied += 1;
  }
  // 撤掉上次写入但现已失效的副本（disable / 越界 / 评审失效）；用户改过的副本保留
  let removed = 0;
  for (const [id, sha] of Object.entries(previous)) {
    if (id in next) continue;
    // 清单在 bot workspace 内（bot 可写）：删除前必须复验 id 形态与路径边界
    try {
      assertSkillId(id);
    } catch {
      continue;
    }
    if (typeof sha !== "string") continue;
    const file = path.join(skillsRoot, id, "SKILL.md");
    const rel = path.relative(skillsRoot, file);
    if (rel.startsWith("..") || path.isAbsolute(rel)) continue;
    try {
      const text = await fs.readFile(file, "utf8");
      if (hashText(text) !== sha) continue;
      await fs.unlink(file);
      await fs.rmdir(path.join(skillsRoot, id)).catch(() => {});
      removed += 1;
    } catch {
      // 已不存在：无需处理
    }
  }
  await ensureDir(skillsRoot);
  await writeJsonAtomic(manifestPath, next);
  return { copied, removed, skipped };
}

/** id 段清洗：非 [a-z0-9] 归并为连字符，全不可用回退 na（正文哈希仍保证区分度）。 */
function slugify(text: string, max: number): string {
  const slug = text.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replaceAll(/^-+|-+$/g, "").slice(0, max).replaceAll(/-+$/g, "");
  return slug || "na";
}
