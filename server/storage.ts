/** 原子写（tmp+rename）与 JSON 读写。v1.4：所有服务端写路径共用（R8）。 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export async function ensureDir(dir: string) {
  await fs.mkdir(dir, { recursive: true });
}


const fileLocks = new Map<string, Promise<void>>();

/** 进程内按 key 串行化（读-改-写临界区共用同一把锁；settle 后清理尾部引用，不泄漏 Map 键）。 */
export function withFileLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = fileLocks.get(key) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.then(() => undefined, () => undefined);
  fileLocks.set(key, tail);
  void tail.then(() => {
    if (fileLocks.get(key) === tail) fileLocks.delete(key);
  });
  return run;
}
export async function writeJsonAtomic(file: string, data: unknown, mode?: number) {
  await ensureDir(path.dirname(file));
  const tmp = `${file}.tmp-${process.pid}-${randomUUID()}`;
  // mode 在写时生效（P2b：outbox/decisions 0600——先写后 chmod 有可读窗口，同 relay saveState 教训）。
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), mode !== undefined ? { encoding: "utf8", mode } : "utf8");
  await fs.rename(tmp, file);
}

export async function readJson<T>(file: string): Promise<T | null> {
  try {
    const raw = await fs.readFile(file, "utf8");
    return JSON.parse(raw) as T;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return null;
    throw error;
  }
}

export async function appendLine(file: string, line: string) {
  await ensureDir(path.dirname(file));
  await fs.appendFile(file, line.endsWith("\n") ? line : `${line}\n`, "utf8");
}
