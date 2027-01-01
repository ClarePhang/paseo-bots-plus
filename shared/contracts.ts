/** Plugin RPC 契约——P0 范围=标 ★ 的 6 族 11 法（02-design §3.6）。 */
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { avatarSchema, botSchema, playbookSchema, routineSchema, SAFE_ID, voiceSchema } from "./bot-schema.ts";
import { teamSchema } from "./teams-schema.ts";

/** Doctor bridgeHealth 未启用哨兵值（服务端协议值，客户端按此比对、不随界面语言翻译）。 */
export const BRIDGE_OFF_SENTINEL = "未启用";

const empty = z.object({}).strict();
const idInput = z.object({ id: z.string() }).strict();

/** ── bots.list/get ── */
export const botsListRpc = defineRpc({
  name: "bots.list",
  input: empty,
  output: z.object({
    bots: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        title: z.string(),
        archived: z.boolean(),
        // U 批：列表卡片头像渲染器（client/avatar.tsx）所需——registry bot 本有 avatar，此处投影。
        avatar: avatarSchema,
        effectiveFlags: z.record(z.string(), z.boolean()),
        unmetRequires: z.record(z.string(), z.array(z.string())),
        source: z.string(),
        // F24：所属未归档 team id（无 team=null）——UI 团队标识与 office team room 分组。
        team: z.string().nullable().default(null),
      }),
    ),
  }),
});

export const botsGetRpc = defineRpc({
  name: "bots.get",
  input: idInput,
  output: z.object({ bot: botSchema, effectiveFlags: z.record(z.string(), z.boolean()) }),
});

/** ── bots.create/update/archive ── */
export const botsCreateRpc = defineRpc({
  name: "bots.create",
  input: z.object({ bot: botSchema.omit({ createdAt: true, updatedAt: true }) }),
  output: z.object({ bot: botSchema }),
});

/** bots.update patch：剥离字段级 default（Zod .partial() 仍填充 default——C1 窄 patch 清配置根因）；
 * 字段全部可选 + .strict()，服务端仅对显式出现的键做覆盖。 */
const botPatchInput = z
  .object({
    schemaVersion: z.number().int().optional(),
    revision: z.number().int().min(0).optional(),
    id: z.string(),
    name: z.string().optional(),
    title: z.string().optional(),
    description: z.string().optional(),
    avatar: avatarSchema.optional(),
    hostId: z.string().nullable().optional(),
    provider: z.string().optional(),
    model: z.string().nullable().optional(),
    workspaceId: z.string().nullable().optional(),
    primaryChatId: z.string().nullable().optional(),
    routineChatId: z.string().nullable().optional(),
    modeId: z.string().nullable().optional(),
    thinkingOptionId: z.string().nullable().optional(),
    soul: z.string().max(65536).optional(),
    providerOptions: z.record(z.string(), z.unknown()).optional(),
    mcpServerIds: z.array(z.string()).optional(),
    alwaysAllow: z.array(z.string()).optional(),
    skillIds: z.array(z.string()).optional(),
    apps: z.array(z.string()).optional(),
    appRules: z.record(z.string(), z.object({ tools: z.union([z.literal("all"), z.literal("read"), z.array(z.string())]), account: z.string().nullable() }).strict()).optional(),
    voice: voiceSchema.optional(),
    contactBots: z.enum(["ask", "allow", "off"]).optional(),
    dreamModel: z.string().nullable().optional(),
    routines: z.array(routineSchema).optional(),
    playbooks: z.array(playbookSchema).optional(),
    cwd: z.string().nullable().optional(),
    pinned: z.boolean().optional(),
    archived: z.boolean().optional(),
    createdAt: z.string().optional(),
    updatedAt: z.string().optional(),
    flags: z.record(z.string(), z.boolean()).optional(),
    channels: z.record(z.string(), z.record(z.string(), z.string())).optional(),
  })
  .strict();

export const botsUpdateRpc = defineRpc({
  name: "bots.update",
  input: z.object({ bot: botPatchInput, expectedRevision: z.number().int() }).strict(),
  output: z.object({ bot: botSchema }),
});

/** 归档/恢复归档（archived 默认 true 向后兼容；恢复走独立归档状态写路径，支持回滚已归档态）。 */
export const botsArchiveRpc = defineRpc({
  name: "bots.archive",
  input: z.object({ id: z.string(), archived: z.boolean().default(true) }).strict(),
  output: z.object({ ok: z.boolean() }),
});

/** walking skeleton 专用（v1.4）：建主聊天（幂等）→ 发 prompt。 */
export const botsSendRpc = defineRpc({
  name: "bots.send",
  // text 可选：传 text = 初始化并发送首条消息；不传 text = 仅幂等初始化专属工作区与主/例行聊天（供 UI「初始化并打开主聊天」按钮）
  input: z.object({ botId: z.string(), text: z.string().min(1).optional() }),
  output: z.object({ workspaceId: z.string(), primaryChatId: z.string() }),
});

/** ── teams.*（F24：团队 CRUD 与 roster；02 §3.1 teams.json）── */
const teamInput = z.object({
  id: z.string().regex(SAFE_ID),
  name: z.string().min(1).max(80),
  logo: z.string().max(64).nullable().default(null),
  leadId: z.string().regex(SAFE_ID),
  memberIds: z.array(z.string().regex(SAFE_ID)).min(1).max(20),
  instructions: z.string().max(8192).nullable().default(null),
});

export const teamsCreateRpc = defineRpc({
  name: "teams.create",
  input: z.object({ team: teamInput }),
  output: z.object({ team: teamSchema }),
});

export const teamsListRpc = defineRpc({
  name: "teams.list",
  input: empty,
  output: z.object({ teams: z.array(teamSchema) }),
});

export const teamsGetRpc = defineRpc({
  name: "teams.get",
  input: idInput,
  output: z.object({ team: teamSchema }),
});

/** teams.update 的 patch 面：**无 default**（T1——default(null) 经 .partial() 仍会填充，
 * 部分更新把 logo/instructions 冲成 null 丢数据）；字段全部可选。 */
const teamPatchInput = z.object({
  id: z.string().regex(SAFE_ID),
  name: z.string().min(1).max(80).optional(),
  logo: z.string().max(64).nullable().optional(),
  leadId: z.string().regex(SAFE_ID).optional(),
  memberIds: z.array(z.string().regex(SAFE_ID)).min(1).max(20).optional(),
  instructions: z.string().max(8192).nullable().optional(),
});

export const teamsUpdateRpc = defineRpc({
  name: "teams.update",
  input: z.object({ team: teamPatchInput, expectedRevision: z.number().int() }),
  output: z.object({ team: teamSchema }),
});

export const teamsArchiveRpc = defineRpc({
  name: "teams.archive",
  input: z.object({ id: z.string(), archived: z.boolean().default(true) }).strict(),
  output: z.object({ ok: z.boolean() }),
});

/** ── routines.status / runs.tail（P3b 前置：稿二方案 A 数据源+方案 C 公告板数据源；02 §3.6 登记）── */
/** run 状态单一来源（scheduler RunState 与本 schema 共用——parity 锚即同一常量）。 */
export const RUN_STATE_VALUES = ["queued", "running", "done", "failed", "skipped", "interrupted", "circuit-open", "disabled"] as const;

const routineStatusSchema = z.object({
  botId: z.string(),
  routineId: z.string(),
  state: z.enum(RUN_STATE_VALUES),
  startedAt: z.string().nullable(),
  endedAt: z.string().nullable(),
  stopReason: z.string().nullable(),
  bridgeStopReason: z.string().nullable(),
  consecutiveFailures: z.number().int(),
  lastFailureSig: z.string().nullable(),
  writeOccurred: z.boolean(),
  /** 该次运行产出摘要或失败原因（脱敏截断，旧记录默认 null）。 */
  summary: z.string().nullable().default(null),
  /** 该例行所属聊天 agent id（用于 UI「查看对话」跳转，默认 null 兼容旧调用）。 */
  agentId: z.string().nullable().default(null),
});

export const routinesStatusRpc = defineRpc({
  name: "routines.status",
  input: z.object({ botId: z.string().nullable().default(null) }),
  output: z.object({ routines: z.array(routineStatusSchema) }),
});

/** F19 显式重试：仅 interrupted 可重放（人工入口；写后失败/租约过期/崩溃统一语义）。 */
export const routinesRetryRpc = defineRpc({
  name: "routines.retry",
  input: z.object({ botId: z.string().regex(SAFE_ID), routineId: z.string().regex(SAFE_ID) }).strict(),
  output: z.object({ ok: z.boolean(), reason: z.string().nullable() }),
});

export const routinesTriggerRpc = defineRpc({
  name: "routines.trigger",
  input: z.object({ botId: z.string().regex(SAFE_ID), routineId: z.string().regex(SAFE_ID) }).strict(),
  output: z.object({ ok: z.boolean(), triggered: z.boolean(), reason: z.string().nullable() }),
});

export const runsTailRpc = defineRpc({
  name: "runs.tail",
  input: z.object({ botId: z.string(), routineId: z.string(), limit: z.number().int().min(1).max(100).default(20) }),
  output: z.object({ runs: z.array(routineStatusSchema.extend({ runId: z.string() })) }),
});

/** ── flags.list/set ── */
export const flagsListRpc = defineRpc({
  name: "flags.list",
  input: z.object({ botId: z.string().nullable().default(null) }),
  output: z.object({
    flags: z.array(
      z.object({ id: z.string(), requested: z.boolean().default(false), effective: z.boolean(), source: z.string(), requiresUnmet: z.array(z.string()) }),
    ),
  }),
});

export const flagsSetRpc = defineRpc({
  name: "flags.set",
  input: z.object({
    scope: z.enum(["host", "bot"]),
    botId: z.string().nullable(),
    id: z.string(),
    value: z.boolean().nullable(),
  }),
  output: z.object({ ok: z.boolean() }),
});

/** ── doctor.run ── */
export const doctorRunRpc = defineRpc({
  name: "doctor.run",
  input: empty,
  output: z.object({
    flags: z.array(z.object({ id: z.string(), effective: z.boolean(), source: z.string(), requiresUnmet: z.array(z.string()) })),
    auditTail: z.array(z.string()),
    circuitStates: z.record(z.string(), z.string()),
    bridgeHealth: z.record(z.string(), z.string()),
    unimplementedFlags: z.array(z.string()),
    /** Doctor 环境检查：daemon 监听地址与是否配置访问密码（不含密码内容）。 */
    environment: z
      .object({
        listen: z.string().nullable(),
        passwordConfigured: z.boolean().nullable(),
      })
      .default({ listen: null, passwordConfigured: null }),
  }),
});

/** ── compat.importUpstream / exportUpstream ── */
export const compatImportUpstreamRpc = defineRpc({
  name: "compat.import-upstream",
  input: z.object({ json: z.string() }),
  output: z.object({ botId: z.string() }),
});

export const compatExportUpstreamRpc = defineRpc({
  name: "compat.export-upstream",
  input: idInput,
  output: z.object({ json: z.string() }),
});

/** ── audit.tail ── */
export const auditTailRpc = defineRpc({
  name: "audit.tail",
  input: z.object({ n: z.number().int().min(1).max(200).default(20) }),
  output: z.object({ lines: z.array(z.string()) }),
});

/** ── usage.weekly（P4·F15 周评审：宿主级只读聚合；判定理由走稳定 code，文案由 client i18n 渲染）── */
const verdictCodeSchema = z.enum([
  "failures",
  "insufficient-samples",
  "insufficient-window",
  "promote-retention",
  "keep-retention",
  "demote-retention",
]);

export const usageWeeklyRpc = defineRpc({
  name: "usage.weekly",
  input: z.object({ week: z.string().regex(/^\d{4}-W\d{2}$/).optional() }).strict(),
  output: z.object({
    week: z.string(),
    stats: z.array(
      z.object({
        flag: z.string(),
        enabledSamples: z.number().int().min(0),
        retained7d: z.number().min(0).max(1).nullable(),
        triggered: z.number().int().min(0),
        failures: z.number().int().min(0),
        avgLatencyMs: z.number().nullable(),
      }).strict(),
    ),
    verdicts: z.array(
      z.object({
        flag: z.string(),
        verdict: z.enum(["promote", "keep", "demote", "retire", "insufficient"]),
        code: verdictCodeSchema,
      }).strict(),
    ),
  }).strict(),
});

/** ── approvals.pending/decide（C⑦：F08 审批表面；SDK PaseoApi 层无 timeline append 面，RPC 即表面）── */
export const approvalsPendingRpc = defineRpc({
  name: "approvals.pending",
  // includeFailedApplies 默认 false 向后兼容：true 时同时返回「已批准但写回失败待重试」的卡（服务端持久化状态驱动）
  input: z.object({ includeFailedApplies: z.boolean().default(false) }).strict(),
  output: z.object({
    cards: z.array(
      z.object({
        botId: z.string(),
        cardId: z.string(),
        kind: z.string(),
        title: z.string(),
        body: z.string(),
        createdAt: z.string(),
        status: z.string().default("pending"),
        applyError: z.string().nullable().default(null),
      }).strict(),
    ),
  }),
});

export const approvalsDecideRpc = defineRpc({
  name: "approvals.decide",
  input: z.object({ cardId: z.string().regex(/^card-[a-z0-9]+$/), approve: z.boolean(), note: z.string().max(500).optional() }).strict(),
  // 服务端原子执行：approve 且 kind=memory-write 时同步执行写回；status 保持兼容枚举，applyState 标真实执行结果
  output: z.object({
    applied: z.boolean(),
    status: z.enum(["applied", "rejected", "already-decided", "not-found"]),
    applyState: z.enum(["applied", "failed", "none"]).default("none"),
    applyReason: z.string().nullable().default(null),
  }).strict(),
});

/** approvals.propose（第 24 RPC；P2b 验证/管理面发卡——proposal 由 scheduler/memory 等 Port 内部调用，
 *  此 RPC 为外部管理面（验证卡/运维发卡）；卡片落盘+审计在 propose 内部（audit 先于动作）。 */
export const approvalsProposeRpc = defineRpc({
  name: "approvals.propose",
  input: z.object({
    botId: z.string(),
    kind: z.enum(["routine-disabled", "fix-script", "flag-promotion", "memory-write", "custom"]),
    title: z.string().min(1).max(200),
    body: z.string().max(8000),
  }).strict(),
  output: z.object({ cardId: z.string(), createdAt: z.string() }).strict(),
});

/** ── dream.run / dream.apply（E·复核：契约下沉 shared，使 client 可绑定；server/dream.ts 只留实现）── */
export const dreamRunResultSchema = z.object({
  ok: z.boolean(),
  reason: z.enum(["proposed", "no-changes", "dream-failed"]),
  cardId: z.string().nullable(),
  shasumBefore: z.string(),
  diff: z.string(),
  /** 批准后 dream.apply 的写回内容；null=无索引变更（仅归档建议）或 dream-failed。 */
  nextIndexLines: z.array(z.string()).nullable(),
  pruneSuggestions: z.array(z.string()),
  topicsRead: z.number().int(),
  gatherCapped: z.boolean(),
  latencyMs: z.number(),
});
export type DreamRunResult = z.output<typeof dreamRunResultSchema>;

export const dreamApplyResultSchema = z.object({
  applied: z.boolean(),
  reason: z.enum(["applied", "archived-only", "not-approved", "card-missing", "conflict", "dream-failed"]),
  archived: z.array(z.string()),
});
export type DreamApplyResult = z.output<typeof dreamApplyResultSchema>;

export const dreamRunRpc = defineRpc({
  name: "dream.run",
  // botId 即路径段消毒（advisor 11-11 低危·防御纵深）：P3-2 与 SAFE_ID 单源对齐
  // （旧口径 [A-Za-z0-9_-]{1,64} 是 SAFE_ID 的子集；生产 9 id 双口径均过，取实现成本低者=直引）。
  input: z.object({ botId: z.string().regex(SAFE_ID) }).strict(),
  output: dreamRunResultSchema,
});

export const dreamApplyRpc = defineRpc({
  name: "dream.apply",
  // C⑦：apply 只带 cardId——写回内容从服务端卡片 data 绑定读取，不信任客户端回传（advisor 复核 ⑧）。
  input: z.object({ botId: z.string().regex(SAFE_ID), cardId: z.string().regex(/^card-[a-z0-9]+$/) }).strict(),
  output: dreamApplyResultSchema,
});

/** ── memory.*（F04 记忆面：list/read/write/undo；写路径 journal 先于写）── */
const memoryNameSchema = z.string().regex(/^(MEMORY\.md|topics\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.md)$/);
export const memoryListRpc = defineRpc({
  name: "memory.list",
  input: z.object({ botId: z.string().regex(SAFE_ID) }).strict(),
  output: z.object({
    files: z.array(z.object({ name: z.string(), bytes: z.number().int(), lines: z.number().int() })),
    journal: z.array(z.object({ id: z.string(), ts: z.string(), name: z.string(), summary: z.string(), source: z.string().optional() })).optional(),
  }),
});
export const memoryReadRpc = defineRpc({
  name: "memory.read",
  input: z.object({ botId: z.string().regex(SAFE_ID), name: memoryNameSchema }).strict(),
  output: z.object({ text: z.string(), revision: z.string().optional() }),
});
export const memoryWriteRpc = defineRpc({
  name: "memory.write",
  input: z.object({ botId: z.string().regex(SAFE_ID), name: memoryNameSchema, text: z.string().max(64 * 1024), expectedSha256: z.string().optional() }).strict(),
  output: z.object({ ok: z.boolean() }),
});
const memoryLogDaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const memoryLogsListRpc = defineRpc({
  name: "memory.logs.list",
  input: z.object({ botId: z.string().regex(SAFE_ID) }).strict(),
  output: z.object({ days: z.array(z.string()) }),
});
export const memoryLogsReadRpc = defineRpc({
  name: "memory.logs.read",
  input: z.object({ botId: z.string().regex(SAFE_ID), day: memoryLogDaySchema }).strict(),
  output: z.object({ text: z.string() }),
});
export const memoryLogsDeleteRpc = defineRpc({
  name: "memory.logs.delete",
  input: z.object({ botId: z.string().regex(SAFE_ID), day: memoryLogDaySchema }).strict(),
  output: z.object({ ok: z.boolean() }),
});

export const memoryUndoRpc = defineRpc({
  name: "memory.undo",
  input: z.object({ botId: z.string().regex(SAFE_ID), n: z.number().int().min(1).max(20).default(1), entryId: z.string().optional() }).strict(),
  output: z.object({ ok: z.boolean(), reason: z.string().optional() }),
});

/** ── nightmare.run（F34 失败复盘；手动触发，requires F04+F17）── */
export const nightmareResultSchema = z.object({
  ok: z.boolean(),
  reason: z.enum(["no-failures", "bad-output", "model-error"]).nullable(),
  pitfallId: z.string().nullable(),
  lines: z.number().int(),
  failures: z.number().int(),
  latencyMs: z.number(),
});
export type NightmareResultWire = z.output<typeof nightmareResultSchema>;

export const nightmareRunRpc = defineRpc({
  name: "nightmare.run",
  input: z.object({ botId: z.string().regex(SAFE_ID) }).strict(),
  output: nightmareResultSchema,
});

/** ── teams.import（F31 团队包单文件导入；requires F12）── */
export const teamsImportPackRpc = defineRpc({
  name: "teams.import",
  input: z.object({ json: z.string().min(2).max(256 * 1024) }).strict(),
  output: z.object({ teamId: z.string(), botIds: z.array(z.string()) }),
});

/** ── library.skills.*（F12/F14 技能库；接线批 2026-12-09）── */
const skillOriginSchema = z.enum(["manual", "import", "learn"]);
const skillIdSchema = z.string().max(64).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
export const skillEntrySchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  sha256: z.string(),
  descriptionSha: z.string(),
  reviewedSha: z.string().nullable(),
  reviewedDescriptionSha: z.string().nullable(),
  enabled: z.boolean(),
  origin: skillOriginSchema,
  scanHits: z.array(z.string()),
  bodyPath: z.string(),
  resources: z.array(z.object({ path: z.string(), sha256: z.string() })).default([]),
  reviewedResourcesSha: z.string().nullable().default(null),
});
export type SkillEntryWire = z.output<typeof skillEntrySchema>;

export const librarySkillsListRpc = defineRpc({
  name: "library.skills.list",
  input: empty,
  output: z.object({ skills: z.array(skillEntrySchema.extend({ body: z.string(), reviewCurrent: z.boolean() })) }),
});

export const librarySkillsAddRpc = defineRpc({
  name: "library.skills.add",
  input: z
    .object({
      id: skillIdSchema,
      title: z.string().min(1),
      description: z.string().max(1024).default(""),
      body: z.string().min(1),
      origin: skillOriginSchema.default("manual"),
    })
    .strict(),
  output: z.object({ skill: skillEntrySchema }),
});

export const librarySkillsImportRpc = defineRpc({
  name: "library.skills.import",
  input: z
    .object({
      source: z.string().min(1).max(2048),
      selected: z.array(skillIdSchema).max(30).optional(),
    })
    .strict(),
  output: z.object({
    imported: z.array(skillEntrySchema),
    skipped: z.array(z.object({ id: z.string(), reason: z.string() })),
    revision: z.string().nullable(),
  }),
});

export const librarySkillsReviewRpc = defineRpc({
  name: "library.skills.review",
  input: z.object({ id: skillIdSchema }).strict(),
  output: z.object({ reviewedSha: z.string(), reviewedDescriptionSha: z.string() }),
});

export const librarySkillsEnableRpc = defineRpc({
  name: "library.skills.enable",
  input: z.object({ id: skillIdSchema, enabled: z.boolean() }).strict(),
  output: z.object({ skill: skillEntrySchema }),
});

/** F14 /learn：learn 产出 origin=learn、默认 pending（评审门照走）。 */
export const librarySkillsLearnRpc = defineRpc({
  name: "library.skills.learn",
  input: z
    .object({
      botId: z.string().regex(SAFE_ID),
      title: z.string().min(1),
      description: z.string().max(1024).optional(),
      body: z.string().min(1),
    })
    .strict(),
  output: z.object({ skill: skillEntrySchema }),
});

/** ── library.mcp.*（F13 MCP 库）── */
const mcpToolSchema = z.object({ name: z.string().min(1), descriptionSha: z.string().regex(/^[a-f0-9]{64}$/) });
export const mcpEntrySchema = z.object({
  id: z.string(),
  title: z.string(),
  transport: z.enum(["stdio", "http"]),
  command: z.string().nullable(),
  url: z.string().nullable(),
  envKeys: z.array(z.string()),
  headerKeys: z.array(z.string()).default([]),
  egress: z.array(z.string()),
  pin: z.string(),
  tools: z.array(mcpToolSchema),
  reviewedFingerprint: z.string().nullable(),
  enabled: z.boolean(),
});
export type McpEntryWire = z.output<typeof mcpEntrySchema>;

export const libraryMcpListRpc = defineRpc({
  name: "library.mcp.list",
  input: empty,
  output: z.object({
    servers: z.array(
      mcpEntrySchema.extend({
        reviewCurrent: z.boolean(),
        /** 已配置秘密的键名列表（绝不回传密钥值明文）。 */
        secretConfigured: z.object({ env: z.array(z.string()), headers: z.array(z.string()) }),
      }),
    ),
  }),
});

export const libraryMcpAddRpc = defineRpc({
  name: "library.mcp.add",
  input: z
    .object({
      id: z.string().regex(SAFE_ID),
      title: z.string().min(1),
      transport: z.enum(["stdio", "http"]),
      command: z.string().optional(),
      url: z.string().optional(),
      envKeys: z.array(z.string()).default([]),
      headerKeys: z.array(z.string()).default([]),
      egress: z.array(z.string()).default([]),
      pin: z.string().min(1),
      tools: z.array(mcpToolSchema).default([]),
    })
    .strict(),
  output: z.object({ server: mcpEntrySchema }),
});

export const libraryMcpReviewRpc = defineRpc({
  name: "library.mcp.review",
  input: z.object({ id: z.string().regex(SAFE_ID) }).strict(),
  output: z.object({ reviewedFingerprint: z.string() }),
});

export const libraryMcpEnableRpc = defineRpc({
  name: "library.mcp.enable",
  input: z.object({ id: z.string().regex(SAFE_ID), enabled: z.boolean() }).strict(),
  output: z.object({ server: mcpEntrySchema }),
});

export const libraryMcpSecretSetRpc = defineRpc({
  name: "library.mcp.secret.set",
  input: z
    .object({
      id: z.string().regex(SAFE_ID),
      env: z.record(z.string(), z.string()).optional(),
      headers: z.record(z.string(), z.string()).optional(),
    })
    .strict(),
  output: z.object({
    ok: z.literal(true),
    configured: z.object({ env: z.array(z.string()), headers: z.array(z.string()) }),
  }),
});

export const libraryMcpProbeRpc = defineRpc({
  name: "library.mcp.probe",
  input: z.object({ id: z.string().regex(SAFE_ID) }).strict(),
  output: z.object({ server: mcpEntrySchema, toolCount: z.number().int().nonnegative() }),
});

/** F21 webhook secret 轮换（L4）：已认证插件客户端一次性取回新 secret；审计只记 hookId/botId/routineId 不记 secret。 */
export const webhookRotateSecretRpc = defineRpc({
  name: "webhook.rotate-secret",
  input: z.object({ botId: z.string().regex(SAFE_ID), routineId: z.string().regex(SAFE_ID) }).strict(),
  output: z.object({ hookId: z.string(), secret: z.string(), rotatedAt: z.string() }).strict(),
});
