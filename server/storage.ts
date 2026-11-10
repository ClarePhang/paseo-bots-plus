/** 原子写（tmp+rename）与 JSON 读写。v1.4：所有服务端写路径共用（R8）。 */
import fs from "node:fs/promises";
import path from "node:path";

export async function ensureDir(dir: string) {
  await fs.mkdir(dir, { recursive: true });
}

export async function writeJsonAtomic(file: string, data: unknown) {
  await ensureDir(path.dirname(file));
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), "utf8");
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
