import path from "node:path";
import { type FlagDef, FLAGS, UNIMPLEMENTED_FLAGS } from "../shared/flags.ts";
import { computeFlags } from "./flag-engine.ts";
import { tailLines, verifyChain } from "./audit.ts";

export interface DoctorReport {
  flags: Array<{ id: string; effective: boolean; source: string; requiresUnmet: string[] }>;
  auditTail: string[];
  circuitStates: Record<string, string>;
  bridgeHealth: Record<string, string>;
  /** M3（2026-11-30 全量审查）：矩阵在册但无运行时实现的 flag——doctor 标注，避免"开了没效果"误导。 */
  unimplementedFlags: string[];
  /** 环境检查：daemon 监听地址与访问密码配置状态（不提供密码内容）。 */
  environment: { listen: string | null; passwordConfigured: boolean | null };
}

export async function collectDoctor(input: {
  auditDir: string;
  botFlags: Record<string, boolean>;
  hostFlags: Record<string, boolean>;
  defs?: FlagDef[];
  circuitStates?: Record<string, string>;
  bridgeHealth?: Record<string, string>;
  environment?: { listen: string | null; passwordConfigured: boolean | null };
}): Promise<DoctorReport> {
  const defs = input.defs ?? FLAGS;
  const flags = computeFlags(input.botFlags, input.hostFlags, defs);
  const auditTail = await tailLines(input.auditDir, 5);
  const chainBrokenAt = await verifyChain(input.auditDir);
  return {
    flags,
    auditTail,
    circuitStates: input.circuitStates ?? {},
    bridgeHealth: {
      ...(chainBrokenAt === null ? {} : { audit: `哈希链第 ${chainBrokenAt} 行损坏` }),
      ...input.bridgeHealth,
    },
    unimplementedFlags: UNIMPLEMENTED_FLAGS.filter((id) => defs.some((d) => d.id === id)),
    environment: input.environment ?? { listen: null, passwordConfigured: null },
  };
}

export function doctorFlagsPath(flagsRoot: string) {
  return path.join(flagsRoot, "flags.json");
}
