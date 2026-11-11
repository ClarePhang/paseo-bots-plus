import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createFeedHub, hubFor, type FeedHub, type TimelineSource } from "../client/feed-hub.ts";
import { FEED_CAP } from "../client/feed-plan.ts";

/**
 * Ported from agent-lobby@0.1.6 `tests/feed-hub.test.ts` (vitest → node:test + assert,
 * per the convention tests/office-model.test.ts established). The hub came over
 * unchanged (`client/feed-hub.ts`), so the cases are the lobby's verbatim.
 */

interface Update {
  agentId: string;
  event: { type: string };
}

function fakeDaemon(failFor: readonly string[] = []) {
  const live = new Map<string, (update: Update) => void>();
  const opened: string[] = [];
  const stopped: string[] = [];
  const source: TimelineSource<Update> = {
    subscribe(agentId, handler) {
      if (failFor.includes(agentId)) throw new Error("disposed");
      opened.push(agentId);
      live.set(agentId, handler);
      return {
        ready: Promise.resolve(),
        stop() {
          stopped.push(agentId);
          live.delete(agentId);
        },
      };
    },
  };
  const emit = (agentId: string, type = "timeline") => live.get(agentId)?.({ agentId, event: { type } });
  return { source, emit, opened, stopped, live };
}

describe("createFeedHub", () => {
  it("opens one subscription for two views watching the same agent, and closes it when both leave", () => {
    const daemon = fakeDaemon();
    const hub = createFeedHub(daemon.source);
    const seen: string[] = [];
    const panel = hub.acquire("a", () => seen.push("panel"));
    const surface = hub.acquire("a", () => seen.push("surface"));
    assert.deepStrictEqual(daemon.opened, ["a"]);
    assert.strictEqual(hub.size(), 1);
    daemon.emit("a");
    assert.deepStrictEqual(seen, ["panel", "surface"]);
    panel?.release();
    panel?.release();
    assert.deepStrictEqual(daemon.stopped, []);
    daemon.emit("a");
    assert.deepStrictEqual(seen, ["panel", "surface", "surface"]);
    surface?.release();
    assert.deepStrictEqual(daemon.stopped, ["a"]);
    assert.strictEqual(hub.size(), 0);
  });

  it("holds every view together to the cap", () => {
    const daemon = fakeDaemon();
    const hub = createFeedHub(daemon.source);
    const leases = Array.from({ length: 30 }, (_, index) => hub.acquire(`agent-${index}`, () => {}));
    assert.strictEqual(leases.filter(Boolean).length, FEED_CAP);
    assert.strictEqual(daemon.opened.length, FEED_CAP);
    // A share of something already open is free; a new agent has to wait for a slot.
    assert.ok(hub.acquire("agent-0", () => {}) !== null);
    assert.strictEqual(hub.acquire("late", () => {}), null);
    leases[0]?.release();
    assert.strictEqual(hub.acquire("late", () => {}), null);
    assert.ok(createFeedHub(daemon.source, 2).acquire("x", () => {}) !== null);
  });

  it("frees the slot when the last holder leaves", () => {
    const daemon = fakeDaemon();
    const hub = createFeedHub(daemon.source, 1);
    const first = hub.acquire("a", () => {});
    assert.strictEqual(hub.acquire("b", () => {}), null);
    first?.release();
    assert.ok(hub.acquire("b", () => {}) !== null);
    assert.deepStrictEqual(daemon.stopped, ["a"]);
  });

  it("tells every holder about an error, forgets the subscription, and does not stop it twice", () => {
    const daemon = fakeDaemon();
    const hub = createFeedHub(daemon.source);
    const seen: string[] = [];
    const one = hub.acquire("a", (update) => seen.push(`one:${update.event.type}`));
    const two = hub.acquire("a", (update) => seen.push(`two:${update.event.type}`));
    daemon.emit("a", "error");
    assert.deepStrictEqual(seen, ["one:error", "two:error"]);
    assert.strictEqual(hub.size(), 0);
    one?.release();
    two?.release();
    assert.deepStrictEqual(daemon.stopped, []);
    // It can be opened afresh afterwards.
    assert.ok(hub.acquire("a", () => {}) !== null);
    assert.deepStrictEqual(daemon.opened, ["a", "a"]);
  });

  it("gives nothing when the subscription cannot be opened, and spends no slot on it", () => {
    const daemon = fakeDaemon(["broken"]);
    const hub = createFeedHub(daemon.source, 1);
    assert.strictEqual(hub.acquire("broken", () => {}), null);
    assert.strictEqual(hub.size(), 0);
    assert.ok(hub.acquire("fine", () => {}) !== null);
  });

  it("lets a holder release from inside its own handler", () => {
    const daemon = fakeDaemon();
    const hub = createFeedHub(daemon.source);
    const seen: string[] = [];
    const first = hub.acquire("a", () => {
      seen.push("first");
      first?.release();
    });
    hub.acquire("a", () => seen.push("second"));
    daemon.emit("a");
    daemon.emit("a");
    assert.deepStrictEqual(seen, ["first", "second", "second"]);
  });
});

describe("two views contending", () => {
  function view(hub: FeedHub<Update>, name: string) {
    const token = {};
    const has = new Map<string, { release(): void }>();
    const revoked: string[] = [];
    const want = (agentId: string, rank: number) => {
      const lease = hub.acquire(agentId, () => {}, {
        view: token,
        rank,
        onRevoked() {
          has.delete(agentId);
          revoked.push(agentId);
        },
      });
      if (lease) has.set(agentId, lease);
      return lease !== null;
    };
    return { name, has, revoked, want };
  }

  it("gives a second view a share of a spent budget, taking the first view's least wanted agents", () => {
    const daemon = fakeDaemon();
    const hub = createFeedHub(daemon.source, 8);
    const surface = view(hub, "surface");
    for (let rank = 0; rank < 8; rank += 1) assert.ok(surface.want(`s${rank}`, rank));
    assert.strictEqual(surface.want("s8", 8), false);

    const panel = view(hub, "panel");
    for (let rank = 0; rank < 6; rank += 1) panel.want(`p${rank}`, rank);
    // Half each, the total never over the cap.
    assert.deepStrictEqual([...panel.has.keys()], ["p0", "p1", "p2", "p3"]);
    assert.deepStrictEqual(surface.revoked, ["s7", "s6", "s5", "s4"]);
    assert.deepStrictEqual([...surface.has.keys()], ["s0", "s1", "s2", "s3"]);
    assert.strictEqual(hub.size(), 8);
    assert.deepStrictEqual(daemon.stopped, ["s7", "s6", "s5", "s4"]);
  });

  it("does not pass a slot back and forth", () => {
    const daemon = fakeDaemon();
    const hub = createFeedHub(daemon.source, 4);
    const first = view(hub, "first");
    const second = view(hub, "second");
    for (let rank = 0; rank < 4; rank += 1) first.want(`a${rank}`, rank);
    second.want("b0", 0);
    second.want("b1", 1);
    const settled = [...daemon.opened];
    // Both at their share: whoever retries what it lost is refused, and nothing is opened or closed.
    for (let round = 0; round < 5; round += 1) {
      for (const agentId of first.revoked) assert.strictEqual(first.want(agentId, 9), false);
      assert.strictEqual(second.want("b2", 2), false);
    }
    assert.deepStrictEqual(daemon.opened, settled);
    assert.strictEqual(first.has.size, 2);
    assert.strictEqual(second.has.size, 2);
  });

  it("leaves a shared agent alone and gives slots back when a view leaves", () => {
    const daemon = fakeDaemon();
    const hub = createFeedHub(daemon.source, 2);
    const first = view(hub, "first");
    const second = view(hub, "second");
    first.want("shared", 0);
    first.want("mine", 1);
    // Sharing what is already open costs nothing.
    assert.strictEqual(second.want("shared", 0), true);
    assert.strictEqual(hub.size(), 2);
    // The second view has its share of one; it may not take more.
    assert.strictEqual(second.want("other", 1), false);
    assert.deepStrictEqual(first.revoked, []);
    for (const lease of first.has.values()) lease.release();
    assert.strictEqual(hub.size(), 1);
    assert.strictEqual(second.want("other", 1), true);
  });

  it("grants a late view one slot from a view above its share, and refuses a third when everyone is at one", () => {
    const daemon = fakeDaemon();
    const hub = createFeedHub(daemon.source, 2);
    const first = view(hub, "first");
    first.want("a", 0);
    first.want("b", 1);
    const second = view(hub, "second");
    assert.strictEqual(second.want("c", 0), true);
    assert.deepStrictEqual(first.revoked, ["b"]);
    // A third view finds everyone at one each: nobody is above their share, so it waits.
    const third = view(hub, "third");
    assert.strictEqual(third.want("d", 0), false);
    assert.strictEqual(hub.size(), 2);
  });
});

describe("a slot taken for a subscription that cannot be opened", () => {
  it("goes back to the view it was taken from, which loses nothing", () => {
    const daemon = fakeDaemon(["broken"]);
    const hub = createFeedHub(daemon.source, 2);
    const seen: string[] = [];
    const revoked: string[] = [];
    const first = {};
    const keep = (agentId: string, rank: number) =>
      hub.acquire(agentId, (update) => seen.push(`${agentId}:${update.event.type}`), { view: first, rank, onRevoked: () => revoked.push(agentId) });
    const a = keep("a", 0);
    const b = keep("b", 1);
    assert.strictEqual(hub.acquire("broken", () => {}, { view: {}, rank: 0, onRevoked() {} }), null);
    assert.deepStrictEqual(revoked, []);
    assert.strictEqual(hub.size(), 2);
    // The slot was closed and opened again; its holder still hears it, and can still give it up.
    assert.deepStrictEqual(daemon.stopped, ["b"]);
    assert.deepStrictEqual(daemon.opened, ["a", "b", "b"]);
    daemon.emit("b");
    daemon.emit("a");
    assert.deepStrictEqual(seen, ["b:timeline", "a:timeline"]);
    b?.release();
    assert.strictEqual(hub.size(), 1);
    assert.deepStrictEqual(daemon.stopped, ["b", "b"]);
    a?.release();
    assert.strictEqual(hub.size(), 0);
  });

  it("is lost only when it cannot be reopened either, and its holder is told", () => {
    const daemon = fakeDaemon();
    const flaky = { ...daemon.source };
    let refuse = false;
    flaky.subscribe = (agentId, handler) => {
      if (refuse) throw new Error("gone");
      return daemon.source.subscribe(agentId, handler);
    };
    const hub = createFeedHub(flaky, 1);
    const revoked: string[] = [];
    hub.acquire("a", () => {}, { view: {}, rank: 0, onRevoked: () => revoked.push("a") });
    const again = hub.acquire("a2", () => {}, { view: {}, rank: 0, onRevoked() {} });
    // One view at its share of one: nothing to take.
    assert.strictEqual(again, null);
    // `as string[]`: deepStrictEqual asserts `actual is T`, and a bare [] would narrow revoked to never[].
    assert.deepStrictEqual(revoked, [] as string[]);
    const two = createFeedHub(flaky, 2);
    const owner = {};
    two.acquire("x", () => {}, { view: owner, rank: 0, onRevoked() {} });
    two.acquire("y", () => {}, { view: owner, rank: 1, onRevoked: () => revoked.push("y") });
    refuse = true;
    assert.strictEqual(two.acquire("z", () => {}, { view: {}, rank: 0, onRevoked() {} }), null);
    assert.deepStrictEqual(revoked, ["y"]);
    assert.strictEqual(two.size(), 1);
  });
});

describe("hubFor", () => {
  it("gives one hub per connection", () => {
    const daemon = fakeDaemon();
    const connection = {};
    const hub = hubFor(connection, () => daemon.source);
    assert.strictEqual(hubFor(connection, () => fakeDaemon().source), hub);
    assert.notStrictEqual(hubFor({}, () => daemon.source), hub);
  });
});

describe("the chat beside the bubbles", () => {
  const claim = (view: object, revoked: string[] = [], name = "") => ({ view, rank: 0, onRevoked: () => revoked.push(name) });

  it("shares the subscription the bubbles already hold, and leaves it open for them", () => {
    const daemon = fakeDaemon();
    const hub = createFeedHub(daemon.source);
    const bubbles = {};
    const chat = {};
    const bubble = hub.acquire("a", () => {}, claim(bubbles));
    const lease = hub.acquire("a", () => {}, claim(chat));
    assert.ok(lease !== null);
    assert.deepStrictEqual(daemon.opened, ["a"]);
    lease?.release();
    assert.deepStrictEqual(daemon.stopped, []);
    bubble?.release();
    assert.deepStrictEqual(daemon.stopped, ["a"]);
  });

  it("takes a slot from bubbles that hold the whole budget, and never carries more than the cap", () => {
    const daemon = fakeDaemon();
    const hub = createFeedHub(daemon.source);
    const bubbles = {};
    const revoked: string[] = [];
    for (let index = 0; index < FEED_CAP; index += 1) {
      assert.ok(hub.acquire(`b${index}`, () => {}, { view: bubbles, rank: index, onRevoked: () => revoked.push(`b${index}`) }) !== null);
    }
    const lease = hub.acquire("chosen", () => {}, claim({}));
    assert.ok(lease !== null);
    assert.strictEqual(hub.size(), FEED_CAP);
    // The bubbles' least important agent gave its slot up.
    assert.deepStrictEqual(revoked, [`b${FEED_CAP - 1}`]);
    lease?.release();
    assert.strictEqual(hub.size(), FEED_CAP - 1);
  });
});
