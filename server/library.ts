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
  };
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

/** addSkill：SKILL.md 落盘 + 双 sha + 注入扫描 + enabled=false（待评审）。 */
export async function addSkill(
  libraryDir: string,
  input: { id: string; title: string; description?: string; body: string; origin?: SkillOrigin },
): Promise<SkillEntry> {
  assertSkillId(input.id);
  const index = await readIndex(libraryDir);
  if (index.some((e) => e.id === input.id)) throw new Error(`skill 已存在：${input.id}`);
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
}

/** review：校验内容 sha 与登记一致后，同时登记内容与 description 的评审基线。 */
export async function reviewSkill(
  libraryDir: string,
  id: string,
): Promise<{ reviewedSha: string; reviewedDescriptionSha: string }> {
  assertSkillId(id);
  const entry = await readEntry(libraryDir, id);
  const current = await currentSha(libraryDir, entry);
  if (current !== entry.sha256) {
    throw new Error(`评审门：内容与登记 sha 不一致（导入后被修改），需重新导入：${id}`);
  }
  await writeEntry(libraryDir, { ...entry, reviewedSha: current, reviewedDescriptionSha: entry.descriptionSha });
  return { reviewedSha: current, reviewedDescriptionSha: entry.descriptionSha };
}

export async function enableSkill(libraryDir: string, id: string): Promise<void> {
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
}

export async function disableSkill(libraryDir: string, id: string): Promise<void> {
  assertSkillId(id);
  const entry = await readEntry(libraryDir, id);
  await writeEntry(libraryDir, { ...entry, enabled: false });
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

/** F12 注入面 v1：把 enabled 技能复制到 bot workspace 的 .claude/skills/<id>/SKILL.md
 * （与宿主 `npx skills add` 同款目录约定；复制非软链；只增不删——不碰用户自建技能）。 */
export async function materializeSkills(libraryDir: string, workspaceDir: string): Promise<number> {
  let count = 0;
  for (const entry of await listSkills(libraryDir)) {
    if (!entry.enabled) continue;
    const source = path.join(libraryDir, entry.bodyPath);
    const targetDir = path.join(workspaceDir, ".claude", "skills", entry.id);
    try {
      await fs.readFile(source);
    } catch {
      continue; // 正文缺失：评审门会拦 enable；此处静默跳过
    }
    await ensureDir(targetDir);
    await fs.copyFile(source, path.join(targetDir, "SKILL.md"));
    count += 1;
  }
  return count;
}

/** id 段清洗：非 [a-z0-9] 归并为连字符，全不可用回退 na（正文哈希仍保证区分度）。 */
function slugify(text: string, max: number): string {
  const slug = text.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replaceAll(/^-+|-+$/g, "").slice(0, max).replaceAll(/-+$/g, "");
  return slug || "na";
}
