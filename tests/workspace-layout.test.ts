/** 双栏工作台与设置 Hub 左竖导航纯逻辑单测。 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  WORKSPACE_SPLIT_MIN_WIDTH,
  HUB_VERTICAL_MIN_WIDTH,
  isSplitWorkspace,
  isVerticalHubNav,
  retainSelectedBot,
  resolveBotRowPress,
  summarizeBotsOverview,
} from "../client/workspace-layout.ts";

test("isSplitWorkspace：compact 恒单栏；宽屏未测量先分栏；实测窄于阈值回单栏", () => {
  assert.equal(isSplitWorkspace(true, 0), false);
  assert.equal(isSplitWorkspace(true, 1200), false);
  assert.equal(isSplitWorkspace(false, 0), true);
  assert.equal(isSplitWorkspace(false, WORKSPACE_SPLIT_MIN_WIDTH), true);
  assert.equal(isSplitWorkspace(false, WORKSPACE_SPLIT_MIN_WIDTH - 1), false);
});

test("isVerticalHubNav：宽度阈值与 compact 边界", () => {
  assert.equal(isVerticalHubNav(false, 0), true);
  assert.equal(isVerticalHubNav(false, HUB_VERTICAL_MIN_WIDTH), true);
  assert.equal(isVerticalHubNav(false, HUB_VERTICAL_MIN_WIDTH - 1), false);
  assert.equal(isVerticalHubNav(true, 1024), false);
});

test("retainSelectedBot：保留仍在列表中的选择，已删除或初始空值回概览", () => {
  const bots = [{ id: "b1" }, { id: "b2" }];
  assert.equal(retainSelectedBot("b2", bots), "b2");
  assert.equal(retainSelectedBot("gone", bots), null);
  assert.equal(retainSelectedBot(null, bots), null);
});

test("resolveBotRowPress：分栏本地选中不跳路由，单栏打开独立详情路由", () => {
  assert.deepEqual(resolveBotRowPress({ split: true, botId: "b1" }), { selectedBotId: "b1", openStandaloneDetail: false });
  assert.deepEqual(resolveBotRowPress({ split: false, botId: "b1" }), { selectedBotId: null, openStandaloneDetail: true });
});

test("summarizeBotsOverview：统计未归档、归档与缺依赖 bot 数", () => {
  const s = summarizeBotsOverview([
    { archived: false, unmetRequires: {} },
    { archived: false, unmetRequires: { F13: ["mcp"] } },
    { archived: true, unmetRequires: { F05: ["x"] } },
  ]);
  assert.deepEqual(s, { activeCount: 2, archivedCount: 1, unmetBotCount: 2 });
  assert.deepEqual(summarizeBotsOverview([]), { activeCount: 0, archivedCount: 0, unmetBotCount: 0 });
});
