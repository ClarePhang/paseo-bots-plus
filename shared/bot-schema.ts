/** BotSchema v1（02-design §3.1；v1.4 存储边界：registry/<botId>.json，cwd 外）。 */
import { z } from "zod";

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

export const routineSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    prompt: z.string(),
    enabled: z.boolean().default(true),
    schedule: scheduleSchema,
    resultsChatId: z.string().nullable().default(null),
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
    modeId: z.string().nullable().default(null),
    thinkingOptionId: z.string().nullable().default(null),
    soul: z.string().default(""),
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
