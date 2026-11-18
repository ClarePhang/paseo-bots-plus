/** spike② 产物：本地 daemon 直连（paseo.pid + local-credential），沿 paseo-im server/daemon.ts 先例。 */
import { readFile } from "node:fs/promises";
import { join, isAbsolute } from "node:path";
import { createPaseoApi, type PaseoApi } from "@getpaseo/client";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";

function localTarget(listen: string): { url: string; socketPath?: string } {
  if (listen.startsWith("unix://")) listen = listen.slice(7);
  if (isAbsolute(listen)) {
    return { url: `ws+unix://${listen}:/ws`, socketPath: listen };
  }
  const match = /^(?:tcp:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|\[::\]):(\d{1,5})$/.exec(listen);
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 65535) {
    throw new Error("本地 Paseo daemon 没有可用的回环监听地址");
  }
  const host = match[1] === "0.0.0.0" ? "127.0.0.1" : match[1];
  return { url: `ws://${host}:${match[2]}/ws` };
}

export interface DaemonConnection {
  api: PaseoApi;
  serverId: string | null;
  close(): Promise<void>;
}

/** F05 启动模型（铁律 5）：scheduler 不依赖 App——插件加载后即以此直连 daemon。 */
export async function connectLocalDaemon(home: string): Promise<DaemonConnection> {
  const lock: { pid?: number; listen?: string; serverId?: string } = JSON.parse(
    await readFile(join(home, "paseo.pid"), "utf8"),
  );
  if (!Number.isSafeInteger(lock.pid) || typeof lock.listen !== "string") {
    throw new Error("等待本地 Paseo daemon 监听信息");
  }
  const target = localTarget(lock.listen);
  const client = new DaemonClient({
    url: target.url,
    clientId: "paseo-bots-plus",
    clientType: "cli",
    appVersion: "0.15.2",
    connectTimeoutMs: 8000,
    localCredential: async () => {
      const current: { pid?: number; listen?: string } = JSON.parse(await readFile(join(home, "paseo.pid"), "utf8"));
      if (current.pid !== lock.pid || current.listen !== lock.listen) {
        throw new Error("本地 daemon 实例已更换");
      }
      try {
        const token = (await readFile(join(home, "local-credential"), "utf8")).trim();
        return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined;
      } catch {
        return undefined;
      }
    },
  });
  await client.connect();
  const api = createPaseoApi(client);
  return {
    api,
    serverId: lock.serverId ?? null,
    close: async () => {
      await client.close();
    },
  };
}

let shared: Promise<DaemonConnection> | null = null;

/** 钩子/定时器共用一条直连（铁律 5）；失败时置空允许下次重连。 */
export function sharedConnection(home = process.env.PASEO_HOME || undefined): Promise<DaemonConnection> {
  const homeDir = home || undefined;
  if (!shared) {
    shared = (async () => {
      const { paseoHome } = await import("./paths.ts");
      return connectLocalDaemon(homeDir ?? paseoHome);
    })();
    shared.catch(() => {
      shared = null;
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
