/** flag-engine：解析序（bot > host > 默认）+ requires 生效闭包 + 用量事件（03 固化管线 v1.2 schema）。 */
import { effectiveFlags, FLAG_BY_ID } from "../shared/flags.ts";
import type { FlagDef } from "../shared/flags.ts";
import { appendLine } from "./storage.ts";
import { currentWeek } from "./usage.ts";
import path from "node:path";

export interface FlagState {
  id: string;
  effective: boolean;
  source: "bot" | "host" | "default";
  requiresUnmet: string[];
}

/** 解析序：bot.flags[id] ?? hostFlags[id] ?? 默认；effective 闭包=requires 全部生效。 */
export function computeFlags(
  botFlags: Record<string, boolean>,
  hostFlags: Record<string, boolean>,
  defs: FlagDef[] = [...FLAG_BY_ID.values()],
): FlagState[] {
  const requested: Record<string, boolean> = {};
  for (const def of defs) {
    if (def.id in botFlags || def.id in hostFlags) {
      requested[def.id] = (botFlags[def.id] ?? hostFlags[def.id]) === true;
    }
  }
  const { effective, unmet } = effectiveFlags(requested, defs);
  return defs.map((def) => ({
    id: def.id,
    effective: effective[def.id] ?? false,
    source: def.id in botFlags ? "bot" : def.id in hostFlags ? "host" : "default",
    requiresUnmet: unmet[def.id] ?? [],
  }));
}

/** 用量事件（03 固化管线 v1.2 schema）：event ∈ enabled|triggered|disabled|metric。 */
export async function recordUsage(
  usageDir: string,
  entry: { flag: string; botId: string; event: string; outcome?: "ok" | "fail"; latencyMs?: number; value?: unknown; ts?: string },
) {
  const ts = entry.ts ?? new Date().toISOString();
  const week = currentWeek(new Date(ts));
  const file = path.join(usageDir, `${week}.jsonl`);
  await appendLine(
    file,
    JSON.stringify({ flag: entry.flag, botId: entry.botId, event: entry.event, outcome: entry.outcome ?? null, latencyMs: entry.latencyMs ?? null, value: entry.value ?? null, ts }),
  );
}
