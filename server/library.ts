/** F12/F14 技能共享库（SHA-256 评审门：导入默认关，评审后可开）+ /learn 沉淀。 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { SAFE_ID } from "../shared/bot-schema.ts";
import { ensureDir, readJson, writeJsonAtomic } from "./storage.ts";

export interface SkillEntry {
  id: string;
  title: string;
  sha256: string;
  /** 评审门：导入/learn 产出默认 false，review 一致后才可 true。 */
  enabled: boolean;
  reviewedSha: string | null;
  bodyPath: string;
}

/** id 即路径段：只允许安全字符，杜绝 skills/<id> 目录穿越（SAFE_ID 单源=shared/bot-schema.ts，P3-1）。 */
function assertSafeId(id: string) {
  if (!SAFE_ID.test(id)) throw new Error(`非法技能 id：${id}`);
}

function metaFile(libraryDir: string, id: string) {
  return path.join(libraryDir, "skills", id, "meta.json");
}

async function readIndex(libraryDir: string): Promise<SkillEntry[]> {
  return (await readJson<SkillEntry[]>(path.join(libraryDir, "library.json"))) ?? [];
}

async function readEntry(libraryDir: string, id: string): Promise<SkillEntry> {
  const entry = await readJson<SkillEntry>(metaFile(libraryDir, id));
  if (!entry) throw new Error(`skill 不存在：${id}`);
  return entry;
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

export async function listSkills(libraryDir: string): Promise<SkillEntry[]> {
  return (await readIndex(libraryDir)).toSorted((a, b) => a.id.localeCompare(b.id));
}

/** addSkill：内容落盘 + sha 计算 + enabled=false（待评审）。 */
export async function addSkill(libraryDir: string, input: { id: string; title: string; body: string }): Promise<SkillEntry> {
  assertSafeId(input.id);
  const index = await readIndex(libraryDir);
  if (index.some((e) => e.id === input.id)) throw new Error(`skill 已存在：${input.id}`);
  const bodyPath = path.join("skills", input.id, "skill.md");
  const file = path.join(libraryDir, bodyPath);
  await ensureDir(path.dirname(file));
  await fs.writeFile(file, input.body, "utf8");
  const entry: SkillEntry = {
    id: input.id,
    title: input.title,
    sha256: await sha256File(file),
    enabled: false,
    reviewedSha: null,
    bodyPath,
  };
  await writeJsonAtomic(metaFile(libraryDir, entry.id), entry);
  await writeJsonAtomic(path.join(libraryDir, "library.json"), [...index, entry]);
  return entry;
}

/** review：校验当前文件 sha 与登记一致后，写入 reviewedSha 并允许 enable。 */
export async function reviewSkill(libraryDir: string, id: string): Promise<{ reviewedSha: string }> {
  assertSafeId(id);
  const entry = await readEntry(libraryDir, id);
  const current = await currentSha(libraryDir, entry);
  if (current !== entry.sha256) {
    throw new Error(`评审门：内容与登记 sha 不一致（导入后被修改），需重新导入：${id}`);
  }
  await writeEntry(libraryDir, { ...entry, reviewedSha: current });
  return { reviewedSha: current };
}

export async function enableSkill(libraryDir: string, id: string): Promise<void> {
  assertSafeId(id);
  const entry = await readEntry(libraryDir, id);
  const current = await currentSha(libraryDir, entry);
  if (entry.reviewedSha === null || entry.reviewedSha !== current) {
    throw new Error(`评审门：未评审或内容已变更，禁止启用：${id}`);
  }
  await writeEntry(libraryDir, { ...entry, enabled: true });
}

export async function disableSkill(libraryDir: string, id: string): Promise<void> {
  assertSafeId(id);
  const entry = await readEntry(libraryDir, id);
  await writeEntry(libraryDir, { ...entry, enabled: false });
}

/** F14 /learn：把已完成任务沉淀为技能（默认关，走评审门）。 */
export async function learnCapture(libraryDir: string, input: { botId: string; title: string; body: string }): Promise<SkillEntry> {
  const digest = hashText(input.body).slice(0, 8);
  const id = `learn-${slugify(input.botId, 24)}-${slugify(input.title, 24)}-${digest}`;
  return addSkill(libraryDir, { id, title: `learn/${input.title}`, body: input.body });
}

/** id 段清洗：非 [a-z0-9] 归并为连字符，全不可用回退 na（正文哈希仍保证区分度）。 */
function slugify(text: string, max: number): string {
  const slug = text.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replaceAll(/^-+|-+$/g, "").slice(0, max).replaceAll(/-+$/g, "");
  return slug || "na";
}

export function hashText(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex");
}
