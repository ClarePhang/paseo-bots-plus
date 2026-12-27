/** 批 D 测试：详情两级导航图标映射、过滤纯函数与单分区挂载源码门禁。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { DETAIL_SECTION_ICONS, detailSectionIcon, filterDetailSections } from "../client/detail-nav.ts";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

test("detailSectionIcon：17 个既有分区全有图标且未知回退 Settings2", () => {
  const expected = ["identity", "basic", "avatar", "voice", "soul", "playbooks", "skills", "memory", "dream", "logs", "routines", "nightmare", "model", "access", "flags", "chats", "audit"];
  assert.deepEqual(Object.keys(DETAIL_SECTION_ICONS).sort(), [...expected].sort());
  for (const id of expected) assert.ok(detailSectionIcon(id).length > 0);
  assert.equal(detailSectionIcon("nonexistent"), "Settings2");
});

test("filterDetailSections：按中英文标题、关键词与 id 过滤，空查询全量", () => {
  const list = [
    { id: "memory", group: "knowledge", title: "记忆", keywords: "memory 记忆" },
    { id: "routines", group: "automation", title: "例行任务", keywords: "routine cron 定时" },
    { id: "model", group: "agent", title: "模型", keywords: "model thinking" },
  ];
  assert.deepEqual(filterDetailSections(list, "").map((s) => s.id), ["memory", "routines", "model"]);
  assert.deepEqual(filterDetailSections(list, "  记忆 ").map((s) => s.id), ["memory"]);
  assert.deepEqual(filterDetailSections(list, "CRON").map((s) => s.id), ["routines"]);
  assert.deepEqual(filterDetailSections(list, "thinking").map((s) => s.id), ["model"]);
  assert.deepEqual(filterDetailSections(list, "不存在的词").length, 0);
});

test("批 D 源码门禁：BotDetailScreen 为两级导航——列表只渲染行卡片，详情一次仅挂载 openSection.content 并带返回按钮", () => {
  const bs = readFileSync(path.join(root, "client/bots-screen.tsx"), "utf8");
  assert.ok(bs.includes("<DetailSectionRow"), "列表页未使用分组行组件");
  assert.ok(bs.includes("{openSection.content}"), "详情页未只挂载当前分区");
  assert.ok(bs.includes('t("bots.section.backToList")'), "详情页缺返回设置列表按钮");
  assert.ok(!bs.includes("openMap") && !bs.includes("expandAll"), "旧的 17 分区折叠平铺残留");
});
