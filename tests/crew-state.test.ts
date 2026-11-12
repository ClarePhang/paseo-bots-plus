import assert from "node:assert/strict";
import type { PaseoAgent } from "@getpaseo/client";
import { describe, it } from "node:test";
import {
  BACKSTOP_MS,
  createCrewController,
  fetchAgents,
  keepKnown,
  type AgentUpdate,
  type CrewApi,
  type CrewSink,
} from "../client/crew-state.ts";

/**
 * Ported from agent-lobby@0.1.6 `tests/directory-controller.test.ts` + its
 * `fake-daemon.ts`, adapted to this repo's `client/crew-state.ts`: one directory,
 * one list subscription (`agents.list({ subscribe: {} })` whose snapshot id
 * change means a broken connection), no workspace feed — bots-plus rooms are
 * keyed by the `bots-plus.bot` label over this same directory. The fake
 * implements the controller's own `CrewApi` export, so it stands in for the
 * `usePaseo` client exactly where the controller leans on it.
 *
 * The lobby drove vitest fake timers; here only `setInterval` (the controller's
 * backstop) is mocked, through node:test's `t.mock.timers`, so every backstop
 * beat is a deterministic `tick`. Promises drain through real `setImmediate`
 * rounds, per the convention tests/scheduler.test.ts established.
 */

let clock = 0;
function agent(id: string, overrides: Partial<PaseoAgent> = {}): PaseoAgent {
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
    id,
    ...overrides,
  } as PaseoAgent;
}

const upsert = (entry: PaseoAgent): AgentUpdate => ({ kind: "upsert", agent: entry });
const remove = (agentId: string): AgentUpdate => ({ kind: "remove", agentId });

function sink() {
  const seen = {
    agents: [] as ReadonlyMap<string, PaseoAgent>[],
    phases: [] as ("loading" | "ready" | "error")[],
    dirErrors: [] as (string | null)[],
    feedErrors: [] as (string | null)[],
    truncated: [] as boolean[],
  };
  const impl: CrewSink = {
    agents(agents) {
      seen.agents.push(agents);
    },
    phase(phase) {
      seen.phases.push(phase);
    },
    dirError(error) {
      seen.dirErrors.push(error);
    },
    feedError(error) {
      seen.feedErrors.push(error);
    },
    truncated(truncated) {
      seen.truncated.push(truncated);
    },
  };
  return { seen, impl };
}

/** Drains every pending promise chain of a `start()`/`reload()`/update. */
async function settle() {
  for (let round = 0; round < 5; round += 1) {
    const { promise, resolve } = Promise.withResolvers<void>();
    setImmediate(resolve);
    await promise;
  }
}

interface FakeFeed {
  id: string;
  observer: {
    snapshot(snapshot: { subscriptionId?: string | null }): void;
    update(message: unknown): void;
    error(error: unknown): void;
  } | null;
}

/** A daemon behind the SDK's rules: `agents.subscribe` handlers only hear updates while a subscribing list call holds. */
function fakeDaemon() {
  let ids = 0;
  const directory: PaseoAgent[] = [];
  const listeners = new Set<(update: AgentUpdate) => void>();
  const feeds = new Set<FakeFeed>();
  const calls = { list: 0, subscribe: 0, releases: 0 };
  const filters: { includeArchived: boolean; includeBackground: boolean }[] = [];
  let failNextList = false;

  const api: CrewApi = {
    agents: {
      async list(options) {
        const { limit } = options.page;
        const offset = options.page.cursor ? Number(options.page.cursor) : 0;
        filters.push(options.filter);
        if (options.subscribe) {
          calls.subscribe += 1;
          const feed: FakeFeed = { id: `feed-${++ids}`, observer: null };
          feeds.add(feed);
          return {
            entries: [],
            pageInfo: { hasMore: false },
            subscriptionId: feed.id,
            subscription: {
              subscribe(observer) {
                feed.observer = observer;
                observer.snapshot({ subscriptionId: feed.id });
                return () => {
                  feed.observer = null;
                };
              },
              async release() {
                calls.releases += 1;
                feeds.delete(feed);
              },
            },
          };
        }
        calls.list += 1;
        if (failNextList) {
          failNextList = false;
          throw new Error("agents down");
        }
        const entries = directory.slice(offset, offset + limit).map((entry) => ({ agent: entry }));
        const hasMore = offset + limit < directory.length;
        return { entries, pageInfo: hasMore ? { hasMore, nextCursor: String(offset + limit) } : { hasMore } };
      },
      subscribe(handler) {
        listeners.add(handler);
        return () => {
          listeners.delete(handler);
        };
      },
    },
  };

  return {
    api,
    directory,
    feeds,
    listeners,
    calls,
    filters,
    /** The daemon changed an agent; delivered only while an observation is open. */
    emit(update: AgentUpdate) {
      if (update.kind !== "remove") {
        const at = directory.findIndex((entry) => entry.id === update.agent.id);
        if (at >= 0) directory[at] = update.agent;
        else directory.push(update.agent);
      } else {
        const at = directory.findIndex((entry) => entry.id === update.agentId);
        if (at >= 0) directory.splice(at, 1);
      }
      if (feeds.size === 0) return;
      for (const listener of listeners) listener(update);
    },
    /** The connection came back: the observation is set up again under a new id. */
    restore() {
      for (const feed of feeds) {
        feed.id = `${feed.id}r`;
        feed.observer?.snapshot({ subscriptionId: feed.id });
      }
    },
    /** The SDK dropped the observation; its holder hears an error, the backstop opens another. */
    dropFeeds() {
      for (const feed of feeds) {
        feeds.delete(feed);
        feed.observer?.error(new Error("dropped"));
      }
    },
    failNext() {
      failNextList = true;
    },
  };
}

const PAGE_LIMIT = 200;
const MAX_PAGES = 10;
const LONG = 3_600_000;

describe("BACKSTOP_MS", () => {
  it("backs the live feed with a five-minute refetch", () => {
    assert.strictEqual(BACKSTOP_MS, 5 * 60_000);
  });
});

describe("fetchAgents", () => {
  it("pages the directory 200 at a time, at most ten pages, and says when it truncated", async () => {
    const over = fakeDaemon();
    for (let index = 0; index < 2_200; index += 1) over.directory.push(agent(`w${String(index).padStart(4, "0")}`));
    const full = await fetchAgents(over.api);
    assert.strictEqual(full.truncated, true);
    assert.strictEqual(full.agents.size, 2_000);
    assert.strictEqual(over.calls.list, MAX_PAGES);

    const under = fakeDaemon();
    for (let index = 0; index < 250; index += 1) under.directory.push(agent(`s${String(index).padStart(4, "0")}`));
    const fit = await fetchAgents(under.api);
    assert.strictEqual(fit.truncated, false);
    assert.strictEqual(fit.agents.size, 250);
    assert.strictEqual(under.calls.list, 2);
  });

  it("follows the daemon's own page cursor", async () => {
    const daemon = fakeDaemon();
    daemon.directory.push(agent("a1"), agent("a2"), agent("a3"));
    const offsets: number[] = [];
    const api: CrewApi = {
      agents: {
        async list(options) {
          const offset = options.page.cursor ? Number(options.page.cursor) : 0;
          offsets.push(offset);
          const slice = daemon.directory.slice(offset, offset + 2);
          const hasMore = offset + 2 < daemon.directory.length;
          return {
            entries: slice.map((entry) => ({ agent: entry })),
            pageInfo: hasMore ? { hasMore, nextCursor: String(offset + 2) } : { hasMore },
          };
        },
        subscribe() {
          return () => {};
        },
      },
    };
    const loaded = await fetchAgents(api);
    assert.strictEqual(loaded.agents.size, 3);
    assert.deepStrictEqual(offsets, [0, 2]);
  });
});

describe("crew controller", () => {
  it("loads once, then follows live updates, dropping archived and removed agents", async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const daemon = fakeDaemon();
    daemon.directory.push(agent("a1"));
    const { seen, impl } = sink();
    const controller = createCrewController(daemon.api, impl, { backstopMs: LONG });
    try {
      controller.start();
      await settle();
      assert.deepStrictEqual(seen.phases, ["ready"]);
      assert.deepStrictEqual([...(seen.agents.at(-1)?.keys() ?? [])], ["a1"]);
      assert.deepStrictEqual(seen.truncated, [false]);
      // The load clears the directory error, and the live channel says it is up again.
      assert.deepStrictEqual(seen.dirErrors, [null]);
      assert.deepStrictEqual(seen.feedErrors, [null]);
      assert.strictEqual(daemon.calls.subscribe, 1);
      assert.strictEqual(daemon.calls.list, 1);
      // Both calls ask for the whole pool: archived out, background (sub-agents) in.
      for (const filter of daemon.filters) {
        assert.strictEqual(filter.includeArchived, false);
        assert.strictEqual(filter.includeBackground, true);
      }
      // Live updates apply in place: upsert, archived drop, removal drop.
      daemon.emit(upsert(agent("a2", { status: "running" })));
      assert.deepStrictEqual([...(seen.agents.at(-1)?.keys() ?? [])], ["a1", "a2"]);
      daemon.emit(upsert(agent("a2", { archivedAt: "2026-10-21T00:00:00.000Z" })));
      assert.deepStrictEqual([...(seen.agents.at(-1)?.keys() ?? [])], ["a1"]);
      daemon.emit(remove("a1"));
      assert.strictEqual(seen.agents.at(-1)?.size, 0);
      // The feed carried it all: no refetch behind the updates.
      assert.strictEqual(daemon.calls.list, 1);
    } finally {
      controller.stop();
    }
  });

  it("says when the directory did not fit in ten pages of 200", async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const daemon = fakeDaemon();
    for (let index = 0; index < 2_200; index += 1) daemon.directory.push(agent(`w${String(index).padStart(4, "0")}`));
    const { seen, impl } = sink();
    const controller = createCrewController(daemon.api, impl, { backstopMs: LONG });
    try {
      controller.start();
      await settle();
      assert.strictEqual(seen.agents.at(-1)?.size, 2_000);
      assert.deepStrictEqual(seen.truncated, [true]);
      assert.strictEqual(daemon.calls.list, MAX_PAGES);
      // The live feed is one limit-1 subscribing call of its own, not a page.
      assert.strictEqual(daemon.calls.subscribe, 1);
    } finally {
      controller.stop();
    }
  });

  it("loads everything again when the observation comes back under a new subscription id", async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const daemon = fakeDaemon();
    daemon.directory.push(agent("a1"));
    const { seen, impl } = sink();
    const controller = createCrewController(daemon.api, impl, { backstopMs: LONG });
    try {
      controller.start();
      await settle();
      // Missed while the connection was down.
      daemon.directory.push(agent("a9"));
      daemon.restore();
      await settle();
      assert.ok(seen.agents.at(-1)?.has("a9"));
      assert.strictEqual(daemon.calls.list, 2);
      // The observation was restored, not replaced: no second subscribing call.
      assert.strictEqual(daemon.calls.subscribe, 1);
      assert.strictEqual(daemon.feeds.size, 1);
    } finally {
      controller.stop();
    }
  });

  it("reopens the feed and refetches from the backstop after the daemon dropped it", async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const daemon = fakeDaemon();
    daemon.directory.push(agent("a1"));
    const { seen, impl } = sink();
    const controller = createCrewController(daemon.api, impl, { backstopMs: 20 });
    try {
      controller.start();
      await settle();
      daemon.dropFeeds();
      assert.strictEqual(daemon.feeds.size, 0);
      // Missed while the subscription was down.
      daemon.directory.push(agent("a5"));
      t.mock.timers.tick(20);
      await settle();
      assert.strictEqual(daemon.feeds.size, 1);
      assert.strictEqual(daemon.calls.subscribe, 2);
      assert.ok(seen.agents.at(-1)?.has("a5"));
      // The reopened observation carries live updates again.
      daemon.emit(upsert(agent("a6")));
      await settle();
      assert.ok(seen.agents.at(-1)?.has("a6"));
    } finally {
      controller.stop();
    }
  });

  it("reports directory and feed failures on separate channels", async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const daemon = fakeDaemon();
    daemon.directory.push(agent("a1"));
    const { seen, impl } = sink();
    const controller = createCrewController(daemon.api, impl, { backstopMs: 20 });
    try {
      controller.start();
      await settle();
      assert.deepStrictEqual(seen.dirErrors, [null]);
      assert.deepStrictEqual(seen.feedErrors, [null]);
      // Directory load fails after ready: its channel says so, the phase stays ready.
      daemon.failNext();
      controller.reload();
      await settle();
      assert.strictEqual(seen.dirErrors.at(-1), "agents down");
      assert.deepStrictEqual(seen.phases.at(-1), "ready");
      // The feed dropping is feed-channel news; the directory error stays put (advisor P2 场景).
      daemon.dropFeeds();
      assert.strictEqual(seen.feedErrors.at(-1), "dropped");
      assert.strictEqual(seen.dirErrors.at(-1), "agents down");
      // The backstop reopens the feed: only the feed error clears; a directory error
      // waits for a successful reload.
      t.mock.timers.tick(20);
      await settle();
      assert.strictEqual(seen.feedErrors.at(-1), null);
      assert.strictEqual(seen.dirErrors.at(-1), "agents down");
      controller.reload();
      await settle();
      assert.strictEqual(seen.dirErrors.at(-1), null);
    } finally {
      controller.stop();
    }
  });

  it("keeps what it had and reports the error when a load fails after it was ready", async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const daemon = fakeDaemon();
    daemon.directory.push(agent("a1"));
    const { seen, impl } = sink();
    const controller = createCrewController(daemon.api, impl, { backstopMs: LONG });
    try {
      controller.start();
      await settle();
      daemon.failNext();
      controller.reload();
      await settle();
      assert.deepStrictEqual(seen.phases, ["ready", "ready"]);
      assert.strictEqual(seen.dirErrors.at(-1), "agents down");
      // The feed channel is untouched by a directory failure.
      assert.deepStrictEqual(seen.feedErrors, [null]);
      assert.deepStrictEqual([...(seen.agents.at(-1)?.keys() ?? [])], ["a1"]);
    } finally {
      controller.stop();
    }
  });

  it("lets go of everything on stop and reports nothing after", async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const daemon = fakeDaemon();
    daemon.directory.push(agent("a1"));
    const { seen, impl } = sink();
    const controller = createCrewController(daemon.api, impl, { backstopMs: 20 });
    controller.start();
    await settle();
    controller.stop();
    await settle();
    assert.strictEqual(daemon.feeds.size, 0);
    assert.strictEqual(daemon.listeners.size, 0);
    assert.strictEqual(daemon.calls.releases, 1);
    const count = seen.agents.length + seen.phases.length + seen.dirErrors.length + seen.feedErrors.length + seen.truncated.length;
    daemon.emit(upsert(agent("late")));
    // Past the backstop: a tick does nothing, the interval was cleared with the rest.
    t.mock.timers.tick(120);
    await settle();
    assert.strictEqual(seen.agents.length + seen.phases.length + seen.dirErrors.length + seen.feedErrors.length + seen.truncated.length, count);
    assert.strictEqual(daemon.calls.list, 1);
  });
});

describe("keepKnown", () => {
  it("keeps the object of an agent a refetch did not change", () => {
    const known = agent("a1");
    const before = new Map([["a1", known]]);
    const again = agent("a1", { createdAt: known.createdAt, updatedAt: known.updatedAt });
    assert.strictEqual(keepKnown(before, new Map([["a1", again]])).get("a1"), known);
  });

  it("swaps in the new object when the agent changed, and keeps the whole map when nothing is new", () => {
    const known = agent("a1");
    const before = new Map([["a1", known]]);
    const changed = keepKnown(before, new Map([["a1", agent("a1", { status: "running" })]]));
    assert.notStrictEqual(changed.get("a1"), known);
    assert.strictEqual(changed.get("a1")?.status, "running");
    // A refetch that brought nothing new keeps the whole map, so the view draws nothing.
    assert.strictEqual(keepKnown(before, new Map(before)), before);
    const grown = keepKnown(before, new Map([["a1", known], ["a2", agent("a2")]]));
    assert.notStrictEqual(grown, before);
    assert.strictEqual(grown.get("a2")?.id, "a2");
    assert.strictEqual(grown.get("a1"), known);
  });
});
