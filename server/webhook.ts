/** P2 守护：webhook 触发面。127.0.0.1 HTTP 入口 → webhook 型 routine 手动触发（走 Scheduler.runNow 同一闭环）。
 *  依赖注入 {scheduler, secrets, port?}：模块不 import paths/daemon，可测试；导出 close()。
 *  安全模型：
 *  - secret 存 <secretsDir>/hooks/<hookId>.json（0600；一次性展示 + rotate 可轮换）；
 *  - 请求头 X-Bots-Signature = HMAC-SHA256(secret, rawBody) hex（兼容 "sha256=" 前缀），验证失败 401；
 *  - 限流 10 次/分钟/hook（固定分钟窗，拒绝不占预算）；未完成并发 ≤3；超限 429；
 *  - body >256KB（字节）或解码后文本 >48k（UTF-16 单元）→ 413；
 *  - body 文本（HMAC 验证后）以 UNTRUSTED 标注块透传进 routine prompt（C⑩ 低危收尾，上游 runPrompt 同构）；
 *    正文永不进 breadcrumb；
 *  - 校验顺序：404 未知 hook → 413 字节（边收边断）→ 401 签名 → 429 限流 → 413 文本 → 429 并发 → 触发；
 *  - 日志脱敏：breadcrumb 只记 hookId/字节长度/结果，永不落 body 原文或 secret；
 *  - 降级：secret 文件缺失/坏 JSON = 空结果 + breadcrumb，不阻塞核心环。 */
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { readJson, writeJsonAtomic } from "./storage.ts";
import { WEBHOOK_TEXT_MAX } from "./scheduler.ts";
import type { WebhookEvent } from "./scheduler.ts";

export type { WebhookEvent };

export interface WebhookScheduler {
  /** server/scheduler.ts 的最小公开入口（扫尾 S3）：ok=false=不可运行（未启用/paused/非 webhook/熔断闩/持租约）；
   *  ok=true+triggered=false+reason="agent-busy"=接收但被 per-agent 单飞跳过。
   *  event（C⑩ 低危收尾）：HMAC 验证后的 body 以 UNTRUSTED 标注块透传进 prompt（上游 runPrompt 同构）；
   *  空 body 不传（prompt 原样，无标注块噪声）。 */
  runNow(botId: string, routineId: string, event?: WebhookEvent): Promise<{ ok: boolean; triggered: boolean; reason?: string }>;
}

export interface HookSecretRecord {
  hookId: string;
  botId: string;
  routineId: string;
  secret: string;
  createdAt: string;
}

export interface SecretsStore {
  get(hookId: string): Promise<HookSecretRecord | null>;
  /** 幂等供给；created=true 表示新签发（调用方负责一次性展示 secret）。 */
  ensure(botId: string, routineId: string): Promise<{ record: HookSecretRecord; created: boolean }>;
  /** 轮换：保留 hookId↔routine 映射，仅换 secret；返回 null = hook 不存在。 */
  rotate(hookId: string): Promise<HookSecretRecord | null>;
  all(): Promise<HookSecretRecord[]>;
}

const RATE_LIMIT_PER_MINUTE = 10;
const RATE_WINDOW_MS = 60_000;
const MAX_INFLIGHT = 3;
const MAX_BODY_BYTES = 256 * 1024;
const MAX_TEXT_CHARS = WEBHOOK_TEXT_MAX; // 单源（advisor：webhook 413 与 runPrompt 截断共享上限，防单侧放宽静默截断）
const SIG_HEADER = "x-bots-signature";
const SIG_PREFIX = "sha256=";

/** hookId = sha256("bots-plus/webhook:" + botId + "/" + routineId) 前 16 hex：URL 安全、确定性、不泄露 botId。 */
export function hookIdOf(botId: string, routineId: string): string {
  return crypto.createHash("sha256").update(`bots-plus/webhook:${botId}/${routineId}`, "utf8").digest("hex").slice(0, 16);
}

/** 请求侧签名（hex）。 */
export function signatureFor(secret: string, body: string): string {
  return crypto.createHmac("sha256", secret).update(body, "utf8").digest("hex");
}

function signatureMatches(secret: string, body: string, header: string | string[] | undefined): boolean {
  if (typeof header !== "string" || header === "") return false;
  const given = header.startsWith(SIG_PREFIX) ? header.slice(SIG_PREFIX.length) : header;
  const expected = signatureFor(secret, body);
  const a = Buffer.from(given, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function newSecret(): string {
  return crypto.randomBytes(32).toString("hex");
}

function breadcrumb(line: string): void {
  console.warn(`[webhook] ${line}`);
}

function looksValid(r: unknown): r is HookSecretRecord {
  const v = r as Partial<HookSecretRecord> | null;
  return (
    !!v &&
    typeof v.hookId === "string" &&
    typeof v.botId === "string" &&
    typeof v.routineId === "string" &&
    typeof v.secret === "string" &&
    v.secret.length > 0
  );
}

/** 文件实现：<secretsDir>/hooks/<hookId>.json（0600），原子写复用 storage（坏 JSON/缺失=空结果+breadcrumb）。 */
export function fileSecretsStore(secretsDir: string): SecretsStore {
  const dir = path.join(secretsDir, "hooks");
  const fileOf = (hookId: string) => path.join(dir, `${hookId}.json`);
  const readOne = async (hookId: string): Promise<HookSecretRecord | null> => {
    try {
      const r = await readJson<HookSecretRecord>(fileOf(hookId));
      if (looksValid(r)) return r;
      if (r !== null) breadcrumb(`secrets corrupt hook=${hookId} result=ignored`);
      return null;
    } catch (error) {
      breadcrumb(`secrets read-failed hook=${hookId} result=ignored err=${(error as Error).name}`);
      return null;
    }
  };
  const writeOne = async (record: HookSecretRecord): Promise<void> => {
    // M4（2026-11-30 全量审查）：mode 0600 在写时生效——先写后 chmod 有全局可读窗口（relay saveState 同教训）。
    await writeJsonAtomic(fileOf(record.hookId), record, 0o600);
  };
  return {
    get: readOne,
    async ensure(botId, routineId) {
      const hookId = hookIdOf(botId, routineId);
      const existing = await readOne(hookId);
      if (existing) return { record: existing, created: false };
      const record: HookSecretRecord = { hookId, botId, routineId, secret: newSecret(), createdAt: new Date().toISOString() };
      await writeOne(record);
      return { record, created: true };
    },
    async rotate(hookId) {
      const existing = await readOne(hookId);
      if (!existing) return null;
      const record: HookSecretRecord = { ...existing, secret: newSecret(), createdAt: new Date().toISOString() };
      await writeOne(record);
      return record;
    },
    async all() {
      let names: string[];
      try {
        names = await fs.readdir(dir);
      } catch {
        return [];
      }
      const out: HookSecretRecord[] = [];
      for (const name of names) {
        if (!name.endsWith(".json")) continue;
        const r = await readOne(name.slice(0, -".json".length));
        if (r) out.push(r);
      }
      return out;
    },
  };
}

export interface WebhookServerOptions {
  scheduler: WebhookScheduler;
  secrets: SecretsStore;
  /** 缺省 0：127.0.0.1 随机高位端口。 */
  port?: number;
  /** L4：bot 级 F21 生效门（host ∧ bot）。仅在 HMAC 签名验证通过后调用；返回 false → 403 不触发 runNow。 */
  isBotEnabled?: (botId: string) => Promise<boolean>;
}

interface RateBucket {
  window: number;
  count: number;
}

function respond(res: http.ServerResponse, status: number, payload: Record<string, unknown>): void {
  if (res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body).toString(),
  });
  res.end(body);
}

interface ReadBodyResult {
  /** true = 超限已在读取途中早答 413，handler 直接返回。 */
  earlyReplied: boolean;
  bytes: number;
  text: string;
}

/** 边收边断：字节超限即回调早答 413，之后仅 discard；正常以 end 结算（close/error 兜底，防悬挂；resolve 幂等）。 */
function readBody(req: http.IncomingMessage, maxBytes: number, onTooLarge: () => void): Promise<ReadBodyResult> {
  const { promise, resolve } = Promise.withResolvers<ReadBodyResult>();
  let tooLarge = false;
  let bytes = 0;
  const chunks: Buffer[] = [];
  req.on("data", (chunk: Buffer) => {
    if (tooLarge) return; // 已早答，继续丢弃到 socket 收尾
    bytes += chunk.length;
    if (bytes > maxBytes) {
      tooLarge = true;
      onTooLarge();
      resolve({ earlyReplied: true, bytes: 0, text: "" });
      return;
    }
    chunks.push(chunk);
  });
  req.on("end", () => resolve({ earlyReplied: false, bytes, text: Buffer.concat(chunks).toString("utf8") }));
  req.on("error", () => resolve({ earlyReplied: false, bytes: 0, text: "" }));
  req.on("close", () => resolve({ earlyReplied: false, bytes: 0, text: "" }));
  return promise;
}

export class WebhookServer {
  private readonly scheduler: WebhookScheduler;
  private readonly secrets: SecretsStore;
  private readonly isBotEnabled?: (botId: string) => Promise<boolean>;
  private readonly portOption: number;
  private readonly buckets = new Map<string, RateBucket>();
  private inflight = 0;
  private httpServer: http.Server | null = null;
  private boundPort = 0;

  constructor(opts: WebhookServerOptions) {
    this.scheduler = opts.scheduler;
    this.secrets = opts.secrets;
    this.isBotEnabled = opts.isBotEnabled;
    this.portOption = opts.port ?? 0;
  }

  /** start 后有效：实际绑定端口。 */
  get port(): number {
    return this.boundPort;
  }

  async start(): Promise<void> {
    if (this.httpServer) return;
    const srv = http.createServer((req, res) => {
      void this.dispatch(req, res).catch(() => {
        breadcrumb(`dispatch-failed ${req.method ?? "?"} result=500`);
        respond(res, 500, { ok: false, error: "internal" });
      });
    });
    this.httpServer = srv;
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    srv.once("error", reject);
    srv.listen(this.portOption, "127.0.0.1", resolve);
    await promise;
    const addr = srv.address();
    this.boundPort = typeof addr === "object" && addr !== null ? addr.port : this.portOption;
    breadcrumb(`listening 127.0.0.1:${this.boundPort}`);
  }

  async close(): Promise<void> {
    const srv = this.httpServer;
    if (!srv) return;
    this.httpServer = null;
    srv.closeAllConnections();
    const { promise, resolve } = Promise.withResolvers<void>();
    srv.close(() => resolve());
    await promise;
    breadcrumb(`closed 127.0.0.1:${this.boundPort}`);
    this.boundPort = 0;
  }

  private async dispatch(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/health") {
      respond(res, 200, { ok: true });
      return;
    }
    const hookMatch = req.method === "POST" ? /^\/hooks\/([0-9a-fA-F]{16})$/.exec(url.pathname) : null;
    if (hookMatch) {
      await this.handleHook(hookMatch[1]!.toLowerCase(), req, res);
      return;
    }
    respond(res, 404, { ok: false, error: "not-found" });
  }

  private async handleHook(hookId: string, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const record = await this.secrets.get(hookId);
    if (!record) {
      breadcrumb(`POST /hooks/${hookId} result=404-unknown-hook`);
      respond(res, 404, { ok: false, error: "unknown-hook" });
      return;
    }
    const body = await readBody(req, MAX_BODY_BYTES, () => {
      breadcrumb(`POST /hooks/${hookId} bytes>${MAX_BODY_BYTES} result=413-body`);
      respond(res, 413, { ok: false, error: "body-too-large" });
    });
    if (body.earlyReplied) return;
    if (!signatureMatches(record.secret, body.text, req.headers[SIG_HEADER])) {
      breadcrumb(`POST /hooks/${hookId} bytes=${body.bytes} result=401-signature`);
      respond(res, 401, { ok: false, error: "bad-signature" });
      return;
    }
    if (this.isBotEnabled) {
      // 仅在签名校验通过后查询 bot F21（未认证探测无法感知 flag 状态）；异常按 fail-closed 处理；不消费限流预算。
      const enabled = await this.isBotEnabled(record.botId).catch(() => false);
      if (!enabled) {
        breadcrumb(`POST /hooks/${hookId} bytes=${body.bytes} result=403-f21-disabled-for-bot`);
        respond(res, 403, { ok: false, error: "f21-disabled-for-bot" });
        return;
      }
    }
    if (!this.admitRate(hookId)) {
      breadcrumb(`POST /hooks/${hookId} bytes=${body.bytes} result=429-rate`);
      respond(res, 429, { ok: false, error: "rate-limited" });
      return;
    }
    if (body.text.length > MAX_TEXT_CHARS) {
      breadcrumb(`POST /hooks/${hookId} bytes=${body.bytes} result=413-text`);
      respond(res, 413, { ok: false, error: "text-too-large" });
      return;
    }
    if (this.inflight >= MAX_INFLIGHT) {
      breadcrumb(`POST /hooks/${hookId} bytes=${body.bytes} result=429-concurrency`);
      respond(res, 429, { ok: false, error: "concurrency-limited" });
      return;
    }
    this.inflight++; // 与上一检查间无 await，事件循环内原子
    try {
      // C⑩ 低危收尾：HMAC 验证后的 body 以 UNTRUSTED 标注块进 prompt（上游 runPrompt 同构）；
      // 空 body 不传（prompt 原样）；contentType 仅记录 header 值，正文永不进 breadcrumb。
      const event: WebhookEvent | undefined = body.text.length > 0
        ? { body: body.text, contentType: (req.headers["content-type"] as string | undefined) ?? null, receivedAt: new Date().toISOString() }
        : undefined;
      const rn = await this.scheduler.runNow(record.botId, record.routineId, event);
      breadcrumb(`POST /hooks/${hookId} bytes=${body.bytes} result=${rn.ok ? (rn.triggered ? "triggered" : `200-skipped-${rn.reason}`) : "409-not-runnable"}`);
      respond(
        res,
        rn.ok ? 200 : 409,
        rn.ok
          ? { ok: true, triggered: rn.triggered, ...(rn.reason ? { reason: rn.reason } : {}) }
          : { ok: false, error: "not-runnable" },
      );
    } catch (error) {
      breadcrumb(`POST /hooks/${hookId} bytes=${body.bytes} result=500-trigger err=${(error as Error).name}`);
      respond(res, 500, { ok: false, error: "trigger-failed" });
    } finally {
      this.inflight--;
    }
  }

  /** 固定分钟窗：每 hook ≤10 次/分钟；被拒请求不占预算。 */
  private admitRate(hookId: string): boolean {
    const window = Math.floor(Date.now() / RATE_WINDOW_MS);
    let b = this.buckets.get(hookId);
    if (!b || b.window !== window) {
      if (this.buckets.size >= 4096) this.buckets.clear();
      b = { window, count: 0 };
      this.buckets.set(hookId, b);
    }
    if (b.count >= RATE_LIMIT_PER_MINUTE) return false;
    b.count++;
    return true;
  }
}
