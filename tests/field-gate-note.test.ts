/** S2 批次单测：字段级门控提示、flags.list requested 契约与占位下拉/库子 Tab/边框源码门禁。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { registerLocale } from "../shared/locales.ts";
import { flagsListRpc } from "../shared/contracts.ts";
import { fieldGateNote } from "../client/field-gate-note.ts";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
registerLocale("zh-CN", JSON.parse(readFileSync(path.join(root, "shared/i18n/zh-CN.json"), "utf8")));
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

test("fieldGateNote：flag 开时无提示、关时归字段（D1-A 后无未实现分支）", () => {
  assert.equal(fieldGateNote("F09", true), null);
  assert.equal(fieldGateNote("F13", true), null);
  assert.match(fieldGateNote("F09", false)!, /F09 未开启/);
});

test("flags.list 契约含可选 requested（default 兜底解析通过）且不改变 RPC 法数语义", () => {
  const parsed = flagsListRpc.output.parse({
    flags: [
      { id: "F25", effective: false, source: "bot", requiresUnmet: [] },
      { id: "F03", requested: true, effective: true, source: "bot", requiresUnmet: [] },
      { id: "F24", requested: true, effective: false, source: "bot", requiresUnmet: ["F33"] },
    ],
  });
  assert.equal(parsed.flags[0]!.requested, false, "缺省 requested 走 schema 默认");
  assert.equal(parsed.flags[1]!.requested, true);
});

test("S2 源码门禁：下拉占位齐全、MCP id 不再用技能 label、库子 Tab 接线、输入框默认非透明边框", () => {
  assert.ok(read("client/compat-settings.tsx").includes('label: t("compat.export.placeholder"), value: ""'), "compat 导出下拉缺空占位项");
  assert.ok(!read("client/compat-settings.tsx").includes('hint={selected ? botOption(selected) : t("compat.export.empty")}'), "compat 仍用无 bot 文案充当未选 hint");
  assert.ok(read("client/usage-review.tsx").includes('label: t("usage.propose.anchorPlaceholder"), value: ""'), "usage 锚定 bot 下拉缺空占位项");
  const lib = read("client/library-settings.tsx");
  assert.ok(lib.includes('label={t("library.mcp.form.id")}') && !lib.includes('label={t("library.add.id")}\n                initialValue={mcpDraft.id}'), "MCP id label 仍误用技能 id");
  assert.ok(lib.includes('setLibTab("skills")') && lib.includes('setLibTab("mcp")') && lib.includes("skillFormOpen ?") && lib.includes("mcpFormOpen ?"), "库子 Tab 或新增折叠接线缺失");
  assert.ok(!read("client/editors/access-editor.tsx").includes("FieldGate"), "旧悬浮 FieldGate 未清理");
  assert.ok(read("client/controls/theme.ts").includes("borderColor: colors.border"), "multilineStyle 仍用透明边框");
  assert.ok(!read("client/controls/controls.tsx").includes('borderColor: "transparent",'), "InputField 仍用透明边框");
});
