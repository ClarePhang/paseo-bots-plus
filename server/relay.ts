/** F33 spike：relay 子系统最小实现（02-design §3.10；机制沿上游 0.2.0 server/relay.ts + tools/mcp.ts）。
 *  streamable HTTP MCP server：仅绑 127.0.0.1、端口+secret 持久化控制面 relay.json（0600）、
 *  路由 /bots/<botId>/<agentId>、每 chat HMAC bearer token（timingSafeEqual 校验）。
 *  工具注册 = {list_bots, ask_bot, check_chat}：spike 只验证通路——list_bots 读 registry 清单，
 *  ask_bot/check_chat 返回 not-implemented-in-spike 占位（委派语义属 F25 批）。
 *  不接线 executor、不注入 mcpServers（F25 批）；无状态 JSON-RPC（initialize/ping/tools/list/tools/call）。
 *  依赖注入 {statePath, listBots}：不 import paths/daemon，可测试（webhook.ts 同款模式）；导出 close()。
 *  安全模型：
 *  - secret 存 <statePath>（0600；tmp 先 chmod 再 rename）；token = HMAC-SHA256(secret, "bots-plus:<botId>:<agentId>")，
 *    常时比较；start 时缺失/损坏重签发，**运行期**只读校验（缺失/损坏/漂移 → fail-closed 401，不重签发）；
 *  - 校验顺序：路径 ID 正则 → Bearer token（常时比较）→ 401/405/204 → 413 超限（先响应后断）→ 400 解析 → 403 bot 不存在 → 应答；
 *  - MCP 面语义：无 id/id:null 不回包（通知面）；initialize 只承诺实际支持的协议版本；
 *  - 日志脱敏：breadcrumb 只记端口与错误类别，永不落 token/secret/请求体。 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import http, { type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import path from "node:path";
import { z, type ZodType } from "zod";
import { ensureDir, readJson } from "./storage.ts";

/** 插件注入的 MCP server 名（§3.4 v1.2 注记：不得与内部 paseo server 同名）。 */
export const RELAY_MCP_NAME = "bots-plus";
const PROTOCOL_VERSION = "2025-06-18";
/** 实际支持的 MCP 协议版本集合（P2.4 协商用；spike 只支持一版）。 */
const SUPPORTED_PROTOCOL_VERSIONS: readonly string[] = [PROTOCOL_VERSION];
const PLUGIN_VERSION = "0.1.0";
const MAX_BODY = 1024 * 1024;
/** botId/agentId 路径段校验：URL-safe 且兼容现网 ID（bot_p0_probe 等含下划线）；失配一律 401（不泄露原因）。 */
const ID = /^[a-z0-9_-]+$/;

// ── 状态持久化（控制面 <dataRoot>/relay.json）──

interface RelayState {
  port: number | null;
  /** 64 hex（randomBytes(32)）；缺失/损坏 → 重签发（旧 token 全失效，spike 可接受）。 */
  secret: string;
}

/** 控制面状态文件（外部持久化数据）→ zod 校验一次，之后读的是类型化值。 */
const relayStateSchema = z
  .object({ port: z.number().int().min(0).max(65535).nullable(), secret: z.string().regex(/^[0-9a-f]{64}$/) })
  .strict();

function breadcrumb(line: string): void {
  console.warn(`[relay] ${line}`);
}

// ── token ──

/** 每 chat bearer token：HMAC(secret, "bots-plus:<botId>:<agentId>") hex。 */
export function chatToken(secret: string, botId: string, agentId: string): string {
  return createHmac("sha256", secret).update(`${RELAY_MCP_NAME}:${botId}:${agentId}`).digest("hex");
}

function tokenMatches(expected: string, header: string | string[] | undefined): boolean {
  const given = /^Bearer (.+)$/.exec(typeof header === "string" ? header : "")?.[1] ?? "";
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(given, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

// ── HTTP 基元 ──

/** body 超限（413 由连接层负责：先写响应再断，客户端可收到）。 */
export class BodyTooLargeError extends Error {}

function readBody(request: IncomingMessage, limit = MAX_BODY): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  let size = 0;
  let discarded = false;
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => {
    if (discarded) return; // 超限后不再累积内存；连接层写完 413 再断
    size += chunk.length;
    if (size > limit) {
      discarded = true;
      chunks.length = 0;
      reject(new BodyTooLargeError("Request body over limit"));
      return;
    }
    chunks.push(chunk);
  });
  request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  request.on("error", reject);
  return promise;
}

function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

// ── 工具（spike 骨架）──

export interface RelayBotEntry {
  id: string;
  name: string;
  title: string;
  description: string;
  provider: string;
  model: string | null;
  archived: boolean;
  /** 所属未归档 team id（附加信息，无 team=null；不依赖 F24）。 */
  team: string | null;
}

/** 一次工具调用的来源身份（relay 从 URL+token 鉴别后注入）。 */
export interface ToolCaller {
  botId: string;
  agentId: string;
  listBots: () => Promise<RelayBotEntry[]>;
}

export interface RelayTool<Schema extends ZodType = ZodType> {
  name: string;
  description: string;
  input: Schema;
  run(args: z.output<Schema>, caller: ToolCaller): Promise<string>;
}

export function defineTool<Schema extends ZodType>(tool: RelayTool<Schema>): RelayTool {
  return tool as unknown as RelayTool;
}

/** 输入形状沿上游 0.2.0 tools/bots.ts（F25 实现真实语义时 wire schema 不变）。 */
export function spikeTools(): RelayTool[] {
  return [
    defineTool({
      name: "list_bots",
      description: "List the other bots on this Paseo host: id, name, what each does. Use it before asking another bot for help.",
      input: z.object({}).strict(),
      async run(_args, caller) {
        const bots = await caller.listBots();
        const others = bots.filter((b) => b.id !== caller.botId && !b.archived);
        return JSON.stringify(others.map(({ id, name, title, description, provider, model, team }) => ({ id, name, title, description, provider, model, team })));
      },
    }),
    defineTool({
      name: "ask_bot",
      description: "Ask another bot on this Paseo for help. It gets your message in a new chat of its own, works with its own tools and settings, and its answer comes back here. Use list_bots to see who does what.",
      input: z
        .object({
          bot: z.string().min(1).max(100).describe("The other bot's name or id."),
          message: z.string().min(1).max(20_000).describe("What you need, written so the other bot can act on it without this chat."),
          wait: z.boolean().optional().describe("Wait up to about 50 seconds for the answer (the default). With false, return at once and use check_chat later."),
        })
        .strict(),
      async run() {
        throw new Error("not-implemented-in-spike: ask_bot delegation semantics ship with the F25 batch.");
      },
    }),
    defineTool({
      name: "check_chat",
      description: "Check a chat you started with ask_bot (or one of your own chats): whether it's still working, and its latest answer.",
      input: z
        .object({
          chat_id: z.string().min(1).max(100).describe("The chat id ask_bot or search_chats gave you."),
          wait: z.boolean().optional().describe("If it's still working, wait up to about 50 seconds for it to finish."),
        })
        .strict(),
      async run() {
        throw new Error("not-implemented-in-spike: check_chat delegation semantics ship with the F25 batch.");
      },
    }),
  ];
}

// ── 无状态 JSON-RPC（沿上游 tools/mcp.ts answerMcp）──

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: { name?: unknown; arguments?: unknown; protocolVersion?: unknown };
}

type JsonRpcResponse = { jsonrpc: "2.0"; id: string | number | null; result?: unknown; error?: { code: number; message: string } };

function inputSchema(schema: ZodType): Record<string, unknown> {
  const { $schema: _schema, ...rest } = z.toJSONSchema(schema);
  return rest;
}

function issues(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; ");
}

/** 应答一条 JSON-RPC 消息；通知（无 id）返回 null（连接层回 202）。
 *  id 语义（P2.5，按 MCP streamable HTTP / JSON-RPC 2.0）：无 id 或 id:null → 无可应答目标，一律不回包
 *  （JSON-RPC 通知不回包；MCP 2025-06-18 禁止 null id——不假装可应答，静默 202）；带 id 的 notifications/*
 *  是协议违例 → -32600 显式回绝。 */
export async function answerMcp(message: JsonRpcRequest, tools: readonly RelayTool[], caller: ToolCaller, visible: ReadonlySet<string> | null = null): Promise<JsonRpcResponse | null> {
  const id = message.id ?? null;
  if (message.id === undefined || message.id === null) return null;
  if (message.method?.startsWith("notifications/")) return { jsonrpc: "2.0", id, error: { code: -32600, message: "Notifications must not carry an id." } };
  const ok = (result: unknown): JsonRpcResponse => ({ jsonrpc: "2.0", id, result });
  const fail = (code: number, text: string): JsonRpcResponse => ({ jsonrpc: "2.0", id, error: { code, message: text } });
  switch (message.method) {
    case "initialize": {
      // P2.4 版本协商：只承诺实际支持的版本；客户端请求未知/缺失 → 降级回服务端支持版（客户端可自行拒绝），不回显假装支持。
      const requested = typeof message.params?.protocolVersion === "string" ? message.params.protocolVersion : null;
      const agreed = requested !== null && SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSION;
      return ok({ protocolVersion: agreed, capabilities: { tools: { listChanged: false } }, serverInfo: { name: "paseo-bots-plus", version: PLUGIN_VERSION } });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: tools.filter((tool) => visible === null || visible.has(tool.name)).map((tool) => ({ name: tool.name, description: tool.description, inputSchema: inputSchema(tool.input) })) });
    case "tools/call": {
      const tool = tools.find((entry) => entry.name === message.params?.name);
      // 三态门隐藏的工具与未知工具同词拒绝（不泄露存在性）。
      if (!tool || (visible !== null && !visible.has(tool.name))) return fail(-32602, `Unknown tool ${String(message.params?.name)}`);
      const parsed = tool.input.safeParse(message.params?.arguments ?? {});
      if (!parsed.success) return ok({ content: [{ type: "text", text: `Invalid arguments. ${issues(parsed.error)}` }], isError: true });
      try {
        return ok({ content: [{ type: "text", text: await tool.run(parsed.data, caller) }] });
      } catch (error) {
        return ok({ content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }], isError: true });
      }
    }
    default:
      return fail(-32601, `Method not found: ${String(message.method)}`);
  }
}

// ── Relay ──

export interface RelayDeps {
  /** 控制面状态文件（<dataRoot>/relay.json）：{port, secret}。 */
  statePath: string;
  /** registry 清单供给（server 接线处传 registry.listBots 投影；测试注入假 registry）。 */
  listBots: () => Promise<RelayBotEntry[]>;
  /** 三态门（02 §3.10）per-bot 工具可见性：返回可见工具名集合；null=全可见（缺省/测试）。
   * F33 off→空集；F25 off→["list_bots"]；contactBots=off→再隐藏 ask_bot。 */
  visibleTools?: (botId: string) => Promise<ReadonlySet<string> | null>;
}

/** F25 executor 投影用的 MCP server 配置形状（§3.10 mcpServers 投影）。 */
export interface McpServerConfig {
  type: "http";
  url: string;
  headers: Record<string, string>;
}

export class Relay {
  private server: Server | null = null;
  /** 活跃连接 socket 跟踪（M12③）：close 宽限期后强制 destroy，防挂起 POST/ask_bot 永久卡住 close。 */
  private readonly sockets = new Set<Socket>();
  private listening: Promise<number> | null = null;
  /** close() 竞态标志：start 进行中被 close → listen 完成后立即收掉，不留孤儿监听。 */
  private closed = false;
  /** start 后缓存 {port, secret}：运行期凭据源（校验/签发都以它为基准，运行期不重签发）。 */
  private cache: { port: number; secret: string } | null = null;
  private readonly deps: RelayDeps;
  private readonly tools: readonly RelayTool[];

  constructor(deps: RelayDeps, tools: readonly RelayTool[] = spikeTools()) {
    this.deps = deps;
    this.tools = tools;
  }

  get port(): number | null {
    const address = this.server?.address();
    return address !== undefined && address !== null && typeof address !== "string" ? address.port : null;
  }

  /** 实测绑定地址（测试 ①：锁 127.0.0.1 红线）。 */
  get boundAddress(): string | null {
    const address = this.server?.address();
    return address !== undefined && address !== null && typeof address !== "string" ? address.address : null;
  }

  /** 起监听（127.0.0.1 only）：复用上次端口（被占则随机），secret 缺失/损坏时重签发，状态 0600 持久化。 */
  start(): Promise<number> {
    this.listening ??= (async () => {
      this.closed = false;
      const state = await this.loadState();
      const server = http.createServer((request, response) => void this.handle(request, response));
      server.on?.("connection", (socket) => {
        this.sockets.add(socket);
        socket.once("close", () => this.sockets.delete(socket));
      });
      const listen = (port: number) => {
        const { promise, resolve, reject } = Promise.withResolvers<number>();
        server.once("error", reject);
        server.listen(port, "127.0.0.1", () => {
          server.off("error", reject);
          const address = server.address();
          // 显式绑 127.0.0.1 → 只可能是 AddressInfo（{port}）；string/null 防御性兜底。
          resolve(address !== null && typeof address !== "string" ? address.port : port);
        });
        return promise;
      };
      let port: number;
      try {
        port = await listen(state.port ?? 0);
      } catch {
        try {
          port = await listen(0);
        } catch (error) {
          // P3-5：listen(0) 也失败 → memo 化 promise 已成死 rejection，start() 永久卡同一失败；
          // 清空保留重试语义（同 closed/saveState 失败路径的清理先例）。
          this.listening = null;
          throw error;
        }
      }
      this.server = server;
      if (this.closed) {
        server.close();
        this.server = null;
        this.listening = null;
        throw new Error("Relay closed during start");
      }
      this.cache = { port, secret: state.secret };
      // advisor-2 P2-2：saveState 失败 = 监听已起但状态未持久化 → 收掉监听+清状态再抛（可重试）。
      try {
        if (port !== state.port || state.regenerated) await this.saveState(port, state.secret);
      } catch (error) {
        await this.close();
        throw error;
      }
      breadcrumb(`listening 127.0.0.1:${port}（${this.tools.length} tools）`);
      return port;
    })();
    return this.listening;
  }

  /** 关停：先 closeIdleConnections，宽限 2s 未退出则销毁全部 socket（挂起请求对端见连接关闭可重试），保证 close() 有界返回。 */
  async close(): Promise<void> {
    this.closed = true;
    const server = this.server;
    this.server = null;
    this.listening = null;
    const sockets = this.sockets;
    if (!server) {
      for (const s of sockets) s.destroy();
      sockets.clear();
      return;
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    let settled = false;
    const timer = setTimeout(() => {
      server.closeAllConnections?.();
      for (const s of sockets) s.destroy();
      finish();
    }, 2000);
    timer.unref?.();
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const s of sockets) s.destroy();
      sockets.clear();
      resolve();
    };
    server.closeIdleConnections?.();
    server.close(() => finish());
    await promise;
  }

  /** 某 chat 的注入配置（§3.10 executor 投影形状；F25 接线，spike 不调用）。非法 id 抛错，不生成不可用 URL。 */
  async mountTools(botId: string, agentId: string): Promise<McpServerConfig> {
    if (!ID.test(botId) || !ID.test(agentId)) throw new Error(`mountTools: 非法 id（botId/agentId 须匹配 ${ID.source}）`);
    const port = await this.start();
    const cached = this.cache ?? { secret: (await this.loadState()).secret };
    return {
      type: "http",
      url: `http://127.0.0.1:${port}/bots/${botId}/${agentId}`,
      headers: { Authorization: `Bearer ${chatToken(cached.secret, botId, agentId)}` },
    };
  }

  /** start 时一次性装载：合法即用（顺带纠正存量非 0600 权限）；缺失/损坏 → 重签发（仅限 start 时，运行期无此路径）。 */
  private async loadState(): Promise<RelayState & { regenerated: boolean }> {
    let raw: unknown = null;
    try {
      raw = await readJson<unknown>(this.deps.statePath);
    } catch {
      breadcrumb("state read-failed result=regenerate");
    }
    const parsed = raw === null ? null : relayStateSchema.safeParse(raw);
    if (parsed?.success) {
      await this.ensurePerms(this.deps.statePath);
      return { ...parsed.data, regenerated: false };
    }
    if (raw !== null) breadcrumb("state corrupt result=regenerate");
    return { port: null, secret: randomBytes(32).toString("hex"), regenerated: true };
  }

  /** 运行期每请求只读校验（P2.1c）：合法且与缓存 secret 一致 → 放行；文件缺失/损坏/被换 → fail-closed 401，
   *  不重签发（运行期 token 集合恒定）。比纯缓存多一次小文件读——换取「凭据源异常即停」的 fail-closed 语义。 */
  private async verifyState(): Promise<string | null> {
    let raw: unknown = null;
    try {
      raw = await readJson<unknown>(this.deps.statePath);
    } catch {
      breadcrumb("state read-failed result=fail-closed");
      return null;
    }
    const parsed = raw === null ? null : relayStateSchema.safeParse(raw);
    if (!parsed?.success) {
      breadcrumb(raw === null ? "state missing result=fail-closed" : "state corrupt result=fail-closed");
      return null;
    }
    await this.ensurePerms(this.deps.statePath);
    if (this.cache && parsed.data.secret !== this.cache.secret) {
      breadcrumb("state secret drift result=fail-closed");
      return null;
    }
    return parsed.data.secret;
  }

  /** 存量权限纠正：非 0600 → chmod + breadcrumb（不静默）。 */
  private async ensurePerms(file: string): Promise<void> {
    try {
      const stat = await fs.stat(file);
      if ((stat.mode & 0o777) !== 0o600) {
        await fs.chmod(file, 0o600);
        breadcrumb(`state perms fixed ${(stat.mode & 0o777).toString(8)}->600`);
      }
    } catch (error) {
      breadcrumb(`state perms check skipped err=${error instanceof Error ? error.name : "unknown"}`);
    }
  }

  /** 0600 持久化：tmp 先 chmod 再 rename（消除可读窗口）；chmod 失败 breadcrumb 上抛不静默（存量坏权限由 ensurePerms 自愈）。 */
  private async saveState(port: number, secret: string) {
    await ensureDir(path.dirname(this.deps.statePath));
    const tmp = `${this.deps.statePath}.tmp-${process.pid}-${Date.now()}`;
    try {
      // mode 0600 **在写时**生效（advisor-2 P2-1：先写后 chmod 有可读窗口）。
      await fs.writeFile(tmp, JSON.stringify({ port, secret }, null, 2), { encoding: "utf8", mode: 0o600 });
      await fs.chmod(tmp, 0o600); // 双保险；失败上抛（不静默）
    } catch (error) {
      breadcrumb(`state write failed err=${error instanceof Error ? error.name : "unknown"}`);
      await fs.rm(tmp, { force: true }).catch(() => {});
      throw error;
    }
    await fs.rename(tmp, this.deps.statePath);
  }

  private async handle(request: IncomingMessage, response: ServerResponse) {
    try {
      const requestPath = (request.url ?? "").split("?")[0] ?? "";
      const chat = /^\/bots\/([^/]+)\/([^/]+)$/.exec(requestPath);
      if (chat) return await this.handleChat(request, response, chat[1]!, chat[2]!);
      json(response, 404, { error: "not found" });
    } catch (error) {
      breadcrumb(`handler error err=${error instanceof Error ? error.name : "unknown"}`);
      if (!response.headersSent) json(response, 502, { jsonrpc: "2.0", id: null, error: { code: -32002, message: "Relay internal error." } });
    }
  }

  private async handleChat(request: IncomingMessage, response: ServerResponse, botId: string, agentId: string) {
    // P2.1c：凭据只读校验（缺失/损坏/漂移 → fail-closed 401，不重签发）。
    const secret = await this.verifyState();
    // expected = 派生 token（HMAC 输出），非 secret 本体——secret 是签名密钥，永不上线。
    if (secret === null || !ID.test(botId) || !ID.test(agentId) || !tokenMatches(chatToken(secret, botId, agentId), request.headers.authorization)) {
      return json(response, 401, { error: "unauthorized" });
    }
    // streamable HTTP：可选 GET 流拒答，会话自行结束。
    if (request.method !== "POST") {
      if (request.method === "DELETE") return response.writeHead(204).end();
      return response.writeHead(405, { allow: "POST" }).end();
    }
    let message: JsonRpcRequest;
    try {
      const raw = await readBody(request);
      const parsed: unknown = JSON.parse(raw);
      // 非 object（数字/字符串/null）= JSON-RPC 层无效，与坏 JSON 同路 400。
      if (typeof parsed !== "object" || parsed === null) throw new Error("not an object");
      message = parsed as JsonRpcRequest;
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        // 先写 413 再断（finish 后 destroy），客户端能收到响应。
        response.writeHead(413, { "content-type": "application/json" }).end(JSON.stringify({ error: "payload too large" }));
        response.on("finish", () => request.destroy());
        return;
      }
      return json(response, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    }
    const bots = await this.deps.listBots();
    const callerBot = bots.find((b) => b.id === botId);
    const id = message.id ?? null;
    if (!callerBot || callerBot.archived) {
      return json(response, 403, { jsonrpc: "2.0", id, error: { code: -32001, message: "This bot no longer exists." } });
    }
    // 三态门：per-bot 工具可见性（缺省 null=全可见——spike 测试面）
    const visible = this.deps.visibleTools ? await this.deps.visibleTools(botId) : null;
    const answer = await answerMcp(message, this.tools, { botId, agentId, listBots: this.deps.listBots }, visible);
    if (!answer) return response.writeHead(202).end();
    json(response, 200, answer);
  }
}
