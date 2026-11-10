/** host 级 flag 覆盖存自有控制面 flags.json（SDK PluginSettings 仅 read/subscribe，v1.4 实证）。 */
import { readJson, writeJsonAtomic } from "./storage.ts";

export function hostFlagsFile(flagsRoot: string) {
  return flagsRoot ? `${flagsRoot}/flags.json` : "";
}

export async function loadHostFlags(file: string): Promise<Record<string, boolean>> {
  const raw = await readJson<Record<string, boolean>>(file);
  return raw ?? {};
}

export async function saveHostFlag(file: string, id: string, value: boolean | null) {
  const current = await loadHostFlags(file);
  if (value === null) delete current[id];
  else current[id] = value;
  await writeJsonAtomic(file, current);
  return current;
}
