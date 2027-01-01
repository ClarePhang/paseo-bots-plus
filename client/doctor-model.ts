/** Doctor 体检页的纯状态分类与汇总（零 React/RN 依赖，可直接单测）。 */
import { BRIDGE_OFF_SENTINEL } from "../shared/contracts.ts";
import { daemonExposureWarning } from "../shared/daemon-exposure.ts";

export { BRIDGE_OFF_SENTINEL };

export interface DoctorFlagLike {
  id: string;
  effective: boolean;
  requiresUnmet: readonly string[];
}

export function flagStatusKind(f: DoctorFlagLike): "on" | "off" | "unmet" {
  if (f.effective) return "on";
  if (f.requiresUnmet.length > 0) return "unmet"; // 开了但依赖未满足
  return "off"; // 未开启（含出厂默认关），不是故障
}

export function circuitTone(state: string): "ok" | "active" | "warn" {
  if (state === "done" || state === "closed" || state === "ok" || state === "skipped") return "ok";
  if (state === "queued" || state === "running") return "active";
  return "warn"; // failed / interrupted / disabled（熔断停用）等
}

export function bridgeStatusKind(value: string, offSentinel: string = BRIDGE_OFF_SENTINEL): "ok" | "off" | "warn" {
  if (value === offSentinel) return "off";
  if (value.includes("stale") || value.includes("missing")) return "warn";
  if (value.startsWith("ready")) return "ok";
  return "warn"; // 例如 audit 哈希链损坏行
}

export function summarizeDoctor(input: {
  flags: readonly DoctorFlagLike[];
  circuitStates: Record<string, string>;
  bridgeHealth: Record<string, string>;
  bridgeOffSentinel?: string;
  environment?: { listen?: string | null; passwordConfigured?: boolean | null };
}) {
  const offSentinel = input.bridgeOffSentinel ?? BRIDGE_OFF_SENTINEL;
  const daemonExposureWarn = daemonExposureWarning(input.environment?.listen ?? null, input.environment?.passwordConfigured ?? null);
  const effectiveCount = input.flags.filter((f) => f.effective).length;
  const totalFlags = input.flags.length;
  const flagUnmetCount = input.flags.filter((f) => flagStatusKind(f) === "unmet").length;
  const circuitEntries = Object.entries(input.circuitStates);
  const circuitWarnCount = circuitEntries.filter(([, s]) => circuitTone(s) === "warn").length;
  const circuitActiveCount = circuitEntries.filter(([, s]) => circuitTone(s) === "active").length;
  const bridgeEntries = Object.entries(input.bridgeHealth);
  const bridgeWarnCount = bridgeEntries.filter(([, v]) => bridgeStatusKind(v, offSentinel) === "warn").length;
  const bridgeOffCount = bridgeEntries.filter(([, v]) => bridgeStatusKind(v, offSentinel) === "off").length;
  const auditBroken = typeof input.bridgeHealth.audit === "string" && input.bridgeHealth.audit.length > 0;
  return {
    effectiveCount,
    totalFlags,
    flagUnmetCount,
    circuitWarnCount,
    circuitActiveCount,
    bridgeWarnCount,
    bridgeOffCount,
    auditBroken,
    daemonExposureWarn,
    hasIssues: circuitWarnCount > 0 || bridgeWarnCount > 0 || auditBroken || flagUnmetCount > 0 || daemonExposureWarn,
  };
}

/** 展示层本地化：服务端 bridgeHealth/audit 诊断明细在英文界面下转英文；status 分类仍以原值判定（先判后译）。 */
export function localizeDoctorDetail(value: string, isEnglish: boolean): string {
  if (!isEnglish) return value;
  const audit = /哈希链第\s*(\d+)\s*行损坏/.exec(value);
  if (audit) return `Audit hash chain is broken at line ${audit[1]}`;
  if (value === BRIDGE_OFF_SENTINEL) return "Not enabled";
  const stale = /stale（(\d+)h 未更新/.exec(value);
  if (stale) return `Contract file stale (${stale[1]}h since last update; peer may not be consuming or writing)`;
  if (value.includes("missing（")) return "Contract file missing (peer plugin bridge has not run)";
  return value;
}

/** 详情页 problems 的熔断项：doctor circuitStates 键为 `${botId}/${routineId}`，值为调度 run 状态。 */
export function botCircuitIssues(
  circuitStates: Record<string, string> | undefined | null,
  botId: string,
): Array<{ routineId: string; state: string }> {
  if (!circuitStates || !botId) return [];
  const prefix = `${botId}/`;
  const out: Array<{ routineId: string; state: string }> = [];
  for (const [key, state] of Object.entries(circuitStates)) {
    if (!key.startsWith(prefix) || key.length === prefix.length) continue;
    if (state === "circuit-open" || circuitTone(state) === "warn") {
      out.push({ routineId: key.slice(prefix.length), state });
    }
  }
  return out;
}

/** 审计行精确归属 bot：audit 行是 JSON（payload.botId 或顶层 botId），不做子串 includes 防 bot-1 串 bot-10。 */
export function auditLineMatchesBot(line: string, botId: string): boolean {
  if (!botId) return false;
  let row: unknown;
  try {
    row = JSON.parse(line);
  } catch {
    return false;
  }
  if (!row || typeof row !== "object") return false;
  const payload: unknown = "payload" in row ? row.payload : undefined;
  if (payload && typeof payload === "object" && "botId" in payload && typeof payload.botId === "string") {
    return payload.botId === botId;
  }
  return "botId" in row && typeof row.botId === "string" && row.botId === botId;
}
