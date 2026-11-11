import assert from "node:assert/strict";
import type { PaseoAgent } from "@getpaseo/client";
import { describe, it } from "node:test";
import {
  FEED_CAP,
  FEED_HOLD_MS,
  FEED_RETRY_MS,
  candidatesOf,
  isWanted,
  planFeed,
  type FeedCandidate,
} from "../client/feed-plan.ts";
import { buildForest, type CrewState } from "../client/model.ts";

/**
 * Ported from agent-lobby@0.1.6 `tests/feed-plan.test.ts` (vitest → node:test + assert,
 * per the convention tests/office-model.test.ts established). The mechanism came over
 * unchanged (`client/feed-plan.ts`), so the planFeed cases are the lobby's verbatim,
 * re-expressed with node:assert. `candidatesOf` — whose lobby test lived in that repo's
 * office-model test and was dropped from this repo's port of it — is covered here
 * instead, against this repo's export surface.
 */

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

const candidate = (id: string, state: CrewState, activityAt = 0): FeedCandidate => ({ id, state, activityAt });
const NONE = new Map<string, number>();

describe("planFeed", () => {
  it("subscribes working agents first, then those waiting on you, and nobody else", () => {
    const plan = planFeed({
      candidates: [
        candidate("idle", "idle"),
        candidate("ask", "needs-input"),
        candidate("failed", "failed"),
        candidate("work", "working"),
        candidate("ready", "ready"),
        candidate("closed", "closed"),
      ],
      current: NONE,
      lastWanted: NONE,
      now: 0,
    });
    assert.deepStrictEqual(plan.selected, ["work", "ask"]);
    assert.deepStrictEqual(plan.subscribe, ["work", "ask"]);
    assert.deepStrictEqual(plan.unsubscribe, []);
    assert.strictEqual(plan.recheckAt, null);
  });

  it("never exceeds the cap, preferring the most recently active", () => {
    const fleet = Array.from({ length: 120 }, (_, index) => candidate(`w${String(index).padStart(3, "0")}`, "working", index));
    const plan = planFeed({ candidates: fleet, current: NONE, lastWanted: NONE, now: 0 });
    assert.strictEqual(plan.selected.length, FEED_CAP);
    assert.strictEqual(FEED_CAP, 8);
    assert.strictEqual(plan.selected[0], "w119");
    assert.strictEqual(planFeed({ candidates: fleet, current: NONE, lastWanted: NONE, now: 0, cap: 3 }).selected.length, 3);
    assert.deepStrictEqual(planFeed({ candidates: fleet, current: NONE, lastWanted: NONE, now: 0, cap: 0 }).selected, []);
  });

  it("does not evict a working incumbent for a newer working agent", () => {
    const current = new Map([
      ["a", 0],
      ["b", 0],
    ]);
    const plan = planFeed({
      candidates: [candidate("a", "working", 1), candidate("b", "working", 2), candidate("c", "working", 999)],
      current,
      lastWanted: current,
      now: FEED_HOLD_MS * 10,
      cap: 2,
    });
    assert.deepStrictEqual(plan.selected, ["b", "a"]);
    assert.deepStrictEqual(plan.subscribe, []);
    assert.deepStrictEqual(plan.unsubscribe, []);
  });

  it("gives a waiting incumbent's slot to a working newcomer only after the hold", () => {
    const input = {
      candidates: [candidate("ask", "needs-input"), candidate("work", "working")],
      current: new Map([["ask", 1_000]]),
      lastWanted: new Map([["ask", 1_000]]),
      cap: 1,
    };
    const early = planFeed({ ...input, now: 1_000 + FEED_HOLD_MS - 1 });
    assert.deepStrictEqual(early.selected, ["ask"]);
    assert.strictEqual(early.recheckAt, 1_000 + FEED_HOLD_MS);
    const late = planFeed({ ...input, now: 1_000 + FEED_HOLD_MS });
    assert.deepStrictEqual(late.subscribe, ["work"]);
    assert.deepStrictEqual(late.unsubscribe, ["ask"]);
  });

  it("keeps a subscription through a flicker and releases it once the hold has passed", () => {
    const current = new Map([["a", 0]]);
    const lastWanted = new Map([["a", 50_000]]);
    const quiet = [candidate("a", "idle")];
    const during = planFeed({ candidates: quiet, current, lastWanted, now: 50_000 + FEED_HOLD_MS - 1 });
    assert.deepStrictEqual(during.selected, ["a"]);
    assert.deepStrictEqual(during.unsubscribe, []);
    assert.strictEqual(during.recheckAt, 50_000 + FEED_HOLD_MS);
    const after = planFeed({ candidates: quiet, current, lastWanted, now: 50_000 + FEED_HOLD_MS });
    assert.deepStrictEqual(after.unsubscribe, ["a"]);
    assert.strictEqual(after.recheckAt, null);
    // Back to work inside the hold: nothing was torn down, nothing is re-made.
    const back = planFeed({ candidates: [candidate("a", "working")], current, lastWanted, now: 50_000 + 5 });
    assert.deepStrictEqual(back.subscribe, []);
    assert.deepStrictEqual(back.unsubscribe, []);
  });

  it("lets a lingering subscription go at once when a wanted agent needs the slot", () => {
    const plan = planFeed({
      candidates: [candidate("gone-quiet", "idle"), candidate("work", "working")],
      current: new Map([["gone-quiet", 0]]),
      lastWanted: new Map([["gone-quiet", 9_000]]),
      now: 10_000,
      cap: 1,
    });
    assert.deepStrictEqual(plan.subscribe, ["work"]);
    assert.deepStrictEqual(plan.unsubscribe, ["gone-quiet"]);
  });

  it("lingers on agents that left the view, then drops them", () => {
    const current = new Map([["other-room", 0]]);
    const lastWanted = new Map([["other-room", 30_000]]);
    assert.deepStrictEqual(planFeed({ candidates: [], current, lastWanted, now: 30_001 }).unsubscribe, []);
    assert.deepStrictEqual(planFeed({ candidates: [], current, lastWanted, now: 30_000 + FEED_HOLD_MS }).unsubscribe, ["other-room"]);
  });

  it("leaves a failed subscription alone until the retry delay has passed", () => {
    const failed = new Map([["a", 1_000]]);
    const candidates = [candidate("a", "working")];
    const blocked = planFeed({ candidates, current: NONE, lastWanted: NONE, failed, now: 2_000 });
    assert.deepStrictEqual(blocked.subscribe, []);
    assert.strictEqual(blocked.recheckAt, 1_000 + FEED_RETRY_MS);
    assert.strictEqual(FEED_RETRY_MS, 30_000);
    assert.deepStrictEqual(planFeed({ candidates, current: NONE, lastWanted: NONE, failed, now: 1_000 + FEED_RETRY_MS }).subscribe, ["a"]);
  });

  it("counts a duplicated candidate once", () => {
    const plan = planFeed({
      candidates: [candidate("a", "working"), candidate("a", "working")],
      current: NONE,
      lastWanted: NONE,
      now: 0,
    });
    assert.deepStrictEqual(plan.selected, ["a"]);
  });
});

describe("isWanted", () => {
  it("wants exactly the states that produce or are about to produce activity", () => {
    assert.strictEqual(isWanted("working"), true);
    assert.strictEqual(isWanted("needs-input"), true);
    assert.strictEqual(isWanted("idle"), false);
    assert.strictEqual(isWanted("ready"), false);
    assert.strictEqual(isWanted("failed"), false);
    assert.strictEqual(isWanted("closed"), false);
  });
});

describe("candidatesOf", () => {
  it("lists every agent of a forest with its state", () => {
    const roots = buildForest([agent({ id: "root", status: "running" }), agent({ id: "kid" }, "root")], null);
    assert.deepStrictEqual(
      candidatesOf(roots).map((entry) => [entry.id, entry.state]),
      [
        ["root", "working"],
        ["kid", "idle"],
      ],
    );
  });

  it("reads the activity timestamp for tie-breaking, and survives one it cannot read", () => {
    const at = (ms: number) => new Date(Date.parse("2026-10-13T08:00:00.000Z") + ms).toISOString();
    const roots = buildForest(
      [agent({ id: "old", status: "running", updatedAt: at(0) }), agent({ id: "fresh", status: "running", updatedAt: at(5_000) }), agent({ id: "never", updatedAt: "nope" })],
      null,
    );
    const candidates = candidatesOf(roots);
    assert.deepStrictEqual(candidates.map((entry) => entry.id), ["old", "fresh", "never"]);
    assert.deepStrictEqual(candidates.map((entry) => entry.activityAt), [Date.parse(at(0)), Date.parse(at(5_000)), 0]);
  });
});
