/** 批 S：左侧栏入口设置 schema/纯函数 + 办公室与侧栏源码门禁测试。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  DEFAULT_BOTS_PLUS_UI,
  MAX_SIDEBAR_PINS,
  botsPlusUiSettings,
  mainChatAgentId,
  summarizeBotStates,
  togglePinnedBot,
} from "../client/sidebar-settings.ts";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

test("侧栏设置：defineSettings 为 device scope、id 合法、默认值与上限校验正确", () => {
  assert.equal(botsPlusUiSettings.id, "bots-plus-ui");
  assert.match(botsPlusUiSettings.id, /^[a-z][a-z0-9_-]*$/);
  assert.equal(botsPlusUiSettings.scope, "device");
  assert.equal(botsPlusUiSettings.version, 1);
  assert.deepEqual(botsPlusUiSettings.schema.parse({}), DEFAULT_BOTS_PLUS_UI);
  assert.deepEqual(DEFAULT_BOTS_PLUS_UI, { pinnedBots: [], pinnedOpen: "detail", defaultProvider: "", defaultPresetId: "", workspaceListCollapsed: false, language: "auto" });
  assert.equal(botsPlusUiSettings.schema.parse({}).language, "auto", "老 v1 文档无 language 时自动补 auto");
  assert.equal(botsPlusUiSettings.schema.parse({}).workspaceListCollapsed, false, "老 v1 文档无 workspaceListCollapsed 时自动补 false");
  assert.throws(() => botsPlusUiSettings.schema.parse({ pinnedBots: Array.from({ length: 9 }, (_, i) => `b${i}`) }));
  assert.throws(() => botsPlusUiSettings.schema.parse({ pinnedOpen: "other" }));
});

test("togglePinnedBot：按顺序追加、再点移除、不改原数组、达上限拒绝新增", () => {
  const a = togglePinnedBot([], "b1");
  const b = togglePinnedBot(a, "b2");
  assert.deepEqual(a, ["b1"], "原数组不变");
  assert.deepEqual(b, ["b1", "b2"]);
  assert.deepEqual(togglePinnedBot(b, "b1"), ["b2"], "已置顶再点移除");
  const full = ["b1", "b2", "b3", "b4", "b5", "b6", "b7", "b8"];
  assert.equal(togglePinnedBot(full, "b9").length, MAX_SIDEBAR_PINS);
  assert.deepEqual(togglePinnedBot(full, "b8"), ["b1", "b2", "b3", "b4", "b5", "b6", "b7"], "满员时移除仍正常");
});

test("summarizeBotStates：需处理 > 失败 > 工作中 > 就绪 > 空闲优先级", () => {
  assert.equal(summarizeBotStates(["idle", "working", "needs-input", "ready"]), "needs-input");
  assert.equal(summarizeBotStates(["idle", "working", "failed"]), "failed");
  assert.equal(summarizeBotStates(["ready", "working"]), "working");
  assert.equal(summarizeBotStates(["ready", "idle"]), "ready");
  assert.equal(summarizeBotStates([]), "idle");
  assert.equal(summarizeBotStates(["closed"]), "idle");
});

test("mainChatAgentId：按 BOT_LABEL 归属、排除子代理、取最新 updatedAt", () => {
  const agents = [
    { id: "sub_new", updatedAt: "2026-12-27T12:00:00Z", labels: { "bots-plus.bot": "b1", "paseo.parent-agent-id": "main_old" } },
    { id: "main_old", updatedAt: "2026-12-27T10:00:00Z", labels: { "bots-plus.bot": "b1" } },
    { id: "other_bot", updatedAt: "2026-12-27T13:00:00Z", labels: { "bots-plus.bot": "b2" } },
    { id: "main_new", updatedAt: "2026-12-27T11:00:00Z", labels: { "bots-plus.bot": "b1" } },
  ];
  assert.equal(mainChatAgentId("b1", agents, "bots-plus.bot"), "main_new");
  assert.equal(mainChatAgentId("missing", agents, "bots-plus.bot"), null);
});

test("批 S 源码门禁：办公室窄屏不再锁列表、F24 空态有跳转、Board 只挂办公室模式；左侧栏走新组件", () => {
  const op = read("client/office-panel.tsx");
  assert.ok(!op.includes('if (layout.compact) setMode("list")'), "仍存在 compact 强制列表 effect");
  assert.ok(op.includes('params: { tab: "flags" }'), "F24 空态缺去 Flags Tab 开启按钮");
  assert.ok(op.includes("highlighted={highlightSet}"), "场景未接状态筛选高亮");
  assert.ok(op.includes('{office ? <Board'), "Board 仍常驻列表模式");

  const entry = read("index.client.tsx");
  assert.ok(entry.includes("<BotsPlusSidebarItem"), "index.client 未接入新侧栏入口组件");
  assert.ok(!entry.includes("function BotsItem"), "旧 BotsItem 未清理");
  assert.ok(entry.includes("params.title"), "bot-detail 标题未支持传入 bot 名");

  const detail = read("client/bots-screen.tsx");
  assert.ok(detail.includes("<SidebarPinRow botId={bot.id} />"), "bot 详情缺固定到侧栏开关");
});

test("办公室摘要卡：点角色先选 selectedAgentId 不直跳 openAgent，场景接 selected，卡内有打开聊天与查看 bot", () => {
  const op = read("client/office-panel.tsx");
  assert.ok(op.includes("selected={selectedAgentId}"), "像素场景未接 selected 高亮");
  assert.ok(op.includes("onSelect={setSelectedAgentId}"), "场景 onSelect 仍直接跳走未开摘要卡");
  assert.ok(op.includes("onOpen={setSelectedAgentId}"), "列表 onOpen 仍直接跳走未开摘要卡");
  assert.ok(op.includes('t("office.card.openChat")') && op.includes('client.openScreen({ screenId: "bot-detail", params: { botId: bid'), "摘要卡缺打开聊天/查看 bot 按钮");
});

test("侧栏只留 Bots+ 一行 + 待批角标（Q38 A）：无审批/Doctor 子行，齿轮入口设置保留", () => {
  const si = read("client/sidebar-item.tsx");
  assert.ok(!si.includes('id="approvals"') && !si.includes('id="doctor"'), "侧栏仍渲染审批/Doctor 子行");
  assert.ok(si.includes("pendingCount > 0") && si.includes("sidebar.pendingBadgeA11y"), "Bots+ 主行未挂待批角标");
  assert.ok(si.includes("SettingsGear"), "侧栏齿轮入口设置应保留");
  const hub = read("client/settings-hub.tsx");
  assert.ok(!hub.includes("showShortcuts") && !si.includes("showShortcuts"), "设置面仍残留已移除的 showShortcuts 开关");
});
