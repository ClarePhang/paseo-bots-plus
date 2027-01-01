#!/usr/bin/env node
/**
 * 05-self-test.md LR-10：RPC 全集只读冒烟（批级/里程碑）。
 * 直连 daemon（复用 server/daemon-client.ts 的 listen 解析与宿主 @getpaseo/client 锚点），
 * 对生产 + 可选影子实例 invoke 只读 RPC，校验响应形状与具体业务拒绝语义。
 * 用法：node --experimental-strip-types scripts/rpc-smoke.mts [--shadow]
 * 纯函数/连接工厂导出供 self-test-accept.mts 与 tests 复用；import 时不执行冒烟。
 */
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { installAnchors, localAuthExtras, resolveHostClient, resolveLocalListen } from "../server/daemon-client.ts";

export interface PluginRpcClient {
  invokePluginRpc(pluginId: string, method: string, input: unknown): Promise<unknown>;
  connect(): Promise<void>;
  close(): Promise<void>;
}

const silentLogger = { debug() {}, info() {}, warn() {}, error() {} };

/**
 * 连接本地 daemon 并返回可调 invokePluginRpc 的宿主 DaemonClient。
 * 宿主 client 0.23 认证字段为 legacyLocalCredential（字符串）或 password，不识别 localCredential 函数；
 * appVersion 取宿主自带 @getpaseo/client 的真实 package 版本（不写死旧版本号）。
 */
export async function connectPluginRpcDaemon(opts: { home?: string; clientId?: string } = {}): Promise<PluginRpcClient> {
  const home = opts.home ?? process.env.PASEO_HOME ?? join(homedir(), ".paseo");
  const lock = await resolveLocalListen(home);
  const { nodeEntry, version } = await resolveHostClient(await installAnchors());
  const host = (await import(pathToFileURL(nodeEntry).href)) as {
    createHostClient(connection: string, config: Record<string, unknown>): PluginRpcClient;
  };
  let token = "";
  try {
    token = (await readFile(join(home, "local-credential"), "utf8")).trim();
  } catch {
    // 无 local-credential 文件时由 PASEO_PASSWORD 或 daemon 侧拒绝给出明确报错。
  }
  const client = host.createHostClient(lock.listen, {
    clientId: opts.clientId ?? "bots-plus-rpc-smoke",
    clientType: "cli",
    appVersion: version ?? "0.0.0",
    connectTimeoutMs: 8000,
    reconnect: { enabled: false },
    logger: silentLogger,
    ...localAuthExtras(),
    ...(token ? { legacyLocalCredential: token } : {}),
  });
  try {
    await client.connect();
  } catch (error) {
    await client.close().catch(() => {});
    throw error;
  }
  return client;
}

export function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 预期拒绝断言：必须命中具体业务错误特征才算 PASS；连接/认证/超时等异常一律不算。 */
export function matchesExpectedError(message: string, patterns: readonly RegExp[]): boolean {
  if (/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|authentication|unauthorized|4401|connection closed|socket closed/i.test(message)) return false;
  return patterns.some((p) => p.test(message));
}

export async function runRpcSmoke(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  let client: PluginRpcClient;
  try {
    client = await connectPluginRpcDaemon({ clientId: "bots-plus-rpc-smoke" });
  } catch (error) {
    console.error(`LR-10|FAIL|连接本地 daemon 失败：${errorMessageOf(error).slice(0, 160)}`);
    return 1;
  }

  let failed = 0;
  async function probe(
    pid: string,
    method: string,
    input: unknown,
    summarize: (r: unknown) => string,
    expectError?: (message: string) => boolean,
  ) {
    try {
      const res = await client.invokePluginRpc(pid, method, input);
      if (expectError) {
        console.log(`LR-10|FAIL|${pid}.${method} → 预期拒绝但成功返回`);
        failed += 1;
      } else {
        console.log(`LR-10|PASS|${pid}.${method} → ${summarize(res)}`);
      }
    } catch (e) {
      const msg = errorMessageOf(e);
      if (expectError && expectError(msg)) {
        console.log(`LR-10|PASS|${pid}.${method} → 拒绝语义正确（${msg.slice(0, 60)}）`);
      } else {
        failed += 1;
        console.log(`LR-10|FAIL|${pid}.${method} → ${msg.slice(0, 120)}`);
      }
    }
  }

  const n = (r: unknown, k: string) => (JSON.parse(JSON.stringify(r)) as Record<string, unknown[]>)[k]?.length ?? -1;

  await probe("bots-plus", "bots.list", {}, (r) => `${n(r, "bots")} bots`);
  await probe("bots-plus", "flags.list", { botId: null }, (r) => `${n(r, "flags")} flags`);
  await probe("bots-plus", "approvals.pending", {}, (r) => `${n(r, "cards")} cards`);
  await probe("bots-plus", "audit.tail", { n: 5 }, (r) => `${n(r, "lines")} lines`);
  await probe("bots-plus", "doctor.run", {}, (r) => `${n(r, "flags")} flag rows`);
  await probe("bots-plus", "usage.weekly", {}, (r) => `${n(r, "stats")} stats / ${n(r, "verdicts")} verdicts`);
  await probe("bots-plus", "bots.get", { id: "bot_no_such" }, () => "unexpected",
    (msg) => matchesExpectedError(msg, [/\[BPE:E_BOT_NOT_FOUND/, /bot_no_such[\s\S]*(不存在|not found)/i]));
  await probe("bots-plus", "usage.weekly", { week: "not-a-week" }, () => "unexpected",
    (msg) => matchesExpectedError(msg, [/week[\s\S]*(invalid_string|pattern)/i, /(invalid_string|pattern)[\s\S]*week/i]));

  if (argv.includes("--shadow")) {
    await probe("bots-plus-u", "bots.list", {}, (r) => `${n(r, "bots")} bots (shadow isolated)`);
    await probe("bots-plus-u", "flags.list", { botId: null }, (r) => `${n(r, "flags")} flags (shadow)`);
  }

  await client.close();
  return failed > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runRpcSmoke();
}
