import path from "node:path";
import { type FlagDef, FLAGS } from "../shared/flags.ts";
import { computeFlags } from "./flag-engine.ts";
import { tailLines, verifyChain } from "./audit.ts";

export interface DoctorReport {
  flags: Array<{ id: string; effective: boolean; source: string; requiresUnmet: string[] }>;
  auditTail: string[];
  circuitStates: Record<string, string>;
  bridgeHealth: Record<string, string>;
  /** 契约兼容字段：D1-A 退役占位 flag 后恒为空数组（历史客户端仍可解析）。 */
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
  // M12②：doctor.run 挂载自动跑只校验最近 7 个日文件（日链彼此独立 prev=""）且内部让出事件循环；
  // 全历史链校验保留在 scripts/self-check.ts LR-2 的 verifyChain(auditDir) 无界调用。
  const [auditTail, chainResult] = await Promise.all([
    tailLines(input.auditDir, 5),
    verifyChain(input.auditDir, { maxDays: 7 }),
  ]);
  const auditIssue = chainResult === null
    ? undefined
    : typeof chainResult === "number"
      ? `哈希链第 ${chainResult} 行损坏`
      : `审计链校验失败（${chainResult}）`;
  return {
    flags,
    auditTail,
    circuitStates: input.circuitStates ?? {},
    bridgeHealth: {
      ...(auditIssue ? { audit: auditIssue } : {}),
      ...input.bridgeHealth,
    },
    unimplementedFlags: [],
    environment: input.environment ?? { listen: null, passwordConfigured: null },
  };
}

export function doctorFlagsPath(flagsRoot: string) {
  return path.join(flagsRoot, "flags.json");
}
