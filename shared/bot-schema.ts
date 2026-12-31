/** BotSchema v1（02-design §3.1；v1.4 存储边界：registry/<botId>.json，cwd 外）。 */
import { z } from "zod";
import { cronFrequency } from "./cron.ts";

export const avatarSchema = z
  .object({
    seed: z.string(),
    palette: z.number().int().nullable().default(null),
    shape: z.enum(["circle", "rounded", "square"]).default("rounded"),
    imageUrl: z.string().nullable().default(null),
  })
  .strict();

export const voiceSchema = z
  .object({ name: z.string().nullable(), readReplies: z.boolean() })
  .strict();

export const dailySchedule = z.object({ daily: z.object({ time: z.string(), weekdays: z.array(z.number().int()) }).strict() }).strict();
export const intervalSchedule = z.object({ interval: z.object({ minutes: z.number().int().min(15).max(1440) }).strict() }).strict();
export const onceSchedule = z.object({ once: z.object({ at: z.string() }).strict() }).strict();
export const cronSchedule = z.object({ cron: z.object({ expr: z.string() }).strict() }).strict();
export const webhookSchedule = z.object({ webhook: z.object({}).strict() }).strict();
/** 上游 routines[].schedule = 单键对象 union（无 discriminator 字段），原样兼容（D10）。 */
export const scheduleSchema = z.union([dailySchedule, intervalSchedule, onceSchedule, cronSchedule, webhookSchedule]);
export type RoutineSchedule = z.output<typeof scheduleSchema>;

export const circuitBreakerSchema = z.object({ maxConsecutiveFailures: z.number().int().min(1).default(10) }).strict();
export const leaseSchema = z.object({ interruptPolicy: z.literal("manualRetry") }).strict();

/** 安全 id 形态（advisor 11-18 同批补丁：botId/routineId 都会拼进存储路径段——id 即路径段的
 *  边界校验，同 UID 模型下非安全边界，只防穿越/误写。首字符字母数字，其余字母数字/点/连字符/下划线，≤128。
 *  单源：server/paths.ts re-export（registry 六入口）；teams-schema TEAM_ID_PATTERN、server/library、
 *  shared/contracts dream RPC 同源引用（P3-1 收敛）。 */
export const SAFE_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

export const routineSchema = z
  .object({
    // 同批补丁：routineId 直拼 runs/<botId>/<routineId>/state.json 路径——含 ../ 的 id 可在
    // dataRoot 外建目录写文件（compat 导入为不可信面）。复用 SAFE_ID 收口。
    id: z.string().regex(SAFE_ID, "routine id 需为安全路径段（字母数字开头，字母数字/点/连字符/下划线，≤128）"),
    name: z.string(),
    prompt: z.string(),
    enabled: z.boolean().default(true),
    schedule: scheduleSchema,
    resultsChatId: z.string().nullable().default(null),
    /** D3：成功完成时发送 Paseo 原生通知（opt-in，默认关；正文用脱敏后的最后回复摘要）。 */
    notifyOnSuccess: z.boolean().default(false),
    /** D2：例行投递模式——reuse=复用例行聊天（默认/兼容旧数据），fresh=每次运行新建独立会话并在终态归档。 */
    deliveryMode: z.enum(["reuse", "fresh"]).default("reuse"),
    circuitBreaker: circuitBreakerSchema.default({ maxConsecutiveFailures: 10 }),
    lease: leaseSchema.default({ interruptPolicy: "manualRetry" }),
  })
  .strict();

export const upstreamRoutineSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    prompt: z.string(),
    enabled: z.boolean().default(true),
    schedule: scheduleSchema,
    resultsChatId: z.string().nullable().default(null),
  })
  .strict();

export const playbookSchema = z
  .object({ id: z.string(), name: z.string(), triggers: z.array(z.string()), instructions: z.string() })
  .strict();

export const botSchema = z
  .object({
    // 结构版本 + 乐观锁（v1.3/v1.4）
    schemaVersion: z.number().int().default(1),
    revision: z.number().int().min(0).default(0),
    id: z.string(),
    name: z.string(),
    title: z.string().default(""),
    description: z.string().default(""),
    avatar: avatarSchema.default({ seed: "bots", palette: null, shape: "rounded", imageUrl: null }),
    hostId: z.string().nullable().default(null),
    provider: z.string(),
    model: z.string().nullable().default(null),
    workspaceId: z.string().nullable().default(null),
    primaryChatId: z.string().nullable().default(null),
    /** D 批③：专用例行聊天（routine turns 与用户聊天隔离，根治 turn 归属 per-agent 残余）。null=未迁移（回落主聊天）。 */
    routineChatId: z.string().nullable().default(null),
    modeId: z.string().nullable().default(null),
    thinkingOptionId: z.string().nullable().default(null),
    soul: z.string().max(65536).default(""), // 扫尾/U2：服务端上限 64KiB（advisor D 设计审查：24KB 是上游前端校验，服务端原无上限）；UI 预算警告 24KB 在 U3 编辑器
    providerOptions: z.record(z.string(), z.unknown()).default({}),
    mcpServerIds: z.array(z.string()).default([]),
    alwaysAllow: z.array(z.string()).default([]),
    skillIds: z.array(z.string()).default([]),
    apps: z.array(z.string()).default([]),
    appRules: z.record(z.string(), z.object({ tools: z.union([z.literal("all"), z.literal("read"), z.array(z.string())]), account: z.string().nullable() }).strict()).default({}),
    voice: voiceSchema.default({ name: null, readReplies: false }),
    contactBots: z.enum(["ask", "allow", "off"]).default("ask"),
    dreamModel: z.string().nullable().default(null),
    routines: z.array(routineSchema).default([]),
    playbooks: z.array(playbookSchema).default([]),
    cwd: z.string().nullable().default(null),
    pinned: z.boolean().default(false),
    archived: z.boolean().default(false),
    createdAt: z.string(),
    updatedAt: z.string(),
    flags: z.record(z.string(), z.boolean()).default({}),
    channels: z.record(z.string(), z.record(z.string(), z.string())).default({}),
  })
  .strict();

/** 铁律 2 守卫（B 批 L6 → 复核闭合）：写路径（registry/compat import）使用本变体；纯 botSchema 保留给 omit/投影场景。
 * - routines ≤20；routine id 唯一；
 * - cron：全年枚举（闰年 366 天）——0 次触发=拒绝（静默死 routine）；最小间隔 <15min=拒绝（advisor 实测绕过样例闭合）。 */
export const botSchemaWithIronLaws = botSchema.superRefine((bot, ctx) => {
  if (bot.routines.length > 20) {
    ctx.addIssue({ code: "custom", path: ["routines"], message: "routines 超过 20 个上限（铁律 2）" });
  }
  const seen = new Set<string>();
  bot.routines.forEach((rt, i) => {
    if (seen.has(rt.id)) {
      ctx.addIssue({ code: "custom", path: ["routines", i, "id"], message: `routine id 重复：${rt.id}` });
    }
    seen.add(rt.id);
    const schedule = rt.schedule as { cron?: { expr?: string }; daily?: { time?: string; weekdays?: number[] }; once?: { at?: string } };
    if (schedule && typeof schedule.cron?.expr === "string") {
      const { minGapMinutes, matchesInYear } = cronFrequency(schedule.cron.expr);
      if (matchesInYear === 0) {
        ctx.addIssue({ code: "custom", path: ["routines", i, "schedule"], message: "cron 表达式在日历上永不触发（静默死 routine）" });
      } else if (minGapMinutes !== null && minGapMinutes < 15) {
        ctx.addIssue({ code: "custom", path: ["routines", i, "schedule"], message: `cron 最小触发间隔 ${minGapMinutes}min < 15min（铁律 2）` });
      }
    }
    // M8（2026-11-30 全量审查）：铁律补口——daily/once 的"静默死 routine"与 cron 同口径拒绝
    // （dueSlot 对非法 time/at 恒 null；此前只有 cron 被校验，compat 导入/手工写入会静默通过）。
    if (schedule?.daily) {
      const time = schedule.daily.time ?? "";
      if (!/^([01]?\d|2[0-3]):([0-5]\d)$/.test(time)) {
        ctx.addIssue({ code: "custom", path: ["routines", i, "schedule"], message: `daily.time 非法（需 HH:MM 24 小时制）：${JSON.stringify(time)}` });
      } else if (Array.isArray(schedule.daily.weekdays) && schedule.daily.weekdays.length === 0) {
        ctx.addIssue({ code: "custom", path: ["routines", i, "schedule"], message: "daily.weekdays 为空=永不到点（静默死 routine）" });
      }
    }
    if (schedule?.once && typeof schedule.once.at === "string" && Number.isNaN(Date.parse(schedule.once.at))) {
      ctx.addIssue({ code: "custom", path: ["routines", i, "schedule"], message: `once.at 非法日期时间：${JSON.stringify(schedule.once.at)}` });
    }
  });
});

export type Bot = z.output<typeof botSchema>;
export type BotInput = z.input<typeof botSchema>;

/** 上游 oliexe/paseo-bots 0.2.0 导出形状（compat golden fixture 用；字段=其 shared/bot.ts）。 */
export const upstreamBotSchema = z.object({
  id: z.string(),
  name: z.string(),
  title: z.string().default(""),
  description: z.string().default(""),
  avatar: avatarSchema.default({ seed: "bots", palette: null, shape: "rounded", imageUrl: null }),
  hostId: z.string().nullable().default(null),
  provider: z.string(),
  model: z.string().nullable().default(null),
  modeId: z.string().nullable().default(null),
  thinkingOptionId: z.string().nullable().default(null),
  soul: z.string().default(""),
  mcpServerIds: z.array(z.string()).default([]),
  alwaysAllow: z.array(z.string()).default([]),
  skillIds: z.array(z.string()).default([]),
  apps: z.array(z.string()).default([]),
  appRules: z.record(z.string(), z.object({ tools: z.union([z.literal("all"), z.literal("read"), z.array(z.string())]), account: z.string().nullable() }).strict()).default({}),
  voice: voiceSchema.default({ name: null, readReplies: false }),
  contactBots: z.enum(["ask", "allow", "off"]).default("ask"),
  routines: z.array(upstreamRoutineSchema).default([]),
  playbooks: z.array(playbookSchema).default([]),
  cwd: z.string().nullable().default(null),
  pinned: z.boolean().default(false),
  archived: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type UpstreamBot = z.output<typeof upstreamBotSchema>;
