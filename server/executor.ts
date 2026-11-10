/** walking skeleton 执行器：bot → workspace → primary chat agent（D3 身份模型的运行时投影）。 */
import type { PaseoApi } from "@getpaseo/client";
import { ensureDir } from "./storage.ts";
import { workspaceDir } from "./paths.ts";
import type { Bot } from "../shared/bot-schema.ts";

export const BOT_LABEL = "bots-plus.bot";

export interface ProvisionResult {
  bot: Bot;
  workspaceId: string;
  primaryChatId: string;
}

/** 仅在 primaryChatId 为空时执行（幂等）；workspace cwd=数据面 workspace 子目录（v1.4 选项 a）。 */
export async function provisionPrimaryChat(
  api: PaseoApi,
  bot: Bot,
  persist: (botId: string, patch: { workspaceId: string; primaryChatId: string }) => Promise<Bot>,
): Promise<ProvisionResult> {
  if (bot.primaryChatId && bot.workspaceId) {
    return { bot, workspaceId: bot.workspaceId, primaryChatId: bot.primaryChatId };
  }
  const dir = workspaceDir(bot.id);
  await ensureDir(dir);
  if (!bot.model) throw new Error(`bot ${bot.id} 缺少 model：SDK 需要 "provider/model" 合成格式`);
  const providerModel = `${bot.provider}/${bot.model}`;
  const workspace = await api.workspaces.create({
    title: `bots-plus · ${bot.name}`,
    source: { kind: "directory", path: dir },
  });
  const workspaceId = (workspace as { id: string }).id;
  const workspaceRef = api.workspaces.ref(workspaceId);
  const agent = await workspaceRef.agents.create({
    idempotencyKey: `bots-plus-primary-${bot.id}-${bot.revision}`,
    config: {
      provider: providerModel,
      ...(bot.modeId ? { modeId: bot.modeId } : {}),
      ...(bot.thinkingOptionId ? { thinkingOptionId: bot.thinkingOptionId } : {}),
      systemPrompt: bot.soul,
    },
    labels: { [BOT_LABEL]: bot.id },
    title: `${bot.name} · 主聊天`,
  });
  const primaryChatId = agent.id;
  const updated = await persist(bot.id, { workspaceId, primaryChatId });
  return { bot: updated, workspaceId, primaryChatId };
}

/** 发送 prompt 到主聊天（steer）。 */
export async function sendPrompt(api: PaseoApi, primaryChatId: string, text: string) {
  const ref = api.agents.ref(primaryChatId);
  await ref.send(text, { activeTurnBehavior: "steer" });
  return primaryChatId;
}
