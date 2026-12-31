/** Doctor 环境检查：读取本地 daemon 的监听地址与是否配置访问密码（只读布尔与地址，不读取/返回密码内容）。 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { paseoHome } from "./paths.ts";

export interface DaemonExposure {
  listen: string | null;
  passwordConfigured: boolean | null;
}

async function readJsonFile(file: string): Promise<unknown | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as unknown;
  } catch {
    return null;
  }
}

export async function collectDaemonExposure(
  home: string = paseoHome,
  env: NodeJS.ProcessEnv = process.env,
): Promise<DaemonExposure> {
  const lock = (await readJsonFile(path.join(home, "paseo.pid"))) as { listen?: unknown } | null;
  const listen = typeof lock?.listen === "string" && lock.listen.length > 0 ? lock.listen : null;

  let passwordConfigured: boolean | null = null;
  if (env.PASEO_PASSWORD?.trim()) {
    passwordConfigured = true;
  } else {
    try {
      const raw = await readFile(path.join(home, "config.json"), "utf8");
      const config = JSON.parse(raw) as { daemon?: { auth?: { password?: unknown } } };
      const hash = config?.daemon?.auth?.password;
      passwordConfigured = typeof hash === "string" && hash.trim().length > 0;
    } catch {
      // config.json 不存在或读坏：密码状态未知（null），Doctor 不据此误报暴露告警。
      passwordConfigured = null;
    }
  }
  return { listen, passwordConfigured };
}
