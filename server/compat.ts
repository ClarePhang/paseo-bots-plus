/** D10 兼容层 v2（C⑨）：上游 oliexe/paseo-bots 0.2.0 `bots.export` 文件包（server/share.ts ExportV2Schema）双向。
 * v2 信封 = {format, version:2, bot: BotFields(name/title/description/avatar/soul/provider/model/modeId/
 * thinkingOptionId/routines/playbooks), skills[], mcpServers[], files{}}；上游 routine 为 kind 鉴别 union
 * （cron=expression、interval≥5、必填 createdAt）。导入统一经 botSchemaWithIronLaws（铁律 2 在写入时强制，
 * 上游 <15min interval 会得到明确错误而非静默放宽）；导出 routines 以 paused（enabled:false）交付。
 * 旧"裸 Bot 对象"自造形状已废除（P0/P1 审查 F-1：与真实上游双向不互通）。 */
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { parseCron } from "../shared/cron.ts";
import { avatarSchema, botSchemaWithIronLaws, type Bot } from "../shared/bot-schema.ts";

const FORMAT = z.enum(["paseo-bots", "paseo-bot"]);

const upstreamScheduleSchema = z.discriminatedUnion("kind", [
  // 上游 0.15.x daily/cron 可带 IANA timeZone：显式接收后忽略（bots+ 排程按宿主本地时区，无 timeZone 字段）。
  z.object({ kind: z.literal("daily"), time: z.string(), timeZone: z.string().optional(), weekdays: z.array(z.number().int().min(0).max(6)).default([0, 1, 2, 3, 4, 5, 6]) }).strict(),
  z.object({ kind: z.literal("interval"), minutes: z.number().int().min(5).max(1440) }).strict(),
  z.object({ kind: z.literal("once"), at: z.string() }).strict(),
  z.object({ kind: z.literal("cron"), expression: z.string(), timeZone: z.string().optional() }).strict(),
  z.object({ kind: z.literal("webhook") }).strict(),
]);

const upstreamRoutineSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    prompt: z.string(),
    enabled: z.boolean().default(true),
    schedule: upstreamScheduleSchema,
    resultsChatId: z.string().nullable().default(null),
    // 上游 0.11+ 例行字段：sameChat 映射 deliveryMode，archiveRunChat 无对应语义显式接收后忽略。
    sameChat: z.boolean().optional(),
    archiveRunChat: z.boolean().optional(),
    createdAt: z.string(),
  })
  .strict();

const upstreamPlaybookSchema = z
  .object({ id: z.string(), name: z.string(), triggers: z.array(z.string()).default([]), instructions: z.string() })
  .strict();

const upstreamBotFieldsSchema = z
  .object({
    name: z.string(),
    title: z.string().default(""),
    description: z.string().default(""),
    avatar: z.unknown().optional(),
    soul: z.string().default(""),
    provider: z.string(),
    model: z.string().nullable().default(null),
    modeId: z.string().nullable().default(null),
    thinkingOptionId: z.string().nullable().default(null),
    // 上游 0.11+ bot.options（新 chat 初始 provider options）→ bots+ providerOptions。
    options: z.record(z.string(), z.unknown()).default({}),
    routines: z.array(upstreamRoutineSchema).default([]),
    playbooks: z.array(upstreamPlaybookSchema).default([]),
  })
  .strict();

const exportV2Schema = z
  .object({
    format: FORMAT,
    version: z.literal(2),
    bot: upstreamBotFieldsSchema,
    skills: z.array(z.object({ id: z.string() }).passthrough()).default([]),
    mcpServers: z.array(z.unknown()).default([]),
    files: z.record(z.string(), z.string()).default({}),
  })
  .strict();

type UpstreamRoutine = z.output<typeof upstreamRoutineSchema>;

/** 上游 schedule（kind union）→ bots+ 单键 union。interval<15min 抛明确错误（铁律 2，不静默放宽）。 */
function upstreamScheduleToOurs(up: UpstreamRoutine["schedule"]): unknown {
  switch (up.kind) {
    case "daily":
      return { daily: { time: up.time, weekdays: up.weekdays } };
    case "interval":
      if (up.minutes < 15) {
        throw new Error(`上游 interval ${up.minutes}min 低于铁律 2 下限 15min——导入需调整后重试（D10 保真，不静默放宽）`);
      }
      return { interval: { minutes: up.minutes } };
    case "once":
      return { once: { at: up.at } };
    case "cron": {
      if (parseCron(up.expression) === null) {
        throw new Error(`bots+ cron 子集不支持该表达式（支持五字段：* 数字 - /）：${up.expression}——导入需调整后重试`);
      }
      return { cron: { expr: up.expression } };
    }
    default:
      return { webhook: {} };
  }
}

/** bots+ schedule → 上游 kind union（导出 routines 以 paused 交付，与上游导出语义一致）。 */
function oursScheduleToUpstream(schedule: unknown) {
  const s = (schedule ?? {}) as Record<string, Record<string, unknown> | undefined>;
  if (s.daily) {
    const daily = s.daily as { time: string; weekdays?: number[] };
    return { kind: "daily", time: daily.time, weekdays: daily.weekdays ?? [0, 1, 2, 3, 4, 5, 6] };
  }
  if (s.interval) {
    const interval = s.interval as { minutes: number };
    return { kind: "interval", minutes: interval.minutes };
  }
  if (s.once) return { kind: "once", at: (s.once as { at: string }).at };
  if (s.cron) return { kind: "cron", expression: (s.cron as { expr: string }).expr };
  return { kind: "webhook" };
}

export function importUpstream(json: string): Bot {
  const parsed = exportV2Schema.parse(JSON.parse(json));
  if (parsed.skills.length > 0 || parsed.mcpServers.length > 0 || Object.keys(parsed.files).length > 0) {
    console.warn(`[compat] 上游包含 skills(${parsed.skills.length})/mcpServers(${parsed.mcpServers.length})/files(${Object.keys(parsed.files).length}) —— bots+ 导入仅覆盖 bot 字段，其余未迁移（library 承载待接入）`);
  }
  const ts = new Date().toISOString();
  const avatar = parsed.bot.avatar ? avatarSchema.safeParse(parsed.bot.avatar) : null;
  const bot = botSchemaWithIronLaws.parse({
    // L7（2026-11-30 全量审查）：同毫秒两次导入曾同 id（第二次 createBot 报"已存在"）——加随机后缀。
    id: `imported-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`,
    name: parsed.bot.name,
    title: parsed.bot.title,
    description: parsed.bot.description,
    avatar: avatar && avatar.success ? parsed.bot.avatar : undefined,
    soul: parsed.bot.soul,
    provider: parsed.bot.provider,
    model: parsed.bot.model,
    modeId: parsed.bot.modeId,
    thinkingOptionId: parsed.bot.thinkingOptionId,
    routines: parsed.bot.routines.map((rt) => ({
      id: rt.id,
      name: rt.name,
      prompt: rt.prompt,
      enabled: rt.enabled,
      schedule: upstreamScheduleToOurs(rt.schedule),
      resultsChatId: rt.resultsChatId,
      deliveryMode: rt.sameChat === false ? ("fresh" as const) : ("reuse" as const),
    })),
    playbooks: parsed.bot.playbooks,
    schemaVersion: 1,
    revision: 0,
    workspaceId: null,
    primaryChatId: null,
    providerOptions: parsed.bot.options,
    dreamModel: null,
    flags: {},
    channels: {},
    createdAt: ts,
    updatedAt: ts,
  });
  return bot;
}

/** 导出=v2 文件包**对象**（由 RPC 层一次性 stringify——advisor 复核 ⑨.1：函数返回字符串会造成双重编码）。
 * routines paused 交付；skills/mcpServers/files 空占位=最小 bot 包，不含 library 技能/MCP（文档声明）。 */
export function exportUpstream(bot: Bot) {
  const payload = {
    format: "paseo-bots",
    version: 2,
    bot: {
      name: bot.name,
      title: bot.title,
      description: bot.description,
      avatar: bot.avatar,
      soul: bot.soul,
      provider: bot.provider,
      model: bot.model,
      modeId: bot.modeId,
      thinkingOptionId: bot.thinkingOptionId,
      options: bot.providerOptions ?? {},
      routines: bot.routines.map((r) => ({
        id: r.id,
        name: r.name,
        prompt: r.prompt,
        enabled: false, // paused：与上游导出语义一致（share.ts "Routines arrive paused"）
        schedule: oursScheduleToUpstream(r.schedule),
        resultsChatId: r.resultsChatId,
        archiveRunChat: false,
        createdAt: bot.createdAt,
      })),
      playbooks: bot.playbooks,
    },
    skills: [],
    mcpServers: [],
    files: {},
  };
  return exportV2Schema.parse(payload);
}
