/** 主页列表排序/过滤（归档默认隐藏、置顶优先、搜索可命中归档）与紧凑行门禁测试。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { sortBotsForList, visibleBotsForList } from "../client/bot-list-model.ts";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const B = (id: string, archived = false, title = "") => ({ id, name: id, title: title || id, archived });

test("sortBotsForList：未归档恒在前、置顶按 pinnedBots 顺序优先、其余按 id 字典序", () => {
  const list = [B("b3"), B("b1"), B("a1", true), B("b2")];
  const out = sortBotsForList(list, ["b3", "b2"]);
  assert.deepEqual(out.map((b) => b.id), ["b3", "b2", "b1", "a1"]);
  assert.equal(list[0].id, "b3", "不改原数组引用顺序");
});

test("visibleBotsForList：默认隐藏已归档并统计 hiddenArchived；主动搜索时可搜到归档 bot；showArchived 全开", () => {
  const list = [B("real-1"), B("old-1", true), B("old-2", true)];
  const def = visibleBotsForList(list, { query: "", showArchived: false, pinnedBots: [] });
  assert.deepEqual(def.rows.map((b) => b.id), ["real-1"]);
  assert.deepEqual({ totalArchived: def.totalArchived, hiddenArchived: def.hiddenArchived }, { totalArchived: 2, hiddenArchived: 2 });

  const search = visibleBotsForList(list, { query: "old-2", showArchived: false, pinnedBots: [] });
  assert.deepEqual(search.rows.map((b) => b.id), ["old-2"], "搜索归档名称可找到归档 bot");

  const all = visibleBotsForList(list, { query: "", showArchived: true, pinnedBots: [] });
  assert.deepEqual(all.rows.map((b) => b.id), ["real-1", "old-1", "old-2"]);
  assert.equal(all.hiddenArchived, 0);

  const allArch = visibleBotsForList([B("old-1", true)], { query: "", showArchived: false, pinnedBots: [] });
  assert.equal(allArch.rows.length, 0);
  assert.equal(allArch.hiddenArchived, 1);
});

test("主页紧凑门禁：行按钮为主 Pressable 的兄弟节点且带 pin/菜单，宽屏分栏复用同一行卡与嵌入详情", () => {
  const bs = readFileSync(path.join(root, "client/bots-screen.tsx"), "utf8");
  const start = bs.indexOf("function BotRowCard(");
  assert.ok(start > 0, "BotRowCard 未定义");
  const end = bs.indexOf("/** 新建 bot 面板", start);
  const sec = bs.slice(start, end);
  assert.ok(!bs.includes("<EntryRow") && !sec.includes("flagsOn"), "主页仍保留全宽入口行或 flags 计数行");
  assert.ok(!bs.includes("function BotCard("), "旧大卡片 BotCard 未清理");
  assert.ok(bs.includes("visibleBotsForList(") && sec.includes("onTogglePin") && sec.includes("<KebabButton"), "缺过滤、pin 切换或 kebab 菜单");
  // 兄弟节点而非嵌套：主 Pressable 闭合后才出现 pin Pressable 与 KebabButton
  const mainClose = sec.indexOf('</Pressable>\n      <View style={{ flexDirection: "row", alignItems: "center", paddingRight: 4 }}>');
  assert.ok(mainClose > 0, "主行 Pressable 与右侧操作区不是兄弟节点结构");
  assert.ok(bs.includes("isSplitWorkspace(layout.compact, surfaceWidth)") && bs.includes('icon="LayoutGrid" label={t("bots.workspace.overview")} selected='), "分栏工作台或窄轨概览入口缺失");
  assert.ok(bs.includes('embedded ? "basic" : null') && bs.includes("<TeamsSection theme={theme} client={client} bots={list} canImportPack={f31On} pageMode />"), "嵌入详情默认分区或团队页模式接线缺失");
  assert.ok(bs.includes("onCreated={handleBotCreated}") && bs.includes('label={t("bots.workspace.teams")}') && bs.includes("bots.workspace.teamsOffBody"), "缺建后选中承接或恒可见团队视图入口");
  assert.ok(!bs.includes('label={t("settings.hub.open")}'), "齿轮/概览按钮仍用旧 settings.hub.open label");

  const entry = readFileSync(path.join(root, "index.client.tsx"), "utf8");
  assert.ok(entry.includes('id: "bots-plus-new-bot"') && entry.includes('id: "bots-plus-open-settings"'), "命令中心缺新建 bot 或设置直达项");
  // 防回归：useMenu 在屏幕组件体内调用时，MenuProvider 必须由外层包裹，不能由屏幕自己返回内层（否则读到默认 no-op context）
  assert.ok(!bs.includes("<MenuProvider"), "屏幕组件内部不应再自包 MenuProvider（会把本体的 useMenu 留在默认空 context）");
  assert.ok((entry.match(/<MenuProvider/g) ?? []).length === 2, "bots 与 bot-detail 两个 screen 应在注册外层各挂 1 个 MenuProvider");
});
