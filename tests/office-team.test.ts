import assert from "node:assert/strict";
import type { PaseoAgent } from "@getpaseo/client";
import { describe, it } from "node:test";
// 先注册字典（沿 client/register-locales.ts 入口惯例）：groupByBot 在调用时取词，
// 断言才能拿到渲染文本而非 fail-visible 的 key 本身。
import "../client/register-locales.ts";
import { layoutOffice, type Desk, type Office } from "../client/office-model.ts";
import { buildBotForest, groupByBot, seatedBotRoots, type BotSummary, type CrewNode, type TeamRef } from "../client/model.ts";

/**
 * F24 office team room（02 §3.6 拍板）：有 team 的 bot 进 team 房间（同一 team 的
 * bot 共用一个 `team:<id>` 房间），无 team 保持 bot 房间；座位不变量（createdAt/
 * parent 决定）不因分组改变。纯函数测试——只过 groupByBot + layoutOffice。
 */

let clock = 0;
function agent(overrides: Partial<PaseoAgent> & { id: string }): PaseoAgent {
  clock += 1;
  const createdAt = new Date(Date.parse("2026-10-13T00:00:00.000Z") + clock * 1_000).toISOString();
  return {
    provider: "claude",
    cwd: "/repo",
    workspaceId: "ws-a",
    model: "claude-opus-5",
    thinkingOptionId: null,
    createdAt,
    updatedAt: createdAt,
    lastUserMessageAt: null,
    status: "idle",
    activeTurn: null,
    capabilities: {} as PaseoAgent["capabilities"],
    currentModeId: null,
    availableModes: [],
    pendingPermissions: [],
    persistence: null,
    title: null,
    labels: {},
    ...overrides,
  } as PaseoAgent;
}

const chat = (id: string, botId: string) => agent({ id, labels: { "bots-plus.bot": botId } });

const bot = (id: string, team: string | null = null): [string, BotSummary] => [
  id,
  { id, name: `Bot ${id}`, title: `${id}-标题`, archived: false, team },
];

const team = (id: string, ...memberIds: string[]): TeamRef => ({ id, name: `${id}-队`, memberIds });

const rootsOf = (agents: PaseoAgent[]): CrewNode[] => seatedBotRoots(buildBotForest(agents, null));

/** 房间内相对座位（房间原点起算），按 (y, x) 排序即座位次序。 */
const seatOrder = (layout: Office, roomId: string): Array<[string, string]> => {
  const room = layout.rooms.find((entry) => entry.workspaceId === roomId) as NonNullable<Office["rooms"][number]>;
  return [...layout.desks.entries()]
    .filter(([id]) => layout.roomOf.get(id) === roomId)
    .map(([id, desk]) => [id, `${desk.cell.x - room.x},${desk.cell.y - room.y}`] as [string, string]);
};

const deskOf = (layout: Office, id: string): Desk => layout.desks.get(id) as Desk;

describe("office team room", () => {
  it("puts two bots of one team into one shared team room named after it", () => {
    const bots = new Map([bot("b1", "t1"), bot("b2", "t1")]);
    const groups = groupByBot(rootsOf([chat("b1-chat", "b1"), chat("b2-chat", "b2")]), bots, [team("t1", "b1", "b2")]);
    assert.deepStrictEqual(groups.map((group) => group.botId), ["team:t1"]);
    assert.strictEqual(groups[0]?.name, "团队 · t1-队");
    assert.deepStrictEqual(groups[0]?.roots.map((node) => node.agent.id).sort(), ["b1-chat", "b2-chat"]);
    const layout = layoutOffice(groups, { width: 40 });
    assert.strictEqual(layout.rooms.length, 1);
    assert.strictEqual(layout.rooms[0]?.workspaceId, "team:t1");
    assert.deepStrictEqual([...layout.desks.keys()].sort(), ["b1-chat", "b2-chat"]);
    // 同一 team 的两个 bot 共用同一个房间键。
    assert.deepStrictEqual(new Set([...layout.roomOf.values()]), new Set(["team:t1"]));
  });

  it("keeps a bot without a team in its own bot room", () => {
    const bots = new Map([bot("b1", "t1"), bot("b2", null)]);
    const groups = groupByBot(rootsOf([chat("b1-chat", "b1"), chat("b2-chat", "b2")]), bots, [team("t1", "b1")]);
    assert.deepStrictEqual(groups.map((group) => group.botId).sort(), ["b2", "team:t1"]);
    assert.strictEqual(groups.find((group) => group.botId === "b2")?.name, "b2-标题");
  });

  it("falls back to the bot room when the bot's team is not on the list (archived or not loaded)", () => {
    const bots = new Map([bot("b1", "t1")]);
    assert.deepStrictEqual(
      groupByBot(rootsOf([chat("b1-chat", "b1")]), bots, [team("t2", "b1")]).map((group) => group.botId),
      ["b1"],
    );
  });

  it("an empty teams list reproduces the current bot rooms exactly", () => {
    const bots = new Map([bot("b1", "t1"), bot("b2", null)]);
    const agents = [chat("b1-chat", "b1"), chat("b2-chat", "b2")];
    const baseline = groupByBot(rootsOf(agents), bots, null);
    for (const teams of [[], undefined]) {
      const groups = groupByBot(rootsOf(agents), bots, teams);
      assert.deepStrictEqual(groups.map((group) => group.botId), baseline.map((group) => group.botId));
      assert.deepStrictEqual(groups.map((group) => group.name), baseline.map((group) => group.name));
    }
  });

  it("team grouping keeps the seating invariant: createdAt orders the desks, a parent's sub-agent never takes one", () => {
    const bots = new Map([bot("b1", "t1"), bot("b2", "t1")]);
    // b1-chat 先建（fixture 时钟序）：合房后仍坐先桌——座位由 createdAt 决定，与分组无关。
    const sub = agent({ id: "b1-sub", labels: { "paseo.parent-agent-id": "b1-chat" } });
    const layout = layoutOffice(
      groupByBot(rootsOf([chat("b1-chat", "b1"), chat("b2-chat", "b2"), sub]), bots, [team("t1", "b1", "b2")]),
      { width: 40 },
    );
    assert.deepStrictEqual(seatOrder(layout, "team:t1").map(([id]) => id), ["b1-chat", "b2-chat"]);
    // 子代理不占桌（办公室只坐 chat，子代理由 panel 摆到 lounge）。
    assert.strictEqual(layout.desks.has("b1-sub"), false);
    // 桌位互不重叠，且都在房间内。
    const unique = new Set([...layout.desks.values()].map((desk) => `${desk.cell.x},${desk.cell.y}`));
    assert.strictEqual(unique.size, 2);
    for (const id of ["b1-chat", "b2-chat"]) {
      const desk = deskOf(layout, id);
      assert.deepStrictEqual(layout.roomOf.get(id), "team:t1");
      assert.ok(desk.cell.x >= (layout.rooms[0]?.x ?? 0) && desk.cell.y >= (layout.rooms[0]?.y ?? 0));
    }
  });

  it("R5: circuit-open member (boost by botId) boosts the whole team room to top urgency", () => {
    const bots = new Map([bot("b1", "t1"), bot("b2", "t1"), bot("b3", null)]);
    // boost 语义（office 线实现）=熔断 botId 集合；team 房任一成员命中→整房 urgency 0（roots.some(boost.has)）。
    const boost = new Set(["b1"]);
    const groups = groupByBot(
      rootsOf([chat("b1-chat", "b1"), chat("b2-chat", "b2"), chat("b3-chat", "b3")]),
      bots,
      [team("t1", "b1", "b2")],
      boost,
    );
    const teamRoomIndex = groups.findIndex((g) => g.workspaceId === "team:t1");
    const soloIndex = groups.findIndex((g) => g.workspaceId === "b3");
    assert.ok(teamRoomIndex >= 0 && soloIndex >= 0);
    assert.ok(teamRoomIndex < soloIndex, "boost 后 team 房（任一成员熔断）应排在普通 solo 房（urgency 2）之前");
  });
});
