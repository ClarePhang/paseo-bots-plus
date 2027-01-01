/** F24 teams 控制面 CRUD 测试：roster 校验 fail-closed（缺失/已归档/lead 不在册）/revision 乐观锁/archived 拒改/原子写/幂等读。
 *  惯例沿 registry.test.ts：tmp dir+最小 fixture；不 mock 文件层（真 fs）。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { botSchema, SAFE_ID } from "../shared/bot-schema.ts";
import { archiveBot, createBot } from "../server/registry.ts";
import { botTools } from "../server/askbot.ts";
import { TeamRosterError, TeamRevisionConflictError, archiveTeam, createTeam, readTeams, teamOfBot, updateTeam, validateRoster } from "../server/teams.ts";
import { EMPTY_TEAMS_FILE, TEAM_ID_PATTERN } from "../shared/teams-schema.ts";

function tmpRoot() {
  return fs.mkdtemp(path.join(os.tmpdir(), "bp-teams-"));
}

async function seedBots(dir: string, specs: Array<{ id: string; archived?: boolean }>) {
  await fs.mkdir(path.join(dir, "registry"), { recursive: true });
  for (const s of specs) {
    const bot = botSchema.parse({
      id: s.id,
      name: s.id,
      provider: "omp",
      model: "custom-gateway/glm-5.3-flash",
      archived: s.archived ?? false,
      createdAt: "2026-11-12T00:00:00.000Z",
      updatedAt: "2026-11-12T00:00:00.000Z",
    });
    await fs.writeFile(path.join(dir, "registry", `${s.id}.json`), JSON.stringify(bot), "utf8");
  }
}

const teamInput = { id: "alpha", name: "Alpha Team", logo: null, leadId: "bot-1", memberIds: ["bot-1", "bot-2"], instructions: null };

test("teams.create：roster 齐 → 建档 revision=1；teams.json 原子落盘可读回", async () => {
  const dir = await tmpRoot();
  await seedBots(dir, [{ id: "bot-1" }, { id: "bot-2" }]);
  const team = await createTeam(dir, teamInput);
  assert.equal(team.revision, 1);
  assert.equal(team.archivedAt, null);
  const back = await readTeams(dir);
  assert.equal(back.teams.length, 1);
  assert.equal(back.teams[0]!.id, "alpha");
});

test("teams roster fail-closed：缺失 bot/已归档 bot/lead 不在册 → TeamRosterError 且零落盘", async () => {
  const dir = await tmpRoot();
  // bot-gone 故意不 seed（missing 面）；bot-dead 已归档。
  await seedBots(dir, [{ id: "bot-1" }, { id: "bot-dead", archived: true }]);
  // memberIds 指向不存在 bot
  await assert.rejects(() => createTeam(dir, { ...teamInput, memberIds: ["bot-1", "bot-gone"] }), TeamRosterError);
  // memberIds 指向已归档 bot
  await assert.rejects(() => createTeam(dir, { ...teamInput, memberIds: ["bot-1", "bot-dead"] }), TeamRosterError);
  // leadId 不在 memberIds
  await assert.rejects(() => createTeam(dir, { ...teamInput, leadId: "bot-9" }), TeamRosterError);
  // 校验失败零落盘（写层 fail-closed：teams.json 不存在）
  await fs.access(path.join(dir, "teams.json")).then(() => assert.fail("teams.json 不应存在"), () => {});
});

test("validateRoster 纯函数：空 bots 清单=全缺失（fail-closed）", () => {
  assert.throws(() => validateRoster("t", { leadId: "bot-1", memberIds: ["bot-1"] }, []), TeamRosterError);
});

test("teams.update：revision 乐观锁冲突 → TeamRevisionConflictError；roster 变更重新校验", async () => {
  const dir = await tmpRoot();
  await seedBots(dir, [{ id: "bot-1" }, { id: "bot-2" }, { id: "bot-3" }]);
  const team = await createTeam(dir, teamInput);
  await assert.rejects(
    () => updateTeam(dir, { id: "alpha", name: "X" }, team.revision + 99),
    TeamRevisionConflictError,
  );
  // roster 扩到 bot-3（存在）→ 成功且 revision+1
  const next = await updateTeam(dir, { id: "alpha", memberIds: ["bot-1", "bot-2", "bot-3"] }, team.revision);
  assert.equal(next.revision, 2);
  // roster 改为不存在 bot → 拒
  await assert.rejects(() => updateTeam(dir, { id: "alpha", memberIds: ["bot-1", "ghost"] }, next.revision), TeamRosterError);
});

test("teams.archive：置 archivedAt；归档后 update 拒改、teamOfBot 不再映射、archive 幂等 false", async () => {
  const dir = await tmpRoot();
  await seedBots(dir, [{ id: "bot-1" }, { id: "bot-2" }]);
  const team = await createTeam(dir, teamInput);
  assert.ok(await archiveTeam(dir, "alpha"));
  // 状态变化递增 revision；幂等 false 不空涨 revision
  assert.equal((await readTeams(dir)).teams[0]!.revision, team.revision + 1);
  assert.equal(await archiveTeam(dir, "alpha"), false);
  assert.equal((await readTeams(dir)).teams[0]!.revision, team.revision + 1);
  await assert.rejects(() => updateTeam(dir, { id: "alpha", name: "X" }, team.revision + 1), /已归档/);
  const file = await readTeams(dir);
  assert.notEqual(file.teams[0]!.archivedAt, null);
  assert.equal(teamOfBot(file, "bot-1"), null, "归档 team 不参与 bot→team 映射");
});

test("teamOfBot：未归档 team 映射 bot→team；多 team 首个未归档命中；无 team → null", async () => {
  const dir = await tmpRoot();
  await seedBots(dir, [{ id: "bot-1" }, { id: "bot-2" }, { id: "bot-3" }]);
  await createTeam(dir, { ...teamInput, id: "t1", memberIds: ["bot-1"] });
  const file = await readTeams(dir);
  assert.equal(teamOfBot(file, "bot-1")!.id, "t1");
  assert.equal(teamOfBot(file, "bot-3"), null);
});

test("readTeams：缺文件 → EMPTY_TEAMS_FILE（schemaVersion=1,teams=[]）", async () => {
  const dir = await tmpRoot();
  assert.deepEqual(await readTeams(dir), EMPTY_TEAMS_FILE);
});

test("teams.create：id 重复拒绝；坏 id（路径段字符）拒绝", async () => {
  const dir = await tmpRoot();
  await seedBots(dir, [{ id: "bot-1" }, { id: "bot-2" }]);
  await createTeam(dir, teamInput);
  await assert.rejects(() => createTeam(dir, teamInput), /已存在/);
  await assert.rejects(() => createTeam(dir, { ...teamInput, id: "../escape" }), /安全字符|路径段/);
  await assert.rejects(() => createTeam(dir, { ...teamInput, id: "" }), /安全字符|路径段/);
});

test("T1：部分 update 不冲 logo/instructions（patch 无 default 面）", async () => {
  const dir = await tmpRoot();
  await seedBots(dir, [{ id: "bot-1" }, { id: "bot-2" }]);
  await createTeam(dir, { ...teamInput, logo: "🦊", instructions: "keep me" });
  const next = await updateTeam(dir, { id: "alpha", name: "Renamed" }, 1);
  assert.equal(next.name, "Renamed");
  assert.equal(next.logo, "🦊", "部分更新必须保留 logo");
  assert.equal(next.instructions, "keep me", "部分更新必须保留 instructions");
  // 显式置 null 才清空
  const cleared = await updateTeam(dir, { id: "alpha", logo: null }, next.revision);
  assert.equal(cleared.logo, null);
  assert.equal(cleared.instructions, "keep me");
});

test("T2：并发 create 不丢 team（串行队列）", async () => {
  const dir = await tmpRoot();
  await seedBots(dir, [{ id: "bot-1" }, { id: "bot-2" }, { id: "bot-3" }, { id: "bot-4" }]);
  await Promise.all([
    createTeam(dir, { ...teamInput, id: "t1", memberIds: ["bot-1"], leadId: "bot-1" }),
    createTeam(dir, { ...teamInput, id: "t2", memberIds: ["bot-2"], leadId: "bot-2" }),
  ]);
  const file = await readTeams(dir);
  assert.deepEqual(file.teams.map((t) => t.id).sort(), ["t1", "t2"], "并行 create 两条都必须落盘");
});

test("T6：成员跨 team 重叠拒绝（bot.team 单值语义）；已归档 team 不占位", async () => {
  const dir = await tmpRoot();
  await seedBots(dir, [{ id: "bot-1" }, { id: "bot-2" }, { id: "bot-3" }]);
  await createTeam(dir, { ...teamInput, id: "t1", memberIds: ["bot-1"] });
  await assert.rejects(
    () => createTeam(dir, { ...teamInput, id: "t2", memberIds: ["bot-2", "bot-1"], leadId: "bot-2" }),
    /已属其它未归档 team：bot-1→t1/,
  );
  // 归档 t1 后成员释放
  await archiveTeam(dir, "t1");
  const t2 = await createTeam(dir, { ...teamInput, id: "t2", memberIds: ["bot-2", "bot-1"], leadId: "bot-2" });
  assert.equal(t2.id, "t2");
});

test("T3：botTools.list_bots 输出含 team 字段（生产装配面=botTools 非 spikeTools）", async () => {
  const port = new Proxy({}, { get: () => () => { throw new Error("not used in this test"); } }) as never;
  const list = botTools(port).find((tool) => tool.name === "list_bots");
  assert.ok(list, "botTools 必须含 list_bots");
  const out = await list.run({}, { botId: "bot-1", agentId: "a1", listBots: async () => [
    { id: "bot-2", name: "B2", title: "", description: "", provider: "omp", model: null, archived: false, team: "t9" },
  ] } as never);
  const parsed = JSON.parse(out) as Array<Record<string, unknown>>;
  assert.deepEqual(Object.keys(parsed[0]!).sort(), ["description", "id", "model", "name", "provider", "team", "title"]);
  assert.equal(parsed[0]!.team, "t9");
});

test("P3-1：TEAM_ID_PATTERN 与 bot SAFE_ID 同源（别名 re-export，无双词表）", () => {
  assert.equal(TEAM_ID_PATTERN, SAFE_ID, "team id 与 bot id 同为路径段边界校验，必须同一 regex 实例");
});

test("teams.archive 可逆恢复：archived=false 恢复 archivedAt/映射，幂等 false；成员被占或失效时恢复 fail-closed", async () => {
  const dir = await tmpRoot();
  await seedBots(dir, [{ id: "bot-1" }, { id: "bot-2" }]);
  const team = await createTeam(dir, teamInput);
  assert.equal(await archiveTeam(dir, "alpha", true), true);
  assert.equal(await archiveTeam(dir, "alpha", false), true, "归档 team 恢复成功");
  const file = await readTeams(dir);
  assert.equal(file.teams[0]!.archivedAt, null);
  assert.equal(teamOfBot(file, "bot-1")?.id, "alpha", "恢复后 teamOfBot 重新映射");
  assert.equal(file.teams[0]!.revision, team.revision + 2, "归档与恢复状态变化各递增一次 revision");
  assert.equal(await archiveTeam(dir, "alpha", false), false, "未归档再恢复幂等返回 false");
  const restored = await updateTeam(dir, { id: "alpha", name: "恢复后可编辑" }, file.teams[0]!.revision);
  assert.equal(restored.name, "恢复后可编辑", "恢复后 update 可用");

  // 归档期间成员被分进另一未归档 team → 恢复撞成员唯一占位，fail-closed
  assert.equal(await archiveTeam(dir, "alpha", true), true);
  const beta = await createTeam(dir, { ...teamInput, id: "beta", leadId: "bot-2", memberIds: ["bot-2"] });
  await updateTeam(dir, { id: "beta", memberIds: ["bot-1", "bot-2"] }, beta.revision);
  await assert.rejects(() => archiveTeam(dir, "alpha", false), /已属其它未归档 team/);
  assert.notEqual((await readTeams(dir)).teams.find((t) => t.id === "alpha")!.archivedAt, null, "失败恢复不落盘");

  // 恢复前成员 bot 不存在/已归档 → roster fail-closed
  const dir2 = await tmpRoot();
  await seedBots(dir2, [{ id: "bot-1" }, { id: "bot-2" }]);
  await createTeam(dir2, teamInput);
  await archiveTeam(dir2, "alpha", true);
  assert.equal(await archiveBot(path.join(dir2, "registry"), "bot-1"), true);
  await assert.rejects(() => archiveTeam(dir2, "alpha", false), TeamRosterError);
});

test("M3：memberIds/leadId 路径穿越纵深防御——create/update/restore/validateRoster 拒绝且零磁盘写", async () => {
  const dir = await tmpRoot();
  await seedBots(dir, [{ id: "bot-1" }, { id: "bot-2" }]);
  const traversal = "../bots/b1/workspace/poc";
  await assert.rejects(() => createTeam(dir, { ...teamInput, memberIds: ["bot-1", traversal] }), /路径段|安全字符/);
  await assert.rejects(() => createTeam(dir, { ...teamInput, leadId: traversal }), /路径段|安全字符/);
  assert.equal(await fs.stat(path.join(dir, "teams.json")).catch(() => null), null, "create 非法成员零落盘");

  await createTeam(dir, teamInput);
  await assert.rejects(() => updateTeam(dir, { id: "alpha", memberIds: [traversal] }, 1), /路径段|安全字符/);
  await assert.rejects(() => updateTeam(dir, { id: "alpha", leadId: traversal }, 1), /路径段|安全字符/);
  assert.equal((await readTeams(dir)).teams[0]!.revision, 1, "update 非法成员未落盘 revision 不变");

  assert.equal(await archiveTeam(dir, "alpha", true), true);
  await assert.rejects(() => archiveTeam(dir, "../escape", true), /路径段/);
  assert.throws(() => validateRoster("t", { leadId: "bot-1", memberIds: [traversal] }, [{ id: traversal, archived: false }]), /路径段/);
  assert.equal(await fs.stat(path.join(path.dirname(dir), "bots")).catch(() => null), null, "未越目录读取/写入 bots 目录");
});
