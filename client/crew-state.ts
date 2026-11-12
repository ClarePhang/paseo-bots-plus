import type {
  PaseoAgent,
  PaseoAgentUpdate,
  PaseoAgentUpdateHandler,
  PaseoApi,
} from "@getpaseo/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { HIDE_AFTER_MS, wakeDelay } from "./wake.ts";

/**
 * The crew directory: every agent of this daemon, loaded once and then
 * followed live through one `agents.list({ subscribe: {} })` subscription —
 * the client's direct subscription; the plugin has no server event channel.
 * The mechanism is agent-lobby@0.1.6 `client/directory-controller.ts` (MIT)
 * with the workspace feed left out: bots-plus rooms are keyed by the
 * `bots-plus.bot` label over this same directory, and bot records come from
 * the plugin's own RPC, not from the daemon.
 *
 * While `shown` is false nothing is held: no subscription, no timer, no
 * request. What was loaded stays as it was, and showing again loads once.
 */

const PAGE_LIMIT = 200;
const MAX_PAGES = 10;
/**
 * The list subscription carries every change while the connection holds, and
 * says when it has been restored after a break: that is when updates can have
 * been lost (nothing is replayed), and everything is loaded again then. This
 * timer is only the last resort behind that: agents again, and the
 * subscription itself again if it failed, every five minutes.
 */
export const BACKSTOP_MS = 5 * 60_000;

/** What `agents.subscribe` hands over: an upsert with the whole snapshot, or a removal. */
export type AgentUpdate = PaseoAgentUpdate;
export type AgentUpdateHandler = PaseoAgentUpdateHandler;

interface Page {
  entries: { agent: PaseoAgent }[];
  pageInfo: { hasMore: boolean; nextCursor?: string | null };
  subscriptionId?: string | null;
  subscription?:
    | {
        release(): Promise<void>;
        subscribe(observer: {
          snapshot(snapshot: { subscriptionId?: string | null }): void;
          update(message: unknown): void;
          error(error: unknown): void;
        }): () => void;
      }
    | null;
}

/** What the controller needs of `PaseoApi`; a fake daemon in a test provides the same. */
export interface CrewApi {
  agents: {
    list(options: {
      filter: { includeArchived: boolean; includeBackground: boolean };
      sort?: { key: "updated_at"; direction: "desc" }[];
      page: { limit: number; cursor?: string };
      subscribe?: {};
    }): Promise<Page>;
    subscribe(handler: (update: AgentUpdate) => void): () => void;
  };
}

/** Where the controller reports what the view draws. */
export interface CrewSink {
  agents(agents: ReadonlyMap<string, PaseoAgent>): void;
  phase(phase: "loading" | "ready" | "error"): void;
  /** The directory load failed (paged agents.list); only a successful load clears it. */
  dirError(error: string | null): void;
  /** The live list subscription failed; a feed opening again clears it. */
  feedError(error: string | null): void;
  truncated(truncated: boolean): void;
}

export interface CrewController {
  /** Loads everything, then follows live updates until `stop`. */
  start(): void;
  /** Loads the agents again. */
  reload(): void;
  /** Lets go of everything; nothing is reported after. */
  stop(): void;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function fetchAgents(
  api: CrewApi,
): Promise<{ agents: Map<string, PaseoAgent>; truncated: boolean }> {
  const agents = new Map<string, PaseoAgent>();
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await api.agents.list({
      // The daemon hides background workspaces (its sub-agents) unless asked:
      // without this the visitor layer is always empty.
      filter: { includeArchived: false, includeBackground: true },
      sort: [{ key: "updated_at", direction: "desc" }],
      page: { limit: PAGE_LIMIT, ...(cursor ? { cursor } : {}) },
    });
    for (const entry of result.entries) agents.set(entry.agent.id, entry.agent);
    if (!result.pageInfo.hasMore || !result.pageInfo.nextCursor) return { agents, truncated: false };
    cursor = result.pageInfo.nextCursor;
  }
  return { agents, truncated: true };
}

/**
 * One full load, then live `agent_update` events from one list subscription
 * applied in place. The backstop refetch only guards against a missed event;
 * it is not the feed.
 */
export function createCrewController(
  api: CrewApi,
  sink: CrewSink,
  options: { backstopMs?: number } = {},
): CrewController {
  const backstopMs = options.backstopMs ?? BACKSTOP_MS;

  let alive = false;
  let agents: Map<string, PaseoAgent> = new Map();
  let phase: "loading" | "ready" | "error" = "loading";
  let generation = 0;

  let feed: Page["subscription"] | null = null;
  let opening = false;
  let backstop: ReturnType<typeof setInterval> | null = null;
  let stopAgents: (() => void) | null = null;

  const showAgents = (next: Map<string, PaseoAgent>) => {
    if (next === agents) return;
    agents = next;
    if (alive) sink.agents(next);
  };
  const showPhase = (next: typeof phase) => {
    phase = next;
    if (alive) sink.phase(next);
  };

  const reload = () => {
    const run = ++generation;
    void (async () => {
      try {
        const loaded = await fetchAgents(api);
        if (run !== generation || !alive) return;
        showAgents(keepKnown(agents, loaded.agents));
        sink.truncated(loaded.truncated);
        sink.dirError(null);
        showPhase("ready");
      } catch (cause) {
        if (run !== generation || !alive) return;
        sink.dirError(message(cause));
        showPhase(phase === "ready" ? "ready" : "error");
      }
    })();
  };

  // `agents.subscribe` only hears what a subscribing list call brings in: without one, no
  // `agent_update` arrives at all. The page is irrelevant, the subscription follows the filter.
  const openFeed = () => {
    if (!alive || feed || opening) return;
    opening = true;
    void api.agents
      .list({
        // Same filter as the directory load: the subscription follows the filter,
        // so background sub-agents are delivered only when asked for.
        filter: { includeArchived: false, includeBackground: true },
        page: { limit: 1 },
        subscribe: {},
      })
      .then((result) => {
        const mine = result.subscription;
        if (!mine) return;
        if (!alive) {
          void mine.release().catch(() => {});
          return;
        }
        feed = mine;
        // The live channel is up again: a feed error reported earlier is over. It stays on
        // its own channel — a directory error from reload is cleared only by a reload.
        sink.feedError(null);
        const first = result.subscriptionId;
        mine.subscribe?.({
          // The snapshot this call returned comes round once more here. Any other is the subscription
          // set up again after the connection came back: updates sent in between were not kept.
          snapshot(snapshot: { subscriptionId?: string | null }) {
            if (snapshot.subscriptionId !== first) reload();
          },
          update() {},
          // The SDK has released it; the backstop opens another. Say so, or the
          // view keeps drawing a directory it is no longer following live.
          error(cause) {
            if (feed === mine) feed = null;
            sink.feedError(message(cause));
          },
        });
      })
      .catch((cause) => {
        // The subscribing list call itself failed: the feed never opened. Say so on the
        // feed channel (the backstop retries); the directory error is a separate matter.
        if (alive) sink.feedError(message(cause));
      })
      .finally(() => {
        opening = false;
      });
  };

  const onAgent = (update: AgentUpdate) => {
    const next = new Map(agents);
    if (update.kind === "remove") {
      if (next.delete(update.agentId)) showAgents(next);
      return;
    }
    if (update.agent.archivedAt) {
      if (next.delete(update.agent.id)) showAgents(next);
      return;
    }
    next.set(update.agent.id, update.agent);
    showAgents(next);
  };

  return {
    start() {
      if (alive) return;
      alive = true;
      reload();
      stopAgents = api.agents.subscribe(onAgent);
      openFeed();
      backstop = setInterval(() => {
        openFeed();
        const run = generation;
        void fetchAgents(api)
          .then((loaded) => {
            // A reload since then has newer news.
            if (run !== generation || !alive) return;
            showAgents(keepKnown(agents, loaded.agents));
            sink.truncated(loaded.truncated);
          })
          .catch(() => {});
      }, backstopMs);
    },
    reload() {
      if (alive) reload();
    },
    stop() {
      if (!alive) return;
      alive = false;
      generation += 1;
      const mine = feed;
      feed = null;
      void (mine?.release() ?? Promise.resolve()).catch(() => {});
      stopAgents?.();
      stopAgents = null;
      // The guard is load-bearing: the client tsconfig has no node types, and
      // React Native's global `clearInterval` takes a bare number handle.
      if (backstop !== null) clearInterval(backstop);
      backstop = null;
    },
  };
}

/**
 * A refetch brings every agent as a new object. Whoever reads the same as
 * before keeps the object it had, and a refetch that brought nothing new keeps
 * the whole map, so that it draws nothing.
 */
export function keepKnown(before: Map<string, PaseoAgent>, after: Map<string, PaseoAgent>): Map<string, PaseoAgent> {
  let same = before.size === after.size;
  const out = new Map<string, PaseoAgent>();
  for (const [id, agent] of after) {
    const known = before.get(id);
    const kept = known && JSON.stringify(known) === JSON.stringify(agent) ? known : agent;
    if (kept !== known) same = false;
    out.set(id, kept);
  }
  return same ? before : out;
}

export interface Crew {
  agents: ReadonlyMap<string, PaseoAgent>;
  phase: "loading" | "ready" | "error";
  /** The directory load failed; cleared by a successful load only. */
  dirError: string | null;
  /** The live list subscription failed; cleared when a feed opens again. */
  feedError: string | null;
  truncated: boolean;
  reload: () => void;
}

/** Holds the directory for one mounted view; the controller does the work. */
export function useCrew(paseo: PaseoApi, shown = true): Crew {
  const [agents, setAgents] = useState<ReadonlyMap<string, PaseoAgent>>(() => new Map());
  const [phase, setPhase] = useState<Crew["phase"]>("loading");
  const [dirError, setDirError] = useState<string | null>(null);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const controller = useRef<CrewController | null>(null);

  useEffect(() => {
    if (!shown) return;
    const mine = createCrewController(paseo as CrewApi, {
      agents: setAgents,
      phase: setPhase,
      dirError: setDirError,
      feedError: setFeedError,
      truncated: setTruncated,
    });
    controller.current = mine;
    mine.start();
    return () => {
      mine.stop();
      if (controller.current === mine) controller.current = null;
    };
  }, [paseo, shown]);

  const reload = useCallback(() => controller.current?.reload(), []);

  return { agents, phase, dirError, feedError, truncated, reload };
}

/** Runs `onWake` once, just past `at`; nothing while `at` is null. `turn` re-arms it for the same moment. */
export function useWake(at: number | null, turn: number, onWake: () => void): void {
  const latest = useRef(onWake);
  latest.current = onWake;
  useEffect(() => {
    const delay = wakeDelay(at, Date.now());
    if (delay === null) return;
    const timer = setTimeout(() => latest.current(), delay);
    return () => clearTimeout(timer);
  }, [at, turn]);
}

/**
 * Whether the pane counts as shown: at once when it has a size, and only after
 * it has had none for `HIDE_AFTER_MS` when it has not.
 */
export function useShown(sized: boolean): boolean {
  const [held, setHeld] = useState(sized);
  useEffect(() => {
    if (sized) {
      setHeld(true);
      return;
    }
    // Nothing to let go of when it was not shown: a pane not laid out yet starts no timer.
    if (!held) return;
    const timer = setTimeout(() => setHeld(false), HIDE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [sized, held]);
  return sized || held;
}
