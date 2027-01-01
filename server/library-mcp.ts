/** F13 MCP 共享库（design §3.1「F12/F13 接线设计」）：配置 + 工具描述快照 + 评审指纹。
 * 评审门：pin/egress/envKeys/tools 任一变化 → fingerprint 变化 → 回 pending（变更重审）。
 * v1 不做联网探测（无 MCP client 依赖）：tools 快照由导入方提供，review 只校验快照未变。 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { SAFE_ID } from "../shared/bot-schema.ts";
import { ensureDir, readJson, withFileLock, writeJsonAtomic } from "./storage.ts";

export interface McpToolSnapshot {
  name: string;
  /** 工具 description 的 sha256（tool poisoning 防线：描述变更即行为变更）。 */
  descriptionSha: string;
}

export interface McpEntry {
  id: string;
  title: string;
  transport: "stdio" | "http";
  /** stdio 必填；http 为 null。 */
  command: string | null;
  /** http 必填（https，或 http://localhost）；stdio 为 null。 */
  url: string | null;
  /** env 白名单（只存键名；值在 secrets store，write-only）。 */
  envKeys: string[];
  /** HTTP header 秘密键白名单（只存键名；值在 secrets store，write-only；旧文件缺省为 []）。 */
  headerKeys: string[];
  /** 出站主机白名单。 */
  egress: string[];
  /** 版本或内容哈希（pin 语义）。 */
  pin: string;
  tools: McpToolSnapshot[];
  reviewedFingerprint: string | null;
  enabled: boolean;
}

function assertMcpId(id: string) {
  if (!SAFE_ID.test(id) || id.length > 64) throw new Error(`非法 MCP id：${id}`);
}

function entryFile(libraryDir: string, id: string) {
  return path.join(libraryDir, "mcp", `${id}.json`);
}

/** http MCP url 安全校验（add 与 probe 共用；probe 防手改库文件后 SSRF 非回环 http）：仅 https 或回环 http。 */
export function assertHttpMcpUrl(url: string): void {
  if (!url.trim()) throw new Error("http MCP 需要 url");
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    throw new Error("http MCP url 非法");
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) {
    throw new Error("http MCP 仅允许 https 或 http://localhost（fail-closed）");
  }
  if (parsed.hostname === "") throw new Error("http MCP url 缺少主机名");
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("http MCP url 不允许携带内嵌用户凭据（userinfo）——秘密请使用 secrets store");
  }
}

/** HTTP MCP 出站白名单校验（F13 egress：非空时必须命中至少一项 host 或 host:port，fail-closed）。 */
export function mcpUrlMatchesEgress(rawUrl: string, egress: readonly string[]): boolean {
  if (!egress || egress.length === 0) return true;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) return false;
  const defaultPort = parsed.protocol === "https:" ? "443" : parsed.protocol === "http:" ? "80" : "";
  const effectivePort = parsed.port || defaultPort;
  return egress.some((raw) => {
    const item = raw.trim().toLowerCase();
    const m = /^(.+):(\d{1,5})$/.exec(item);
    if (m) return m[1] === hostname && m[2] === effectivePort;
    return item === hostname;
  });
}

/** 归一化旧文件可选字段（headerKeys 默认 []），所有读/写路径返回前统一走它。 */
export function normalizeMcpEntry(entry: McpEntry): McpEntry {
  return { ...entry, headerKeys: Array.isArray(entry.headerKeys) ? entry.headerKeys : [] };
}

const MCP_ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const MCP_HEADER_KEY_RE = /^[A-Za-z][A-Za-z0-9-]{0,127}$/;

export function mcpFingerprint(entry: Omit<McpEntry, "reviewedFingerprint" | "enabled">): string {
  const canonical = JSON.stringify({
    transport: entry.transport,
    command: entry.command,
    url: entry.url,
    envKeys: [...entry.envKeys].sort(),
    // 仅非空时纳入指纹——保证无 headerKeys 的旧条目指纹逐字节不变（原评审基线不失效）
    ...((entry.headerKeys ?? []).length > 0 ? { headerKeys: [...(entry.headerKeys ?? [])].sort() } : {}),
    egress: [...entry.egress].sort(),
    pin: entry.pin,
    tools: [...entry.tools].sort((a, b) => a.name.localeCompare(b.name)),
  });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

export async function listMcp(libraryDir: string): Promise<McpEntry[]> {
  const dir = path.join(libraryDir, "mcp");
  let names: string[] = [];
  try {
    names = (await fs.readdir(dir)).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const out: McpEntry[] = [];
  for (const name of names) {
    const entry = await readJson<McpEntry>(path.join(dir, name));
    if (entry) out.push(normalizeMcpEntry(entry));
  }
  return out.toSorted((a, b) => a.id.localeCompare(b.id));
}

export async function addMcp(
  libraryDir: string,
  input: {
    id: string;
    title: string;
    transport: "stdio" | "http";
    command?: string;
    url?: string;
    envKeys?: string[];
    headerKeys?: string[];
    egress?: string[];
    pin: string;
    tools?: McpToolSnapshot[];
  },
): Promise<McpEntry> {
  return withFileLock(entryFile(libraryDir, input.id), async () => {
    assertMcpId(input.id);
    if ((await readJson<McpEntry>(entryFile(libraryDir, input.id))) !== null) throw new Error(`MCP 已存在：${input.id}`);
    if (input.transport === "stdio" && !input.command?.trim()) throw new Error("stdio MCP 需要 command");
    if (input.transport === "http") assertHttpMcpUrl(input.url ?? "");
    for (const host of input.egress ?? []) {
      if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/i.test(host)) {
        throw new Error(`egress 白名单项非法（仅 host[:port]）：${host}`);
      }
    }
    const envKeys = [...new Set(input.envKeys ?? [])].sort();
    const headerKeys = [...new Set(input.headerKeys ?? [])].sort();
    for (const k of envKeys) if (!MCP_ENV_KEY_RE.test(k)) throw new Error(`非法 env 键名（须为环境变量名）：${k}`);
    for (const k of headerKeys) if (!MCP_HEADER_KEY_RE.test(k)) throw new Error(`非法 header 键名：${k}`);
    const entry: McpEntry = {
      id: input.id,
      title: input.title,
      transport: input.transport,
      command: input.transport === "stdio" ? input.command!.trim() : null,
      url: input.transport === "http" ? input.url!.trim() : null,
      envKeys,
      headerKeys,
      egress: [...new Set(input.egress ?? [])].sort(),
      pin: input.pin,
      tools: (input.tools ?? []).map((t) => ({ name: t.name, descriptionSha: t.descriptionSha })),
      reviewedFingerprint: null,
      enabled: false,
    };
    await ensureDir(path.join(libraryDir, "mcp"));
    await writeJsonAtomic(entryFile(libraryDir, entry.id), entry);
    return entry;
  });
}

/** 评审基线是否对应当前配置/工具快照（与 buildLibraryMcpServers 注入门同口径）。 */
export function mcpReviewCurrent(entry: McpEntry): boolean {
  return entry.reviewedFingerprint !== null && entry.reviewedFingerprint === mcpFingerprint(entry);
}

/** review：登记当前 fingerprint 为评审基线；enable 前必须一致（变更即回 pending）。 */
export async function reviewMcp(libraryDir: string, id: string): Promise<{ reviewedFingerprint: string }> {
  assertMcpId(id);
  return withFileLock(entryFile(libraryDir, id), async () => {
    const entry = await readJson<McpEntry>(entryFile(libraryDir, id));
    if (!entry) throw new Error(`MCP 不存在：${id}`);
    const base = normalizeMcpEntry(entry);
    const fingerprint = mcpFingerprint(base);
    await writeJsonAtomic(entryFile(libraryDir, id), { ...base, reviewedFingerprint: fingerprint });
    return { reviewedFingerprint: fingerprint };
  });
}

export async function setMcpEnabled(libraryDir: string, id: string, enabled: boolean): Promise<McpEntry> {
  assertMcpId(id);
  return withFileLock(entryFile(libraryDir, id), async () => {
    const entry = await readJson<McpEntry>(entryFile(libraryDir, id));
    if (!entry) throw new Error(`MCP 不存在：${id}`);
    const base = normalizeMcpEntry(entry);
    if (enabled) {
      if (base.reviewedFingerprint === null) throw new Error(`评审门：未评审，禁止启用：${id}`);
      if (base.reviewedFingerprint !== mcpFingerprint(base)) {
        throw new Error(`评审门：配置/工具快照与评审基线不一致（变更需重审）：${id}`);
      }
    }
    const next = { ...base, enabled };
    await writeJsonAtomic(entryFile(libraryDir, id), next);
    return next;
  });
}

/** 探测后写回工具快照（不动 reviewedFingerprint——指纹变化使 reviewCurrent=false，须重新评审后才恢复注入）。
 * 空 tools 也允许写入（服务器确实 0 工具是合法探测结果）；失败由调用方在写前抛错，本函数只负责原子写。 */
export async function setMcpToolsSnapshot(libraryDir: string, id: string, tools: McpToolSnapshot[]): Promise<McpEntry> {
  assertMcpId(id);
  return withFileLock(entryFile(libraryDir, id), async () => {
    const entry = await readJson<McpEntry>(entryFile(libraryDir, id));
    if (!entry) throw new Error(`MCP 不存在：${id}`);
    const next: McpEntry = {
      ...normalizeMcpEntry(entry),
      tools: tools.map((t) => ({ name: t.name, descriptionSha: t.descriptionSha })),
    };
    await writeJsonAtomic(entryFile(libraryDir, id), next);
    return next;
  });
}
