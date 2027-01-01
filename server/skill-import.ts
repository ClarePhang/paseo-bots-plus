// server/skill-import.ts
/**
 * C2 技能来源导入（GitHub / skills.sh）：只从公开 https 链接拉取，绝不免审导入。
 *
 * 安全骨架参考上游 personal-assistants `server/skills.ts`（parseSkillLink + withSource），并针对本仓收敛：
 *  - URL 白名单：https 且无 user/port、path 段全匹配 `^[\w.-]+$` 且非 `.`/`..`；仅 github.com 与 skills.sh。
 *  - git 加固：临时目录 + 空 GIT_CONFIG_GLOBAL（0600）+ GIT_CONFIG_NOSYSTEM + GIT_TERMINAL_PROMPT=0 +
 *    清空 credential.helper + http.followRedirects=false + 禁 core.hooksPath + 禁 ext/file 协议（防参数注入 RCE）
 *    + `--` 分隔参数 + 三段超时；finally 强制删临时目录。
 *  - 读取加固：目录 realpath 必须在 checkout 内（防 `path` 穿越），SKILL.md 用 O_NOFOLLOW 有界读取
 *    （拒符号链接，≤256KB），发现阶段 lstat 非普通文件直接跳过。
 *  - 边界：导入 SKILL.md 及附属资源（限量限大小）落库为待评审草稿，评审并启用后才物化注入。
 *  - 服务端运行时不能 import `yaml`（非宿主 external）：自写轻量 frontmatter 解析（name/description）。
 */
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execCommand } from "@getpaseo/plugin/server";
import { readRegularFileSafe } from "./file-guard.ts";
import { bizError, clipBizMessage } from "../shared/biz-error.ts";

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LINK_PART = /^[\w.-]+$/;

export const IMPORT_MAX_SKILLS = 30;
export const IMPORT_MAX_FILE_BYTES = 256 * 1024;
export const IMPORT_MAX_DEPTH = 6;
export const IMPORT_MAX_RESOURCE_FILES = 24;
export const IMPORT_MAX_RESOURCE_BYTES = 256 * 1024;
export const IMPORT_MAX_RESOURCE_TOTAL_BYTES = 2 * 1024 * 1024;

export interface SkillLink {
  /** 归一后的 git 仓库 URL（https://github.com/<owner>/<repo>.git）。 */
  repo: string;
  /** skills.sh 链接指定技能名（只取该 name）。 */
  name?: string;
  ref?: string;
  path?: string;
}

/** 严格 URL 白名单解析：非 https/白名单 host/含凭据端口/路径段非法一律抛错。 */
export function parseSkillSource(source: string): SkillLink {
  let url: URL;
  try {
    url = new URL(source.trim());
  } catch {
    throw bizError("E_SKILL_SRC_URL", "技能来源不是合法 URL（仅支持 https://github.com 或 https://skills.sh）");
  }
  const parts = url.pathname.split("/").filter(Boolean).map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });
  const [owner, repository, action, ref, ...rest] = parts;
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !owner ||
    !repository ||
    parts.some((part) => !LINK_PART.test(part) || part === "." || part === "..")
  ) {
    throw bizError("E_SKILL_SRC_WHITELIST", "技能来源不符合 URL 白名单（仅 https://github.com 或 https://skills.sh，禁凭据/端口/特殊字符）");
  }
  const repo = `https://github.com/${owner}/${repository.replace(/\.git$/, "")}.git`;
  if ((url.hostname === "skills.sh" || url.hostname === "www.skills.sh") && parts.length === 3 && SKILL_NAME.test(action) && action.length <= 64) {
    return { repo, name: action };
  }
  if (url.hostname !== "github.com") throw bizError("E_SKILL_SRC_HOST", "技能来源域名仅支持 github.com / skills.sh");
  if (parts.length === 2) return { repo };
  if ((action === "tree" || action === "blob") && ref && ref.length <= 128 && rest.length > 0) {
    if (rest.at(-1) === "SKILL.md") rest.pop();
    if (rest.length === 0) return { repo, ref };
    return { repo, ref, path: rest.join("/") };
  }
  throw bizError("E_SKILL_SRC_PATH", "技能来源路径须为仓库根、/tree/<ref>/<目录> 或 skills.sh/<owner>/<repo>/<name>");
}

/** 轻量 frontmatter 解析：只取 name / description（单行、引号或 `>`/`|` 简单块标量），正文为 frontmatter 后内容。 */
export function parseSkillMarkdown(markdown: string): { name: string; description: string; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  if (!m) throw bizError("E_SKILL_FRONTMATTER", "缺少 SKILL.md frontmatter（--- 块）");
  const lines = m[1]!.split(/\r?\n/);
  let name = "";
  let description = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const kv = /^([A-Za-z_]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1];
    let value = kv[2]!.trim();
    if (value === ">" || value === ">-" || value === "|" || value === "|-" || value === ">+" || value === "|+") {
      const block: string[] = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1]!)) {
        block.push(lines[++i]!.trim());
      }
      value = value.startsWith(">") ? block.join(" ") : block.join("\n");
    } else if ((value.startsWith('"') && value.endsWith('"') && value.length >= 2) || (value.startsWith("'") && value.endsWith("'") && value.length >= 2)) {
      value = value.slice(1, -1);
    }
    if (key === "name") name = value.trim();
    if (key === "description") description = value.trim();
  }
  const body = markdown.slice(m[0].length).trim();
  if (!name || !SKILL_NAME.test(name) || name.length > 64) throw bizError("E_SKILL_NAME_INVALID", `frontmatter name 不合法：${name || "(空)"}`, { name: name || "(empty)" });
  if (!body) throw bizError("E_SKILL_BODY_EMPTY", `技能 ${name} 正文为空`, { name });
  return { name, description: description.slice(0, 1024), body };
}

/** 发现 SKILL.md 所在目录（跳过隐藏目录/node_modules/符号链接目录；排序确定；上限保护）。 */
export async function discoverSkillDirs(rootDir: string, maxCount = IMPORT_MAX_SKILLS): Promise<string[]> {
  const found: string[] = [];
  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > IMPORT_MAX_DEPTH) return;
    const entries = await fs.readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    const skillFile = entries.find((e) => e.name === "SKILL.md" && e.isFile());
    if (skillFile) {
      found.push(dir);
      if (found.length > maxCount) throw bizError("E_SKILL_BATCH_LIMIT", `来源中 SKILL.md 超过单批上限（${maxCount} 个）`, { max: String(maxCount) });
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      await walk(path.join(dir, entry.name), depth + 1);
    }
  }
  await walk(rootDir, 0);
  return found;
}

function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export interface SkillCandidate {
  id: string;
  description: string;
  body: string;
  /** 附带的脚本/模板/参考文档（相对技能根目录的 posix 路径，不含 SKILL.md）。 */
  resources: Array<{ path: string; data: Buffer }>;
}

export interface FetchedSkills {
  revision: string | null;
  candidates: SkillCandidate[];
  skipped: Array<{ id: string; reason: string }>;
}

type ExecLike = (command: string, args: string[], options?: { cwd?: string; env?: NodeJS.ProcessEnv; timeout?: number }) => Promise<{ stdout: string; stderr: string }>;

export interface FetchSkillOptions {
  /** 单测注入（模拟 git 拉取在 checkout 写入 fixture），生产用宿主 execCommand。 */
  exec?: ExecLike;
  /** 单测指定临时根目录父级。 */
  tmpParent?: string;
}

/** 采集技能目录内的附带资源（排除 SKILL.md/隐藏文件目录/node_modules，拒符号链接，限量限大小）。 */
export async function collectSkillResources(skillDir: string): Promise<Array<{ path: string; data: Buffer }>> {
  const out: Array<{ path: string; data: Buffer }> = [];
  let total = 0;
  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > IMPORT_MAX_DEPTH) return;
    const entries = await fs.readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (e.name.startsWith(".") || e.name === "node_modules" || e.isSymbolicLink()) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        await walk(full, depth + 1);
      } else if (e.isFile() && e.name !== "SKILL.md") {
        if (out.length >= IMPORT_MAX_RESOURCE_FILES) throw bizError("E_SKILL_RES_COUNT", `技能 ${path.basename(skillDir)} 附属文件超过 ${IMPORT_MAX_RESOURCE_FILES} 个上限`, { name: path.basename(skillDir), max: String(IMPORT_MAX_RESOURCE_FILES) });
        const rel = path.relative(skillDir, full).split(path.sep).join("/");
        const buf = await readRegularFileSafe(full, IMPORT_MAX_RESOURCE_BYTES);
        if (!buf) continue;
        total += buf.byteLength;
        if (total > IMPORT_MAX_RESOURCE_TOTAL_BYTES) throw bizError("E_SKILL_RES_TOTAL_SIZE", `技能 ${path.basename(skillDir)} 附属文件总大小超上限`, { name: path.basename(skillDir), max: "2MB" });
        out.push({ path: rel, data: buf });
      }
    }
  }
  await walk(skillDir, 0);
  return out;
}

/** 加固 git 拉取 + 解析候选 SKILL.md（临时目录 finally 清理）。 */
export async function fetchSkillSource(source: string, opts?: FetchSkillOptions): Promise<FetchedSkills> {
  const link = parseSkillSource(source);
  const exec = opts?.exec ?? ((cmd, args, options) => execCommand(cmd, args, options));
  const root = await fs.mkdtemp(path.join(opts?.tmpParent ?? os.tmpdir(), "bots-plus-skill-"));
  try {
    const checkout = path.join(root, "repo");
    const hooksDir = path.join(root, "empty-hooks");
    await fs.mkdir(hooksDir, { recursive: true });
    const gitconfig = path.join(root, "gitconfig");
    await fs.writeFile(gitconfig, "", { flag: "wx", mode: 0o600 });
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: root,
      GIT_CONFIG_GLOBAL: gitconfig,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
      GIT_ASKPASS: "",
    };
    for (const key of ["SystemRoot", "WINDIR", "ComSpec", "PATHEXT", "TEMP", "TMP", "http_proxy", "https_proxy", "all_proxy", "no_proxy", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"]) {
      const value = process.env[key];
      if (value !== undefined) env[key] = value;
    }
    const baseArgs = ["-c", "http.followRedirects=false", "-c", "credential.helper=", "-c", "core.hooksPath=" + hooksDir, "-c", "protocol.ext.allow=never", "-c", "protocol.file.allow=never"];
    let revOut: { stdout: string; stderr: string };
    try {
      await exec("git", [...baseArgs, "init", "--quiet", checkout], { env, timeout: 15_000 });
      await exec("git", [...baseArgs, "fetch", "--quiet", "--depth=1", "--no-tags", "--no-recurse-submodules", "--", link.repo, link.ref ?? "HEAD"], { cwd: checkout, env, timeout: 45_000 });
      await exec("git", [...baseArgs, "checkout", "--quiet", "--detach", "FETCH_HEAD"], { cwd: checkout, env, timeout: 25_000 });
      revOut = await exec("git", ["rev-parse", "HEAD"], { cwd: checkout, env, timeout: 10_000 });
    } catch (error) {
      const detail = (error instanceof Error ? error.message : String(error)).split(root).join("<tmp>").replace(/\s+/g, " ").trim().slice(0, 120) || "git failed";
      throw bizError("E_SKILL_IMPORT_FETCH", `技能仓库拉取失败：${detail}`, { detail });
    }
    const revision = revOut.stdout.trim() || null;

    const checkoutReal = await fs.realpath(checkout);
    const target = link.path ? path.join(checkout, link.path) : checkout;
    let targetReal: string;
    try {
      targetReal = await fs.realpath(target);
    } catch {
      throw bizError("E_SKILL_SRC_MISSING_PATH", `来源路径不存在：${link.path ?? "/"}`, { path: link.path ?? "/" });
    }
    if (!isInside(checkoutReal, targetReal)) throw bizError("E_SKILL_SRC_OUTSIDE", `来源路径越界（已拒绝）：${link.path ?? ""}`, { path: link.path ?? "/" });

    const dirs = await discoverSkillDirs(targetReal);
    const candidates: SkillCandidate[] = [];
    const skipped: Array<{ id: string; reason: string }> = [];
    for (const dir of dirs) {
      if (!isInside(targetReal, dir)) {
        skipped.push({ id: path.basename(dir), reason: bizError("E_SKILL_SKIP_OUTSIDE", "路径越界").message });
        continue;
      }
      try {
        const raw = await readRegularFileSafe(path.join(dir, "SKILL.md"), IMPORT_MAX_FILE_BYTES);
        if (!raw) continue;
        const parsed = parseSkillMarkdown(raw.toString("utf8"));
        if (link.name && parsed.name !== link.name) continue;
        if (candidates.some((c) => c.id === parsed.name)) {
          skipped.push({ id: parsed.name, reason: bizError("E_SKILL_SKIP_DUPLICATE", "来源内同名技能重复").message });
          continue;
        }
        let resources: Array<{ path: string; data: Buffer }> = [];
        try {
          resources = await collectSkillResources(dir);
        } catch (error) {
          skipped.push({ id: parsed.name, reason: error instanceof Error ? clipBizMessage(error.message, 160) : bizError("E_SKILL_SKIP_RESOURCE", "附属资源超限或不可读").message });
          continue;
        }
        candidates.push({ id: parsed.name, description: parsed.description, body: parsed.body, resources });
      } catch (error) {
        skipped.push({ id: path.basename(dir), reason: error instanceof Error ? clipBizMessage(error.message, 160) : bizError("E_SKILL_SKIP_READ", "读取失败").message });
      }
    }
    if (link.name && candidates.length === 0) throw bizError("E_SKILL_NOT_IN_REPO", `在 ${link.repo} 中未找到 name=${link.name} 的 SKILL.md`, { repo: link.repo, name: link.name });
    return { revision, candidates, skipped };
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}
