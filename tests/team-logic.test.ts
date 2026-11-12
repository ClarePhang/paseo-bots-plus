// Teams 编辑器纯逻辑锚定（F24 编辑卡，沿 search-picker.test.ts 惯例——node:test + assert/strict）：
// id 格式（server teams-schema 同一正则）/ 成员数 1–20 / lead∈memberIds / name·logo·instructions
// 上限 / 编辑面跳过 id 校验 / 写面构造（空串→null 归一化、memberIds 拷贝、trim）。
// 注册 zh-CN 字典：断言对文案本身，同时反向锚定 teams.* 键在字典中真实存在（缺键时 t 回落键名，断言即红）。
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import zhDict from "../shared/i18n/zh-CN.json" with { type: "json" };
import { registerLocale } from "../shared/locales.ts";
import type { Team } from "../shared/teams-schema.ts";
import { blankTeamDraft, buildTeamWriteFields, teamFormError, teamIdError, toTeamDraft, type TeamDraft } from "../client/editors/team-logic.ts";

registerLocale("zh-CN", zhDict);

const valid: TeamDraft = { id: "alpha", name: "Alpha", logo: "", leadId: "bot_1", memberIds: ["bot_1", "bot_2"], instructions: "" };

describe("teamIdError", () => {
  it("requires a non-empty id", () => {
    assert.equal(teamIdError(""), "id 必填");
    assert.equal(teamIdError("   "), "id 必填");
  });

  it("accepts ids matching the schema pattern (path-segment safe)", () => {
    for (const id of ["a", "Z", "team-1", "core.team_2", "9lives"]) assert.equal(teamIdError(id), null);
  });

  it("rejects ids that the server schema would refuse", () => {
    for (const id of ["-lead", ".dot", "has space", "sl/ash", "中文", "a".repeat(129)]) {
      assert.equal(teamIdError(id), "id 需为字母或数字开头，仅含字母数字与 . _ -（≤128 字符）。");
    }
  });
});

describe("teamFormError", () => {
  it("passes a valid draft", () => {
    assert.equal(teamFormError(valid), null);
  });

  it("validates the id first on create (no skipId)", () => {
    assert.equal(teamFormError({ ...valid, id: "bad id" }), "id 需为字母或数字开头，仅含字母数字与 . _ -（≤128 字符）。");
    assert.equal(teamFormError({ ...valid, id: "" }), "id 必填");
  });

  it("skips the id check when editing (skipId)", () => {
    assert.equal(teamFormError({ ...valid, id: "bad id" }, { skipId: true }), null);
    assert.equal(teamFormError({ ...valid, id: "" }, { skipId: true }), null);
  });

  it("requires a name within 80 chars", () => {
    assert.equal(teamFormError({ ...valid, name: "  " }), "名称必填");
    assert.equal(teamFormError({ ...valid, name: "x".repeat(81) }), "名称不超过 80 字。");
    assert.equal(teamFormError({ ...valid, name: "x".repeat(80) }), null);
  });

  it("enforces the roster bounds 1–20 members", () => {
    assert.equal(teamFormError({ ...valid, memberIds: [] }), "至少选择 1 名成员。");
    assert.equal(teamFormError({ ...valid, memberIds: Array.from({ length: 21 }, (_, i) => `bot_${i}`) }), "成员最多 20 名。");
    assert.equal(teamFormError({ ...valid, memberIds: Array.from({ length: 20 }, (_, i) => `bot_${i}`) }), null);
  });

  it("enforces lead ∈ memberIds (roster fail-closed 预检)", () => {
    assert.equal(teamFormError({ ...valid, leadId: "bot_9" }), "负责人必须是成员之一。");
    assert.equal(teamFormError({ ...valid, leadId: "" }), "负责人必须是成员之一。");
  });

  it("enforces the logo and instructions byte-face limits", () => {
    assert.equal(teamFormError({ ...valid, logo: "x".repeat(65) }), "图标不超过 64 字符。");
    assert.equal(teamFormError({ ...valid, logo: "x".repeat(64) }), null);
    assert.equal(teamFormError({ ...valid, instructions: "x".repeat(8193) }), "团队指令不超过 8192 字符。");
    assert.equal(teamFormError({ ...valid, instructions: "x".repeat(8192) }), null);
  });
});

describe("toTeamDraft", () => {
  it("seeds from a team row, mapping null logo/instructions to empty strings and copying memberIds", () => {
    const team: Team = { id: "t1", name: "T", logo: null, leadId: "bot_1", memberIds: ["bot_1"], instructions: null, revision: 3, createdAt: "c", updatedAt: "u", archivedAt: null };
    const draft = toTeamDraft(team);
    assert.deepEqual(draft, { id: "t1", name: "T", logo: "", leadId: "bot_1", memberIds: ["bot_1"], instructions: "" });
    // 拷贝防共享引用：改草稿成员不动 team 行。
    draft.memberIds.push("bot_2");
    assert.deepEqual(team.memberIds, ["bot_1"]);
  });

  it("keeps present logo/instructions verbatim", () => {
    const row: Team = { id: "t1", name: "T", logo: "🚀", leadId: "b", memberIds: ["b"], instructions: "守则", revision: 1, createdAt: "c", updatedAt: "u", archivedAt: null };
    const draft = toTeamDraft(row);
    assert.equal(draft.logo, "🚀");
    assert.equal(draft.instructions, "守则");
  });
});

describe("blankTeamDraft", () => {
  it("seeds an empty create form", () => {
    assert.deepEqual(blankTeamDraft(), { id: "", name: "", logo: "", leadId: "", memberIds: [], instructions: "" });
  });
});

describe("buildTeamWriteFields", () => {
  it("normalizes empty logo/instructions to null (update 面无 default——必须显式给出)", () => {
    const fields = buildTeamWriteFields({ ...valid, logo: "  ", instructions: "" });
    assert.deepEqual(fields, { id: "alpha", name: "Alpha", logo: null, leadId: "bot_1", memberIds: ["bot_1", "bot_2"], instructions: null });
  });

  it("trims id/name, keeps non-empty logo/instructions, and copies memberIds", () => {
    const draft: TeamDraft = { id: "  alpha  ", name: " Alpha ", logo: "🚀", leadId: "bot_1", memberIds: ["bot_1"], instructions: "守则" };
    const fields = buildTeamWriteFields(draft);
    assert.equal(fields.id, "alpha");
    assert.equal(fields.name, "Alpha");
    assert.equal(fields.logo, "🚀");
    assert.equal(fields.instructions, "守则");
    // 双向隔离：输出成员数组与草稿互不共享引用。
    fields.memberIds.push("bot_2");
    assert.deepEqual(draft.memberIds, ["bot_1"]);
    draft.memberIds.push("bot_3");
    assert.deepEqual(fields.memberIds, ["bot_1", "bot_2"]);
  });
});
