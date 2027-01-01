/** F13 工具快照探测（手动触发，非后台自动）：按 MCP 线协议连一次目标 → initialize → tools/list → 断开。
 * 产出 {name, descriptionSha}（descriptionSha=**完整 description 原文** sha256，防截断后漏检正文变更）。
 * 安全边界：stdio 不走 shell（命令经严格 parseCommandLine 分词）；http 复验 https/回环 http（防 SSRF）；
 * 超时默认 15s（可注入）、单响应 ≤2MB、工具 ≤200 / 分页 ≤5；结束时杀子进程组；错误信息经 redactSecrets。 */
import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import crypto from "node:crypto";
import { maskSecretValues } from "./mcp-secrets.ts";
import type { McpToolSnapshot } from "./library-mcp.ts";
import { assertHttpMcpUrl } from "./library-mcp.ts";
import { parseCommandLine } from "./mcp-inject.ts";
import { redactSecrets } from "./logs.ts";
import { mcpUrlMatchesEgress } from "./library-mcp.ts";

const PROTOCOL_VERSION = "2025-06-18";
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_TOOLS = 200;
const MAX_PAGES = 5;

interface RawTool { name: string; description: string }
type RequestFn = (method: string, params?: unknown) => Promise<unknown>;
type NotifyFn = (method: string) => Promise<void>;

function sha(text: string): string {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

async function collectTools(request: RequestFn, notify: NotifyFn): Promise<McpToolSnapshot[]> {
  await request("initialize", {
    protocolVersion: PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: "paseo-bots-plus", version: "0.1.0" },
  });
  await notify("notifications/initialized");
  const seen = new Set<string>();
  const tools: McpToolSnapshot[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES && tools.length < MAX_TOOLS; page++) {
    const result = (await request("tools/list", cursor ? { cursor } : {})) as { tools?: unknown; nextCursor?: unknown } | null;
    if (!result || !Array.isArray(result.tools)) throw new Error("MCP tools/list 返回格式非法");
    for (const item of result.tools as Array<{ name?: unknown; description?: unknown }>) {
      if (!item || typeof item.name !== "string" || !item.name) continue;
      const name = item.name.slice(0, 256);
      if (seen.has(name)) continue;
      seen.add(name);
      const desc = typeof item.description === "string" ? item.description : "";
      tools.push({ name, descriptionSha: sha(desc) });
      if (tools.length >= MAX_TOOLS) break;
    }
    if (result.nextCursor !== undefined && typeof result.nextCursor !== "string") throw new Error("MCP nextCursor 类型非法");
    cursor = result.nextCursor as string | undefined;
    if (!cursor) break;
  }
  return tools.slice(0, MAX_TOOLS);
}

/** 供测试注入自定义 transport 走同一套 tools/list 逻辑；生产入口见 probeMcpTools。 */
export async function probeWithTransport(request: RequestFn, notify: NotifyFn): Promise<McpToolSnapshot[]> {
  return collectTools(request, notify);
}

async function probeStdio(commandLine: string, signal: AbortSignal, env?: Record<string, string>): Promise<McpToolSnapshot[]> {
  const tokens = parseCommandLine(commandLine);
  if (!tokens || tokens.length === 0 || !tokens[0]) throw new Error(`MCP stdio command 无法解析：${commandLine.slice(0, 80)}`);
  const [command, ...args] = tokens as [string, ...string[]];

  return new Promise<McpToolSnapshot[]>((resolve, reject) => {
    const child = spawn(command, args, {
      ...(env && Object.keys(env).length > 0 ? { env: { ...process.env, ...env } } : {}),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      detached: process.platform !== "win32", // 独立进程组：kill(-pid) 可带走 npx/uvx 子进程
    });
    let nextId = 1;
    const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
    let stdout = "";
    let stderrTail = "";
    let settled = false;
    const decoder = new StringDecoder("utf8");

    const killTree = (sig: NodeJS.Signals) => {
      try {
        if (process.platform !== "win32" && child.pid) process.kill(-child.pid, sig);
        else child.kill(sig);
      } catch {
        // 进程已退出。
      }
    };
    const stderrHint = () => {
      const last = stderrTail.trim().split("\n").pop()?.trim();
      return last ? `（stderr: ${maskSecretValues(redactSecrets(last.slice(-200)), env ?? {})}）` : "";
    };
    const finish = (error: Error | null, tools?: McpToolSnapshot[]) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      for (const w of pending.values()) w.reject(error ?? new Error("MCP 连接已关闭"));
      pending.clear();
      try { child.stdin.destroy(); } catch {}
      killTree("SIGTERM");
      const force = setTimeout(() => killTree("SIGKILL"), 1000);
      force.unref();
      if (error) reject(new Error(`${redactSecrets(error.message)}${stderrHint()}`));
      else resolve(tools ?? []);
    };
    const onAbort = () => finish(new Error("MCP 探测超时"));
    signal.addEventListener("abort", onAbort);
    if (signal.aborted) { onAbort(); return; }

    child.on("error", (err) => finish(new Error(`无法启动命令 "${command}"：${err.message}`)));
    child.on("exit", (code) => finish(new Error(`MCP 进程在应答前退出（code=${String(code)}）`)));
    child.stdin.on("error", (err) => finish(new Error(`写入 MCP stdin 失败：${err.message}`)));
    child.stderr.on("data", (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString("utf8")).slice(-4000);
    });
    child.stdout.on("data", (chunk: Buffer) => {
      if (settled) return;
      stdout += decoder.write(chunk);
      if (Buffer.byteLength(stdout, "utf8") > MAX_RESPONSE_BYTES) { finish(new Error("MCP stdio 响应超过 2MB 上限")); return; }
      let idx: number;
      while ((idx = stdout.indexOf("\n")) !== -1) {
        const line = stdout.slice(0, idx).trim();
        stdout = stdout.slice(idx + 1);
        if (!line) continue;
        let msg: { id?: unknown; result?: unknown; error?: { message?: unknown } };
        try { msg = JSON.parse(line); } catch { continue; }
        if (typeof msg.id !== "number") continue;
        const waiter = pending.get(msg.id);
        if (!waiter) continue;
        pending.delete(msg.id);
        if (msg.error) waiter.reject(new Error(String(msg.error.message ?? "MCP error")));
        else waiter.resolve(msg.result);
      }
    });

    const request: RequestFn = (method, params) =>
      new Promise((res, rej) => {
        const id = nextId++;
        pending.set(id, { resolve: res, reject: rej });
        try {
          child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) }) + "\n");
        } catch (e) {
          pending.delete(id);
          rej(e instanceof Error ? e : new Error(String(e)));
        }
      });
    const notify: NotifyFn = async (method) => {
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method }) + "\n");
    };
    collectTools(request, notify).then(
      (tools) => finish(null, tools),
      (e) => finish(e instanceof Error ? e : new Error(String(e))),
    );
  });
}

async function readBoundedText(response: Response, limit = MAX_RESPONSE_BYTES): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
      bytes += value.byteLength;
      if (bytes > limit) throw new Error("MCP HTTP 响应超过 2MB 上限");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function httpError(response: Response): Promise<Error> {
  const text = (await readBoundedText(response).catch(() => "")).trim().slice(0, 160);
  return new Error(`MCP HTTP 返回 ${response.status}${text ? `：${redactSecrets(text)}` : ""}`);
}

/** 解析 SSE body 流直到拿到匹配 id 的 JSON-RPC 消息（带 2MB 累积上限）。 */
async function readSseResponse(response: Response, id: number): Promise<{ result?: unknown; error?: { message?: string } }> {
  if (!response.body) throw new Error("MCP SSE 响应无 body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) throw new Error("MCP SSE 流超过 2MB 上限");
      buffer += decoder.decode(value, { stream: true });
      let m: RegExpExecArray | null;
      while ((m = /\r?\n\r?\n/.exec(buffer)) !== null) {
        const block = buffer.slice(0, m.index);
        buffer = buffer.slice(m.index + m[0].length);
        const data = block.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n");
        if (!data) continue;
        try {
          const msg = JSON.parse(data) as { id?: unknown };
          if (msg.id === id) return msg as { result?: unknown; error?: { message?: string } };
        } catch { /* 非 JSON 事件块跳过 */ }
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  throw new Error("MCP SSE 流结束但未收到对应请求的应答");
}

async function probeHttp(rawUrl: string, signal: AbortSignal, headers?: Record<string, string>): Promise<McpToolSnapshot[]> {
  assertHttpMcpUrl(rawUrl); // SSRF fail-closed（即使库文件被手改）
  const url = rawUrl.trim();
  let sessionId: string | null = null;
  let nextId = 1;
  const post = (payload: object) =>
    fetch(url, {
      method: "POST",
      redirect: "error",
      signal,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": PROTOCOL_VERSION,
        ...(headers ?? {}),
        ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
      },
      body: JSON.stringify(payload),
    });

  const request: RequestFn = async (method, params) => {
    const id = nextId++;
    const res = await post({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });
    if (!res.ok) throw await httpError(res);
    sessionId = res.headers.get("mcp-session-id") ?? sessionId;
    const msg = (res.headers.get("content-type") ?? "").includes("text/event-stream")
      ? await readSseResponse(res, id)
      : (JSON.parse(await readBoundedText(res)) as { id?: unknown; result?: unknown; error?: { message?: string } });
    if (msg.error) throw new Error(String(msg.error.message ?? "MCP error"));
    return msg.result;
  };
  const notify: NotifyFn = async (method) => {
    const res = await post({ jsonrpc: "2.0", method });
    if (!res.ok) throw await httpError(res);
    await res.body?.cancel().catch(() => {});
  };

  try {
    return await collectTools(request, notify);
  } finally {
    if (sessionId) {
      // best-effort 关闭服务端会话（3s 内完成，失败忽略）
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 3000);
      t.unref();
      void fetch(url, { method: "DELETE", redirect: "error", signal: ctrl.signal, headers: { "Mcp-Session-Id": sessionId, ...(headers ?? {}) } })
        .then((r) => r.body?.cancel())
        .catch(() => {})
        .finally(() => clearTimeout(t));
    }
  }
}

/** 对外入口：按条目 transport 探测并返回工具快照；超时抛错，绝不写入半截结果。 */
export async function probeMcpTools(
  target: { transport: "stdio" | "http"; command?: string | null; url?: string | null; env?: Record<string, string>; headers?: Record<string, string>; egress?: string[] },
  opts: { timeoutMs?: number } = {},
): Promise<McpToolSnapshot[]> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const secretValues = { ...(target.env ?? {}), ...(target.headers ?? {}) };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    if (target.transport === "stdio") {
      if (!target.command?.trim()) throw new Error("stdio MCP 缺少 command");
      return await probeStdio(target.command, ctrl.signal, target.env);
    }
    if (!target.url) throw new Error("http MCP 缺少 url");
    if (!mcpUrlMatchesEgress(target.url, target.egress ?? [])) throw new Error("http MCP url 不在条目 egress 出站白名单内（fail-closed）");
    return await probeHttp(target.url, ctrl.signal, target.headers);
  } catch (error) {
    if (ctrl.signal.aborted && !(error instanceof Error && error.message.includes("超时"))) {
      throw new Error(`MCP 探测超时（${Math.round(timeoutMs / 1000)}s）`);
    }
    const msg = error instanceof Error ? error.message : String(error);
    throw new Error(maskSecretValues(msg, secretValues));
  } finally {
    clearTimeout(timer);
    ctrl.abort();
  }
}
