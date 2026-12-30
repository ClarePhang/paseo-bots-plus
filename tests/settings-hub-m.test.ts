/** 批 M 测试：设置 Hub Tab 解析、新建 bot 默认值播种与旧设置 id 收敛兼容门禁。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { seedNewBotDraft } from "../shared/settings-presets.ts";
import { HUB_TABS, parseHubTab, resolveHubInitial } from "../client/hub-tabs.ts";
import { botsPlusUiSettings, DEFAULT_BOTS_PLUS_UI } from "../client/sidebar-settings.ts";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

const preset = (id: string) => ({ id });

test("parseHubTab：合法 tab 命中、非法/空回 general", () => {
  assert.equal(parseHubTab("flags"), "flags");
  assert.equal(parseHubTab("library"), "library");
  assert.equal(parseHubTab("usage"), "flags", "旧 usage 深链落到 Flags Tab");
  assert.deepEqual(resolveHubInitial("usage"), { tab: "flags", openUsage: true }, "旧 usage 深链自动展开用量折叠卡");
  assert.deepEqual(HUB_TABS, ["general", "flags", "library", "presets", "compat"], "一级导航 5 项，不含用量评审");
  assert.equal(parseHubTab("unknown"), "general");
  assert.equal(parseHubTab(undefined), "general");
});

test("seedNewBotDraft：预填默认 provider、仅选存在的默认 preset、不污染空白草稿函数", () => {
  assert.deepEqual(seedNewBotDraft({ defaultProvider: " codebuddy-code ", defaultPresetId: "p1" }, [preset("p1")]), {
    presetId: "p1",
    id: "",
    name: "",
    provider: "codebuddy-code",
  });
  assert.deepEqual(seedNewBotDraft({ defaultProvider: "", defaultPresetId: "deleted-preset" }, [preset("p1")]), {
    presetId: null,
    id: "",
    name: "",
    provider: "",
  });
  assert.equal(
    seedNewBotDraft({ defaultProvider: "", defaultPresetId: "p1" }, [{ id: "p1", draft: { name: "预设助手" } }]).name,
    "预设助手",
    "默认预设命中时应同步预填预设名称",
  );
  assert.deepEqual(DEFAULT_BOTS_PLUS_UI.defaultProvider, "");
  assert.deepEqual(DEFAULT_BOTS_PLUS_UI.defaultPresetId, "");
  assert.equal(botsPlusUiSettings.schema.parse({}).defaultProvider, "", "老 v1 文档无新字段时 schema parse 自动补默认值");
});

test("批 M 源码门禁：宿主只挂 1 个 addSettingsScreen、5 个旧 id 兼容壳、命令中心补审批/Doctor、办公室跳转到 Flags Tab", () => {
  const entry = read("index.client.tsx");
  assert.equal((entry.match(/client\.addSettingsScreen\(/g) ?? []).length, 1, "宿主 Settings 只应挂 1 个 Bots+ 设置入口");
  for (const legacy of ["bots-plus-flags", "bots-plus-compat", "bots-plus-presets", "bots-plus-usage", "bots-plus-library"]) {
    assert.ok(entry.includes(`"${legacy}"`), `缺旧设置 id 兼容映射：${legacy}`);
  }
  assert.ok(!entry.includes("openSettings(\"bots-plus-"), "内部不再调用 openSettings 指向已移除 settings id");
  assert.ok(entry.includes('id: "bots-plus-approvals"') && entry.includes('id: "bots-plus-doctor"'), "命令中心缺审批/Doctor");

  const hub = read("client/settings-hub.tsx");
  assert.ok(hub.includes('{tab === "general"') && !hub.includes('{tab === "usage"') && hub.includes("<UsageReviewScreen {...props} />"), "Hub 一级 Tab 懒挂载且用量卡收在 Flags Tab 折叠区");
  assert.ok(!hub.includes("values?.pinnedOpen"), "常规 Tab 不应再重复放 pinnedOpen（已收敛到侧栏齿轮弹窗）");
  const sidebarItem = read("client/sidebar-item.tsx");
  assert.ok(sidebarItem.includes('label={t("settings.hub.title")}') && sidebarItem.includes("<SettingsSwitch"), "侧栏齿轮弹窗缺完整设置出口或置顶开关行");
  assert.ok(!sidebarItem.includes('label={t("bots.command.newBot")}'), "侧栏齿轮弹窗不应再以主按钮放新建 bot（归左列主入口与命令中心）");

  const bs = read("client/bots-screen.tsx");
  assert.ok(bs.includes("seedNewBotDraft(uiSettings.values, presets)"), "新建弹窗未播种新建默认值");
  assert.ok(bs.includes("JSON.stringify(draft) !== JSON.stringify(baseDraft)"), "脏检查基准未改用播种后的 baseDraft");
});

test("F3 聚焦与 F29 隔离门禁：用量折叠卡默认收起挂 Flags Tab，头像去 F29 门控且语音不进分区列表", () => {
  const hub = read("client/settings-hub.tsx");
  assert.ok(hub.includes("const [usageOpen, setUsageOpen] = useState(() => resolveHubInitial(initialTab).openUsage)"), "用量折叠卡默认收起/深链展开状态缺失");
  assert.ok(!hub.includes("usage:"), "Tab 常量表中不应再有 usage 一级项");

  const bs = read("client/bots-screen.tsx");
  const avIdx = bs.indexOf('id: "avatar"');
  const nextIdx = bs.indexOf('id: "soul"', avIdx);
  assert.ok(avIdx > 0 && nextIdx > avIdx, "avatar 与 soul 分区应相邻（无 voice 分区夹在中间）");
  const avBlock = bs.slice(avIdx, nextIdx);
  assert.ok(!avBlock.includes('flagOn("F29")') && avBlock.includes("AvatarEditor"), "头像分区不应再受 F29 门控");
  assert.ok(!bs.includes('id: "voice"'), "详情分区列表不应再挂载 voice 语音分区");
});
