import assert from "node:assert/strict";
import type { PaseoAgent, PaseoWorkspace } from "@getpaseo/client";
import { describe, it } from "node:test";
import {
  BREAK_DWELL_MIN_MS,
  DESK_HEIGHT,
  DESK_WIDTH,
  LOUNGE_MAX_WIDTH,
  MAX_POD_COLUMNS,
  MIN_ROOM_WIDTH,
  PANTRY_MAX_WIDTH,
  WANDER_MS,
  assignBreaks,
  boardEntries,
  botRoutineStatus,
  breakStretch,
  circuitOpenBots,
  fitZones,
  gradeFailure,
  layoutOffice,
  nextPresenceChange,
  parseRoutineRunRecord,
  presenceOf,
  presences,
  routinePropState,
  shareOffice,
  sharePresences,
  type Office,
  type Rect,
  type Room,
  type RoutineRunRecord,
} from "../client/office-model.ts";
import {
  botRoleOf,
  botVisitors,
  buildBotForest,
  buildForest,
  flatten,
  crewState,
  groupByBot,
  groupByWorkspace,
  seatedBotRoots,
  visitorSpots,
  type BotSummary,
  type CrewState,
} from "../client/model.ts";

/**
 * Ported from agent-lobby@0.1.6 `tests/office-model.test.ts` (vitest → node:test + assert).
 * One departure remains: the `candidatesOf` describe block is still dropped — it tests
 * `client/feed-plan.ts` directly, and the count stays at the original 45 here.
 * The forest/grouping fixtures are gone: they come from `client/model.ts` now.
 */
// ---- fixtures over the office model ----

let clock = 0;
function agent(overrides: Partial<PaseoAgent> & { id: string }, parent?: string): PaseoAgent {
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
    labels: parent ? { "paseo.parent-agent-id": parent } : {},
    ...overrides,
  } as PaseoAgent;
}

function office(agents: PaseoAgent[], width: number): Office {
  return layoutOffice(groupByWorkspace(buildForest(agents, null), new Map()), { width });
}

const cells = (layout: Office) => new Map([...layout.desks].map(([id, desk]) => [id, `${desk.cell.x},${desk.cell.y}`]));
const inside = (inner: Rect, outer: Rect) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

/** A root, its child, that child's three children, plus two agents on their own. */
function crew(): PaseoAgent[] {
  return [
    agent({ id: "boss", labels: { "ghostline/role": "overseer" } }),
    agent({ id: "lead", labels: { "ghostline/role": "nexus", "paseo.parent-agent-id": "boss" } }),
    agent({ id: "solo-1" }),
    agent({ id: "dev-a" }, "lead"),
    agent({ id: "dev-b" }, "lead"),
    agent({ id: "solo-2" }),
    agent({ id: "dev-c" }, "lead"),
  ];
}

describe("layoutOffice", () => {
  it("gives every agent who is in one desk, inside its pod, inside its room, overlapping nobody", () => {
    for (const width of [9, 13, 20, 31, 48, 120]) {
      const agents = [...crew(), agent({ id: "elsewhere", workspaceId: "ws-b" }), agent({ id: "third", workspaceId: "ws-c" })];
      const layout = office(agents, width);
      assert.strictEqual(layout.desks.size, agents.length);
      assert.strictEqual(new Set(cells(layout).values()).size, agents.length);
      for (const room of layout.rooms) {
        assert.ok(room.x >= 0);
        assert.ok(room.x + room.width <= layout.width);
        assert.ok(room.y + room.height <= layout.height);
        assert.ok(inside(room.lounge, room));
        assert.ok(inside(room.header, room));
        assert.ok(inside(room.lounge.walkway, room));
        for (const pod of room.pods) {
          assert.ok(inside(pod, room));
          assert.ok(pod.x > room.corridorX);
          for (const team of pod.teams) {
            assert.ok(inside(team.area, pod));
            for (const desk of team.desks) {
              assert.ok(inside({ ...desk.cell, width: DESK_WIDTH, height: DESK_HEIGHT }, team.area));
            }
          }
          // Desks and zones never share a tile.
          for (const zone of room.zones) {
            const apart = pod.x + pod.width <= zone.x || zone.x + zone.width <= pod.x || pod.y + pod.height <= zone.y || zone.y + zone.height <= pod.y;
            assert.ok(apart);
          }
        }
        for (const zone of room.zones) {
          assert.ok(inside(zone, room));
          assert.ok(zone.x > room.corridorX);
          for (const spot of zone.spots) assert.ok(inside({ ...spot, width: 1, height: 1 }, room));
        }
      }
      for (const a of layout.rooms) {
        for (const b of layout.rooms) {
          if (a === b) continue;
          // Neighbours share a wall, one tile thick, and nothing more.
          const apart =
            a.x + a.width - 1 <= b.x || b.x + b.width - 1 <= a.x || a.y + a.height - 1 <= b.y || b.y + b.height - 1 <= a.y;
          assert.ok(apart);
        }
      }
    }
  });

  it("seats a crew as teams: the root with its children, then each lead's children", () => {
    const layout = office(crew(), 48);
    const room = layout.rooms[0];
    const pod = room?.pods.find((entry) => entry.rootId === "boss");
    assert.deepStrictEqual(pod?.teams.map((team) => [team.leadId, team.desks.map((desk) => desk.agentId)]), [
      ["boss", ["boss", "lead"]],
      ["lead", ["dev-a", "dev-b", "dev-c"]],
    ]);
    assert.partialDeepStrictEqual(layout.desks.get("dev-b"), {
      seatKey: "boss/lead/1",
      rootId: "boss",
      parentId: "lead",
      leadId: "lead",
      depth: 2,
      role: null,
      remote: false,
    });
    assert.partialDeepStrictEqual(layout.desks.get("lead"), { leadId: "boss", role: "Nexus", depth: 1 });
    assert.partialDeepStrictEqual(layout.desks.get("boss"), { seatKey: "boss/boss/0", parentId: null });
    assert.deepStrictEqual(room?.pods.filter((entry) => entry.width === DESK_WIDTH).map((entry) => entry.rootId), ["solo-1", "solo-2"]);
    const desk = layout.desks.get("dev-a");
    assert.deepStrictEqual(desk?.seat, { x: (desk?.cell.x ?? 0) + 0.5, y: (desk?.cell.y ?? 0) + 1 });
    // It stands where it sat: in front of its own chair, in nobody's way.
    assert.deepStrictEqual(desk?.stand, desk?.seat);
    assert.strictEqual(desk?.aisleY, (desk?.cell.y ?? 0) + 2);
  });

  it("does not move anyone when states change short of closing", () => {
    const agents = crew();
    const before = cells(office(agents, 48));
    const shaken = agents.map((entry, index) => ({
      ...entry,
      status: (["running", "error", "idle", "idle"] as const)[index % 4],
      requiresAttention: index % 2 === 0,
      attentionReason: index % 2 === 0 ? ("finished" as const) : null,
      updatedAt: new Date(Date.parse(entry.updatedAt) + index * 77_000).toISOString(),
    })) as PaseoAgent[];
    assert.deepStrictEqual(cells(office(shaken, 48)), before);
    // The forest hands its nodes over in state order; the office must not care.
    assert.deepStrictEqual(cells(office([...shaken].reverse(), 48)), before);
  });

  it("keeps everybody's seat key when agents arrive: a new teammate, a new team, a new solo, a new room", () => {
    const agents = crew();
    const keys = (layout: Office) => new Map([...layout.desks].map(([id, desk]) => [id, desk.seatKey]));
    const before = keys(office(agents, 48));
    const grown = office(
      [
        ...agents,
        agent({ id: "dev-d" }, "lead"),
        agent({ id: "helper" }, "dev-a"),
        agent({ id: "solo-3" }),
        agent({ id: "other-room", workspaceId: "ws-b" }),
      ],
      48,
    );
    const after = keys(grown);
    for (const [id, key] of before) assert.strictEqual(after.get(id), key);
    assert.partialDeepStrictEqual(grown.desks.get("helper"), { leadId: "dev-a", seatKey: "boss/dev-a/0" });
    // dev-a now leads a team and still has the seat it had.
    assert.strictEqual(grown.desks.get("dev-a")?.seatKey, "boss/lead/0");
    assert.strictEqual(grown.desks.get("dev-d")?.seatKey, "boss/lead/3");
  });

  it("orders rooms by their oldest crew, not by urgency", () => {
    const calm = agent({ id: "calm", workspaceId: "ws-old" });
    const urgent = agent({ id: "urgent", workspaceId: "ws-new", status: "error" });
    const groups = groupByWorkspace(buildForest([calm, urgent], null), new Map());
    assert.strictEqual(groups[0]?.workspaceId, "ws-new");
    const layout = layoutOffice(groups, { width: 30 });
    assert.deepStrictEqual(layout.rooms.map((room) => [room.workspaceId, room.urgency]), [
      ["ws-old", 2],
      ["ws-new", 1],
    ]);
    assert.strictEqual(layout.roomOf.get("urgent"), "ws-new");
  });

  it("keeps a child that runs in another workspace in its crew's room and marks it remote", () => {
    const layout = office([agent({ id: "root" }), agent({ id: "away", workspaceId: "ws-b" }, "root")], 30);
    assert.strictEqual(layout.rooms.length, 1);
    assert.partialDeepStrictEqual(layout.desks.get("away"), { remote: true, rootId: "root" });
    assert.strictEqual(layout.desks.get("root")?.remote, false);
  });

  it("never lets two rooms share more than a wall, whatever their sizes and the width", () => {
    const sizes = [1, 9, 3, 14, 2, 6, 1, 11, 4, 1, 7];
    const agents = sizes.flatMap((count, room) =>
      Array.from({ length: count }, (_, seat) => agent({ id: `r${room}-${seat}`, workspaceId: `ws-${String(room).padStart(2, "0")}` })),
    );
    let layout: Office = office([], 10);
    for (let width = 10; width <= 90; width += 7) {
      layout = office(agents, width);
      assert.strictEqual(layout.rooms.length, sizes.length);
      for (const a of layout.rooms) {
        assert.ok(a.x + a.width <= layout.width);
        for (const b of layout.rooms) {
          if (a === b) continue;
          const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
          const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
          // They overlap, if at all, by one tile in one direction: the wall between them.
          assert.ok(across <= 1 || down <= 1);
        }
      }
      // The building follows the rooms: each column goes down as far as its lowest room and no further.
      const depth = layout.building?.depth ?? [];
      assert.strictEqual(depth.length, Math.max(...layout.rooms.map((room) => room.x + room.width)));
      depth.forEach((bottom, column) => {
        const over = layout.rooms.filter((room) => room.x <= column && column < room.x + room.width);
        assert.strictEqual(bottom, Math.max(...over.map((room) => room.y + room.height)));
      });
      assert.strictEqual(Math.max(...depth), layout.height);
    }
    assert.strictEqual(layoutOffice([], { width: 40 }).building, null);
  });

  it("makes a room as large as what it holds, never wider than it is offered", () => {
    const solo = office([agent({ id: "one" })], 40).rooms[0];
    const five = office(crew().slice(0, 5), 40).rooms[0];
    const many = office(Array.from({ length: 18 }, (_, index) => agent({ id: `s${index}` })), 40).rooms[0];
    if (!solo || !five || !many) throw new Error("fixture");
    const area = (room: Rect) => room.width * room.height;
    assert.ok(area(solo) < area(five));
    assert.ok(area(five) < area(many));
    assert.ok(solo.width < 40);
    // A small crew in a wide pane: pantry and lounge beside the desks, against the top wall.
    assert.ok(solo.zonesBeside);
    assert.ok(solo.zones.every((zone) => zone.y === solo.floorTop));
    // The same crew in a narrow pane: under the desks.
    const narrow = office([agent({ id: "one" })], 9).rooms[0];
    assert.strictEqual(narrow?.zonesBeside, false);
    assert.ok(narrow && narrow.width <= 9);
    assert.ok(narrow.zones.every((zone) => zone.y > narrow.floorTop));
    for (const width of [9, 12, 20, 40]) {
      for (const room of office(Array.from({ length: 18 }, (_, index) => agent({ id: `w${width}-${index}` })), width).rooms) {
        assert.ok(room.width <= width);
      }
    }
  });

  it("builds one floor plan: rooms against the top, beside a neighbour, or under one, sharing its wall", () => {
    const agents = ["ws-a", "ws-b", "ws-c", "ws-d", "ws-e"].flatMap((workspaceId, index) =>
      Array.from({ length: 1 + index * 2 }, (_, seat) => agent({ id: `${workspaceId}-${seat}`, workspaceId })),
    );
    const layout = office(agents, 40);
    assert.strictEqual(layout.rooms.length, 5);
    for (const room of layout.rooms) {
      // Its top wall is the top of the plan or somebody's bottom wall.
      const resting = room.y === 0 || layout.rooms.some((other) => other !== room && other.y + other.height - 1 === room.y && other.x < room.x + room.width && room.x < other.x + other.width);
      assert.ok(resting);
    }
    // More than one room to a row where they fit.
    assert.ok(new Set(layout.rooms.map((room) => room.y)).size < 5);
    // Stacked when the plan is only one room wide.
    const stacked = office(agents, 12);
    assert.strictEqual(new Set(stacked.rooms.map((room) => room.y)).size, 5);
    for (let index = 1; index < stacked.rooms.length; index += 1) {
      const above = stacked.rooms[index - 1] as Room;
      assert.strictEqual(stacked.rooms[index]?.y, above.y + above.height - 1);
    }
  });

  it("fits a narrow pane and reports a width too narrow to hold a desk", () => {
    const phone = office(crew(), 13);
    assert.strictEqual(phone.width, 13);
    assert.strictEqual(phone.cramped, false);
    assert.strictEqual(phone.rooms.length, 1);
    assert.ok(phone.rooms[0] && phone.rooms[0].width <= 13);
    const tiny = office(crew(), 3);
    assert.strictEqual(tiny.cramped, true);
    assert.strictEqual(tiny.width, MIN_ROOM_WIDTH);
    assert.strictEqual(tiny.desks.size, 7);
    assert.strictEqual(new Set([...tiny.desks.values()].map((desk) => desk.cell.x)).size, 1);
  });

  it("holds one workspace of seventy agents in a deep tree without losing or overlapping any", () => {
    const agents = [agent({ id: "root" })];
    for (let lead = 0; lead < 6; lead += 1) {
      agents.push(agent({ id: `lead-${lead}` }, lead === 0 ? "root" : `lead-${lead - 1}`));
      for (let member = 0; member < 9; member += 1) agents.push(agent({ id: `m-${lead}-${member}` }, `lead-${lead}`));
    }
    for (let solo = 0; solo < 9; solo += 1) agents.push(agent({ id: `solo-${solo}` }));
    assert.strictEqual(agents.length, 70);
    for (const width of [13, 200]) {
      const layout = office(agents, width);
      assert.strictEqual(layout.desks.size, 70);
      assert.strictEqual(new Set(cells(layout).values()).size, 70);
      assert.strictEqual(layout.rooms[0]?.agentCount, 70);
      assert.strictEqual(layout.desks.get("m-5-8")?.depth, 7);
      const pod = layout.rooms[0]?.pods.find((entry) => entry.rootId === "root");
      assert.ok(pod && pod.width <= MAX_POD_COLUMNS * DESK_WIDTH);
      assert.strictEqual(pod?.teams.length, 7);
    }
  });

  it("keeps a free corridor inside the left wall, from the door down to the walkway", () => {
    for (const width of [13, 40]) {
      const layout = office(crew(), width);
      const room = layout.rooms[0];
      if (!room) throw new Error("fixture");
      assert.strictEqual(room.corridorX, room.x + 1);
      assert.deepStrictEqual(room.door, { x: room.corridorX, y: room.floorTop - 1 });
      for (const desk of layout.desks.values()) assert.ok(desk.cell.x > room.corridorX);
      assert.strictEqual(room.lounge.walkway.x, room.corridorX);
      assert.strictEqual(room.lounge.walkway.x + room.lounge.walkway.width, room.x + room.width - 1);
    }
  });

  it("is empty for no agents", () => {
    assert.partialDeepStrictEqual(layoutOffice([], { width: 40 }), { rooms: [], height: 0, cramped: false });
  });
});

describe("closed agents", () => {
  const closed = (list: PaseoAgent[], ...ids: string[]) =>
    list.map((entry) => (ids.includes(entry.id) ? ({ ...entry, status: "closed" } as PaseoAgent) : entry));
  const keys = (layout: Office) => Object.fromEntries([...layout.desks].map(([id, desk]) => [id, desk.seatKey]));

  it("have no desk: the room lists them, oldest first, at a cabinet of its own", () => {
    const layout = office(closed(crew(), "dev-b", "solo-1"), 40);
    const room = layout.rooms[0];
    if (!room) throw new Error("fixture");
    assert.strictEqual(layout.desks.has("dev-b"), false);
    assert.strictEqual(layout.desks.has("solo-1"), false);
    assert.strictEqual(layout.desks.size, 5);
    assert.strictEqual(room.agentCount, 5);
    assert.deepStrictEqual(room.closed?.ids, ["solo-1", "dev-b"]);
    // Their cabinet stands on a tile of its own, against the wall at the end of the zones.
    const at = room.closed?.at ?? { x: -1, y: -1 };
    assert.ok(inside({ ...at, width: 1, height: 1 }, room));
    assert.ok(room.lounge.wall && inside({ ...at, width: 1, height: 1 }, room.lounge.wall));
    const occupied = [
      ...room.zones.flatMap((zone) => zone.props.map((item) => `${item.x},${item.y}`)),
      ...room.zones.flatMap((zone) => zone.spots.map((spot) => `${spot.x},${spot.y}`)),
      ...[...layout.desks.values()].map((desk) => `${desk.cell.x},${desk.cell.y}`),
    ];
    assert.ok(!occupied.includes(`${at.x},${at.y}`));
    assert.ok(at.x < room.x + room.width - 1);
    // They still belong to the room.
    assert.strictEqual(layout.roomOf.get("dev-b"), room.workspaceId);
    assert.strictEqual(office(crew(), 40).rooms[0]?.closed, null);
  });

  it("free their desk: teammates seated after them sit one desk up, and nobody else changes seat", () => {
    const before = keys(office(crew(), 40));
    const after = keys(office(closed(crew(), "dev-a"), 40));
    assert.strictEqual(after["dev-b"], "boss/lead/0");
    assert.strictEqual(after["dev-c"], "boss/lead/1");
    for (const id of ["boss", "lead", "solo-1", "solo-2"]) assert.strictEqual(after[id], before[id]);
    assert.strictEqual(after["dev-a"], undefined);
  });

  it("keep their desk while they are still walking out", () => {
    const leaving = layoutOffice(groupByWorkspace(buildForest(closed(crew(), "dev-a"), null), new Map()), {
      width: 40,
      holding: new Set(["dev-a"]),
    });
    assert.deepStrictEqual(keys(leaving), keys(office(crew(), 40)));
    assert.deepStrictEqual(cells(leaving), cells(office(crew(), 40)));
    assert.strictEqual(leaving.rooms[0]?.closed, null);
  });

  it("never leave two agents at one desk, nor send anyone further from the head of the row, however fast they close", () => {
    const team = [agent({ id: "lead" }), ...Array.from({ length: 8 }, (_, index) => agent({ id: `m${index}` }, "lead"))];
    const index = (layout: Office, id: string) => Number(layout.desks.get(id)?.seatKey.split("/").pop());
    let gone: string[] = [];
    let previous = office(team, 40);
    for (const next of ["m2", "m5", "m0", "m7", "m3"]) {
      gone = [...gone, next];
      const layout = office(closed(team, ...gone), 40);
      assert.strictEqual(new Set(cells(layout).values()).size, layout.desks.size);
      assert.strictEqual(layout.desks.size, team.length - gone.length);
      for (const id of layout.desks.keys()) {
        assert.ok(index(layout, id) <= index(previous, id));
        assert.ok(index(previous, id) - index(layout, id) <= 1);
      }
      previous = layout;
    }
    assert.deepStrictEqual(previous.rooms[0]?.closed?.ids, ["m0", "m2", "m3", "m5", "m7"]);
  });

  it("leave their team in place when a lead closes", () => {
    const layout = office(closed(crew(), "lead"), 40);
    const pod = layout.rooms[0]?.pods.find((entry) => entry.rootId === "boss");
    assert.deepStrictEqual(pod?.teams.map((team) => [team.leadId, team.desks.map((desk) => desk.agentId)]), [
      ["boss", ["boss"]],
      ["lead", ["dev-a", "dev-b", "dev-c"]],
    ]);
    assert.deepStrictEqual(layout.rooms[0]?.closed?.ids, ["lead"]);
    // A closed root's parent does not come visiting for it, and a closed parent in the office is not a visitor.
    assert.strictEqual(layout.visitors.size, 0);
  });

  it("keep their room in its place while the last of them is still walking out", () => {
    const last = agent({ id: "last", workspaceId: "ws-first" });
    const busy = agent({ id: "busy", workspaceId: "ws-second", status: "running" });
    const before = office([last, busy], 30);
    const shut = { ...last, status: "closed" } as PaseoAgent;
    const groups = groupByWorkspace(buildForest([shut, busy], null), new Map());
    const leaving = layoutOffice(groups, { width: 30, holding: new Set(["last"]) });
    assert.deepStrictEqual(leaving.rooms.map((room) => room.workspaceId), before.rooms.map((room) => room.workspaceId));
    assert.deepStrictEqual(cells(leaving), cells(before));
    // Once it has left, the room is bare and goes to the end.
    assert.deepStrictEqual(layoutOffice(groups, { width: 30 }).rooms.map((room) => room.workspaceId), ["ws-second", "ws-first"]);
  });

  it("make a room nobody is in: bare, last, with only the fixture", () => {
    const shut = agent({ id: "shut", workspaceId: "ws-first", status: "closed" });
    const busy = agent({ id: "busy", workspaceId: "ws-second", status: "running" });
    const layout = office([shut, busy], 30);
    assert.deepStrictEqual(layout.rooms.map((room) => [room.workspaceId, room.dormant]), [
      ["ws-second", false],
      ["ws-first", true],
    ]);
    const bare = layout.rooms[1];
    assert.deepStrictEqual(bare?.zones, []);
    assert.deepStrictEqual(bare?.pods, []);
    assert.deepStrictEqual(bare?.closed?.ids, ["shut"]);
    assert.ok((bare?.height ?? 99) < (layout.rooms[0]?.height ?? 0));
  });
});

describe("visitors", () => {
  const boss = agent({ id: "boss", workspaceId: "ws-home", labels: { "ghostline/role": "overseer" } });
  const lead = agent({ id: "lead", labels: { "paseo.parent-agent-id": "boss" } });
  const dev = agent({ id: "dev" }, "lead");
  const all = [boss, lead, dev];
  const directory = new Map(all.map((entry) => [entry.id, entry]));
  const panel = (extra: PaseoAgent[] = []) =>
    layoutOffice(groupByWorkspace(buildForest([...all, ...extra], "ws-a"), new Map()), {
      width: 30,
      agents: new Map([...directory, ...extra.map((entry) => [entry.id, entry] as const)]),
    });

  it("stands a root's parent from another workspace in the lounge, without a desk", () => {
    const layout = panel();
    assert.strictEqual(layout.desks.has("boss"), false);
    const visitor = layout.visitors.get("boss");
    const lounge = layout.rooms[0]?.lounge;
    assert.partialDeepStrictEqual(visitor, { hostId: "lead", workspaceId: "ws-a" });
    assert.ok(visitor && lounge && inside({ ...visitor.at, width: 1, height: 1 }, lounge));
    assert.strictEqual(layout.roomOf.get("boss"), "ws-a");
  });

  it("moves no seat, and is absent once the parent has a room of its own", () => {
    const without = layoutOffice(groupByWorkspace(buildForest(all, "ws-a"), new Map()), { width: 30 });
    assert.strictEqual(without.visitors.size, 0);
    assert.deepStrictEqual(cells(panel()), cells(without));
    const everywhere = layoutOffice(groupByWorkspace(buildForest(all, null), new Map()), { width: 30, agents: directory });
    assert.strictEqual(everywhere.visitors.size, 0);
    assert.ok(everywhere.desks.has("boss"));
  });

  it("gives each visitor its own spot, oldest first, and one spot to a parent of two crews", () => {
    const second = agent({ id: "second-boss", workspaceId: "ws-home" });
    const layout = panel([
      second,
      agent({ id: "crew-2" }, "second-boss"),
      agent({ id: "crew-3" }, "boss"),
    ]);
    assert.deepStrictEqual([...layout.visitors.keys()], ["boss", "second-boss"]);
    const [first, next] = [...layout.visitors.values()];
    assert.notDeepStrictEqual(first?.at, next?.at);
    // From the right wall inwards along the walkway.
    assert.ok((first?.at.x ?? 0) > (next?.at.x ?? 0));
  });

  it("shows a visitor standing, with the emote of its state", () => {
    const layout = panel();
    const waiting = { ...boss, pendingPermissions: [{ id: "p" }] } as PaseoAgent;
    const map = presences(layout, new Map([...directory, ["boss", waiting]]), crewState, 0);
    assert.partialDeepStrictEqual(map.get("boss"), {
      activity: "visiting",
      at: layout.visitors.get("boss")?.at,
      visible: true,
      seated: false,
      emote: "question",
    });
  });
});

describe("zones", () => {
  const ids = (list: readonly string[] | undefined) => (list ?? []).join(",");

  it("furnishes less as the room narrows, each zone as wide as what it holds", () => {
    // Content width (between corridor and right wall) for rooms 9, 12 and 30 tiles wide.
    assert.deepStrictEqual(fitZones(6), {
      pantry: { width: 2, wall: ["fridge", "coffee"] },
      lounge: { width: 3, wall: ["plant", "sofa"] },
      table: true,
    });
    const twelve = fitZones(9);
    assert.strictEqual(ids(twelve.pantry?.wall), "fridge,counter,coffee");
    assert.strictEqual(ids(twelve.lounge?.wall), "plant,sofa,beanbag");
    const wide = fitZones(27);
    assert.strictEqual(ids(wide.pantry?.wall), "fridge,counter,coffee,water");
    assert.strictEqual(wide.pantry?.width, PANTRY_MAX_WIDTH);
    assert.strictEqual(ids(wide.lounge?.wall), "bookshelf,plant,sofa,beanbag");
    assert.strictEqual(wide.lounge?.width, LOUNGE_MAX_WIDTH);
    // Only a sofa fits beside the pantry: the table would stand on its rug, so there is none.
    assert.deepStrictEqual(fitZones(4), { pantry: { width: 1, wall: ["coffee"] }, lounge: { width: 2, wall: ["sofa"] }, table: false });
    // Too narrow for a sofa: a coffee machine and nothing else.
    assert.deepStrictEqual(fitZones(2), { pantry: { width: 1, wall: ["coffee"] }, lounge: null, table: false });
    assert.deepStrictEqual(fitZones(0), { pantry: null, lounge: null, table: false });
  });

  it("puts props and use points on free tiles, one character to a point", () => {
    const span = (id: string) => (id === "counter" || id === "bookshelf" || id === "sofa" || id === "rug" ? 2 : 1);
    for (const width of [7, 9, 12, 17, 40]) {
      const room = office([agent({ id: "one", status: "running" })], width).rooms[0];
      if (!room) throw new Error("fixture");
      assert.deepStrictEqual(room.zones.map((zone) => zone.kind), ["pantry", "lounge"]);
      const spots = room.zones.flatMap((zone) => zone.spots);
      assert.strictEqual(new Set(spots.map((spot) => `${spot.x},${spot.y}`)).size, spots.length);
      const covered = new Set<string>();
      const solid = new Set<string>();
      for (const zone of room.zones) {
        for (const item of zone.props) {
          for (let dx = 0; dx < span(item.id); dx += 1) {
            assert.ok(!covered.has(`${item.x + dx},${item.y}`));
            covered.add(`${item.x + dx},${item.y}`);
            if (item.id !== "rug") solid.add(`${item.x + dx},${item.y}`);
            assert.ok(item.x + dx < room.x + room.width - 1);
          }
        }
        // A zone is exactly as wide as what stands against its wall.
        const wallProps = zone.props.filter((item) => item.y === zone.y);
        assert.strictEqual(zone.width, wallProps.reduce((sum, item) => sum + span(item.id), 0));
      }
      for (const spot of spots) {
        // Nobody stands on furniture or on the rug; sitting is on the seat itself.
        if (spot.pose === "stand") assert.ok(!covered.has(`${spot.x},${spot.y}`));
        else assert.ok(solid.has(`${spot.x},${spot.y}`));
        assert.ok(spot.y < room.lounge.walkway.y);
        assert.strictEqual(spot.aisleY, room.lounge.walkway.y);
        assert.ok(spot.x > room.corridorX);
      }
      // The walkway and the corridor stay clear of furniture.
      for (const key of covered) {
        assert.ok(Number(key.split(",")[1]) < room.lounge.walkway.y);
        assert.ok(Number(key.split(",")[0]) > room.corridorX);
      }
      assert.ok(spots.some((spot) => spot.pose === "sit"));
      // Whole tiles only: nobody is put lying across a sofa that seats two.
      assert.ok(spots.every((spot) => Number.isInteger(spot.x)));
      assert.ok(room.zones.flatMap((zone) => zone.props).some((item) => item.id === "rug"));
    }
  });

  it("grow with the crew: a few people need a small pantry", () => {
    const spots = (count: number) => {
      const room = office(Array.from({ length: count }, (_, index) => agent({ id: `z${count}-${index}`, status: "running" })), 60).rooms[0];
      return room?.zones.reduce((sum, zone) => sum + zone.spots.length, 0) ?? 0;
    };
    assert.ok(spots(1) < spots(4));
    assert.ok(spots(4) < spots(10));
    // And stop growing: a zone is furniture, not floor.
    assert.strictEqual(spots(10), spots(30));
  });
});

describe("assignBreaks", () => {
  const now = Date.parse("2026-10-13T06:00:00.000Z");
  const room = office(Array.from({ length: 9 }, (_, index) => agent({ id: `host-${index}`, status: "running" })), 40).rooms[0];
  if (!room) throw new Error("fixture");
  const spotCount = room.zones.reduce((sum, zone) => sum + zone.spots.length, 0);
  const idlers = (count: number) => Array.from({ length: count }, (_, index) => ({ agentId: `idle-${index}`, since: now - 60_000 - index }));
  const where = (map: Map<string, { x: number; y: number }>) => [...map].map(([id, spot]) => `${id}@${spot.x},${spot.y}`).sort();

  it("gives everybody a point of their own, across both zones", () => {
    const out = assignBreaks(room, idlers(6), [], now);
    assert.strictEqual(out.size, 6);
    assert.strictEqual(new Set([...out.values()].map((spot) => `${spot.x},${spot.y}`)).size, 6);
    assert.ok(new Set([...out.values()].map((spot) => spot.zone)).size > 1);
  });

  it("is the same for the same room, people and stretch, whatever order they are given in", () => {
    const people = idlers(7);
    const once = where(assignBreaks(room, people, [], now));
    assert.deepStrictEqual(where(assignBreaks(room, [...people].reverse(), [], now)), once);
    // Five seconds later nobody has moved.
    assert.deepStrictEqual(where(assignBreaks(room, people, [], now + 5_000)), once);
  });

  it("moves people on between stretches, not all at the same moment", () => {
    const people = idlers(3);
    const places = (at: number) => assignBreaks(room, people, [], at);
    const moves = new Map<string, number[]>();
    let previous = places(now);
    for (let minute = 1; minute <= 30; minute += 1) {
      const current = places(now + minute * 60_000);
      for (const { agentId } of people) {
        const a = previous.get(agentId);
        const b = current.get(agentId);
        if (a && b && (a.x !== b.x || a.y !== b.y)) moves.set(agentId, [...(moves.get(agentId) ?? []), minute]);
      }
      previous = current;
    }
    // Everybody moved at least once in half an hour, and nobody every minute.
    for (const { agentId } of people) {
      assert.ok((moves.get(agentId) ?? []).length > 0);
      assert.ok((moves.get(agentId) ?? []).length <= 30 / (BREAK_DWELL_MIN_MS / 60_000) + 1);
    }
    assert.ok(new Set([...moves.values()].map((minutes) => minutes[0])).size > 1);
    assert.deepStrictEqual(breakStretch("idle-0", now), breakStretch("idle-0", now + 1_000));
    const stretch = breakStretch("idle-0", now);
    assert.ok(stretch.startedAt <= now);
    assert.strictEqual(breakStretch("idle-0", stretch.startedAt - 1).index, stretch.index - 1);
  });

  it("sends the overflow to the walkway, and leaves out whoever does not fit even there", () => {
    const walkwayTiles = room.lounge.walkway.width - 1;
    const crowd = idlers(spotCount + walkwayTiles + 5);
    const out = assignBreaks(room, crowd, [], now);
    assert.strictEqual(out.size, spotCount + walkwayTiles);
    const zones = [...out.values()].map((spot) => spot.zone);
    assert.strictEqual(zones.filter((zone) => zone === "walkway").length, walkwayTiles);
    assert.strictEqual(new Set([...out.values()].map((spot) => `${spot.x},${spot.y}`)).size, out.size);
    // Whoever is left out sleeps at the desk; it is never somebody who already had a place.
    // The foot of the corridor is nobody's place.
    assert.ok(![...out.values()].some((spot) => spot.x === room.corridorX));
  });

  it("keeps off a tile a visitor stands on", () => {
    const tile = { x: room.lounge.walkway.x + room.lounge.walkway.width - 1, y: room.lounge.walkway.y };
    const out = assignBreaks(room, idlers(spotCount + 40), [tile], now);
    assert.ok(![...out.values()].some((spot) => spot.x === tile.x && spot.y === tile.y));
  });

  it("gathers the finished at the table and outwards from it, and rests the idle in the lounge", () => {
    const table = room.zones.flatMap((zone) => zone.props).find((item) => item.id === "table");
    if (!table) throw new Error("fixture");
    const finished = Array.from({ length: 4 }, (_, index) => ({ agentId: `done-${index}`, since: now - 60_000 - index, purpose: "gather" as const }));
    const out = assignBreaks(room, [...finished, ...idlers(3)], [], now);
    const places = finished.map((entry) => out.get(entry.agentId));
    // Both places at the table are taken, and everybody is within three tiles of it.
    assert.strictEqual(places.filter((spot) => spot?.prop === "table").length, 2);
    for (const spot of places) assert.ok(Math.abs((spot?.x ?? 99) - table.x) <= 3);
    for (const spot of places) assert.ok(spot?.zone === "pantry" || spot?.prop === "table");
    for (const idler of idlers(3)) {
      assert.strictEqual(out.get(idler.agentId)?.zone, "lounge");
      assert.notStrictEqual(out.get(idler.agentId)?.prop, "table");
    }
    assert.strictEqual(new Set([...out.values()].map((spot) => `${spot.x},${spot.y}`)).size, 7);
    // The same again a minute later: nobody at the pantry has moved.
    const later = assignBreaks(room, [...finished, ...idlers(3)], [], now + 60_000);
    for (const entry of finished) assert.deepStrictEqual(later.get(entry.agentId), out.get(entry.agentId));
  });

  it("does not unseat anyone when somebody else goes idle later", () => {
    const first = assignBreaks(room, idlers(4), [], now);
    const later = assignBreaks(room, [...idlers(4), { agentId: "latecomer", since: now - 1_000 }], [], now);
    for (const [id, spot] of first) assert.deepStrictEqual(later.get(id), spot);
    assert.ok(later.has("latecomer"));
  });
});

describe("presenceOf", () => {
  const now = Date.parse("2026-10-13T06:00:00.000Z");
  const recent = new Date(now - 60_000).toISOString();
  const subject = agent({ id: "subject", updatedAt: recent });
  const layout = office([subject, agent({ id: "other", status: "running" })], 30);
  const desk = layout.desks.get("subject");
  const room = layout.rooms[0];
  if (!desk || !room) throw new Error("fixture");
  const sofa = room.zones.flatMap((zone) => zone.spots).find((spot) => spot.prop === "sofa");
  const table = room.zones.flatMap((zone) => zone.spots).find((spot) => spot.prop === "table");
  if (!sofa || !table) throw new Error("fixture");
  const at = (state: CrewState, who: PaseoAgent = subject, spot = sofa) => presenceOf(who, state, desk, spot, now);

  it("maps each state to a place and an activity", () => {
    assert.partialDeepStrictEqual(at("working"), { activity: "typing", at: desk.seat, facing: "up", seated: true, screenOn: true, emote: null, visible: true });
    assert.partialDeepStrictEqual(at("needs-input"), { activity: "asking", at: desk.stand, facing: "down", seated: false, emote: "question" });
    assert.partialDeepStrictEqual(at("failed"), { activity: "stuck", at: desk.seat, seated: true, emote: "alert" });
    assert.partialDeepStrictEqual(presenceOf(subject, "ready", desk, null, now), { activity: "done", at: desk.stand, seated: false, emote: "check" });
    assert.partialDeepStrictEqual(at("closed"), { activity: "away", visible: false, screenOn: false, emote: null });
  });

  it("takes a recently idle agent to its break place, as that place is used", () => {
    assert.partialDeepStrictEqual(at("idle"), {
      activity: "wandering",
      at: { x: sofa.x, y: sofa.y },
      aisleY: room.lounge.walkway.y,
      lounging: true,
      lift: sofa.lift,
      facing: "down",
      seated: false,
      screenOn: false,
      carry: null,
    });
    assert.partialDeepStrictEqual(at("idle", subject, table), { lounging: false, act: "drink", facing: table.facing, lift: 0, placeId: table.id });
    // A place keeps its name when the room is laid out afresh, so the scene can tell a reshape from a move.
    assert.strictEqual(table.id, "table:0");
    assert.match(sofa.id, /^sofa:[01]$/);
    assert.strictEqual(at("working").placeId, null);
    assert.strictEqual(presenceOf(subject, "idle", desk, table, now, true).act, "talk");
    const walkway = { id: "walkway:3", x: room.lounge.walkway.x + 3, y: room.lounge.walkway.y, aisleY: room.lounge.walkway.y, pose: "stand" as const, facing: "down" as const, lift: 0, prop: null, zone: "walkway" as const };
    assert.strictEqual(at("idle", subject, walkway).act, "stretch");
    // What somebody does on the sofa is theirs for the stretch: sitting, dozing or reading a book.
    const onSofa = new Set(Array.from({ length: 40 }, (_, index) => at("idle", { ...subject, id: `sitter-${index}` } as PaseoAgent).act));
    assert.deepStrictEqual([...onSofa].sort(), [null, "doze", "read"].sort());
    assert.deepStrictEqual(at("idle", { ...subject, id: "sitter-0" } as PaseoAgent), at("idle", { ...subject, id: "sitter-0" } as PaseoAgent));
  });

  it("takes a finished agent to the pantry with its check, its screen left on, until the break is over", () => {
    const counter = room.zones.flatMap((zone) => zone.spots).find((spot) => spot.zone === "pantry" && spot.prop !== "table");
    if (!counter) throw new Error("fixture");
    assert.partialDeepStrictEqual(at("ready", subject, table), {
      activity: "gathering",
      at: { x: table.x, y: table.y },
      emote: "check",
      screenOn: true,
      act: "drink",
      facing: table.facing,
    });
    assert.strictEqual(presenceOf(subject, "ready", desk, table, now, true).act, "talk");
    // In front of an appliance it turns to the room, cup in hand.
    assert.partialDeepStrictEqual(at("ready", subject, counter), { activity: "gathering", facing: "down", act: "drink" });
    assert.partialDeepStrictEqual(at("ready", subject, sofa), { activity: "gathering", lounging: true, act: null, emote: "check" });
    const stale = { ...subject, updatedAt: new Date(now - WANDER_MS).toISOString() } as PaseoAgent;
    assert.partialDeepStrictEqual(at("ready", stale, table), { activity: "done", at: desk.stand, emote: "check" });
    for (const state of ["needs-input", "failed", "working"] as const) assert.notDeepStrictEqual(at(state, subject, table).at, { x: table.x, y: table.y });
  });

  it("sends a long-idle agent, or one with nowhere to go, to sleep at its desk", () => {
    const stale = { ...subject, updatedAt: new Date(now - WANDER_MS).toISOString() } as PaseoAgent;
    assert.partialDeepStrictEqual(at("idle", stale), { activity: "asleep", at: desk.seat, seated: true, emote: "zzz", lounging: false });
    const unreadable = { ...subject, updatedAt: "never" } as PaseoAgent;
    assert.strictEqual(at("idle", unreadable).activity, "asleep");
    assert.strictEqual(presenceOf(subject, "idle", desk, null, now).activity, "asleep");
  });

  it("measures idleness from the attention timestamp when there is one", () => {
    const attended = { ...subject, updatedAt: "2026-10-01T00:00:00.000Z", attentionTimestamp: recent } as PaseoAgent;
    assert.strictEqual(at("idle", attended).activity, "wandering");
  });
});

describe("presences", () => {
  it("gives every idle agent on a break a place of its own in its own room", () => {
    const now = Date.parse("2026-10-13T06:00:00.000Z");
    const fresh = new Date(now - 1_000).toISOString();
    const agents = [
      ...Array.from({ length: 5 }, (_, index) => agent({ id: `a${index}`, workspaceId: "ws-a", updatedAt: fresh })),
      agent({ id: "b", workspaceId: "ws-b", updatedAt: fresh }),
      agent({ id: "busy", workspaceId: "ws-b", status: "running" }),
    ];
    const layout = office(agents, 30);
    const map = presences(layout, new Map(agents.map((entry) => [entry.id, entry])), crewState, now);
    assert.strictEqual(map.size, 7);
    assert.strictEqual(map.get("busy")?.activity, "typing");
    const tiles = new Set<string>();
    for (const id of ["a0", "a1", "a2", "a3", "a4", "b"]) {
      const presence = map.get(id);
      const room = layout.rooms.find((entry) => entry.workspaceId === layout.roomOf.get(id));
      assert.strictEqual(presence?.activity, "wandering");
      assert.ok(room && presence && inside({ ...presence.at, width: 1, height: 1 }, room.lounge));
      tiles.add(`${presence?.at.x},${presence?.at.y}`);
    }
    assert.strictEqual(tiles.size, 6);
  });
});

describe("nextPresenceChange", () => {
  const start = Date.parse("2026-10-13T08:00:00.000Z");
  const at = (ms: number) => new Date(start + ms).toISOString();
  const directory = (agents: PaseoAgent[]) => new Map(agents.map((entry) => [entry.id, entry]));

  it("is null when nobody is on a break: working, asking, failed, closed, or idle for longer than a break", () => {
    const agents = [
      agent({ id: "busy", status: "running", updatedAt: at(0) }),
      agent({ id: "old", status: "idle", updatedAt: at(-WANDER_MS - 1) }),
      agent({ id: "shut", status: "closed", updatedAt: at(0) }),
    ];
    assert.strictEqual(nextPresenceChange(office(agents, 20), directory(agents), crewState, start + 1_000), null);
  });

  it("is a moment after now, no later than the end of the break, and nothing changes before it", () => {
    const agents = [
      agent({ id: "busy", status: "running", updatedAt: at(0) }),
      agent({ id: "resting", status: "idle", updatedAt: at(0) }),
      agent({ id: "resting-too", status: "idle", updatedAt: at(40_000) }),
    ];
    const layout = office(agents, 20);
    const all = directory(agents);
    const spots = (now: number) =>
      JSON.stringify([...presences(layout, all, crewState, now)].map(([id, presence]) => [id, presence.activity, presence.at, presence.act]));
    let now = start + 60_000;
    let wakes = 0;
    // Wake by wake through the whole break and past it.
    for (;;) {
      const next = nextPresenceChange(layout, all, crewState, now);
      if (next === null) break;
      assert.ok(next > now);
      assert.ok(next <= start + 40_000 + WANDER_MS);
      // Checked a few times on the way: the office is as it was at the last wake.
      for (const share of [0.25, 0.5, 0.999]) assert.strictEqual(spots(now + (next - 1 - now) * share), spots(now));
      now = next;
      wakes += 1;
      assert.ok(wakes < 40);
    }
    assert.strictEqual(now, start + 40_000 + WANDER_MS);
    assert.ok(wakes > 2);
    // After the last wake everybody is back at a desk.
    assert.deepStrictEqual([...presences(layout, all, crewState, now).values()].map((presence) => presence.activity).sort(), ["asleep", "asleep", "typing"]);
  });
});

describe("shareOffice and sharePresences", () => {
  const directory = (agents: PaseoAgent[]) => new Map(agents.map((entry) => [entry.id, entry]));

  it("is the earlier office itself when the layout came out the same", () => {
    const agents = crew();
    const before = office(agents, 31);
    assert.strictEqual(shareOffice(before, office(agents, 31)), before);
    assert.strictEqual(shareOffice(null, before), before);
  });

  it("keeps the objects of everything a change did not touch", () => {
    const agents = [...crew(), agent({ id: "elsewhere", workspaceId: "ws-b" }), agent({ id: "other-1", workspaceId: "ws-c" })];
    const before = office(agents, 48);
    // One more agent in ws-c: that room changes, and whatever has to move for it.
    const after = shareOffice(before, office([...agents, agent({ id: "other-2", workspaceId: "ws-c" })], 48));
    assert.notStrictEqual(after, before);
    const fresh = office([...agents, agent({ id: "other-2", workspaceId: "ws-c" })], 48);
    assert.deepStrictEqual(after, fresh);
    const room = (layout: Office, id: string) => layout.rooms.find((entry) => entry.workspaceId === id);
    assert.notStrictEqual(room(after, "ws-c"), room(before, "ws-c"));
    const untouched = after.rooms.filter((entry) => before.rooms.includes(entry));
    assert.ok(untouched.length > 0);
    for (const entry of untouched) assert.deepStrictEqual(entry, room(fresh, entry.workspaceId));
    assert.strictEqual(after.desks.get("dev-a"), before.desks.get("dev-a"));
    assert.ok(after.desks.has("other-2"));
  });

  it("keeps the presence of whoever goes on as before, and replaces the one that changed", () => {
    const agents = crew();
    const layout = office(agents, 31);
    const before = presences(layout, directory(agents), crewState, 0);
    const changed = agents.map((entry) => (entry.id === "dev-b" ? { ...entry, status: "running" as const } : entry));
    const after = sharePresences(before, presences(layout, directory(changed), crewState, 0));
    assert.strictEqual(after.get("dev-a"), before.get("dev-a"));
    assert.notStrictEqual(after.get("dev-b"), before.get("dev-b"));
    assert.strictEqual(after.get("dev-b")?.activity, "typing");
    assert.strictEqual(sharePresences(before, presences(layout, directory(agents), crewState, 0)), before);
  });
});

describe("bot=room mapping", () => {
  const bots = new Map<string, BotSummary>([["bot-1", { id: "bot-1", name: "Bot One", title: "一号机器人", archived: false, team: null }]]);

  it("seats a bot's two labelled chats at two desks, and reads the routine role label", () => {
    const primary = agent({ id: "bot-1-chat", labels: { "bots-plus.bot": "bot-1" } });
    const routine = agent({ id: "bot-1-routine", labels: { "bots-plus.bot": "bot-1", "bots-plus.role": "routine" } });
    const roots = buildBotForest([primary, routine], "bot-1");
    assert.deepStrictEqual(roots.map((node) => node.agent.id), ["bot-1-chat", "bot-1-routine"]);
    // The primary chat carries no role label: it is the bot's primary room (botRoleOf's post-fix semantics).
    assert.strictEqual(botRoleOf(primary), "primary");
    assert.strictEqual(botRoleOf(routine), "routine");
    assert.strictEqual(botRoleOf(agent({ id: "plain" })), null);
    const groups = groupByBot(roots, bots);
    assert.strictEqual(groups.length, 1);
    assert.strictEqual(groups[0]?.botId, "bot-1");
    assert.strictEqual(groups[0]?.name, "一号机器人");
    const layout = layoutOffice(groups, { width: 40 });
    assert.strictEqual(layout.rooms.length, 1);
    assert.deepStrictEqual([...layout.desks.keys()].sort(), ["bot-1-chat", "bot-1-routine"]);
  });

  it("stands a sub-agent in the lounge instead of seating it", () => {
    const chat = agent({ id: "chat", labels: { "bots-plus.bot": "bot-1" } });
    const sub = agent({ id: "sub", labels: { "paseo.parent-agent-id": "chat" } });
    const roots = buildBotForest([chat, sub], "bot-1");
    assert.deepStrictEqual(roots.map((node) => node.agent.id), ["chat"]);
    assert.deepStrictEqual(roots[0]?.children.map((node) => node.agent.id), ["sub"]);
    // The office seats the chat agents only; the panel places the rest from botVisitors.
    const layout = layoutOffice(groupByBot(seatedBotRoots(roots), bots), { width: 40 });
    assert.deepStrictEqual([...layout.desks.keys()], ["chat"]);
    assert.deepStrictEqual(botVisitors(roots).map((node) => node.agent.id), ["sub"]);
  });

  it("keeps another bot's chat and its sub-agents out of this room", () => {
    const mine = agent({ id: "mine", labels: { "bots-plus.bot": "bot-1" } });
    const other = agent({ id: "other", labels: { "bots-plus.bot": "bot-2" } });
    const otherSub = agent({ id: "other-sub", labels: { "paseo.parent-agent-id": "other" } });
    const stranger = agent({ id: "stranger" });
    const agents = [mine, other, otherSub, stranger];
    assert.deepStrictEqual(buildBotForest(agents, "bot-1").map((node) => node.agent.id), ["mine"]);
    // Over the whole directory the two bots are two rooms; the stranger belongs to nobody.
    const all = groupByBot(buildBotForest(agents, null), bots);
    assert.deepStrictEqual(all.map((group) => group.botId).sort(), ["bot-1", "bot-2"]);
    assert.deepStrictEqual(all.find((group) => group.botId === "bot-2")?.roots.map((node) => node.agent.id), ["other"]);
    assert.strictEqual(all.some((group) => group.roots.some((node) => node.agent.id === "stranger")), false);
  });

  it("keeps a closed chat's desk while its feed slot holds the room", () => {
    const keeper = agent({ id: "keeper", status: "closed", labels: { "bots-plus.bot": "bot-1" } });
    const live = agent({ id: "live", labels: { "bots-plus.bot": "bot-1" } });
    const groups = groupByBot(seatedBotRoots(buildBotForest([keeper, live], "bot-1")), bots);
    const gone = layoutOffice(groups, { width: 40 });
    assert.strictEqual(gone.desks.has("keeper"), false);
    assert.deepStrictEqual(gone.rooms[0]?.closed?.ids, ["keeper"]);
    // P0-1 anchor: a feed slot still held keeps the desk, and the room is not empty yet.
    const held = layoutOffice(groups, { width: 40, holding: new Set(["keeper"]) });
    assert.ok(held.desks.has("keeper"));
    assert.strictEqual(held.rooms[0]?.closed, null);
    assert.strictEqual(held.rooms[0]?.dormant, false);
  });

  it("truncates the visitor spots to the places the walkway has, none overlapping", () => {
    const walkway = { x: 10, y: 5, width: 7 };
    // From the right wall inwards, every other tile.
    assert.deepStrictEqual(visitorSpots(walkway, 3), [
      { x: 16, y: 5 },
      { x: 14, y: 5 },
      { x: 12, y: 5 },
    ]);
    // More visitors than there are places are left out: min(count, slots), never two on a tile.
    const overflow = visitorSpots(walkway, 5);
    assert.strictEqual(overflow.length, Math.min(5, 3));
    assert.strictEqual(new Set(overflow.map((spot) => `${spot.x},${spot.y}`)).size, overflow.length);
    for (const spot of overflow) assert.ok(spot.y === 5 && spot.x >= 10 && spot.x < 17);
  });

  it("surfaces a parent cycle instead of losing its members", () => {
    const a = agent({ id: "loop-a", labels: { "paseo.parent-agent-id": "loop-b" } });
    const b = agent({ id: "loop-b", labels: { "paseo.parent-agent-id": "loop-a" } });
    const kid = agent({ id: "loop-kid", labels: { "paseo.parent-agent-id": "loop-a" } });
    const roots = buildForest([a, b, kid], null);
    // The surfacing loop may split the cycle across roots; nobody is lost.
    assert.deepStrictEqual(new Set(flatten(roots, new Set()).map((node) => node.agent.id)), new Set(["loop-a", "loop-b", "loop-kid"]));
    // The same among labelled chats: both stay roots of their bot's room.
    const p = agent({ id: "chat-p", labels: { "bots-plus.bot": "bot-1", "paseo.parent-agent-id": "chat-q" } });
    const q = agent({ id: "chat-q", labels: { "bots-plus.bot": "bot-1", "paseo.parent-agent-id": "chat-p" } });
    assert.deepStrictEqual(buildBotForest([p, q], "bot-1").map((node) => node.agent.id), ["chat-p", "chat-q"]);
  });
});

describe("P3b routine prop states and board", () => {
  const record = (overrides: Partial<RoutineRunRecord> & { botId: string; routineId: string }): RoutineRunRecord => ({
    state: "done",
    startedAt: "2026-11-13T01:00:00.000Z",
    endedAt: "2026-11-13T01:05:00.000Z",
    stopReason: null,
    bridgeStopReason: null,
    consecutiveFailures: 0,
    lastFailureSig: null,
    writeOccurred: false,
    ...overrides,
  });

  it("grades failures in three tiers: 1–3 light, 4–9 heavy, ≥10 circuit-grade", () => {
    assert.strictEqual(gradeFailure(1), "soft-failed");
    assert.strictEqual(gradeFailure(3), "soft-failed");
    assert.strictEqual(gradeFailure(4), "hard-failed");
    assert.strictEqual(gradeFailure(9), "hard-failed");
    assert.strictEqual(gradeFailure(10), "circuit");
    assert.strictEqual(gradeFailure(25), "circuit");
    // A failed run carries its grading; a circuit-open row is the circuit tier outright.
    assert.strictEqual(routinePropState(record({ botId: "b", routineId: "r", state: "failed", consecutiveFailures: 5 })), "hard-failed");
    assert.strictEqual(routinePropState(record({ botId: "b", routineId: "r", state: "circuit-open", consecutiveFailures: 10 })), "circuit");
  });

  it("drives sprites from done/failed/circuit-open/disabled only: queued, running, skipped and interrupted are noise", () => {
    assert.deepStrictEqual(
      (["queued", "running", "skipped", "interrupted"] as const).map((state) =>
        routinePropState(record({ botId: "b", routineId: "r", state })),
      ),
      [null, null, null, null],
    );
    assert.strictEqual(routinePropState(record({ botId: "b", routineId: "r", state: "done" })), "ok");
    assert.strictEqual(routinePropState(record({ botId: "b", routineId: "r", state: "disabled" })), "off");
  });

  it("puts circuit-open bots in the top group tier, through team rooms too", () => {
    const calm = agent({ id: "calm", labels: { "bots-plus.bot": "bot-calm" } });
    const burning = agent({ id: "burning", labels: { "bots-plus.bot": "bot-hot" } });
    const roots = buildBotForest([calm, burning], null);
    const boosted = groupByBot(roots, new Map([
      ["bot-calm", { id: "bot-calm", name: "calm", title: " calm", archived: false, team: null }],
      ["bot-hot", { id: "bot-hot", name: "hot", title: "hot", archived: false, team: null }],
    ]), null, new Set(["bot-hot"]));
    assert.strictEqual(boosted[0]?.botId, "bot-hot");
    // Nothing boosted: the order stays the pre-P3b one.
    const plain = groupByBot(roots, null, null, null);
    assert.strictEqual(plain.length, 2);
    // The circuits themselves come off the routine rows.
    const routines = [
      record({ botId: "bot-hot", routineId: "r1", state: "circuit-open", consecutiveFailures: 10 }),
      record({ botId: "bot-calm", routineId: "r2", state: "failed", consecutiveFailures: 2 }),
    ];
    assert.deepStrictEqual([...circuitOpenBots(routines)], ["bot-hot"]);
    assert.deepStrictEqual(botRoutineStatus("bot-calm", routines), { botId: "bot-calm", prop: "soft-failed", routineId: "r2", failures: 2 });
  });

  it("maps board entries: terminal events only, circuit pinned first, capped at the feed budget", () => {
    const routines = [
      record({ botId: "b1", routineId: "r-noise", state: "skipped", endedAt: "2026-11-13T02:00:00.000Z" }),
      record({ botId: "b1", routineId: "r-old-fail", state: "failed", consecutiveFailures: 5, endedAt: "2026-11-13T01:00:00.000Z" }),
      record({ botId: "b2", routineId: "r-done", state: "done", endedAt: "2026-11-13T03:00:00.000Z" }),
      record({ botId: "b3", routineId: "r-circuit", state: "circuit-open", consecutiveFailures: 12, endedAt: "2026-11-13T00:30:00.000Z" }),
    ];
    const entries = boardEntries(routines);
    assert.deepStrictEqual(
      entries.map((entry) => [entry.botId, entry.routineId, entry.prop, entry.circuit]),
      [
        ["b3", "r-circuit", "circuit", true],
        ["b1", "r-old-fail", "hard-failed", false],
        ["b2", "r-done", "ok", false],
      ],
    );
    // The budget is the feed's own cap: of four terminal events the lowest tier (done) falls off.
    const four = boardEntries([
      ...routines,
      record({ botId: "b4", routineId: "r-off", state: "disabled", endedAt: "2026-11-13T02:30:00.000Z" }),
    ], 3);
    assert.strictEqual(four.length, 3);
    assert.strictEqual(four.some((entry) => entry.routineId === "r-done"), false);
    assert.strictEqual(four.some((entry) => entry.routineId === "r-off"), true);
  });

  it("drops bad rows instead of crashing: parse tolerates junk, the board maps what survives", () => {
    const rows: unknown[] = [
      null,
      42,
      "circuit-open",
      {},
      { botId: "", routineId: "r", state: "done" },
      { botId: "b", routineId: "", state: "done" },
      { botId: "b", routineId: "r", state: "exploded" },
      { botId: "b", routineId: "r", state: "done", consecutiveFailures: "many" },
      record({ botId: "b", routineId: "r", state: "failed", consecutiveFailures: 7 }),
    ];
    const parsed = rows.map(parseRoutineRunRecord).filter((row): row is RoutineRunRecord => row !== null);
    assert.deepStrictEqual(parsed.length, 1);
    assert.deepStrictEqual(parsed[0], record({ botId: "b", routineId: "r", state: "failed", consecutiveFailures: 7 }));
    assert.deepStrictEqual(boardEntries(parsed).map((entry) => entry.prop), ["hard-failed"]);
    // A bot with only noise keeps no prop at all.
    assert.strictEqual(botRoutineStatus("b", [record({ botId: "b", routineId: "r2", state: "running" })]), null);
  });
});
