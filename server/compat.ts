/** D10 兼容层：上游 oliexe/paseo-bots 0.2.0 导出 JSON ↔ bots+ Bot。golden fixture 驱动（tests/fixtures/upstream-bot.json）。 */
import { botSchema, upstreamBotSchema, type Bot, type UpstreamBot } from "../shared/bot-schema.ts";

export function importUpstream(json: string): Bot {
  const upstream = upstreamBotSchema.parse(JSON.parse(json));
  const ts = upstream.createdAt || new Date().toISOString();
  const bot: Bot = botSchema.parse({
    ...upstream,
    schemaVersion: 1,
    revision: 0,
    workspaceId: null,
    primaryChatId: null,
    providerOptions: {},
    dreamModel: null,
    flags: {},
    channels: {},
    createdAt: ts,
    updatedAt: upstream.updatedAt || ts,
  });
  return bot;
}

/** 导出=仅投影上游字段（bots+ 专有字段丢弃），供 `paseo-bots` 导入。 */
export function exportUpstream(bot: Bot): UpstreamBot {
  return upstreamBotSchema.parse({
    id: bot.id,
    name: bot.name,
    title: bot.title,
    description: bot.description,
    avatar: bot.avatar,
    hostId: bot.hostId,
    provider: bot.provider,
    model: bot.model,
    modeId: bot.modeId,
    thinkingOptionId: bot.thinkingOptionId,
    soul: bot.soul,
    mcpServerIds: bot.mcpServerIds,
    alwaysAllow: bot.alwaysAllow,
    skillIds: bot.skillIds,
    apps: bot.apps,
    appRules: bot.appRules,
    voice: bot.voice,
    contactBots: bot.contactBots,
    routines: bot.routines.map((r) => {
      const { circuitBreaker: _cb, lease: _ls, ...upstreamRoutine } = r;
      return upstreamRoutine;
    }),
    playbooks: bot.playbooks,
    cwd: bot.cwd,
    pinned: bot.pinned,
    archived: bot.archived,
    createdAt: bot.createdAt,
    updatedAt: bot.updatedAt,
  });
}
