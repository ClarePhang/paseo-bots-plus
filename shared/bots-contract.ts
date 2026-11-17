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

// ── bots-plus-outbox/v1（P2b 第一步：bots+ → paseo-im 单向通知；decisions 回写=第二步另行设计）──

export const OUTBOX_CONTRACT_VERSION = "bots-plus-outbox/v1";
/** 有界保留：条数与时长双上限（design §3.5；超出按 seq 最旧先出）。 */
export const OUTBOX_MAX_ENTRIES = 200;
export const OUTBOX_MAX_AGE_MS = 7 * 24 * 3600_000;

/** 通知 allowlist（design §3.4 防线⑦）：仅元数据——禁 input 参数/消息正文/命令文本/工具输出；title 限长脱敏。 */
export const outboxEntryV1 = z
  .object({
    seq: z.number().int().min(1),
    kind: z.enum(["approval-notify", "routine-failure", "decision-receipt", "permission-notify"]),
    botId: z.string(),
    botName: z.string().max(80),
    /** 通用关联键：approval/decision-receipt=审批卡短码（card- 前缀）；permission-notify=daemon permission requestId
     *  （omp:permission:<ns>:<seq>，含冒号，P1-5）；routine-failure=null。 */
    ref: z.string().max(64).nullable(),
    /** 提案/失败/审批标题（≤120 截断；不含 body/input/命令文本）。 */
    title: z.string().max(120),
    /** P2c permission-notify 专用：挂起工具调用的 agent id。**nullish**（nullable+optional）——读方必须兼容
     *  旧文件无此键（P1-1 教训：nullable 必在键会拒读现网历史 outbox=生产回归根因）。 */
    agentId: z.string().max(64).nullish(),
    /** routine-failure 专用；其余=null。 */
    routineId: z.string().max(128).nullable(),
    failures: z.number().int().min(0).nullable(),
    /** 审批卡过期时刻（expiresAt，ISO；防线⑤ TTL）。 */
    expiresAt: z.string().nullable(),
    ts: z.string(),
  })
  .strict();

export const botsPlusOutboxV1 = z
  .object({
    version: z.literal(OUTBOX_CONTRACT_VERSION),
    seq: z.number().int().min(0),
    entries: z.array(outboxEntryV1).max(OUTBOX_MAX_ENTRIES),
  })
  .strict();

export type OutboxEntry = z.output<typeof outboxEntryV1>;
export type BotsPlusOutboxV1 = z.output<typeof botsPlusOutboxV1>;

// ── paseo-im-decisions/v1（P2b 第二步：paseo-im → bots+ 审批决策回写；bots+ 读方消费）──

export const DECISIONS_CONTRACT_VERSION = "paseo-im-decisions/v1";

export const decisionEntryV1 = z
  .object({
    decisionId: z.string().min(8).max(64),
    ref: z.string().min(4).max(64),
    behavior: z.enum(["allow", "deny"]),
    channel: z.string().max(32),
    channelUser: z.string().max(32),
    ts: z.string(),
  })
  .strict();

export const decisionsFileV1 = z
  .object({
    version: z.literal(DECISIONS_CONTRACT_VERSION),
    watermark: z.number().int().min(0),
    decisions: z.array(decisionEntryV1),
  })
  .strict();
