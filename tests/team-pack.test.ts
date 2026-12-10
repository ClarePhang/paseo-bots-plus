/** F31 团队包解析/导入测试：剥密钥、自包含校验、与 registry/teams 的端到端创建。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseTeamPack } from "../server/team-pack.ts";
import { createBot } from "../server/registry.ts";
import { createTeam, readTeamsSafe } from "../server/teams.ts";

const NOW = "2026-12-09T00:00:00.000Z";

function botRaw(id: string) {
  return {
    id,
    name: id,
    provider: "claude",
    model: "opus",
    createdAt: "2020-01-01T00:00:00.000Z",
    updatedAt: "2020-01-01T00:00:00.000Z",
    flags: { F22: true },
    channels: { telegram: { token: "SECRET" } },
    workspaceId: "ws-1",
    primaryChatId: "chat-1",
    archived: true,
    pinned: true,
  };
}

function pack(over: Record<string, unknown> = {}) {
  return JSON.stringify({
    format: "bots-plus-team-pack",
    version: 1,
    team: { id: "team-a", name: "Team A", leadId: "bot-a", memberIds: ["bot-a", "bot-b"], instructions: "hi" },
    bots: [botRaw("bot-a"), botRaw("bot-b")],
    ...over,
  });
}

test("解析：flags 清空、channels 剥密钥、运行态复位、时间戳重写", () => {
  const parsed = parseTeamPack(pack(), NOW);
  assert.equal(parsed.bots.length, 2);
  for (const bot of parsed.bots) {
    assert.deepEqual(bot.flags, {}, "导入默认全关");
    assert.deepEqual(bot.channels, {}, "剥渠道密钥");
    assert.deepEqual(bot.alwaysAllow, [], "剥工具预授权");
    assert.deepEqual(bot.appRules, {}, "剥应用授权");
    assert.deepEqual(bot.mcpServerIds, [], "剥 MCP 授权");
    assert.deepEqual(bot.skillIds, [], "剥技能授权");
    assert.equal(bot.contactBots, "ask");
    assert.equal(bot.cwd, null);
    assert.equal(bot.workspaceId, null);
    assert.equal(bot.primaryChatId, null);
    assert.equal(bot.archived, false);
    assert.equal(bot.pinned, false);
    assert.equal(bot.createdAt, NOW);
  }
});

test("自包含校验：memberIds 与 bots 不一致 / lead 不在成员 / 重复成员 / 非法 bot 一律拒绝", () => {
  assert.throws(() => parseTeamPack(pack({ team: { id: "t", name: "t", leadId: "bot-a", memberIds: ["bot-a"] } }), NOW), /不在 memberIds|不一致/);
  assert.throws(
    () => parseTeamPack(pack({ team: { id: "t", name: "t", leadId: "ghost", memberIds: ["bot-a", "bot-b"] } }), NOW),
    /leadId 不在 memberIds/,
  );
  assert.throws(
    () => parseTeamPack(pack({ team: { id: "t", name: "t", leadId: "bot-a", memberIds: ["bot-a", "bot-a"] } }), NOW),
    /重复/,
  );
  assert.throws(() => parseTeamPack(pack({ bots: [botRaw("bot-a")] }), NOW), /不在 memberIds|数量/);
  assert.throws(() => parseTeamPack("not json", NOW), /合法 JSON/);
  // 铁律 2：routines >20 的 bot 拒绝
  const bad = botRaw("bot-a");
  const parsedBad = { ...bad, routines: Array.from({ length: 21 }, (_, i) => ({ id: `r${i}`, name: "r", prompt: "p", schedule: { daily: { time: "09:00", weekdays: [1] } }, enabled: true })) };
  assert.throws(
    () => parseTeamPack(pack({ bots: [parsedBad, botRaw("bot-b")] }), NOW),
    /routines 超过 20/,
  );
});

test("端到端：解析后创建 bots + team，roster 校验通过", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bp-pack-"));
  const registryDir = path.join(root, "registry");
  const parsed = parseTeamPack(pack(), NOW);
  for (const bot of parsed.bots) await createBot(registryDir, bot);
  const team = await createTeam(root, parsed.team);
  assert.equal(team.id, "team-a");
  assert.deepEqual(team.memberIds, ["bot-a", "bot-b"]);
  const file = await readTeamsSafe(root);
  assert.equal(file.teams.length, 1);
});
