/** 双栏工作台与设置 Hub 左竖导航纯逻辑单测。 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  WORKSPACE_SPLIT_MIN_WIDTH,
  HUB_VERTICAL_MIN_WIDTH,
  consumeNewBotIntent,
  isSplitWorkspace,
  isVerticalHubNav,
  retainSelectedBot,
  resolveBotRowPress,
  resolveWorkspaceRightPane,
  requestNewBotIntent,
  subscribeNewBotIntent,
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

test("summarizeBotsOverview：统计未归档、归档与未归档中的缺依赖 bot 数（归档缺依赖不计入未归档口径）", () => {
  const s = summarizeBotsOverview([
    { archived: false, unmetRequires: {} },
    { archived: false, unmetRequires: { F13: ["mcp"] } },
    { archived: true, unmetRequires: { F05: ["x"] } },
  ]);
  assert.deepEqual(s, { activeCount: 2, archivedCount: 1, unmetBotCount: 1 });
  assert.deepEqual(summarizeBotsOverview([{ archived: true, unmetRequires: { F05: ["x"] } }]), { activeCount: 0, archivedCount: 1, unmetBotCount: 0 });
  assert.deepEqual(summarizeBotsOverview([]), { activeCount: 0, archivedCount: 0, unmetBotCount: 0 });
});

test("resolveWorkspaceRightPane：选中 bot 优先于 paneTab，未选中按 overview/teams 切换", () => {
  assert.equal(resolveWorkspaceRightPane("b1", "teams"), "bot");
  assert.equal(resolveWorkspaceRightPane(null, "teams"), "teams");
  assert.equal(resolveWorkspaceRightPane(null, "overview"), "overview");
});

test("新建 bot 一次性 intent：支持未挂载时先请求后消费，也支持已挂载订阅即时通知且不重复消费", () => {
  consumeNewBotIntent(); // 清底
  requestNewBotIntent(); // 场景 1：目标 screen 尚未挂载
  assert.equal(consumeNewBotIntent(), true);
  assert.equal(consumeNewBotIntent(), false, "一次性标记消费后不再重复返回 true");

  let hits = 0;
  const unsub = subscribeNewBotIntent(() => {
    if (consumeNewBotIntent()) hits += 1;
  });
  try {
    requestNewBotIntent(); // 场景 2：已在 bots 页，同步收到通知并立即消费
    assert.equal(hits, 1);
    assert.equal(consumeNewBotIntent(), false, "订阅回调消费后外部不再重复拿到");
  } finally {
    unsub();
  }
  requestNewBotIntent();
  assert.equal(hits, 1, "退订后不再收到后续通知");
  assert.equal(consumeNewBotIntent(), true, "退订后标记保留给下一次挂载消费");
});
