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
