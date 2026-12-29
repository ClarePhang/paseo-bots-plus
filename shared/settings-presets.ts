/** Presets 预设系统（L3，02-design §3.15）：宿主插件级 settings 文档（client 本地持久化，
 *  无 server/无审计——预设是模板非生产 bot）。形态照抄上游 paseo-bots@0.2.0 botSettings.presets（MIT）：
 *  bot 详情「存为预设」投影 draft 追加 → 新建 bot 可从预设起步 → 设置页管理（删除不影响已建 bot）。
 *  draft 字段集=botSchema 可投影的「身份+教学」字段，宁少勿多：name/title/description/avatar/
 *  soul/playbooks/voice——不含 provider/skillIds/routines/flags 等运行面。 */
import { z } from "zod";
import { defineSettings } from "@getpaseo/plugin";
import { botsCreateRpc } from "./contracts.ts";
import { avatarSchema, playbookSchema, SAFE_ID, voiceSchema, type Bot } from "./bot-schema.ts";
import { t } from "./locales.ts";

/** 单条预设：id/name/createdAt 元数据 + draft 模板体。draft 键集 ⊆ botSchema 字段，
 *  可直接 spread 进 bots.create input（同上游 botFromPreset 的展开语义）。 */
export const presetSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    createdAt: z.string(),
    draft: z
      .object({
        name: z.string(),
        title: z.string(),
        description: z.string(),
        avatar: avatarSchema,
        soul: z.string(),
        playbooks: z.array(playbookSchema),
        voice: voiceSchema,
      })
      .strict(),
  })
  .strict();
export type PresetEntry = z.output<typeof presetSchema>;

/** 宿主 settings 文档（scope=host：预设跨设备语义同上游 settings scope=host）。 */
export const presetsSettings = defineSettings({
  id: "bots-plus-presets",
  scope: "host",
  version: 1,
  schema: z.object({ presets: z.array(presetSchema).default([]) }),
});

export type PresetsValues = z.output<typeof presetsSettings.schema>;

/** 上游同款 id 形态（paseo-bots@0.2.0 shared/bot.ts newPresetId）。 */
export function newPresetId(): string {
  return "pr-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

/** bot → 预设投影：只取 draft 键集字段（模板语义，上游 presetFromBot 同构）。 */
export function presetFromBot(bot: Bot, now: string = new Date().toISOString()): PresetEntry {
  return {
    id: newPresetId(),
    name: bot.name,
    createdAt: now,
    draft: {
      name: bot.name,
      title: bot.title,
      description: bot.description,
      avatar: bot.avatar,
      soul: bot.soul,
      playbooks: bot.playbooks,
      voice: bot.voice,
    },
  };
}

/** 新建 bot 表单草稿：preset 起步选择 + 三必填（id/name/provider）；其余 bot 字段走 schema 默认。 */
export interface NewBotDraft {
  presetId: string | null;
  id: string;
  name: string;
  provider: string;
}

/** 新建草稿种子（面板每次打开重新播种，dirty 对比基准）。 */
export function blankNewBotDraft(): NewBotDraft {
  return { presetId: null, id: "", name: "", provider: "" };
}

/** 带「新建默认值」的播种草稿：默认 provider 直接填入，默认 preset 仅在仍存在时预选中并预填其名称。 */
export function seedNewBotDraft(
  defaults: { defaultProvider: string; defaultPresetId: string },
  presets: readonly { id: string; draft?: { name?: string } }[],
): NewBotDraft {
  const base = blankNewBotDraft();
  const presetId = defaults.defaultPresetId.trim() !== "" && presets.some((entry) => entry.id === defaults.defaultPresetId)
    ? defaults.defaultPresetId
    : null;
  const preset = presetId !== null ? presets.find((entry) => entry.id === presetId) : undefined;
  return { ...base, presetId, provider: defaults.defaultProvider.trim(), name: preset?.draft?.name ?? "" };
}

/** id 校验（同 server createBot assertSafeId 的 SAFE_ID 形态前置）：空/不合法 → 文案。 */
export function botIdError(id: string): string | null {
  return SAFE_ID.test(id.trim()) ? null : t("presets.new.id.invalid");
}

/** 表单校验：返回首个错误文案（null=可建）。校验序：id → name → provider。 */
export function newBotFormError(draft: NewBotDraft): string | null {
  const idError = botIdError(draft.id);
  if (idError !== null) return idError;
  if (draft.name.trim().length === 0) return t("presets.new.name.required");
  if (draft.provider.trim().length === 0) return t("presets.new.provider.required");
  return null;
}

/** bots.create input 组装：无 preset=三字段空白 bot；有 preset=draft spread 预填——
 *  preset.draft.name 不覆盖用户手填的 name（同上游 botFromPreset 展开语义 + 名称本地优先）。
 *  返回类型=z.input（default 字段可缺省；RpcInput=ZodOutput 侧会把 default 变必填，不适用构造面）。 */
export function newBotInput(draft: NewBotDraft, presets: readonly PresetEntry[]): z.input<typeof botsCreateRpc.input>["bot"] {
  const preset = draft.presetId !== null ? (presets.find((entry) => entry.id === draft.presetId) ?? null) : null;
  const base = { id: draft.id.trim(), name: draft.name.trim(), provider: draft.provider.trim() };
  if (preset === null) return base;
  const { name: _presetName, ...prefill } = preset.draft;
  return { ...base, ...prefill, name: base.name };
}
