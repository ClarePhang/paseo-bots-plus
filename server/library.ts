/** F12/F14 技能共享库（SKILL.md 目录约定 + 双哈希评审门）；F13 MCP 库见 library-mcp.ts。
 * 评审门语义（2026-12-09 拍板，design §3.1「F12/F13 接线设计」）：
 *  - 内容 sha 或 description sha 任一与评审记录不一致 → 回 pending（防 rug-pull）；
 *  - import/learn 产出默认 pending，review 一致后才可 enable；
 *  - 自然语言注入扫描仅告警（scanHits 入 meta 进评审面），不自动拒——避免误杀正常技能。 */
import crypto from "node:crypto";
import { constants as FS_CONSTANTS } from "node:fs";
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
  /** C2 多文件资源：相对 files/ 根的路径 + 内容 sha（不含 SKILL.md）；无资源为 []。 */
  resources: Array<{ path: string; sha256: string }>;
  /** 资源清单整体哈希的评审基线（改动任一资源文件即失配）。 */
  reviewedResourcesSha: string | null;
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
  const resources = Array.isArray(entry.resources) ? entry.resources : [];
  return {
    ...entry,
    description: entry.description ?? "",
    descriptionSha: entry.descriptionSha ?? "",
    reviewedDescriptionSha: entry.reviewedDescriptionSha ?? null,
    resources,
    reviewedResourcesSha: entry.reviewedResourcesSha ?? (resources.length === 0 ? resourceManifestSha(resources) : null),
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

/** 资源相对路径安全校验（posix 形态、禁绝对路径/.. 段/反斜杠/隐藏段，不与 SKILL.md/meta.json 同名）。 */
function isInsideRoot(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

export function isSafeResourcePath(rel: string): boolean {
  if (typeof rel !== "string" || !rel || rel.length > 200) return false;
  if (rel.startsWith("/") || rel.includes("\\") || /^[A-Za-z]:/.test(rel)) return false;
  const segs = rel.split("/");
  return segs.every((seg) => seg !== "" && seg !== "." && seg !== ".." && !seg.startsWith("."));
}

function resourceManifestSha(resources: Array<{ path: string; sha256: string }>): string {
  const canon = [...resources]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((r) => `${r.path}:${r.sha256}`)
    .join("\n");
  return hashText(canon);
}

export const MAX_SKILL_RESOURCES = 24;
export const MAX_SKILL_RESOURCE_BYTES = 512 * 1024;

function resourceFilesDir(libraryDir: string, id: string): string {
  return path.join(libraryDir, "skills", id, "files");
}

/** 资源清单 sha 是否等于评审基线（新资源在评审前 reviewedResourcesSha=null，即使为空也须先 review）。 */
function resourceReviewMatches(entry: SkillEntry): boolean {
  return entry.reviewedResourcesSha !== null && entry.reviewedResourcesSha === resourceManifestSha(entry.resources);
}

/** 读取并校验磁盘上的资源字节与登记 sha 一致（O_NOFOLLOW，无跟随符号链接）。 */
async function readVerifiedResource(libraryDir: string, entry: SkillEntry, r: { path: string; sha256: string }): Promise<Buffer | null> {
  if (!isSafeResourcePath(r.path)) return null;
  try {
    const buf = await readRegularFileSafe(path.join(resourceFilesDir(libraryDir, entry.id), r.path), MAX_SKILL_RESOURCE_BYTES);
    if (!buf) return null;
    const sha = crypto.createHash("sha256").update(buf).digest("hex");
    return sha === r.sha256 ? buf : null;
  } catch {
    return null;
  }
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
      let resourcesOk = entry.reviewedResourcesSha !== null && entry.reviewedResourcesSha === resourceManifestSha(entry.resources);
      if (resourcesOk) {
        for (const r of entry.resources) {
          if (!(await readVerifiedResource(libraryDir, entry, r))) { resourcesOk = false; break; }
        }
      }
      const reviewCurrent = entry.reviewedSha !== null
        && entry.reviewedSha === fileSha
        && entry.reviewedDescriptionSha === hashText(entry.description)
        && resourcesOk;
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
  input: { id: string; title: string; description?: string; body: string; origin?: SkillOrigin; resources?: Array<{ path: string; data: Buffer }> },
): Promise<SkillEntry> {
  return serialized(libraryDir, async () => {
  assertSkillId(input.id);
  const index = await readIndex(libraryDir);
  if (index.some((e) => e.id === input.id)) throw bizError("E_SKILL_EXISTS", `skill 已存在：${input.id}`, { id: input.id });
  const rawResources = input.resources ?? [];
  if (rawResources.length > MAX_SKILL_RESOURCES) throw new Error(`技能资源文件超过上限（${MAX_SKILL_RESOURCES}）`);
  const resources: Array<{ path: string; sha256: string }> = [];
  const seenRes = new Set<string>();
  for (const r of rawResources) {
    if (!isSafeResourcePath(r.path)) throw new Error(`非法技能资源路径：${r.path}`);
    if (seenRes.has(r.path)) throw new Error(`技能资源路径重复：${r.path}`);
    if (!Buffer.isBuffer(r.data) || r.data.byteLength > MAX_SKILL_RESOURCE_BYTES) throw new Error(`资源文件超过大小上限：${r.path}`);
    seenRes.add(r.path);
    resources.push({ path: r.path, sha256: crypto.createHash("sha256").update(r.data).digest("hex") });
  }
  const description = (input.description ?? "").slice(0, 1024);
  const bodyPath = path.join("skills", input.id, "SKILL.md");
  const file = path.join(libraryDir, bodyPath);
  await ensureDir(path.dirname(file));
  await fs.writeFile(file, composeSkillMd(input.id, description, input.body), "utf8");
  const resDir = resourceFilesDir(libraryDir, input.id);
  for (const r of rawResources) {
    const target = path.join(resDir, r.path);
    if (!isInsideRoot(resDir, target)) throw new Error(`资源路径越界：${r.path}`);
    await ensureDir(path.dirname(target));
    await fs.writeFile(target, r.data);
  }
  const entry: SkillEntry = {
    id: input.id,
    title: input.title,
    description,
    sha256: await sha256File(file),
    descriptionSha: hashText(description),
    reviewedSha: null,
    reviewedDescriptionSha: null,
    resources,
    reviewedResourcesSha: null,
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
  for (const r of entry.resources) {
    if (!(await readVerifiedResource(libraryDir, entry, r))) throw new Error(`评审门：资源文件被修改或缺失，需重新导入：${r.path}`);
  }
  await writeEntry(libraryDir, { ...entry, reviewedSha: current, reviewedDescriptionSha: entry.descriptionSha, reviewedResourcesSha: resourceManifestSha(entry.resources) });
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
  if (!resourceReviewMatches(entry)) throw new Error(`评审门：资源清单与评审基线不一致，需重新评审：${id}`);
  for (const r of entry.resources) {
    if (!(await readVerifiedResource(libraryDir, entry, r))) throw new Error(`评审门：资源文件已变更，禁止启用：${r.path}`);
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

/** 逐级 lstat 确保相对目录段均为真实目录（发现符号链接先 unlink 链接本身——绝不跟随写入外部目标）。 */
async function ensureRealDirSegments(baseReal: string, segments: readonly string[]): Promise<string> {
  let cur = baseReal;
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") throw new Error(`非法目录段：${seg}`);
    cur = path.join(cur, seg);
    const st = await fs.lstat(cur).catch((e: unknown) => {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    });
    if (st && (st.isSymbolicLink() || !st.isDirectory())) {
      await fs.unlink(cur); // unlink 只删链接/占位文件本身，不动目标
    }
    await fs.mkdir(cur).catch((e: unknown) => {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    });
    const real = await fs.realpath(cur);
    if (real !== baseReal && !isInsideRoot(baseReal, real)) throw new Error("目录 realpath 越界");
  }
  return cur;
}

/** O_NOFOLLOW 写文件：既有符号链接先 unlink 链接本身，再以 O_NOFOLLOW 打开写入（ELOOP 抛错由调用方跳过）。 */
async function writeFileNoFollow(target: string, data: string | Buffer): Promise<void> {
  const st = await fs.lstat(target).catch((e: unknown) => {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  });
  if (st && st.isSymbolicLink()) await fs.unlink(target);
  const handle = await fs.open(target, FS_CONSTANTS.O_WRONLY | FS_CONSTANTS.O_CREAT | FS_CONSTANTS.O_TRUNC | FS_CONSTANTS.O_NOFOLLOW, 0o644);
  try {
    await handle.writeFile(data);
  } finally {
    await handle.close();
  }
}

/** 清理/清单只读哈希：O_NOFOLLOW 读普通文件，符号链接绝不读穿（返回 null）。 */
async function readRegularForCleanup(file: string): Promise<Buffer | null> {
  try {
    return await readRegularFileSafe(file, 16 * 1024 * 1024);
  } catch {
    return null;
  }
}

/** 删除前逐级确认父目录链无符号链接（纯检查，不建目录）；任一段为链接 → false。 */
async function parentChainHasNoSymlink(rootReal: string, relParent: string): Promise<boolean> {
  let cur = rootReal;
  for (const seg of relParent ? relParent.split("/") : []) {
    cur = path.join(cur, seg);
    const st = await fs.lstat(cur).catch(() => null);
    if (!st || !st.isDirectory() || st.isSymbolicLink()) return false;
  }
  return true;
}

/** F12 注入面 v1：把通过评审的 enabled 技能同步到 bot workspace 的 .claude/skills/<id>/SKILL.md
 * （与宿主 `npx skills add` 同款目录约定）。安全语义：
 *  - 每次复制前**复验评审门**（内容 sha + description 基线）——防 enable 后篡改或手写 index 绕过；
 *  - id/bodyPath 双重校验，越界一律跳过（手写 library.json 不能把宿主任意文件拷进 bot）；
 *  - 符号链接防护：.claude/skills/<id> 及资源目录逐级 lstat 拒跟随（链接 unlink 后建真实目录），文件以 O_NOFOLLOW 写入；
 *    清理只读常规文件哈希、不读穿链接，prune 不跟随目录符号链接；
 *  - 清单 .bots-plus.json 记录本插件写入的 id→sha（或新版 {sha,resources}）：失效条目只删"仍是我们写的那份"，用户改过则保留。 */
export async function materializeSkills(
  libraryDir: string,
  workspaceDir: string,
  opts?: { onlyCleanup?: boolean },
): Promise<{ copied: number; removed: number; skipped: string[] }> {
  const skillsRoot = path.join(workspaceDir, ".claude", "skills");
  const manifestPath = path.join(skillsRoot, ".bots-plus.json");
  type PrevEntry = { sha: string; resources: Record<string, string> };
  const rawPrev = (await readRegularForCleanup(manifestPath).then((buf) => {
    if (!buf) return null;
    try {
      return JSON.parse(buf.toString("utf8")) as Record<string, string | PrevEntry>;
    } catch {
      return null;
    }
  })) ?? {};
  const previous: Record<string, PrevEntry> = {};
  for (const [k, v] of Object.entries(rawPrev)) {
    previous[k] = typeof v === "string" ? { sha: v, resources: {} } : (v && typeof v === "object" && typeof v.sha === "string" ? { sha: v.sha, resources: v.resources ?? {} } : { sha: "", resources: {} });
  }
  const next: Record<string, PrevEntry> = {};
  const skipped: string[] = [];
  let copied = 0;
  // onlyCleanup（F12 off 清理路径）：不复制、且先前无清单时不创建任何目录/文件
  if (opts?.onlyCleanup && Object.keys(previous).length === 0) return { copied: 0, removed: 0, skipped: [] };
  await fs.mkdir(workspaceDir, { recursive: true });
  const workspaceReal = await fs.realpath(workspaceDir);
  const skillsRootReal = await ensureRealDirSegments(workspaceReal, [".claude", "skills"]);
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
    // 资源门控：先核评审基线再读字节——未评审/篡改/符号链接任一不满足整技能跳过（宁可少注入不带病注入）
    if (!resourceReviewMatches(entry)) {
      skipped.push(entry.id);
      continue;
    }
    const resourceBytes: Array<{ path: string; data: Buffer }> = [];
    let resOk = true;
    for (const r of entry.resources) {
      const buf = await readVerifiedResource(libraryDir, entry, r);
      if (!buf) { resOk = false; break; }
      resourceBytes.push({ path: r.path, data: buf });
    }
    if (!resOk) {
      skipped.push(entry.id);
      continue;
    }
    try {
      const targetDirReal = await ensureRealDirSegments(skillsRootReal, [entry.id]);
      await writeFileNoFollow(path.join(targetDirReal, "SKILL.md"), text);
      const writtenRes: Record<string, string> = {};
      for (const rb of resourceBytes) {
        const target = path.join(targetDirReal, rb.path);
        if (!isInsideRoot(targetDirReal, target)) continue;
        await ensureRealDirSegments(targetDirReal, rb.path.split("/").slice(0, -1));
        await writeFileNoFollow(target, rb.data);
        writtenRes[rb.path] = crypto.createHash("sha256").update(rb.data).digest("hex");
      }
      next[entry.id] = { sha, resources: writtenRes };
      copied += 1;
    } catch {
      skipped.push(entry.id); // 路径/链接异常：拒绝带病注入
    }
  }
  // 撤掉上次写入但现已失效的副本（disable / 越界 / 评审失效）；用户改过的副本保留
  let removed = 0;
  const removeResourceIfUnchanged = async (targetDir: string, rp: string, rsha: string): Promise<void> => {
    if (!isSafeResourcePath(rp)) return;
    const rf = path.join(targetDir, rp);
    if (!isInsideRoot(targetDir, rf)) return;
    const relParent = path.relative(targetDir, path.dirname(rf));
    if (!(await parentChainHasNoSymlink(targetDir, relParent === "" ? "" : relParent))) return;
    const st = await fs.lstat(rf).catch(() => null);
    if (!st) return;
    if (st.isSymbolicLink()) {
      await fs.unlink(rf).catch(() => {}); // 只删链接本身，绝不触碰目标文件
      return;
    }
    const b = await readRegularForCleanup(rf);
    if (b && crypto.createHash("sha256").update(b).digest("hex") === rsha) {
      await fs.unlink(rf).catch(() => {});
    }
  };
  for (const [id, prev] of Object.entries(previous)) {
    // 清单在 bot workspace 内（bot 可写）：删除前必须复验 id 形态与路径边界
    try {
      assertSkillId(id);
    } catch {
      continue;
    }
    const targetDir = path.join(skillsRootReal, id);
    if (!isInsideRoot(skillsRootReal, targetDir)) continue;
    const dirSt = await fs.lstat(targetDir).catch(() => null);
    if (dirSt && dirSt.isSymbolicLink()) {
      // 目录符号链接：移除该链接本身（不动外部目录），不进入清理
      await fs.unlink(targetDir).catch(() => {});
      continue;
    }
    if (id in next) {
      // 仍启用：清理已下线/不再登记的资源文件（只删与上次写入哈希一致的）
      for (const [rp, rsha] of Object.entries(prev.resources)) {
        if (rp in next[id]!.resources) continue;
        await removeResourceIfUnchanged(targetDir, rp, rsha);
      }
      continue;
    }
    // 先清理附属资源（哈希仍等于上次写入才删，用户改过的保留），再处理 SKILL.md
    for (const [rp, rsha] of Object.entries(prev.resources)) {
      await removeResourceIfUnchanged(targetDir, rp, rsha);
    }
    const file = path.join(targetDir, "SKILL.md");
    if (dirSt && dirSt.isDirectory()) {
      const buf = await readRegularForCleanup(file);
      if (buf && hashText(buf.toString("utf8")) === prev.sha) {
        await fs.unlink(file).catch(() => {});
        removed += 1;
      }
    }
    // 自底向上清理空目录（lstat 拒跟随目录符号链接；rmdir 仅删空目录，不误删用户保留文件）
    const pruneEmpty = async (dir: string): Promise<void> => {
      try {
        const st = await fs.lstat(dir);
        if (!st.isDirectory() || st.isSymbolicLink()) return;
        for (const ent of await fs.readdir(dir)) {
          await pruneEmpty(path.join(dir, ent));
        }
        await fs.rmdir(dir).catch(() => {});
      } catch { /* 目录已不存在 */ }
    };
    await pruneEmpty(targetDir);
  }
  await ensureRealDirSegments(workspaceReal, [".claude", "skills"]);
  await writeJsonAtomic(manifestPath, next);
  return { copied, removed, skipped };
}

/** id 段清洗：非 [a-z0-9] 归并为连字符，全不可用回退 na（正文哈希仍保证区分度）。 */
function slugify(text: string, max: number): string {
  const slug = text.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-").replaceAll(/^-+|-+$/g, "").slice(0, max).replaceAll(/-+$/g, "");
  return slug || "na";
}
