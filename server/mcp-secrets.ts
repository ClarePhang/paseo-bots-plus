/** F13 二期：MCP 秘密值存储（write-only，0600 原子写，与库条目元数据分目录存放）。
 * 值永不通过 RPC 返回（list 只回「已配置键名」），错误/审计文本一律先过 maskSecretValues 再落盘或抛出。 */
import path from "node:path";
import { readJson, writeJsonAtomic } from "./storage.ts";

export interface McpSecretNamespaces {
  env: Record<string, string>;
  headers: Record<string, string>;
}

export const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
export const HEADER_KEY_RE = /^[A-Za-z][A-Za-z0-9-]{0,127}$/;
const MAX_VALUE_CHARS = 8192;

function assertId(id: string): void {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error(`非法 MCP id：${id}`);
}

export interface McpSecretsStore {
  get(id: string): Promise<McpSecretNamespaces>;
  /** 合并写：非空值覆盖；空字符串 "" 表示显式清除该键。返回值不会暴露给 RPC 调用方（仅内部判断键名）。 */
  set(id: string, patch: { env?: Record<string, string>; headers?: Record<string, string> }): Promise<McpSecretNamespaces>;
}

export function mcpSecretsStore(secretsDir: string): McpSecretsStore {
  const dir = path.join(secretsDir, "mcp");
  const fileOf = (id: string) => path.join(dir, `${id}.json`);
  const readOne = async (id: string): Promise<McpSecretNamespaces> => {
    assertId(id);
    const raw = await readJson<{ env?: Record<string, string>; headers?: Record<string, string> }>(fileOf(id));
    const clean = (r?: Record<string, string>) =>
      Object.fromEntries(Object.entries(r ?? {}).filter(([k, v]) => typeof v === "string" && v.length > 0));
    return { env: clean(raw?.env), headers: clean(raw?.headers) };
  };
  return {
    get: readOne,
    async set(id, patch) {
      const cur = await readOne(id);
      const apply = (
        base: Record<string, string>,
        kv: Record<string, string> | undefined,
        keyRe: RegExp,
        isHeader: boolean,
      ): Record<string, string> => {
        if (!kv) return base;
        if (Object.keys(kv).length > 200) throw new Error("单次密钥键数超限（≤200）");
        const next = { ...base };
        for (const [k, v] of Object.entries(kv)) {
          if (!keyRe.test(k)) throw new Error(`非法${isHeader ? " header" : " env"} 键名：${k}`);
          if (v === "") {
            delete next[k]; // 空串显式清除
            continue;
          }
          if (v.length > MAX_VALUE_CHARS) throw new Error(`密钥值过长（≤${MAX_VALUE_CHARS} 字符）：${k}`);
          if (v.includes("\0")) throw new Error(`密钥值含非法 NUL 字符：${k}`);
          if (isHeader && /[\r\n]/.test(v)) throw new Error(`HTTP header 密钥值禁止含换行（防 CRLF 注入）：${k}`);
          next[k] = v;
        }
        return next;
      };
      const next: McpSecretNamespaces = {
        env: apply(cur.env, patch.env, ENV_KEY_RE, false),
        headers: apply(cur.headers, patch.headers, HEADER_KEY_RE, true),
      };
      await writeJsonAtomic(fileOf(id), next, 0o600);
      return next;
    },
  };
}

/** 把文本中出现的已知秘密值原文（≥4 字符防误伤短串）替换为 [redacted]。 */
export function maskSecretValues(text: string, values: Record<string, string>): string {
  let out = text;
  for (const v of Object.values(values)) {
    if (typeof v === "string" && v.length >= 4) out = out.split(v).join("[redacted]");
  }
  return out;
}

/** 已配置键名（只回键名不回值）：交集为条目声明的白名单。 */
export function configuredSecretKeys(
  entry: { envKeys: string[]; headerKeys?: string[] },
  doc: McpSecretNamespaces,
): { env: string[]; headers: string[] } {
  return {
    env: entry.envKeys.filter((k) => typeof doc.env[k] === "string" && doc.env[k] !== "").sort(),
    headers: (entry.headerKeys ?? []).filter((k) => typeof doc.headers[k] === "string" && doc.headers[k] !== "").sort(),
  };
}
