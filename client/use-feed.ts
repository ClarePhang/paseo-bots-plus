import type { PaseoAgent, PaseoAgentUpdate, PaseoApi } from "@getpaseo/client";
import { useEffect, useMemo, useRef, useState } from "react";
import { hubFor, type FeedHub, type TimelineSource } from "./feed-hub.ts";
import { FEED_CAP, FEED_RETRY_MS, isWanted, planFeed, type FeedCandidate } from "./feed-plan.ts";
import { displayTitle } from "./model.ts";
import { t } from "../shared/locales.ts";

/**
 * Live attention for the agents a view is showing. The mechanism is
 * agent-lobby@0.1.6 `client/use-feed.ts` (MIT) re-source: the lobby held one
 * per-agent timeline subscription per slot, which the daemon refuses to a
 * plugin (websocket identity gating; 02-design §3.9). Here every slot draws
 * from one `agents.list({ subscribe: {} })` subscription per connection —
 * the client's direct subscription, opened by this module and shared by every
 * mounted view through the hub — and an agent's past is read once, when its
 * slot opens, from the daemon's timeline RPC: the tail it can still reach,
 * `BACKFILL_LIMIT` entries deep.
 */

/** Stream chunks arrive many times a second; the view hears about them this often. */
const FLUSH_MS = 150;
/** What a new slot reads of the past: the tail of the agent's own timeline. */
export const BACKFILL_LIMIT = 20;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** What one slot's subscription delivers; the hub keys on `event.type`. */
export type BotFeedUpdate = {
  agentId: string;
  event: { type: "upsert" | "gone" | "restored" | "error"; message?: string };
  /** The agent's whole snapshot on an upsert; wire data, so optional. */
  agent?: PaseoAgent;
};

export type BotBubbleTone = "ask";

/**
 * What the office may say over an agent's head: approval metadata only — a
 * count and the kinds pending. Never body text; the full line goes to the
 * accessibility label, the plate itself is React Native `Text`, never the
 * pixel font.
 */
export interface BotBubble {
  agentId: string;
  /** Changes when the pending set changes, so the plate re-keys. */
  key: string;
  /** How many approvals are pending. */
  count: number;
  text: string;
  label: string;
  tone: BotBubbleTone;
}

/** kind 读面：call-time t()（同 approvals-screen kindLabel——不绑定模块求值序；未知 kind 原样回显，fail-open 数据面）。 */
function kindLabel(kind: string): string {
  const key = `office.bubble.kind.${kind}`;
  const value = t(key);
  return value === key ? kind : value;
}

/** The bubble an agent's snapshot carries: its pending approvals, metadata only. */
export function bubbleOf(agent: PaseoAgent): BotBubble | null {
  const pending = agent.pendingPermissions;
  if (pending.length === 0) return null;
  const kinds = new Map<string, number>();
  for (const request of pending) kinds.set(request.kind, (kinds.get(request.kind) ?? 0) + 1);
  const kindText = [...kinds].map(([kind, count]) => `${kindLabel(kind)} ×${count}`).join(t("office.bubble.kindJoin"));
  const text = pending.length === 1 ? t("office.bubble.pendingOne") : t("office.bubble.pending").replace("{count}", String(pending.length));
  return {
    agentId: agent.id,
    key: pending.map((request) => request.id).sort().join(","),
    count: pending.length,
    text,
    label: `${displayTitle(agent)} ${text}${kindText ? `${t("office.bubble.kindPrefix")}${kindText}` : ""}`,
    tone: "ask",
  };
}

/**
 * The slice of a timeline entry this module reads. Everything is optional: it
 * is wire data.
 */
export interface TailEntryLike {
  item?: { type?: unknown };
  timestamp?: unknown;
}

/**
 * Whether an agent's tail ends in output nobody has answered: the desk keeps
 * an envelope while that is so. Nothing of what the output says is kept.
 */
export function tailSummary(entries: readonly TailEntryLike[]): { unreadOutput: boolean } {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const type = entries[index]?.item?.type;
    if (type === "user_message") return { unreadOutput: false };
    if (type === "assistant_message") return { unreadOutput: true };
  }
  return { unreadOutput: false };
}

export type FeedEvent =
  | { kind: "agent"; agentId: string; agent: PaseoAgent; at: number }
  | { kind: "tail"; agentId: string; unreadOutput: boolean; at: number }
  | { kind: "gone"; agentId: string; at: number }
  /** The connection came back; what the agent did in between is unknown until the backfill read. */
  | { kind: "reset"; agentId: string; at: number };

interface FeedEntry {
  agent: PaseoAgent;
  at: number;
}

export interface FeedState {
  /** agentId → the latest snapshot the feed saw. */
  agents: ReadonlyMap<string, FeedEntry>;
  /** agentId → what its tail said when it was read. */
  tails: ReadonlyMap<string, { unreadOutput: boolean; at: number }>;
}

export const EMPTY_FEED: FeedState = { agents: new Map(), tails: new Map() };

export function reduceFeed(state: FeedState, events: readonly FeedEvent[]): FeedState {
  if (events.length === 0) return state;
  const agents = new Map(state.agents);
  const tails = new Map(state.tails);
  for (const event of events) {
    switch (event.kind) {
      case "agent": {
        const known = agents.get(event.agentId);
        if (known && known.at > event.at) break;
        agents.set(event.agentId, { agent: event.agent, at: event.at });
        break;
      }
      case "tail": {
        const known = tails.get(event.agentId);
        if (known && known.at > event.at) break;
        tails.set(event.agentId, { unreadOutput: event.unreadOutput, at: event.at });
        break;
      }
      case "gone":
      case "reset":
        agents.delete(event.agentId);
        tails.delete(event.agentId);
        break;
    }
  }
  return { agents, tails };
}

/** Drops everyone the view no longer shows and nobody holds a slot for. */
export function retainAgents(state: FeedState, keep: ReadonlySet<string>): FeedState {
  let same = true;
  for (const id of state.agents.keys()) if (!keep.has(id)) same = false;
  for (const id of state.tails.keys()) if (!keep.has(id)) same = false;
  if (same) return state;
  const agents = new Map<string, FeedEntry>();
  for (const [id, entry] of state.agents) if (keep.has(id)) agents.set(id, entry);
  const tails = new Map<string, { unreadOutput: boolean; at: number }>();
  for (const [id, tail] of state.tails) if (keep.has(id)) tails.set(id, tail);
  return { agents, tails };
}

export interface Feed {
  /** agentId → the approval bubble over its head right now. Live slots only: an agent without one is never given a stale plate. */
  bubbles: ReadonlyMap<string, BotBubble>;
  /** The agents this view has a live slot for; everyone else is directory state only. */
  live: ReadonlySet<string>;
  /** Agents whose tail ends in unread output: their desk keeps an envelope. Live slots only, for the same reason. */
  unread: ReadonlySet<string>;
  /** Why the feed last went without live slots, or null while it has them. */
  error: string | null;
}

export interface FeedOptions {
  /** False releases every slot, e.g. while the list view is showing. Defaults to true. */
  enabled?: boolean;
  cap?: number;
}

interface FeedPage {
  entries: readonly TailEntryLike[];
}

/**
 * The feed's source for one daemon connection: one `agents.list({ subscribe: {} })`
 * subscription opened while any slot exists, its `agent_update` stream fanned out
 * to the per-agent handlers. A snapshot from another subscription id means the
 * connection was re-established and updates went missing in between.
 */
function listSource(paseo: PaseoApi): TimelineSource<BotFeedUpdate> {
  const handlers = new Map<string, Set<(update: BotFeedUpdate) => void>>();
  let stopList: (() => void) | null = null;
  let releaseList: (() => Promise<void>) | null = null;
  // Nobody reads this before the first subscribe replaces it; a pending promise keeps node quiet.
  let ready: Promise<unknown> = new Promise(() => {});
  let opening = false;

  const tell = (agentId: string, update: BotFeedUpdate) => {
    for (const handler of handlers.get(agentId) ?? []) handler(update);
  };
  const tellAll = (update: BotFeedUpdate) => {
    for (const agentId of [...handlers.keys()]) tell(agentId, update);
  };

  const onMessage = (raw: unknown) => {
    const update = raw as PaseoAgentUpdate | null;
    if (!update || update.kind === "remove") {
      if (update?.kind === "remove") tell(update.agentId, { agentId: update.agentId, event: { type: "gone" } });
      return;
    }
    // No bot-label filter here: the handlers are the filter. `tell` reaches only
    // the agents some view holds a slot for, and a sub-agent (a visitor) is one
    // of those without carrying the bot label.
    if (update.agent.archivedAt) return;
    tell(update.agent.id, { agentId: update.agent.id, event: { type: "upsert" }, agent: update.agent });
  };

  const close = () => {
    const stop = stopList;
    const release = releaseList;
    stopList = null;
    releaseList = null;
    stop?.();
    void release?.().catch(() => {});
    ready = new Promise(() => {});
  };

  return {
    subscribe(agentId, handler) {
      let mine = handlers.get(agentId);
      if (!mine) {
        mine = new Set();
        handlers.set(agentId, mine);
      }
      mine.add(handler);
      if (!stopList && !opening) {
        opening = true;
        ready = paseo.agents
          .list({
            // Background is asked for along with the rest: the subscription
            // follows the filter, and a visitor slot is dead without the
            // sub-agent updates it is meant to hear.
            filter: { includeArchived: false, includeBackground: true },
            page: { limit: 1 },
            subscribe: {},
          })
          .then((result) => {
            opening = false;
            const subscription = result.subscription;
            if (!subscription) throw new Error("the daemon opened no subscription");
            if (handlers.size === 0) {
              // Everyone let go while it was opening; give it straight back.
              void subscription.release().catch(() => {});
              return result;
            }
            releaseList = () => subscription.release();
            const first = result.subscriptionId;
            stopList = subscription.subscribe({
              // The snapshot this call returned comes round once more here. Any other is the
              // subscription set up again after the connection came back: what was sent in
              // between was not kept, and every slot reads its tail again.
              snapshot(snapshot: { subscriptionId?: string | null }) {
                if (snapshot.subscriptionId !== first) tellAll({ agentId: "", event: { type: "restored" } });
              },
              update: (raw) => onMessage(raw),
              error(cause) {
                close();
                // Every slot's subscription died with it; each holder asks again after its cooldown.
                const text = message(cause);
                for (const agentId of [...handlers.keys()]) {
                  tell(agentId, { agentId, event: { type: "error", message: text } });
                }
                handlers.clear();
              },
            });
            return result;
          })
          .catch((cause: unknown) => {
            opening = false;
            stopList = null;
            releaseList = null;
            // Every slot's ask failed; each holder asks again after its cooldown.
            const text = message(cause);
            for (const agentId of [...handlers.keys()]) {
              tell(agentId, { agentId, event: { type: "error", message: text } });
            }
            handlers.clear();
            throw cause;
          });
      }
      let stopped = false;
      return {
        ready,
        stop() {
          if (stopped) return;
          stopped = true;
          const mine2 = handlers.get(agentId);
          mine2?.delete(handler);
          if (mine2 && mine2.size === 0) handlers.delete(agentId);
          if (handlers.size === 0 && stopList) close();
        },
      };
    },
  };
}

/** Every mounted office view on this connection draws on the same budget. */
export function timelineHub(paseo: PaseoApi): FeedHub<BotFeedUpdate> {
  return hubFor<BotFeedUpdate>(paseo, () => listSource(paseo));
}

/**
 * Live approval bubbles and unread-output marks for the agents a view is
 * showing. Pass the agents of the rooms in view; `planFeed` picks which of
 * them this view wants, and the hub grants them out of one budget shared by
 * every mounted view.
 */
export function useFeed(paseo: PaseoApi, candidates: readonly FeedCandidate[], options?: FeedOptions): Feed {
  const enabled = options?.enabled ?? true;
  const cap = options?.cap ?? FEED_CAP;
  const [feed, setFeed] = useState<FeedState>(EMPTY_FEED);
  const [live, setLive] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);

  const candidatesRef = useRef(candidates);
  candidatesRef.current = candidates;
  const settings = useRef({ enabled, cap });
  settings.current = { enabled, cap };
  const sync = useRef<() => void>(() => {});

  useEffect(() => {
    let alive = true;
    const hub = timelineHub(paseo);
    const view = {};
    const subscriptions = new Map<string, { since: number; stop: () => void }>();
    const lastWanted = new Map<string, number>();
    const failed = new Map<string, number>();
    let pending: FeedEvent[] = [];
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    let recheckTimer: ReturnType<typeof setTimeout> | null = null;

    const flush = () => {
      flushTimer = null;
      const events = pending;
      pending = [];
      setFeed((current) => reduceFeed(current, events));
    };
    const enqueue = (events: FeedEvent[]) => {
      if (!alive || events.length === 0) return;
      pending.push(...events);
      flushTimer ??= setTimeout(flush, FLUSH_MS);
    };

    const backfill = (agentId: string) => {
      void paseo.agents
        .ref(agentId)
        .timeline.refetch({ direction: "tail", limit: BACKFILL_LIMIT, projection: "projected" })
        .then((page: FeedPage) => {
          if (subscriptions.has(agentId)) {
            enqueue([{ kind: "tail", agentId, ...tailSummary(page.entries), at: Date.now() }]);
          }
        })
        .catch(() => {});
    };

    const open = (agentId: string, rank: number) => {
      const entry = { since: Date.now(), stop: () => {} };
      const claim = {
        view,
        rank,
        // Another view was owed the slot. Ask again later; by then this view is at its share or the other has left.
        onRevoked() {
          if (subscriptions.get(agentId) !== entry) return;
          subscriptions.delete(agentId);
          failed.set(agentId, Date.now());
          sync.current();
        },
      };
      const lease = hub.acquire(
        agentId,
        (update: BotFeedUpdate) => {
          if (subscriptions.get(agentId) !== entry) return;
          switch (update.event.type) {
            case "error":
              // The source has already released the subscription.
              subscriptions.delete(agentId);
              failed.set(agentId, Date.now());
              setError(update.event.message ?? t("office.feed.disconnect"));
              sync.current();
              return;
            case "restored":
              enqueue([{ kind: "reset", agentId, at: Date.now() }]);
              backfill(agentId);
              return;
            case "gone":
              enqueue([{ kind: "gone", agentId, at: Date.now() }]);
              return;
            default:
              if (update.agent) enqueue([{ kind: "agent", agentId, agent: update.agent, at: Date.now() }]);
          }
        },
        claim,
      );
      if (!lease) {
        // The plugin-wide budget is spent, or the source refused: ask again after the retry delay.
        failed.set(agentId, Date.now());
        return;
      }
      entry.stop = lease.release;
      subscriptions.set(agentId, entry);
      // Live delivery only starts once the source confirms; what came before is history.
      lease.ready
        .then(() => backfill(agentId))
        .catch((cause: unknown) => {
          // The subscription never came up; the slot's handler was told as well.
          setError(message(cause));
        });
    };

    sync.current = () => {
      if (!alive) return;
      if (recheckTimer) {
        clearTimeout(recheckTimer);
        recheckTimer = null;
      }
      const at = Date.now();
      const visible = settings.current.enabled ? candidatesRef.current : [];
      for (const candidate of visible) {
        if (subscriptions.has(candidate.id) && isWanted(candidate.state)) lastWanted.set(candidate.id, at);
      }
      const plan = planFeed({
        candidates: visible,
        current: new Map([...subscriptions].map(([id, entry]) => [id, entry.since])),
        lastWanted,
        failed,
        now: at,
        // Disabled means released now, not after the linger.
        cap: settings.current.enabled ? settings.current.cap : 0,
      });
      for (const id of plan.unsubscribe) {
        subscriptions.get(id)?.stop();
        subscriptions.delete(id);
        lastWanted.delete(id);
      }
      for (const id of plan.subscribe) open(id, plan.selected.indexOf(id));
      // A refused agent is not in this plan's recheck; come back for it after the retry delay.
      const refused = plan.subscribe.some((id) => !subscriptions.has(id));
      const recheckAt = Math.min(plan.recheckAt ?? Infinity, refused ? at + FEED_RETRY_MS : Infinity);
      if (Number.isFinite(recheckAt)) {
        recheckTimer = setTimeout(() => sync.current(), Math.max(50, recheckAt - at));
      }
      const keep = new Set([...visible.map((candidate) => candidate.id), ...subscriptions.keys()]);
      setFeed((current) => retainAgents(current, keep));
      setLive((current) =>
        current.size === subscriptions.size && [...subscriptions.keys()].every((id) => current.has(id))
          ? current
          : new Set(subscriptions.keys()),
      );
      // Slots are held: whatever broke the feed before is over.
      if (subscriptions.size > 0) setError(null);
    };
    sync.current();

    return () => {
      alive = false;
      sync.current = () => {};
      if (flushTimer) clearTimeout(flushTimer);
      if (recheckTimer) clearTimeout(recheckTimer);
      for (const entry of subscriptions.values()) entry.stop();
      subscriptions.clear();
    };
  }, [paseo]);

  // States and membership decide the plan; activity timestamps alone do not re-run it.
  const signature = candidates.map((candidate) => `${candidate.id}:${candidate.state}`).join("|");
  useEffect(() => {
    sync.current();
  }, [signature, enabled, cap]);

  return useMemo(() => {
    const bubbles = new Map<string, BotBubble>();
    for (const [agentId, entry] of feed.agents) {
      // Live slots only: `retainAgents` keeps the last snapshot of an agent
      // whose slot was released or demoted, and its plate must not outlive
      // the subscription that kept it fresh.
      if (!live.has(agentId)) continue;
      const bubble = bubbleOf(entry.agent);
      if (bubble) bubbles.set(agentId, bubble);
    }
    const unread = new Set<string>();
    for (const [agentId, tail] of feed.tails) if (tail.unreadOutput && live.has(agentId)) unread.add(agentId);
    return { bubbles, live, unread, error };
  }, [feed, live, error]);
}
