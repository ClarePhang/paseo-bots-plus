/** host 级 flag 覆盖存自有控制面 flags.json（SDK PluginSettings 仅 read/subscribe，v1.4 实证）。 */
import { readJson, writeJsonAtomic } from "./storage.ts";

export function hostFlagsFile(flagsRoot: string) {
  return flagsRoot ? `${flagsRoot}/flags.json` : "";
}

export async function loadHostFlags(file: string): Promise<Record<string, boolean>> {
  const raw = await readJson<Record<string, boolean>>(file);
  return raw ?? {};
}

/** M1（2026-11-30 全量审查）：saveHostFlag 是 read-modify-write——多个 client 并发 flags.set(host)
 *  会整份互相覆盖丢 flag。per-file 进程内串行链（audit.ts/teams.ts 同款：链上存已吞错尾巴）。 */
const saveChains = new Map<string, Promise<unknown>>();
function serializedSave<T>(file: string, op: () => Promise<T>): Promise<T> {
  const prev = saveChains.get(file) ?? Promise.resolve();
  const next = prev.then(() => op(), () => op());
  const stored = next.then(() => undefined, () => undefined);
  saveChains.set(file, stored);
  void stored.finally(() => {
    if (saveChains.get(file) === stored) saveChains.delete(file);
  });
  return next;
}

export async function saveHostFlag(file: string, id: string, value: boolean | null) {
  return serializedSave(file, async () => {
    const current = await loadHostFlags(file);
    if (value === null) delete current[id];
    else current[id] = value;
    await writeJsonAtomic(file, current);
    return current;
  });
}
