/** 本地 daemon 直连（paseo.pid + local-credential），宿主加载模式（沿 paseo-im server/daemon.ts 先例）。
 * Paseo 从源码编译插件且仅注入 `@getpaseo/plugin`，因此运行时动态加载宿主自带的
 * `@getpaseo/client`（永不打包副本，握手永远匹配运行中的 daemon），`appVersion` 取自
 * 该副本的 manifest；解析不到时连接响亮失败，而不是用过期协议通信。 */
import { access, readFile, realpath } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
import { createRequire } from "node:module";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { PaseoApi } from "./paseo-types.ts";

const silentLogger = { debug() {}, info() {}, warn() {}, error() {} };

/** 回环校验（原 localTarget 的安全职责保留）：paseo.pid 可被同 home 写入，若被篡改成
 * ssh:// 或远端主机，local-credential 会发往非本机地址。只接受回环 TCP 与本地 socket。
 * 注：`0.0.0.0`/`[::]` 是 daemon 的「通配绑定」写法——连接方等价回环，保留接受。 */
function assertLocalListen(listen: string): void {
  const raw = listen.startsWith("unix://") ? listen.slice(7) : listen;
  if (isAbsolute(raw)) return;
  const match = /^(?:tcp:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|\[::\]):(\d{1,5})$/.exec(listen);
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 65535) {
    throw new Error("本地 Paseo daemon 没有可用的回环监听地址");
  }
}

interface HostClientModule {
  createHostClient(
    connection: string,
    config: {
      clientId: string;
      clientType: string;
      appVersion: string;
      localCredential?: () => string | undefined | Promise<string | undefined>;
      password?: string;
      reconnect?: { enabled?: boolean };
      connectTimeoutMs?: number;
      logger?: { debug?(): void; info?(): void; warn?(): void; error?(): void };
    },
  ): {
    connect(): Promise<void>;
    close(): Promise<void>;
    subscribeConnectionStatus?(listener: (status: { status: string }) => void): () => void;
  };
}

interface HostApiModule {
  createPaseoApi(client: unknown): PaseoApi;
}

/** 宿主锚点：本进程入口（daemon 的 plugin-process.js），其次 PATH 上的 `paseo`。
 * PATH 命中必须 realpath：fnm/nvm/volta 的 paseo 是 symlink，`createRequire` 从
 * 符号链接所在目录解析 node_modules 会 MODULE_NOT_FOUND（实测），realpath 后才落在
 * 安装树的真实布局上。 */
export async function installAnchors(
  env: NodeJS.ProcessEnv = process.env,
  argv: readonly string[] = process.argv,
): Promise<string[]> {
  const anchors: string[] = [];
  if (argv[1]) anchors.push(argv[1]);
  const seen = new Set<string>();
  for (const directory of (env.PATH ?? "").split(delimiter)) {
    if (!directory) continue;
    const candidate = join(directory, "paseo");
    try {
      await access(candidate);
      const resolved = await realpath(candidate);
      if (!seen.has(resolved)) {
        seen.add(resolved);
        anchors.push(resolved);
      }
    } catch {
      // 不在此目录。
    }
  }
  return anchors;
}

/** 宿主 `@getpaseo/client` 的 node/root 入口及版本。 */
export async function resolveHostClient(
  anchors: readonly string[],
): Promise<{ nodeEntry: string; rootEntry: string; version: string | null }> {
  for (const anchor of anchors) {
    const require = createRequire(anchor);
    let nodeEntry: string;
    let rootEntry: string;
    try {
      nodeEntry = require.resolve("@getpaseo/client/node");
      rootEntry = require.resolve("@getpaseo/client");
    } catch {
      continue;
    }
    return { nodeEntry, rootEntry, version: await packageVersion(nodeEntry, "@getpaseo/client") };
  }
  throw new Error("未找到 Paseo 自带的 @getpaseo/client（插件应运行在 Paseo daemon 内，或 PATH 上应有 paseo）");
}

async function packageVersion(file: string, name: string): Promise<string | null> {
  let directory = dirname(file);
  for (let depth = 0; depth < 8; depth += 1) {
    try {
      const manifest = JSON.parse(await readFile(join(directory, "package.json"), "utf8")) as {
        name?: string;
        version?: string;
      };
      if (manifest.name === name) return manifest.version ?? null;
    } catch {
      // 继续向上找。
    }
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return null;
}

export interface DaemonConnection {
  api: PaseoApi;
  serverId: string | null;
  close(): Promise<void>;
}

/** F05 启动模型（铁律 5）：scheduler 不依赖 App——插件加载后即以此直连 daemon。 */
export interface DaemonLock {
  pid?: number;
  listen?: string;
  serverId?: string;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** 读 paseo.pid（启动竞态有界重试）：plugin.load 可能早于 daemon 写好含 listen 的 lock，
 * 此时文件缺失/JSON 未写完/字段未齐都会发生——在 maxWaitMs 内轮询，超时再抛同一错误。 */
export async function readDaemonLock(
  home: string,
  opts: { maxWaitMs?: number; intervalMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<DaemonLock & { pid: number; listen: string }> {
  const maxWaitMs = opts.maxWaitMs ?? 5_000;
  const intervalMs = opts.intervalMs ?? 200;
  const sleep = opts.sleep ?? defaultSleep;
  const deadline = Date.now() + maxWaitMs;
  let lastError: unknown;
  for (let attempt = 0; ; attempt++) {
    try {
      const lock = JSON.parse(await readFile(join(home, "paseo.pid"), "utf8")) as DaemonLock;
      if (typeof lock.pid === "number" && Number.isSafeInteger(lock.pid) && typeof lock.listen === "string" && lock.listen.length > 0) {
        return { ...lock, pid: lock.pid, listen: lock.listen };
      }
      lastError = new Error("paseo.pid 缺少 pid/listen");
    } catch (error) {
      lastError = error;
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await sleep(Math.min(intervalMs, remaining));
  }
  throw new Error(`等待本地 Paseo daemon 监听信息（已等待 ${maxWaitMs}ms）：${String(lastError).slice(0, 120)}`);
}

/** 从 env 提取连接认证附加项（PASEO_PASSWORD 非空去空白时传 password；宿主密码保护 daemon 缺密码回 close 4401）。 */
export function localAuthExtras(env: NodeJS.ProcessEnv = process.env): { password?: string } {
  const pw = env.PASEO_PASSWORD?.trim();
  return pw ? { password: pw } : {};
}

export interface ListenResolution {
  listen: string;
  serverId: string | null;
  pid: number | null;
}

/** 解析本地 daemon listen：优先 paseo.pid（readDaemonLock 有界重试）；失败回落 `paseo daemon status --json`（支持 socket）。 */
export async function resolveLocalListen(
  home: string,
  opts: { runStatus?: (home: string) => Promise<{ listen?: string; connectedDaemon?: string }> } = {},
): Promise<ListenResolution> {
  try {
    const lock = await readDaemonLock(home);
    return { listen: lock.listen, serverId: lock.serverId ?? null, pid: lock.pid };
  } catch (pidErr) {
    const run = opts.runStatus ?? (async (h: string) => {
      const bin = process.platform === "win32" ? "paseo.cmd" : "paseo";
      const { stdout } = await execFileAsync(bin, ["daemon", "status", "--json", "--home", h], { timeout: 15_000, maxBuffer: 256 * 1024 });
      return JSON.parse(stdout) as { listen?: string; connectedDaemon?: string };
    });
    try {
      const st = await run(home);
      if (st.listen && st.connectedDaemon === "reachable") return { listen: st.listen, serverId: null, pid: null };
      throw new Error(`daemon status 不可达（connectedDaemon=${String(st.connectedDaemon)}）`);
    } catch (cliErr) {
      throw new Error(`${pidErr instanceof Error ? pidErr.message : String(pidErr)}；CLI status 回落亦失败：${cliErr instanceof Error ? cliErr.message : String(cliErr)}`.slice(0, 260));
    }
  }
}

/** 读取当前运行 daemon 实例的 local-credential（Q4）：
 *  - 每次重读当前 paseo.pid + local-credential，不与启动时旧 pid/listen 比较——daemon 重启换实例后可自动恢复；
 *  - 保留 fail-closed 凭据边界：当前 paseo.pid.listen 必须是回环地址（防篡改把 token 发往远端），token 必须 43 字符 base64url。 */
export async function readCurrentLocalCredential(home: string): Promise<string | undefined> {
  try {
    const current = JSON.parse(await readFile(join(home, "paseo.pid"), "utf8")) as { listen?: unknown };
    if (typeof current.listen !== "string" || current.listen.length === 0) return undefined;
    assertLocalListen(current.listen);
  } catch {
    return undefined;
  }
  try {
    const token = (await readFile(join(home, "local-credential"), "utf8")).trim();
    return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined;
  } catch {
    return undefined;
  }
}

export async function connectLocalDaemon(home: string, opts: { onClosed?: () => void } = {}): Promise<DaemonConnection> {
  const lock = await resolveLocalListen(home);
  assertLocalListen(lock.listen);
  const { nodeEntry, rootEntry, version } = await resolveHostClient(await installAnchors());
  // 动态 import：打包器不处理，Node 以宿主自带副本及其依赖加载。
  const host = (await import(pathToFileURL(nodeEntry).href)) as HostClientModule;
  const apiModule = (await import(pathToFileURL(rootEntry).href)) as HostApiModule;
  const client = host.createHostClient(lock.listen, {
    clientId: "paseo-bots-plus",
    clientType: "cli",
    appVersion: version ?? "0.0.0",
    connectTimeoutMs: 8000,
    reconnect: { enabled: true },
    ...localAuthExtras(),
    logger: silentLogger,
    // Q4：每次重连实时读当前实例凭据（不再因 pid/listen 与启动时不同而永久拒绝新实例）。
    localCredential: async () => readCurrentLocalCredential(home),
  });
  try {
    await client.connect();
  } catch (error) {
    // 认证/协议失败时释放 transport 与定时器；错误原样抛出（保留 hello.rejected 等诊断信息）。
    await client.close().catch(() => {});
    throw error;
  }
  let unsubscribe: (() => void) | undefined;
  let closedNotified = false;
  const notifyClosed = () => {
    if (closedNotified) return;
    closedNotified = true;
    unsubscribe?.();
    opts.onClosed?.();
  };
  // 底层客户端进入 disposed（主动关闭/终态断开）时通知上层清 shared 缓存；disconnected 由客户端自带 auto-reconnect 恢复。
  unsubscribe = client.subscribeConnectionStatus?.((status) => {
    if (status.status === "disposed") notifyClosed();
  }) ?? undefined;
  return {
    api: apiModule.createPaseoApi(client),
    serverId: lock.serverId ?? null,
    close: async () => {
      notifyClosed();
      await client.close();
    },
  };
}

let shared: Promise<DaemonConnection> | null = null;

/** 钩子/定时器共用一条直连（铁律 5）；连接失败或底层 disposed/主动 close 时置空允许下次重连。 */
export function sharedConnection(home = process.env.PASEO_HOME || undefined): Promise<DaemonConnection> {
  const homeDir = home || undefined;
  if (!shared) {
    const p = (async () => {
      const { paseoHome } = await import("./paths.ts");
      return connectLocalDaemon(homeDir ?? paseoHome, {
        onClosed: () => {
          if (shared === p) shared = null;
        },
      });
    })();
    shared = p;
    p.catch(() => {
      if (shared === p) shared = null;
    });
  }
  return shared;
}

/** 插件 cleanup 释放共享直连（advisor 11-11 低危）：close + 置空——只 close 不置空会让下次
 *  sharedConnection() 复用已关闭连接（失败重连路径只覆盖连接失败，不覆盖主动关闭）。 */
export async function closeSharedConnection(): Promise<void> {
  const conn = shared;
  shared = null;
  if (!conn) return;
  try {
    const c = await conn;
    await c.close();
  } catch {
    // 关闭失败（已断/对端先关）：cleanup 语义下吞掉，不留悬挂 rejection
  }
}
