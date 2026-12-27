/** 安全文件读写（B2 吸收项）：O_NOFOLLOW 拒符号链接、有界读取防 stat 后增长、追加 O_APPEND|O_NOFOLLOW + 0600。
 * 威胁模型：bot 在自身 workspace 内可放置符号链接或过大文件，插件服务端读写日志/技能正文时不跟随链接、不整文件盲读。 */
import { constants } from "node:fs";
import fs from "node:fs/promises";

const ENOENT = (e: unknown): boolean => (e as NodeJS.ErrnoException | null)?.code === "ENOENT";

/** 读常规文件字节（缺失返回 null；符号链接/非普通文件/超上限/读取期间被改写 → 抛错，绝不跟随链接）。 */
export async function readRegularFileSafe(filePath: string, maxBytes: number): Promise<Buffer | null> {
  const handle = await fs.open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW).catch((e: unknown) => {
    if (ENOENT(e)) return null;
    throw e; // ELOOP（符号链接）等原样上抛
  });
  if (!handle) return null;
  try {
    const st = await handle.stat();
    if (!st.isFile()) throw new Error(`不是常规文件：${filePath}`);
    if (st.size > maxBytes) throw new Error(`文件超过 ${maxBytes} 字节上限：${filePath}`);
    const cap = Math.min(st.size + 1, maxBytes + 1);
    const buf = Buffer.alloc(cap);
    let offset = 0;
    while (offset < buf.length) {
      const { bytesRead } = await handle.read(buf, offset, buf.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset > maxBytes) throw new Error(`文件超过 ${maxBytes} 字节上限：${filePath}`);
    if (offset > st.size) throw new Error(`读取期间文件被改写：${filePath}`);
    return buf.subarray(0, offset);
  } finally {
    await handle.close();
  }
}

export async function readRegularTextSafe(filePath: string, maxBytes: number): Promise<string | null> {
  const buf = await readRegularFileSafe(filePath, maxBytes);
  return buf === null ? null : buf.toString("utf8");
}

/** 无跟随追加（O_APPEND | O_CREAT | O_NOFOLLOW，创建 0600 并收紧既有文件权限）。 */
export async function appendNoFollow(filePath: string, text: string): Promise<void> {
  const handle = await fs.open(
    filePath,
    constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW,
    0o600,
  );
  try {
    await handle.write(text, null, "utf8");
    await handle.chmod(0o600);
  } finally {
    await handle.close();
  }
}
