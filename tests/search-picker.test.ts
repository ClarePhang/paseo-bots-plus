// SearchPicker 纯函数层锚定（V 批，02-design §3.9.1）：family 分组 / catalog 去重 /
// token AND 匹配 + 排序 / Modal 行构建。组件层（search-picker.tsx）只做渲染，行为全部出自这里。
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildPickerRows, dedupeModels, familyOf, searchOptions, type PickerOption } from "../client/editors/search-picker-logic.ts";

describe("familyOf", () => {
  it("takes the id's first segment (separators - _ . : / and whitespace)", () => {
    assert.equal(familyOf("claude-opus-4-6", "Claude Opus 4.6"), "claude");
    assert.equal(familyOf("gemini-3.5-flash", "Gemini 3.5 Flash"), "gemini");
    assert.equal(familyOf("gpt-5.3-flash", "GPT 5.3 Flash"), "gpt");
    assert.equal(familyOf("openai/gpt-4o", "GPT-4o"), "openai");
    assert.equal(familyOf("glm_5.3", "GLM 5.3"), "glm");
  });

  it("falls back to the label's first word when the id has no separators", () => {
    assert.equal(familyOf("kimi", "Kimi K2"), "kimi");
    assert.equal(familyOf("DeepSeek V3", "DeepSeek Chat"), "deepseek");
  });

  it("is case-insensitive and returns empty when nothing is derivable", () => {
    assert.equal(familyOf("Claude-Opus", "x"), "claude");
    assert.equal(familyOf("", ""), "");
    assert.equal(familyOf("  ", "  "), "");
  });
});

describe("dedupeModels", () => {
  it("merges the same id across providers and annotates merged sources as the note", () => {
    const options = dedupeModels([
      { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite", provider: "google" },
      { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite (alias)", provider: "vertex" },
      { id: "claude-opus-4-6", label: "Claude Opus 4.6", isDefault: true },
    ]);
    assert.deepEqual(options, [
      { value: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite", note: "google / vertex" },
      { value: "claude-opus-4-6", label: "Claude Opus 4.6", isDefault: true },
    ]);
  });

  it("keeps the first label, ORs isDefault, and skips the note for a single source", () => {
    const options = dedupeModels([
      { id: "m", label: "First", provider: "p1" },
      { id: "m", label: "Second", isDefault: true, provider: "p1" },
 { id: "n", label: "N" },
    ]);
    assert.deepEqual(options, [
      { value: "m", label: "First", isDefault: true },
      { value: "n", label: "N" },
    ]);
  });

  it("keeps first-appearance order for distinct ids", () => {
    const options = dedupeModels([
      { id: "b", label: "B" },
      { id: "a", label: "A" },
    ]);
    assert.deepEqual(options.map((option) => option.value), ["b", "a"]);
  });
});

describe("searchOptions", () => {
  const options: PickerOption[] = [
    { value: "claude-opus-4-6", label: "Claude Opus 4.6" },
    { value: "claude-haiku-4-5", label: "Claude Haiku 4.5" },
    { value: "gemini-3.5-flash", label: "Gemini 3.5 Flash", isDefault: true },
    { value: "glm-5.3-flash", label: "GLM 5.3 Flash" },
  ];
  const ids = (query: string, current: string) => searchOptions(options, query, current).map((option) => option.value);

  it("matches tokens as AND substrings across label and id, case-insensitive", () => {
    // "opus 4" 命中 Claude Opus 4.6（label 含 opus 与 4；id 双字段同理）。
    assert.deepEqual(ids("opus 4", "claude-opus-4-6"), ["claude-opus-4-6"]);
    assert.deepEqual(ids("CLAUDE haiku", ""), ["claude-haiku-4-5"]);
    // id 是第二查询入口。
    assert.deepEqual(ids("glm-5.3", ""), ["glm-5.3-flash"]);
    // AND 语义：缺一个 token 即不命中。
    assert.deepEqual(ids("opus haiku", ""), []);
  });

  it("ranks current first, then default, then prefix, then substring", () => {
    // "g"：gemini 是目录默认（default 档），glm 前缀命中——默认在前。
    assert.deepEqual(ids("g", ""), ["gemini-3.5-flash", "glm-5.3-flash"]);
    // 当前值压过默认。
    assert.deepEqual(ids("g", "glm-5.3-flash"), ["glm-5.3-flash", "gemini-3.5-flash"]);
    // 前缀在子串之前：query "claude h" 两项都命中，haiku 前缀命中……同 token 下按
    // 前缀→子串分档；这里两项对两个 token 均为子串/前缀混合，只验证 AND 结果内稳定序。
    assert.deepEqual(ids("claude", ""), ["claude-opus-4-6", "claude-haiku-4-5"]);
  });

  it("without a query returns everything with current/default on top and the rest in catalog order", () => {
    assert.deepEqual(ids("", ""), ["gemini-3.5-flash", "claude-opus-4-6", "claude-haiku-4-5", "glm-5.3-flash"]);
    assert.deepEqual(ids("", "claude-haiku-4-5"), ["claude-haiku-4-5", "gemini-3.5-flash", "claude-opus-4-6", "glm-5.3-flash"]);
  });
});

describe("buildPickerRows", () => {
  const options: PickerOption[] = [
    { value: "", label: "默认" },
    { value: "claude-opus-4-6", label: "Claude Opus 4.6" },
    { value: "claude-haiku-4-5", label: "Claude Haiku 4.5" },
    { value: "gemini-3.5-flash", label: "Gemini 3.5 Flash", isDefault: true, note: "google / vertex" },
  ];

  it("leads with the default row and groups the rest by family in first-appearance order", () => {
    const rows = buildPickerRows(options, "", "claude-opus-4-6");
    assert.deepEqual(
      rows.map((row) => row.kind),
      ["default", "header", "option", "option", "header", "option"],
    );
    assert.deepEqual(
      rows.map((row) => row.key),
      ["default", "header:claude", "option:claude-opus-4-6", "option:claude-haiku-4-5", "header:gemini", "option:gemini-3.5-flash"],
    );
  });

  it("filters by query and carries the note and selected flag on option rows", () => {
    const rows = buildPickerRows(options, "flash", "gemini-3.5-flash");
    assert.deepEqual(rows, [
      { kind: "header", key: "header:gemini", label: "gemini" },
      { kind: "option", key: "option:gemini-3.5-flash", value: "gemini-3.5-flash", label: "Gemini 3.5 Flash", note: "google / vertex", selected: true },
    ]);
  });

  it("drops the default row once a query is active (it never matches tokens)", () => {
    const rows = buildPickerRows(options, "haiku", "");
    assert.deepEqual(rows, [{ kind: "header", key: "header:claude", label: "claude" }, { kind: "option", key: "option:claude-haiku-4-5", value: "claude-haiku-4-5", label: "Claude Haiku 4.5", selected: false }]);
    // 无匹配=空行集（组件层据此渲染「使用自定义 id」兜底行）。
    assert.deepEqual(buildPickerRows(options, "zzz", ""), []);
  });
});
