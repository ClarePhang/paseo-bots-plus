/** walking skeleton 执行器：bot → workspace → primary chat agent（D3 身份模型的运行时投影）。 */
import type { PaseoApi } from "@getpaseo/client";
import { ensureDir } from "./storage.ts";
import { workspaceDir } from "./paths.ts";
import { knownProvider, safeModeId, projectProviderOptions } from "./policy-gate.ts";
import type { Bot } from "../shared/bot-schema.ts";

export const BOT_LABEL = "bots-plus.bot";

export interface ProvisionResult {
  bot: Bot;
  workspaceId: string;
  primaryChatId: string;
  /** 专用例行聊天（D 批③）；execute 发例行 prompt 到此 chat（与用户聊天隔离）。 */
  routineChatId: string | null;
}

/** provision：主聊天 + 专用例行聊天（D 批③——routine turns 与用户聊天隔离）。
 * **单次 persist**（C·复核 3.1 阻断修复）：两个 agent 都建好后一次写 registry——
 * 多次 persist 会用过期 revision 写入（第二次必 RevisionConflictError，advisor 实测）。
 * 幂等：agent create 带 idempotencyKey，半途失败可重入；三字段齐备时直接返回（窗口 bot 不迁移）。
 * opts.f10 必填：F10 生效时 modeId 走 provider-aware 替换、providerOptions 走白名单投影（F03）。 */
export async function provisionPrimaryChat(
  api: PaseoApi,
  bot: Bot,
  persist: (botId: string, patch: { workspaceId?: string; primaryChatId?: string; routineChatId?: string }) => Promise<Bot>,
  opts: { f10: boolean },
): Promise<ProvisionResult> {
  const dir = workspaceDir(bot.id);
  await ensureDir(dir);
  if (!bot.model) throw new Error(`bot ${bot.id} 缺少 model：SDK 需要 "provider/model" 合成格式`);
  if (!knownProvider(bot.provider)) {
    throw new Error(`bot ${bot.id} provider "${bot.provider}" 不在已知列表，F10 无法验证档位安全性，拒绝 provision（fail-closed）`);
  }
  const providerModel = `${bot.provider}/${bot.model}`;
  const modeId = safeModeId(bot.provider, bot.modeId, opts.f10);
  const { config: providerOptions, stripped } = projectProviderOptions(bot.provider, bot.providerOptions, opts.f10);
  if (stripped.length > 0) {
    console.warn(`[clamp] bot ${bot.id} providerOptions 危险/未验证键已剥离（provider-aware F10）：${stripped.join(",")}`);
  }

  const patch: { workspaceId?: string; primaryChatId?: string; routineChatId?: string } = {};
  let workspaceId = bot.workspaceId;
  if (!workspaceId) {
    const workspace = await api.workspaces.create({
      title: `bots-plus · ${bot.name}`,
      source: { kind: "directory", path: dir },
    });
    workspaceId = (workspace as { id: string }).id;
    patch.workspaceId = workspaceId;
  }
  const workspaceRef = api.workspaces.ref(workspaceId);
  let primaryChatId = bot.primaryChatId;
  if (!primaryChatId) {
    const agent = await workspaceRef.agents.create({
      idempotencyKey: `bots-plus-primary-${bot.id}-${bot.revision}`,
      config: {
        provider: providerModel,
        ...(modeId ? { modeId } : {}),
        ...(bot.thinkingOptionId ? { thinkingOptionId: bot.thinkingOptionId } : {}),
        systemPrompt: bot.soul,
        ...(Object.keys(providerOptions).length > 0 ? { providerOptions } : {}),
      },
      labels: { [BOT_LABEL]: bot.id },
      title: `${bot.name} · 主聊天`,
    });
    primaryChatId = agent.id;
    patch.primaryChatId = primaryChatId;
  }
  let routineChatId = bot.routineChatId;
  if (!routineChatId) {
    const routineAgent = await workspaceRef.agents.create({
      idempotencyKey: `bots-plus-routine-${bot.id}-${bot.revision}`,
      config: {
        provider: providerModel,
        ...(modeId ? { modeId } : {}),
        ...(bot.thinkingOptionId ? { thinkingOptionId: bot.thinkingOptionId } : {}),
        systemPrompt: bot.soul,
        ...(Object.keys(providerOptions).length > 0 ? { providerOptions } : {}),
      },
      labels: { [BOT_LABEL]: bot.id, "bots-plus.role": "routine" },
      title: `${bot.name} · 例行`,
    });
    routineChatId = routineAgent.id;
    patch.routineChatId = routineChatId;
  }
  const bot2 = Object.keys(patch).length > 0 ? await persist(bot.id, patch) : bot;
  return { bot: bot2, workspaceId, primaryChatId, routineChatId };
}

/** 发送 prompt 到主聊天（steer）。 */
export async function sendPrompt(api: PaseoApi, primaryChatId: string, text: string) {
  const ref = api.agents.ref(primaryChatId);
  await ref.send(text, { activeTurnBehavior: "steer" });
  return primaryChatId;
}
