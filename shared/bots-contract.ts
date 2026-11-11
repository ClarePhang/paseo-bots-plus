/** bots-contract/v1 双向文件契约 schema（02-design §3.5；目录 $PASEO_HOME/plugin-data/bots-contract/）。 */
import { z } from "zod";

export const CONTRACT_VERSION = "bots-contract/v1";

/** observatory → bots+（只读快照；读方容错，写方原子写）。 */
export const observatoryExportV1 = z
  .object({
    version: z.literal(CONTRACT_VERSION),
    generatedAt: z.string(),
    stopReasons: z
      .array(
        z.object({
          agentId: z.string(),
          kind: z.string(),
          reason: z.string(),
          ts: z.string(),
        }),
      )
      .default([]),
    attention: z
      .array(
        z.object({
          agentId: z.string(),
          kind: z.string(),
          reason: z.string(),
          ts: z.string(),
        }),
      )
      .default([]),
  })
  .strict();
export type ObservatoryExportV1 = z.output<typeof observatoryExportV1>;

/** bots+ → paseo-im（bot 主聊天 target 注册表；sensitiveCheck 由 F23 开关+默认规则集驱动）。 */
export const paseoImTargetsV1 = z
  .object({
    version: z.literal(CONTRACT_VERSION),
    targets: z
      .array(
        z
          .object({
            id: z.string(),
            agentId: z.string(),
            sensitiveCheck: z.boolean(),
            patterns: z.array(z.string()).default([]),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();
export type PaseoImTargetsV1 = z.output<typeof paseoImTargetsV1>;

/** F23 默认敏感模式集（密钥形态/内网地址；F23 关闭时不下发）。 */
export const DEFAULT_SENSITIVE_PATTERNS: string[] = [
  "sk-[A-Za-z0-9]{20,}",
  "ghp_[A-Za-z0-9]{36}",
  "AKIA[A-Z0-9]{16}",
  "-----BEGIN [A-Z ]*PRIVATE KEY-----",
  "\\b(?:192\\.168|10\\.\\d{1,3}|172\\.(?:1[6-9]|2\\d|3[01]))\\.\\d{1,3}\\.\\d{1,3}\\b",
];
