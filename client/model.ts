import type { PaseoAgent } from "./host-types.ts";
import { t } from "../shared/locales.ts";
import { fmt } from "./editors/form-logic.ts";

/**
 * The crew model, ported from agent-lobby@0.1.6 `client/model.ts` (MIT), plus
 * the bot-room mapping of v1.5.1 (02-design §3.9 拍板). Pure over agent
 * snapshots; the clock is always an argument.
 *
 * Mapping (bots-plus): a room is a bot, not a workspace. The bot's chat agents
 * — the agents labelled `bots-plus.bot=<botId>` (server/executor.ts BOT_LABEL)
 * — are its characters and take the desks; a sub-agent, stamped
 * `paseo.parent-agent-id` by its spawner, is a visitor standing in that bot's
 * lounge; every agent neither labelled nor spawned by a labelled one is not
 * drawn at all. The workspace-keyed half below (`buildForest` with a
 * workspaceId, `groupByWorkspace`) is kept verbatim from the lobby because
 * `office-model.ts` is keyed the same way; the bot-keyed half at the bottom
 * feeds it groups whose room key is the bot id.
 *
 * Every string this module returns is rendered through React Native `Text`
 * (or read by a screen reader), never through the pixel fonts, so Chinese is
 * fine here.
 */

export type CrewState = "needs-input" | "failed" | "working" | "ready" | "idle" | "closed";

export const STATE_ORDER: readonly CrewState[] = [
  "needs-input",
  "failed",
  "working",
  "ready",
  "idle",
  "closed",
];

export function crewStateLabel(state: CrewState): string {
  switch (state) {
    case "needs-input":
      return t("crew.state.needs-input");
    case "failed":
      return t("crew.state.failed");
    case "working":
      return t("crew.state.working");
    case "ready":
      return t("crew.state.ready");
    case "idle":
      return t("crew.state.idle");
    case "closed":
      return t("crew.state.closed");
  }
}

export const PARENT_LABEL = "paseo.parent-agent-id";
export const ROLE_LABEL = "ghostline/role";

/** The label key the server stamps on a bot's chats (server/executor.ts BOT_LABEL). */
export const BOT_LABEL = "bots-plus.bot";
/** The label key marking what a bot's chat is for; `routine` is the dedicated routine chat, `delegated` a chat another bot's ask_bot opened (server/askbot.ts). */
export const BOT_ROLE_LABEL = "bots-plus.role";
/** The label key carrying the asking bot's id on a delegated chat (server/askbot.ts ASKED_BY_LABEL). */
export const BOT_ASKED_BY_LABEL = "bots-plus.asked-by";

export function crewState(agent: PaseoAgent): CrewState {
  if (agent.pendingPermissions.length > 0 || agent.attentionReason === "permission") {
    return "needs-input";
  }
  if (agent.status === "error" || agent.attentionReason === "error") return "failed";
  if (agent.status === "running" || agent.status === "initializing") return "working";
  if (agent.status === "closed") return "closed";
  if (agent.requiresAttention && agent.attentionReason === "finished") return "ready";
  return "idle";
}

/** Paseo stamps the creator on the `paseo.parent-agent-id` label; the snapshot carries no other parent field. */
export function parentAgentId(agent: PaseoAgent): string | null {
  return agent.labels[PARENT_LABEL] || null;
}

export function roleOf(agent: PaseoAgent): string | null {
  const value = agent.labels[ROLE_LABEL];
  if (!value) return null;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** What a bot's chat is for, from its labels: `routine`=例行，`delegated`=ask_bot 委派 chat（02 §3.10
 * office role——必须识别，否则 delegated chat 会按"有 bot label 无 role label"落 primary、渲染成第二 overseer），
 * 其余带 bot label 的是主聊天。 */
export function botRoleOf(agent: PaseoAgent): "primary" | "routine" | "delegated" | null {
  const value = agent.labels[BOT_ROLE_LABEL];
  if (value === "routine") return "routine";
  if (value === "delegated" || agent.labels[BOT_ASKED_BY_LABEL]) return "delegated";
  if (value) return "primary";
  return botOf(agent) !== null ? "primary" : null;
}

/** The bot a chat agent belongs to, from its `bots-plus.bot` label; null for every other agent. */
export function botOf(agent: PaseoAgent): string | null {
  return agent.labels[BOT_LABEL] || null;
}

export function activityAt(agent: PaseoAgent): string {
  return agent.attentionTimestamp ?? agent.updatedAt;
}

export function formatAge(iso: string, now: number): string {
  const ms = now - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 45_000) return t("crew.age.justNow");
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return fmt(t("crew.age.minutes"), { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return fmt(t("crew.age.hours"), { count: hours });
  return fmt(t("crew.age.days"), { count: Math.round(hours / 24) });
}

/**
 * When `formatAge` next says something else for this timestamp; null for one
 * it cannot read. A view that shows ages sleeps until then.
 */
export function nextAgeChange(iso: string, now: number): number | null {
  const then = Date.parse(iso);
  const ms = now - then;
  if (!Number.isFinite(ms)) return null;
  if (ms < 45_000) return then + 45_000;
  const minutes = Math.round(ms / 60_000);
  // Each unit is the rounding of the one below it, so its boundaries sit half a step early, twice over.
  let at: number;
  if (minutes < 60) at = (minutes + 0.5) * 60_000;
  else {
    const hours = Math.round(minutes / 60);
    if (hours < 24) at = ((hours + 0.5) * 60 - 0.5) * 60_000;
    else at = (((Math.round(hours / 24) + 0.5) * 24 - 0.5) * 60 - 0.5) * 60_000;
  }
  return then + Math.ceil(at);
}

export function displayTitle(agent: PaseoAgent): string {
  const title = agent.title?.trim();
  if (title) return title;
  return `${agent.provider} · ${agent.id.slice(0, 7)}`;
}

export function displayModel(agent: PaseoAgent): string {
  return agent.model ? `${agent.provider}/${agent.model}` : agent.provider;
}

export function matches(agent: PaseoAgent, query: string, scopeName: string | null): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const haystack = [
    agent.title ?? "",
    agent.id,
    agent.provider,
    agent.model ?? "",
    agent.cwd,
    scopeName ?? "",
    ...Object.values(agent.labels),
  ]
    .join("\n")
    .toLowerCase();
  return haystack.includes(needle);
}

export interface CrewNode {
  agent: PaseoAgent;
  state: CrewState;
  depth: number;
  children: CrewNode[];
  descendants: number;
}

export function compareNodes(a: CrewNode, b: CrewNode): number {
  const rank = STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state);
  if (rank !== 0) return rank;
  const created = a.agent.createdAt.localeCompare(b.agent.createdAt);
  if (created !== 0) return created;
  return a.agent.id.localeCompare(b.agent.id);
}

/** Arrival order, without regard to state: the order visitors take their places in. */
export function bySeniority(a: PaseoAgent, b: PaseoAgent): number {
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

/**
 * Builds the crew forest for one workspace, or for every workspace when
 * `workspaceId` is null. Managed children keep their crew even when they run
 * in another workspace. Archived agents never appear.
 *
 * Verbatim from the lobby. The bot-keyed `buildBotForest` below shares this
 * shape but filters by the `bots-plus.bot` label instead.
 */
export function buildForest(agents: Iterable<PaseoAgent>, workspaceId: string | null): CrewNode[] {
  const live = new Map<string, PaseoAgent>();
  for (const agent of agents) {
    if (agent.archivedAt) continue;
    live.set(agent.id, agent);
  }
  const childrenOf = new Map<string, PaseoAgent[]>();
  for (const agent of live.values()) {
    const parent = parentAgentId(agent);
    if (!parent || !live.has(parent)) continue;
    const bucket = childrenOf.get(parent) ?? [];
    bucket.push(agent);
    childrenOf.set(parent, bucket);
  }
  const members = new Set<string>();
  const seed = [...live.values()].filter(
    (agent) => workspaceId === null || agent.workspaceId === workspaceId,
  );
  const queue = [...seed];
  while (queue.length > 0) {
    const agent = queue.pop() as PaseoAgent;
    if (members.has(agent.id)) continue;
    members.add(agent.id);
    for (const child of childrenOf.get(agent.id) ?? []) queue.push(child);
  }
  const reached = new Set<string>();
  const build = (agent: PaseoAgent, depth: number, seen: Set<string>): CrewNode => {
    const next = new Set(seen).add(agent.id);
    reached.add(agent.id);
    const children = (childrenOf.get(agent.id) ?? [])
      .filter((child) => members.has(child.id) && !next.has(child.id))
      .map((child) => build(child, depth + 1, next))
      .sort(compareNodes);
    const descendants = children.reduce((sum, child) => sum + 1 + child.descendants, 0);
    return { agent, state: crewState(agent), depth, children, descendants };
  };
  const roots: CrewNode[] = [];
  for (const id of members) {
    const agent = live.get(id) as PaseoAgent;
    const parent = parentAgentId(agent);
    if (parent && members.has(parent)) continue;
    roots.push(build(agent, 0, new Set()));
  }
  // A parent cycle leaves members that no root reaches; surface them rather than lose them.
  for (const id of members) {
    if (reached.has(id)) continue;
    roots.push(build(live.get(id) as PaseoAgent, 0, new Set()));
  }
  return roots.sort(compareNodes);
}

export function flatten(roots: CrewNode[], collapsed: ReadonlySet<string>): CrewNode[] {
  const out: CrewNode[] = [];
  const walk = (node: CrewNode) => {
    out.push(node);
    if (collapsed.has(node.agent.id)) return;
    for (const child of node.children) walk(child);
  };
  for (const root of roots) walk(root);
  return out;
}

export function countStates(nodes: CrewNode[]): Record<CrewState, number> {
  const counts: Record<CrewState, number> = {
    "needs-input": 0,
    failed: 0,
    working: 0,
    ready: 0,
    idle: 0,
    closed: 0,
  };
  const walk = (node: CrewNode) => {
    counts[node.state] += 1;
    for (const child of node.children) walk(child);
  };
  for (const node of nodes) walk(node);
  return counts;
}

export function filterForest(
  roots: CrewNode[],
  keep: (node: CrewNode) => boolean,
): CrewNode[] {
  const prune = (node: CrewNode): CrewNode | null => {
    const children = node.children.map(prune).filter((child): child is CrewNode => child !== null);
    if (!keep(node) && children.length === 0) return null;
    return {
      ...node,
      children,
      descendants: children.reduce((sum, child) => sum + 1 + child.descendants, 0),
    };
  };
  return roots.map(prune).filter((node): node is CrewNode => node !== null);
}

export interface CrewGroup {
  workspaceId: string;
  name: string;
  roots: CrewNode[];
  counts: Record<CrewState, number>;
}

/** Groups roots by the workspace each root lives in. Groups needing attention come first. */
export function groupByWorkspace(
  roots: CrewNode[],
  workspaces: ReadonlyMap<string, { projectDisplayName: string; name: string }>,
): CrewGroup[] {
  const buckets = new Map<string, CrewNode[]>();
  for (const root of roots) {
    const id = root.agent.workspaceId ?? "";
    const bucket = buckets.get(id) ?? [];
    bucket.push(root);
    buckets.set(id, bucket);
  }
  const groups: CrewGroup[] = [];
  for (const [workspaceId, nodes] of buckets) {
    const workspace = workspaces.get(workspaceId);
    groups.push({
      workspaceId,
      name: workspace
        ? `${workspace.projectDisplayName} · ${workspace.name}`
        : workspaceId
          ? workspaceId.slice(0, 8)
          : t("crew.noWorkspace"),
      roots: nodes,
      counts: countStates(nodes),
    });
  }
  const urgency = (group: CrewGroup) =>
    group.counts["needs-input"] > 0 ? 0 : group.counts.failed > 0 ? 1 : 2;
  const latest = (group: CrewGroup) =>
    Math.max(...group.roots.map((node) => Date.parse(activityAt(node.agent))));
  return groups.sort((a, b) => urgency(a) - urgency(b) || latest(b) - latest(a));
}

export function summary(counts: Record<CrewState, number>): string {
  const total = STATE_ORDER.reduce((sum, state) => sum + counts[state], 0);
  const parts = [fmt(t("crew.summary.total"), { count: total })];
  if (counts["needs-input"] > 0) parts.push(fmt(t("crew.summary.needsInput"), { count: counts["needs-input"] }));
  else if (counts.working > 0) parts.push(fmt(t("crew.summary.working"), { count: counts.working }));
  return parts.join(" · ");
}

// ─────────────────────────────────────────────────────────────────────────────
// bot=room mapping（v1.5.1 拍板）
// ─────────────────────────────────────────────────────────────────────────────

/** The bot facts a room needs; a `bots.list` row satisfies it. */
export interface BotSummary {
  id: string;
  name: string;
  title: string;
  archived: boolean;
  /** F24：所属未归档 team id（bots.list 投影；无 team=null）。SDK z.input 侧可缺省，消费处归一化。 */
  team: string | null;
}

export interface BotGroup extends CrewGroup {
  /** The room key everywhere below the model: a bot id, or `team:<id>` for a team room (F24). */
  botId: string;
}

/**
 * Builds the crew forest of one bot, or of every bot when `botId` is null.
 *
 * The bot's chat agents — those labelled `bots-plus.bot=<botId>` — are the
 * roots, one desk apiece later; a sub-agent (a `paseo.parent-agent-id` chain
 * into one of them, itself unlabelled) hangs under its spawner as a child,
 * and the office stands it in the lounge as a visitor instead of seating it.
 * Agents of other bots, and agents that belong to no bot, never appear.
 * Archived agents never appear.
 */
export function buildBotForest(agents: Iterable<PaseoAgent>, botId: string | null): CrewNode[] {
  const live = new Map<string, PaseoAgent>();
  // Everything not archived: sub-agents are unlabelled, so the parent chain is
  // walked over the whole pool, not just over the labelled chats.
  const pool = new Map<string, PaseoAgent>();
  for (const agent of agents) {
    if (agent.archivedAt) continue;
    pool.set(agent.id, agent);
    const bot = botOf(agent);
    if (bot === null) continue;
    if (botId !== null && bot !== botId) continue;
    live.set(agent.id, agent);
  }
  // A sub-agent joins whichever bot its spawner works for, however deep the chain.
  const memberIds = new Set(live.keys());
  let grew = true;
  while (grew) {
    grew = false;
    for (const agent of pool.values()) {
      if (memberIds.has(agent.id)) continue;
      const parent = parentAgentId(agent);
      if (!parent || !memberIds.has(parent)) continue;
      memberIds.add(agent.id);
      grew = true;
    }
  }
  const childrenOf = new Map<string, PaseoAgent[]>();
  for (const id of memberIds) {
    const agent = pool.get(id) as PaseoAgent;
    // A labelled agent is never anybody's child: it chairs its own room.
    if (botOf(agent) !== null) continue;
    const parent = parentAgentId(agent);
    if (!parent || !memberIds.has(parent)) continue;
    const bucket = childrenOf.get(parent) ?? [];
    bucket.push(agent);
    childrenOf.set(parent, bucket);
  }
  const members = new Set(memberIds);
  const reached = new Set<string>();
  const build = (agent: PaseoAgent, depth: number, seen: Set<string>): CrewNode => {
    const next = new Set(seen).add(agent.id);
    reached.add(agent.id);
    const children = (childrenOf.get(agent.id) ?? [])
      .filter((child) => members.has(child.id) && !next.has(child.id))
      .map((child) => build(child, depth + 1, next))
      .sort(compareNodes);
    const descendants = children.reduce((sum, child) => sum + 1 + child.descendants, 0);
    return { agent, state: crewState(agent), depth, children, descendants };
  };
  // The labelled chats are the roots.
  const roots: CrewNode[] = [];
  for (const id of members) {
    const agent = live.get(id);
    if (!agent) continue;
    roots.push(build(agent, 0, new Set()));
  }
  for (const id of members) {
    if (reached.has(id)) continue;
    // A sub-agent left hanging by a cycle in the parent labels still shows, at the top.
    roots.push(build(pool.get(id) as PaseoAgent, 0, new Set()));
  }
  return roots.sort(compareNodes);
}

/**
 * F24 team 房间的输入：teams.list 行的房间推导所需字段——纯数据结构，
 * office model 不 import server 层。
 */
export interface TeamRef {
  id: string;
  name: string;
  memberIds: readonly string[];
}

/** Teams whose room a bot joins (02 §3.6 拍板)：bot.team 命中名单才生效。 */
const teamRoomPrefix = "team:";

/**
 * Groups roots by the bot each chat agent belongs to — or, when that bot
 * carries a `team` that is on the list, by that team: every bot of one team
 * shares a single `team:<id>` room named after it. Groups needing attention
 * come first. `boost` 是例行熔断中的 bot 集合（office-model 的 circuitOpenBots，
 * 02 §3.9.2 方案 A）：熔断并入最高档，team 房间里任一成员熔断即整房置顶。
 */
export function groupByBot(
  roots: CrewNode[],
  bots: ReadonlyMap<string, BotSummary> | null,
  teams: ReadonlyArray<TeamRef> | null = null,
  boost: ReadonlySet<string> | null = null,
): BotGroup[] {
  const teamById = teams ? new Map(teams.map((team) => [team.id, team])) : null;
  const buckets = new Map<string, CrewNode[]>();
  for (const root of roots) {
    const botId = botOf(root.agent) ?? "";
    const bot = bots?.get(botId);
    // T4：归档 bot 不进 team 房间（team 键会绕过 office-panel 的按 group.botId 归档过滤）→ 回 bot 房间由既有过滤收掉。
    const team = bot && !bot.archived ? bot.team && teamById?.get(bot.team) : undefined;
    const key = team ? `${teamRoomPrefix}${team.id}` : botId;
    const bucket = buckets.get(key) ?? [];
    bucket.push(root);
    buckets.set(key, bucket);
  }
  const groups: BotGroup[] = [];
  for (const [botId, nodes] of buckets) {
    const team = botId.startsWith(teamRoomPrefix) ? teamById?.get(botId.slice(teamRoomPrefix.length)) : undefined;
    const bot = team ? undefined : bots?.get(botId);
    groups.push({
      botId,
      workspaceId: botId,
      name: team
        ? fmt(t("office.team.room"), { name: team.name })
        : bot
          ? bot.title || bot.name || botId
          : botId.slice(0, 8),
      roots: nodes,
      counts: countStates(nodes),
    });
  }
  const urgency = (group: BotGroup) =>
    group.counts["needs-input"] > 0 || (boost !== null && group.roots.some((root) => boost.has(botOf(root.agent) ?? "")))
      ? 0
      : group.counts.failed > 0
        ? 1
        : 2;
  const latest = (group: BotGroup) =>
    Math.max(...group.roots.map((node) => Date.parse(activityAt(node.agent))));
  return groups.sort((a, b) => urgency(a) - urgency(b) || latest(b) - latest(a));
}

/**
 * The office seats only the bot's chat agents: its sub-agents stand in the
 * lounge as visitors. This strips every root's crew, leaving one node per
 * chat agent for `layoutOffice` to seat.
 */
export function seatedBotRoots(roots: readonly CrewNode[]): CrewNode[] {
  return roots.map((node) => ({ ...node, children: [], descendants: 0 }));
}

/**
 * Every sub-agent of a bot's chats, arrival order first: the visitors that
 * stand in that bot's lounge walkway. Anyone labelled for a bot is a chat
 * agent of its own room, never a visitor.
 */
export function botVisitors(roots: readonly CrewNode[]): CrewNode[] {
  const out: CrewNode[] = [];
  const walk = (node: CrewNode) => {
    for (const child of node.children) {
      out.push(child);
      walk(child);
    }
  };
  for (const root of roots) walk(root);
  return out.sort((a, b) => bySeniority(a.agent, b.agent));
}

/** A tile position: structural, so the office geometry stays in office-model. */
export interface SpotPoint {
  x: number;
  y: number;
}

/**
 * Walkway places for a bot's visitors, the rule the lobby's layout gives its
 * own guests: from the right wall inwards, every other tile, the corridor's
 * foot kept clear. No more places than there are: visitors beyond the slots
 * are left out, never folded back onto an occupied place.
 */
export function visitorSpots(
  walkway: { x: number; y: number; width: number },
  count: number,
): SpotPoint[] {
  const slots = Math.max(1, Math.floor((walkway.width - 1) / 2));
  return Array.from({ length: Math.min(Math.max(0, count), slots) }, (_, slot) => ({
    x: walkway.x + walkway.width - 1 - slot * 2,
    y: walkway.y,
  }));
}
