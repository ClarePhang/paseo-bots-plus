/** Presets 预设系统单测（L3 §3.15）：投影键集 / 文档 schema / newBotInput 组装（含契约 input 回验）/ 表单校验。
 *  t() 不注册字典（本文件无 registerLocale）——校验函数返回键本身，断言以键身份判非空。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { botsCreateRpc } from "../shared/contracts.ts";
import { botSchema, type Bot } from "../shared/bot-schema.ts";
import {
  blankNewBotDraft,
  botIdError,
  newBotFormError,
  newBotInput,
  newPresetId,
  presetFromBot,
  presetSchema,
  presetsSettings,
} from "../shared/settings-presets.ts";

function fixtureBot(): Bot {
  return botSchema.parse({
    id: "bot-1",
    name: "档案员",
    title: "Archivist",
    description: "整理档案",
    provider: "p-demo",
    soul: "细心整理",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    playbooks: [{ id: "pb-1", name: "归档", triggers: ["归档"], instructions: "按日期归档" }],
  });
}

test("presetFromBot 只投影 draft 键集字段（无 provider/skillIds/routines/flags 运行面）", () => {
  const bot = fixtureBot();
  const preset = presetFromBot(bot, "2026-06-01T00:00:00.000Z");
  assert.ok(preset.id.startsWith("pr-"));
  assert.equal(preset.name, bot.name);
  assert.equal(preset.createdAt, "2026-06-01T00:00:00.000Z");
  assert.deepEqual(preset.draft, {
    name: bot.name,
    title: bot.title,
    description: bot.description,
    avatar: bot.avatar,
    soul: bot.soul,
    playbooks: bot.playbooks,
    voice: bot.voice,
  });
  assert.deepEqual(Object.keys(preset.draft).sort(), ["avatar", "description", "name", "playbooks", "soul", "title", "voice"]);
});

test("newPresetId 形态：pr- 前缀（上游 newPresetId 同构）", () => {
  assert.match(newPresetId(), /^pr-[0-9a-z]+[0-9a-z]{2,}$/);
});

test("presetsSettings 文档 schema：默认空表 + preset 形态严格（未知键拒绝）", () => {
  assert.deepEqual(presetsSettings.schema.parse({}).presets, []);
  const doc = presetsSettings.schema.parse({ presets: [presetFromBot(fixtureBot())] });
  assert.equal(doc.presets.length, 1);
  assert.throws(() => presetSchema.parse({ ...presetFromBot(fixtureBot()), extra: 1 }));
});

test("newBotInput：空白三字段 / preset 预填（用户 name 优先）/ 失效 presetId 回退 / 过 bots.create input schema", () => {
  const presets = [presetFromBot(fixtureBot())];
  const blank = newBotInput({ presetId: null, id: " bot-2 ", name: " 新 bot ", provider: " p-demo " }, presets);
  assert.deepEqual(blank, { id: "bot-2", name: "新 bot", provider: "p-demo" });

  const fromPreset = newBotInput({ presetId: presets[0].id, id: "bot-3", name: "我的档案员", provider: "p-demo" }, presets);
  assert.equal(fromPreset.name, "我的档案员");
  assert.equal(fromPreset.title, "Archivist");
  assert.equal(fromPreset.soul, "细心整理");
  assert.deepEqual(fromPreset.playbooks, presets[0].draft.playbooks);
  assert.deepEqual(fromPreset.voice, presets[0].draft.voice);
  assert.deepEqual(fromPreset.avatar, presets[0].draft.avatar);

  const stale = newBotInput({ presetId: "pr-gone", id: "bot-4", name: "n", provider: "p-demo" }, presets);
  assert.deepEqual(stale, { id: "bot-4", name: "n", provider: "p-demo" });

  // 组装结果必须直接满足 bots.create 的服务端 input 契约（botSchema.omit(createdAt/updatedAt)）。
  const parsed = botsCreateRpc.input.parse({ bot: fromPreset });
  assert.equal(parsed.bot.title, "Archivist");
  assert.equal(parsed.bot.playbooks.length, 1);
});

test("newBotFormError 校验序：id（SAFE_ID）→ name → provider；botIdError 直判", () => {
  assert.ok(newBotFormError(blankNewBotDraft()) !== null);
  assert.ok(newBotFormError({ presetId: null, id: "bad id!", name: "n", provider: "p-demo" }) !== null);
  assert.ok(newBotFormError({ presetId: null, id: "bot-5", name: "  ", provider: "p-demo" }) !== null);
  assert.ok(newBotFormError({ presetId: null, id: "bot-5", name: "n", provider: "" }) !== null);
  assert.equal(newBotFormError({ presetId: null, id: "bot-5", name: "n", provider: "p-demo" }), null);
  assert.equal(botIdError("bot-5"), null);
  assert.ok(botIdError("") !== null);
  assert.ok(botIdError("../escape") !== null);
});
