import type { PluginTheme } from "@getpaseo/plugin";
import type { RpcOutput } from "@getpaseo/plugin";
import { usePaseo, type PluginClientContext, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Modal } from "@getpaseo/plugin/client/ui";
import { FlatList, PixelRatio, Pressable, ScrollView, Text, View, type LayoutChangeEvent } from "react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { botsListRpc, flagsListRpc, routinesRetryRpc, routinesStatusRpc, runsTailRpc, teamsListRpc } from "../shared/contracts.ts";
import { Button, SearchField, SheetActions } from "./controls/index.ts";
import { t } from "../shared/locales.ts";
import { OwnerGate, isOwnerGateError } from "./owner-gate.tsx";
import { useRpcPoll } from "./use-rpc-poll.ts";
import { fmt } from "./editors/form-logic.ts";
import { errorText, withAlpha } from "./controls/native.ts";
import { useCrew, useShown, useWake, type Crew } from "./crew-state.ts";
import {
  crewStateLabel,
  STATE_ORDER,
  activityAt,
  botOf,
  botVisitors,
  buildBotForest,
  countStates,
  crewState,
  displayModel,
  displayTitle,
  formatAge,
  groupByBot,
  nextAgeChange,
  seatedBotRoots,
  summary,
  visitorSpots,
  matches,
  type BotGroup,
  type BotSummary,
  type CrewNode,
  type CrewState,
} from "./model.ts";
import { MotionPaused, useReducedMotion } from "./motion.tsx";
import {
  boardEntries,
  botRoutineStatus,
  circuitOpenBots,
  isDormant,
  layoutOffice,
  nextPresenceChange,
  parseRoutineRunRecord,
  presences as presencesOf,
  retryFailureReasonKey,
  runStopReasonKey,
  shareOffice,
  sharePresences,
  shouldContinueRunWatch,
  type BoardEntry,
  type Office,
  type Presence,
  type RoutinePropState,
  type RoutineRunRecord,
  type RoutineRunState,
  type Visitor,
} from "./office-model.ts";
import { localizeServerError } from "./srv-error-i18n.ts";
import { candidatesOf, isWanted, type FeedCandidate } from "./feed-plan.ts";
import { useFeed } from "./use-feed.ts";
import { OfficeScene, highlighted as computeHighlighted, indexNodes, officeScale, routinePropColor, stateColor, zoomStep, type SceneScale } from "./office-view.tsx";
import { nextWake, paneShown } from "./wake.ts";
import { recall, remember } from "./web.ts";

/**
 * Bots+ 办公室面板：标题、摘要、办公室/列表两态、缩放记忆（降级：读不到记忆就自动）
 * 与宿主不显示时的停帧。面板壳而已——场景在 office-view.tsx，模型在 model.ts。
 *
 * ┌─────────────────────────────────────────────────────────────────────────┐
 * │ index.client.tsx 注册片段（U4 集成线使用；本文件不做注册）                  │
 * └─────────────────────────────────────────────────────────────────────────┘
 *
 * 办公室是多 bot 的团队视图，按 02-design §3.9 归 F24（团队/Chief-of-Staff，
 * smart 环默认 OFF，requires F33）。host 级门控：F24 未开启时不注册。
 *
 *   import type { PluginClientContext } from "@getpaseo/plugin/client";
 *   import { flagsListRpc } from "../shared/contracts.ts";
 *   import { OfficePanel } from "./client/office-panel.tsx";
 *
 *   function registerOffice(client: PluginClientContext): () => void {
 *     const removers: Array<() => void> = [];
 *     let cancelled = false;
 *     // host 作用域的生效 flags（botId=null）。F24 未满足依赖时 doctor 会标红，
 *     // 这里只看生效值：requires 未满足 ⇒ effective=false ⇒ 不注册。
 *     void client.rpc(flagsListRpc, { botId: null }).then((result) => {
 *       if (cancelled) return;
 *       const f24 = result.flags.find((flag) => flag.id === "F24")?.effective ?? false;
 *       if (!f24) return;
 *       removers.push(
 *         client.addWorkspacePanel({
 *           id: "bots-plus-office",
 *           title: "Bots+ 办公室",
 *           icon: "Bot",
 *           // explorer 侧栏旁的工作室面板；要全宽 surface 另议（v1 不做）。
 *           locations: ["explorer"],
 *           Component: (props) => <OfficePanel {...props} client={client} />,
 *         }),
 *       );
 *     }).catch(() => {
 *       // flags RPC 失败 = 服务端没起来：不注册，等下一次插件 reload。
 *     });
 *     return () => {
 *       cancelled = true;
 *       for (const remove of removers) remove();
 *     };
 *   }
 *
 * 头部按钮（可选，建议同一 F24 门控内注册；addHeaderButton 按 workspace 逐个注册，
 * workspaceId 从工作区上下文来，contribute() 阶段没有——挂在面板组件挂载后注册最稳）：
 *
 *   // 在 OfficePanel 内（或一个专用小组件里）：
 *   useEffect(() => {
 *     const button = client.addHeaderButton({
 *       id: "bots-plus-office",
 *       workspaceId,                              // PluginWorkspacePanelProps.workspaceId
 *       button: {
 *         title: "Bots+ 办公室",
 *         icon: "Bot",
 *         behavior: { kind: "action", onPress: () => client.openPanel("bots-plus-office", { workspaceId }) },
 *       },
 *     });
 *     return () => button.remove();
 *   }, [client, workspaceId]);
 *
 * F24 变档的实时性：组件内 host flags 30s 轮询门控（index.client.tsx 同步期无条件注册）；
 * F24 关闭时不订阅 agent/不轮询业务 RPC，空态提供「前往 Flags 设置」入口与 requiresUnmet 提示。
 */

type Mode = "office" | "list";

const NOBODY: ReadonlySet<string> = new Set();
const botsPollMs = 5_000;
/** Storage 里读回来的缩放：一个正的像素数才算数，读不到就交给自动。 */
const ZOOM_MAX = 100_000;

/** What `client` the panel needs: the RPC face only. */
export interface OfficePanelProps extends PluginWorkspacePanelProps {
  client: PluginClientContext;
}

export function OfficePanel({ theme, host, layout, navigation, client }: OfficePanelProps) {
  const { colors } = theme;
  const paseo = usePaseo();
  const [size, setSize] = useState({ view: 0, height: 0, scene: 0 });
  // The host keeps a pane mounted behind another tab; then nothing here runs.
  const shown = useShown(paneShown(size.view, size.height));
  // F24 门控（register-then-verify）：off=未启用空态；开启后 ≤30s 自动出现（无需 reload）。
  const flags = useRpcPoll(client, flagsListRpc, { botId: null }, 30_000);
  const f24On = flags.data?.flags.find((f) => f.id === "F24")?.effective ?? false;
  // flag-first（advisor-2 R 批 P1）：F24 on→off 后订阅/轮询/唤醒必须停——active 贯穿全部数据面。
  const active = shown && f24On;
  const crew = useCrew(paseo, active);
  // The bots list costs an RPC: it is polled only while the pane is active.
  const bots = useRpcPoll(client, botsListRpc, {}, active ? botsPollMs : null);
  // F24 team 房间分组所需：teams.list（无 teams 时不分组，房间=bot 现状）。
  const teams = useRpcPoll(client, teamsListRpc, {}, active ? botsPollMs : null);
  // P3b 例行数据源：全量轮询（方案 C 公告板 + 方案 A 道具状态共此一份）。
  const routineStatus = useRpcPoll(client, routinesStatusRpc, { botId: null }, active ? botsPollMs : null);
  const reducedMotion = useReducedMotion();

  // 右侧栏窄面板也能看办公室（不再强制列表）；模式与缩放都记忆在本地。
  const [mode, setModeState] = useState<Mode>(() => (recall("office.mode.panel") === "list" ? "list" : "office"));
  const setMode = useCallback((next: Mode) => {
    setModeState(next);
    remember("office.mode.panel", next);
  }, []);
  const [stateFilter, setStateFilter] = useState<CrewState | "all">("all");
  const [query, setQuery] = useState("");
  const zoomKey = "office.zoom.panel";
  const [zoom, setZoomState] = useState<number | null>(() => {
    const text = recall(zoomKey);
    const value = text === null ? Number.NaN : Number(text);
    return Number.isFinite(value) && value > 0 && value < ZOOM_MAX ? value : null;
  });
  const setZoom = useCallback(
    (next: number | null) => {
      setZoomState(next);
      remember(zoomKey, next === null ? null : String(next));
    },
    [zoomKey],
  );

  // Time moves here only when something drawn depends on it: see `wakeAt`.
  const [turn, setTurn] = useState(0);
  const now = useMemo(() => Date.now(), [turn, crew.agents, shown]);

  const botsMap = useMemo<ReadonlyMap<string, BotSummary>>(() => {
    const out = new Map<string, BotSummary>();
    // SDK z.input 侧 team 带 default 可缺省：归一化为 null，供 team 房间分组判断。
    for (const bot of bots.data?.bots ?? []) out.set(bot.id, { ...bot, team: bot.team ?? null });
    return out;
  }, [bots.data]);

  const roots = useMemo(() => buildBotForest(crew.agents.values(), null), [crew.agents]);
  const nodes = useMemo(() => indexNodes(roots), [roots]);
  const counts = useMemo(() => countStates(roots), [roots]);
  // F24：仅未归档 team 参与房间分组；名单为空时 bot.team 永不命中 → 房间=bot 现状。
  const liveTeams = useMemo(
    () => (teams.data?.teams ?? []).filter((team) => !team.archivedAt),
    [teams.data],
  );

  // P3b 方案 A/C：坏行整行丢弃后的投影；熔断集合并入 groupByBot 的最高档（置顶）。
  const routines = useMemo(
    () => (routineStatus.data?.routines ?? []).map(parseRoutineRunRecord).filter((row): row is RoutineRunRecord => row !== null),
    [routineStatus.data],
  );
  const circuit = useMemo(() => circuitOpenBots(routines), [routines]);
  const groups = useMemo(() => groupByBot(roots, botsMap, liveTeams, circuit), [roots, botsMap, liveTeams, circuit]);
  const routineProps = useMemo(() => {
    const byBot = new Map<string, RoutineRunRecord[]>();
    for (const record of routines) {
      const bucket = byBot.get(record.botId);
      if (bucket) bucket.push(record);
      else byBot.set(record.botId, [record]);
    }
    const out = new Map<string, RoutinePropState>();
    for (const [botId, rows] of byBot) {
      const status = botRoutineStatus(botId, rows);
      if (status !== null) out.set(botId, status.prop);
    }
    return out;
  }, [routines]);
  const board = useMemo(() => boardEntries(routines), [routines]);
  // 点击贴条打开的运行明细卡（非 FeedHub）：按需 runs.tail 拉明细。
  const [detailTarget, setDetailTarget] = useState<{ botId: string; routineId: string; name: string } | null>(null);
  // 点角色先开摘要卡（不直接跳出办公室）；selected 同步传给像素场景高亮该角色。
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);

  const office = mode === "office";
  // Small in a side pane, larger in a wide one, or the size picked by hand.
  const pixelRatio = PixelRatio.get();
  const fitted = officeScale(size.view, size.scene, pixelRatio, zoom);
  const scale: SceneScale = useMemo(() => fitted, [fitted.scale, fitted.widthTiles]);
  const zoomOut = zoomStep(scale.scale, -1, size.scene, pixelRatio);
  const zoomIn = zoomStep(scale.scale, 1, size.scene, pixelRatio);
  // 与列表分支（matches(node.agent, query, group.name)）一致：scopeName 给房间/bot 名供搜索命中。
  const groupNameByBot = useMemo(() => new Map(groups.map((group) => [group.botId, group.name])), [groups]);
  const highlightSet = useMemo(
    () =>
      mode === "office"
        ? computeHighlighted(roots, stateFilter, query, (agent) => {
            const botId = botOf(agent);
            if (!botId) return null;
            const bot = botsMap.get(botId);
            return [groupNameByBot.get(botId), bot?.name, bot?.title].filter(Boolean).join("\n") || null;
          })
        : null,
    [mode, roots, stateFilter, query, botsMap, groupNameByBot],
  );

  // A closed chat has no desk, but it keeps the one it had until it has walked out of the door.
  const [left, setLeft] = useState<ReadonlySet<string>>(NOBODY);
  // The bot whose cabinet was pressed in the office: the list it opens shows that bot alone.
  const [closedBot, setClosedBot] = useState<string | null>(null);
  const seatedBefore = useRef<ReadonlySet<string>>(NOBODY);
  const holding = useMemo(() => {
    if (!office || reducedMotion) return NOBODY;
    const out = new Set<string>();
    for (const [id, node] of nodes) {
      if (node.state === "closed" && seatedBefore.current.has(id) && !left.has(id)) out.add(id);
    }
    return out.size > 0 ? out : NOBODY;
  }, [nodes, left, office, reducedMotion]);

  // Across bots, a room nobody is in stays folded away, and a bot the bots
  // list marks archived has no room at all: its chats are over.
  const botGroups = useMemo(
    () => groups.filter((group) => botsMap.get(group.botId)?.archived !== true),
    [groups, botsMap],
  );
  const visibleGroups = useMemo(
    () =>
      botGroups.filter(
        (group) =>
          !isDormant(group) ||
          candidatesOf(group.roots).some((candidate) => holding.has(candidate.id)),
      ),
    [botGroups, holding],
  );
  const folded = botGroups.length - visibleGroups.length;

  // Laid out whole each time; what came out as before is the object from before, and is not drawn again.
  const lastPlan = useRef<Office | null>(null);
  const plan = useMemo(() => {
    const next = shareOffice(
      lastPlan.current,
      layoutOffice(
        visibleGroups.map((group) => ({ ...group, roots: seatedBotRoots(group.roots) })),
        // `holding` seats the closed chats that are still walking out; without
        // it a room goes dormant the moment a chat closes, and the walk to the
        // door never gets a seat to leave.
        { width: scale.widthTiles, holding },
      ),
    );
    lastPlan.current = next;
    return next;
    // `holding` decides seating: it must re-lay the office when it changes.
  }, [visibleGroups, scale.widthTiles, holding]);
  useEffect(() => {
    seatedBefore.current = office ? new Set(plan.desks.keys()) : NOBODY;
  }, [plan, office]);
  useEffect(() => {
    // Whoever is no longer closed, or no longer here, is forgotten.
    setLeft((current) => {
      const kept = [...current].filter((id) => nodes.get(id)?.state === "closed");
      return kept.length === current.size ? current : new Set(kept);
    });
  }, [nodes]);
  const onLeft = useCallback((agentId: string) => setLeft((current) => new Set(current).add(agentId)), []);

  // The bot's sub-agents stand in its lounge walkway: they never take a desk (v1.5.1 拍板).
  const planWithVisitors = useMemo(() => {
    if (plan.visitors.size > 0 || visibleGroups.length === 0) return plan;
    const guests = new Map<string, Visitor>();
    for (const group of visibleGroups) {
      const room = plan.rooms.find((entry) => entry.workspaceId === group.botId);
      if (!room || room.agentCount === 0) continue;
      const visitorNodes = botVisitors(group.roots);
      const spots = visitorSpots(room.lounge.walkway, visitorNodes.length);
      visitorNodes.slice(0, spots.length).forEach((node, slot) => {
        guests.set(node.agent.id, {
          agentId: node.agent.id,
          hostId: hostOf(group.roots, node.agent.id),
          workspaceId: group.botId,
          at: spots[slot] as { x: number; y: number },
        });
      });
    }
    if (guests.size === 0) return plan;
    return { ...plan, visitors: guests };
  }, [plan, visibleGroups]);

  const lastPresences = useRef<ReadonlyMap<string, Presence> | null>(null);
  const presences = useMemo(() => {
    const next = sharePresences(lastPresences.current, presencesOf(planWithVisitors, crew.agents, crewState, now));
    lastPresences.current = next;
    return next;
  }, [planWithVisitors, crew.agents, now]);

  // The scene's own size passes through nothing too; its leases are held through that like the rest.
  const sceneShown = useShown(size.scene > 0);
  const [inView, setInView] = useState<readonly string[] | null>(null);
  // Only the rooms on screen compete for the live slots.
  const candidates = useMemo<FeedCandidate[]>(() => {
    const visible = inView ? new Set(inView) : null;
    return candidatesOf(visibleGroups.filter((group) => !visible || visible.has(group.botId)).flatMap((group) => group.roots));
  }, [visibleGroups, inView]);
  const feed = useFeed(paseo, candidates, { enabled: active && shown && office && sceneShown });

  // 红线⑥ stale 标记: a wanted agent without a live slot means the feed's
  // subscription is down (or its budget could not be spent). The office keeps
  // drawing the directory, so say plainly that nothing here is live.
  const feedStale =
    office && shown && sceneShown && candidates.some((candidate) => isWanted(candidate.state)) && feed.live.size === 0;

  const openAgent = useCallback(
    (agentId: string) => navigation?.openAgent({ agentId, serverId: host.id }),
    [navigation, host.id],
  );

  const selectedNode = useMemo(
    () => (selectedAgentId ? (nodes.get(selectedAgentId) ?? null) : null),
    [nodes, selectedAgentId],
  );
  useEffect(() => {
    if (selectedAgentId !== null && !nodes.has(selectedAgentId)) setSelectedAgentId(null);
  }, [nodes, selectedAgentId]);
  const selectedBotId = selectedNode ? botOf(selectedNode.agent) : null;
  const selectedBotSummary = selectedBotId ? botsMap.get(selectedBotId) ?? null : null;

  // The list the office's cabinet opens: that one bot, alone.
  const closedBotGroup = useMemo(
    () => (closedBot === null ? null : (botGroups.find((group) => group.botId === closedBot) ?? null)),
    [botGroups, closedBot],
  );

  // The one timer of a view at rest: the next break that moves on or ends, or the next age that reads differently.
  const wakeAt = useMemo(() => {
    if (!shown) return null;
    const aged = [...nodes.values()];
    return nextWake(
      office ? nextPresenceChange(planWithVisitors, crew.agents, crewState, now) : null,
      aged.map((node) => nextAgeChange(activityAt(node.agent), now)),
      now,
    );
  }, [shown, office, nodes, planWithVisitors, crew.agents, now]);
  useWake(active ? wakeAt : null, turn, () => setTurn((count) => count + 1));

  const onViewLayout = (event: LayoutChangeEvent) => {
    const width = Math.round(event.nativeEvent.layout.width);
    const height = Math.round(event.nativeEvent.layout.height);
    setSize((current) => (current.view === width && current.height === height ? current : { ...current, view: width, height }));
  };
  const onSceneLayout = (event: LayoutChangeEvent) => {
    const width = Math.round(event.nativeEvent.layout.width);
    setSize((current) => (current.scene === width ? current : { ...current, scene: width }));
  };

  const chips = STATE_ORDER.filter((state) => counts[state] > 0);
  const summaryText =
    crew.phase === "loading"
      ? t("office.summary.loading")
      : summary(counts) + (crew.truncated ? t("office.summary.truncated") : "");

  const f24Row = flags.data?.flags.find((f) => f.id === "F24");
  const f24Unmet = f24Row?.requiresUnmet ?? [];
  const header = (
    <View style={{ paddingHorizontal: 12, paddingTop: 10, gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ color: colors.foreground, fontSize: 14, fontWeight: "600", flexShrink: 0 }} numberOfLines={1}>
          {t("office.panel.title")}
        </Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: 12, flex: 1 }} numberOfLines={1}>
          {summaryText}
        </Text>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        <Button
          colors={colors}
          size="sm"
          variant={office ? "default" : "ghost"}
          icon="LayoutGrid"
          label={t("office.mode.office")}
          onPress={() => { setClosedBot(null); setMode("office"); }}
        />
        <Button
          colors={colors}
          size="sm"
          variant={!office ? "default" : "ghost"}
          icon="List"
          label={t("office.mode.list")}
          onPress={() => setMode("list")}
        />
        {office ? (
          <>
            {zoom !== null ? (
              <Button colors={colors} size="sm" variant="ghost" label={t("office.zoom.auto")} onPress={() => setZoom(null)} />
            ) : null}
            <Button
              colors={colors}
              size="sm"
              variant="ghost"
              icon="Minus"
              label="−"
              disabled={zoomOut === null}
              onPress={() => zoomOut !== null && setZoom(zoomOut)}
            />
            <Button
              colors={colors}
              size="sm"
              variant="ghost"
              icon="Plus"
              label="＋"
              disabled={zoomIn === null}
              onPress={() => zoomIn !== null && setZoom(zoomIn)}
            />
          </>
        ) : null}
      </View>
      <SearchField colors={colors} value={query} onChangeText={setQuery} placeholder={t("office.search.placeholder")} clearLabel={t("flags.search.clear")} />
      {office && folded > 0 ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>{fmt(t("office.foldedNote"), { count: folded })}</Text>
      ) : null}
      {crew.dirError ? <Text style={{ color: colors.statusDanger, fontSize: 11 }}>{crew.dirError}</Text> : null}
      {crew.feedError ? <Text style={{ color: colors.statusWarning, fontSize: 11 }}>{fmt(t("office.feedError"), { message: crew.feedError })}</Text> : null}
      {feedStale ? <Text style={{ color: colors.statusWarning, fontSize: 11 }}>{feed.error ?? t("office.feedStale")}</Text> : null}
      {isOwnerGateError(bots.error) ? <OwnerGate colors={colors} error={bots.error} /> : bots.error ? <Text style={{ color: colors.statusWarning, fontSize: 11 }}>{fmt(t("office.botsError"), { message: bots.error })}</Text> : null}
      {routineStatus.error ? (
        <Text style={{ color: colors.statusWarning, fontSize: 11 }}>{fmt(t("office.board.error"), { message: routineStatus.error })}</Text>
      ) : null}
      {circuit.size > 0 ? (
        <Text style={{ color: colors.statusDanger, fontSize: 11 }}>{fmt(t("office.routine.problem"), { count: circuit.size })}</Text>
      ) : null}
      {chips.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {chips.map((state) => {
            const activeFilter = stateFilter === state;
            return (
              <Pressable
                key={state}
                accessibilityRole="button"
                accessibilityState={{ selected: activeFilter }}
                accessibilityLabel={`${t(`crew.state.${state}`)} ${counts[state]}`}
                onPress={() => setStateFilter(activeFilter ? "all" : state)}
                style={({ pressed }) => ({
                  minHeight: 32,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 8,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: activeFilter ? colors.accent : colors.border,
                  backgroundColor: activeFilter ? withAlpha(colors.accent, 0.12) : colors.surface1,
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: stateColor(theme, state) }} />
                <Text style={{ color: activeFilter ? colors.foreground : colors.foregroundMuted, fontSize: 11, fontWeight: activeFilter ? "600" : "400" }}>
                  {t(`crew.state.${state}`)} {counts[state]}
                </Text>
              </Pressable>
            );
          })}
          {stateFilter !== "all" ? (
            <Button colors={colors} size="xs" variant="ghost" label={t("office.filter.all")} onPress={() => setStateFilter("all")} />
          ) : null}
        </View>
      ) : null}
    </View>
  );

  // F24 未开启 → 未启用空态（给出去开启入口与 requiresUnmet 原因，不再死胡同）。
  if (!f24On) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.surface0, padding: 20, gap: 10, justifyContent: "center" }}>
        <Text style={{ color: colors.foreground, fontSize: 15, fontWeight: "600" }}>
          {flags.loading ? t("office.panel.loading") : fmt(t("office.panel.disabled"), { flag: "F24" })}
        </Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{t("office.panel.disabledHint")}</Text>
        {f24Unmet.length > 0 ? (
          <Text style={{ color: colors.statusWarning, fontSize: 12 }}>
            {fmt(t("office.panel.requiresUnmet"), { list: f24Unmet.join(", ") })}
          </Text>
        ) : null}
        <View style={{ flexDirection: "row", marginTop: 4 }}>
          <Button colors={colors} variant="default" label={t("office.panel.openFlags")} onPress={() => client.openScreen({ screenId: "bots-plus-settings-screen", params: { tab: "flags" } })} />
        </View>
      </View>
    );
  }

  return (
    // Behind another tab nothing here is painted; its loops are held, not left to the host to notice.
    <MotionPaused.Provider value={!shown}>
      <View style={{ flex: 1, backgroundColor: colors.surface0 }} onLayout={onViewLayout}>
        {header}
        {office ? <Board theme={theme} entries={board} bots={botsMap} now={now} onOpen={setDetailTarget} /> : null}
        {office ? (
          <View style={{ flex: 1, minHeight: 0, paddingTop: 8 }} onLayout={onSceneLayout}>
            {roots.length === 0 ? (
              <Empty theme={theme} label={crew.phase === "loading" ? "" : t("office.empty.create")} />
            ) : visibleGroups.length === 0 ? (
              <Empty theme={theme} label={t("office.empty.nobody")} />
            ) : size.scene > 0 ? (
              <OfficeScene
                theme={theme}
                office={planWithVisitors}
                tile={scale.tile}
                nodes={nodes}
                agents={crew.agents}
                presences={presences}
                bubbles={feed.bubbles}
                unread={feed.unread}
                routineProps={routineProps}
                selected={selectedAgentId}
                highlighted={highlightSet}
                still={reducedMotion}
                onSelect={setSelectedAgentId}
                onLeft={onLeft}
                onOpenClosed={(botId) => {
                  setClosedBot(botId);
                  setMode("list");
                }}
                available={size.scene}
                onRoomsInView={setInView}
                inView={inView}
              />
            ) : null}
          </View>
        ) : (
          <OfficeList
            theme={theme}
            groups={botGroups}
            filtered={closedBotGroup}
            stateFilter={stateFilter}
            query={query}
            onClearFilters={() => { setClosedBot(null); setStateFilter("all"); setQuery(""); }}
            now={now}
            phase={crew.phase}
            emptyLabel={t("office.empty.create")}
            onOpen={setSelectedAgentId}
          />
        )}
        {selectedNode && !detailTarget ? (
          <View
            style={{
              marginHorizontal: 12,
              marginBottom: 10,
              padding: 12,
              borderRadius: 12,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.border,
              gap: 8,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: stateColor(theme, selectedNode.state) }} />
              <Text numberOfLines={1} style={{ flex: 1, fontSize: 14, fontWeight: "600", color: theme.colors.foreground }}>
                {displayTitle(selectedNode.agent)}
              </Text>
              <Text style={{ fontSize: 12, color: theme.colors.foregroundMuted }}>{t(`crew.state.${selectedNode.state}`)}</Text>
            </View>
            <Text numberOfLines={1} style={{ fontSize: 12, color: theme.colors.foregroundMuted }}>
              {[
                selectedBotSummary ? selectedBotSummary.name : null,
                displayModel(selectedNode.agent),
                formatAge(activityAt(selectedNode.agent), now),
              ].filter(Boolean).join(" · ")}
            </Text>
            <SheetActions>
              {navigation ? (
                <Button
                  colors={theme.colors}
                  size="sm"
                  variant="default"
                  label={t("office.card.openChat")}
                  onPress={() => {
                    const id = selectedNode.agent.id;
                    setSelectedAgentId(null);
                    navigation.openAgent({ agentId: id, serverId: host.id });
                  }}
                />
              ) : null}
              {selectedBotSummary ? (
                <Button
                  colors={theme.colors}
                  size="sm"
                  variant="outline"
                  label={fmt(t("office.card.openBot"), { name: selectedBotSummary.name })}
                  onPress={() => {
                    const bid = selectedBotSummary.id;
                    setSelectedAgentId(null);
                    client.openScreen({ screenId: "bot-detail", params: { botId: bid, title: selectedBotSummary.name } });
                  }}
                />
              ) : null}
              <Button colors={theme.colors} size="sm" variant="ghost" label={t("office.card.close")} onPress={() => setSelectedAgentId(null)} />
            </SheetActions>
          </View>
        ) : null}
        {detailTarget ? (
          <RunDetailCard theme={theme} client={client} target={detailTarget} onClose={() => setDetailTarget(null)} />
        ) : null}
      </View>
    </MotionPaused.Provider>
  );
}

/** The root of the tree a sub-agent hangs from; itself as a fallback. */
function hostOf(roots: readonly CrewNode[], agentId: string): string {
  for (const root of roots) {
    const walk = (node: CrewNode): boolean => {
      if (node.agent.id === agentId) return true;
      return node.children.some(walk);
    };
    if (walk(root)) return root.agent.id;
  }
  return agentId;
}

/** One row of the list: a bot's title, or an agent under it. */
type ListRow =
  | { kind: "header"; key: string; name: string; count: number }
  | { kind: "row"; key: string; node: CrewNode };

/** The list exit: every chat agent with its sub-agents underneath, grouped under its bot's title. */
function OfficeList({
  theme,
  groups,
  filtered,
  stateFilter,
  query,
  onClearFilters,
  now,
  phase,
  emptyLabel,
  onOpen,
}: {
  theme: PluginTheme;
  groups: readonly BotGroup[];
  filtered: BotGroup | null;
  stateFilter: CrewState | "all";
  query: string;
  onClearFilters(): void;
  now: number;
  phase: Crew["phase"];
  emptyLabel: string;
  onOpen: (agentId: string) => void;
}) {
  const { colors } = theme;
  const filtering = stateFilter !== "all" || query.trim() !== "" || filtered !== null;
  const rows = useMemo<ListRow[]>(() => {
    const out: ListRow[] = [];
    for (const group of filtered ? [filtered] : groups) {
      const visible: CrewNode[] = [];
      const walkVisible = (node: CrewNode) => {
        if ((stateFilter === "all" || node.state === stateFilter) && matches(node.agent, query, group.name)) {
          visible.push(node);
        }
        for (const child of node.children) walkVisible(child);
      };
      for (const root of group.roots) walkVisible(root);
      if (filtering && visible.length === 0) continue;
      out.push({ kind: "header", key: `bot:${group.botId}`, name: group.name, count: visible.length });
      const walk = (node: CrewNode) => {
        out.push({ kind: "row", key: node.agent.id, node });
        for (const child of node.children) walk(child);
      };
      if (filtering) {
        for (const node of visible) out.push({ kind: "row", key: node.agent.id, node });
      } else {
        for (const root of group.roots) walk(root);
      }
    }
    return out;
  }, [groups, filtered, stateFilter, query, filtering]);
  const render = useCallback(
    ({ item }: { item: ListRow }) => {
      if (item.kind === "header") {
        return (
          <View
            style={{
              minHeight: 28,
              flexDirection: "row",
              alignItems: "baseline",
              justifyContent: "space-between",
              gap: 6,
              paddingLeft: 12,
              paddingRight: 12,
              paddingTop: 10,
            }}
          >
            <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>
              {item.name}
            </Text>
            <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>{item.count}</Text>
          </View>
        );
      }
      const node = item.node;
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={fmt(t("office.row.a11y"), { title: displayTitle(node.agent), state: crewStateLabel(node.state) }) + (node.depth > 0 ? t("office.row.subagent") : "")}
          onPress={() => onOpen(node.agent.id)}
          style={({ pressed }) => ({
            minHeight: 44,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingLeft: 12 + node.depth * 16,
            paddingRight: 12,
            opacity: pressed ? 0.75 : 1,
          })}
        >
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: stateColor(theme, node.state) }} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 13 }}>
              {node.depth > 0 && !filtering ? "└ " : ""}
              {displayTitle(node.agent)}
            </Text>
            <Text numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 11 }}>
              {[displayModel(node.agent), t(`crew.state.${node.state}`), formatAge(activityAt(node.agent), now)].filter(Boolean).join(" · ")}
            </Text>
          </View>
        </Pressable>
      );
    },
    [colors, theme, now, onOpen, filtering],
  );
  if (rows.length === 0) return <Empty theme={theme} label={phase === "loading" ? "" : emptyLabel} />;
  return (
    <View style={{ flex: 1 }}>
      {filtering ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("office.filter.all")}
          onPress={onClearFilters}
          style={({ pressed }) => ({
            minHeight: 44,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 6,
            paddingHorizontal: 12,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.foreground, fontSize: 12 }}>
            {t("office.filter.filtered")}
          </Text>
          <Text style={{ color: colors.accent, fontSize: 12 }}>{t("office.filter.all")}</Text>
        </Pressable>
      ) : null}
      <FlatList data={rows} keyExtractor={(row) => row.key} renderItem={render} />
    </View>
  );
}

function Empty({ theme, label }: { theme: PluginTheme; label: string }) {
  if (!label) return null;
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, textAlign: "center" }}>{label}</Text>
    </View>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// P3b 方案 C：房间公告板 + 运行明细卡（02 §3.9.2）
// ─────────────────────────────────────────────────────────────────────────────

/** run 状态的读面文案（调用时取当前 activeLocale，不写模块级快照）。 */
function runStateLabel(state: RoutineRunState): string {
  switch (state) {
    case "queued":
      return t("office.run.state.queued");
    case "running":
      return t("office.run.state.running");
    case "done":
      return t("office.run.state.done");
    case "failed":
      return t("office.run.state.failed");
    case "skipped":
      return t("office.run.state.skipped");
    case "interrupted":
      return t("office.run.state.interrupted");
    case "circuit-open":
      return t("office.run.state.circuit-open");
    case "disabled":
      return t("office.run.state.disabled");
  }
}

/** 点击贴条打开明细卡所需的目标：bot/routine 与读面名。 */
interface DetailTarget {
  botId: string;
  routineId: string;
  name: string;
}

/**
 * 房间公告板：run 终态贴条（与桌上道具同一份投影），熔断红底置顶，FEED_CAP 预算；
 * 点击贴条=运行明细卡，不是 FeedHub。无事件不占版面。
 */
function Board({
  theme,
  entries,
  bots,
  now,
  onOpen,
}: {
  theme: PluginTheme;
  entries: readonly BoardEntry[];
  bots: ReadonlyMap<string, BotSummary>;
  now: number;
  onOpen: (target: DetailTarget) => void;
}) {
  const { colors } = theme;
  if (entries.length === 0) return null;
  const nameOf = (botId: string): string => {
    const bot = bots.get(botId);
    return bot ? bot.title || bot.name : botId.slice(0, 8);
  };
  return (
    <View style={{ paddingHorizontal: 16, paddingTop: 4, gap: 4 }}>
      <Text style={{ color: colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>{t("office.board.title")}</Text>
      <ScrollView style={{ maxHeight: 180 }} nestedScrollEnabled>
        {entries.map((entry) => {
          const label = [
            nameOf(entry.botId),
            entry.routineId,
            runStateLabel(entry.state),
            entry.failures > 0 ? fmt(t("office.board.failures"), { count: entry.failures }) : null,
            entry.endedAt === null ? null : formatAge(entry.endedAt, now),
          ]
            .filter(Boolean)
            .join(t("office.a11y.join"));
          return (
            <Pressable
              key={entry.key}
              accessibilityRole="button"
              accessibilityLabel={
                fmt(t("office.board.strip.a11y"), { name: nameOf(entry.botId), state: runStateLabel(entry.state) }) +
                (entry.circuit ? t("office.a11y.join") + fmt(t("office.board.circuit"), { count: entry.failures }) : "")
              }
              onPress={() => onOpen({ botId: entry.botId, routineId: entry.routineId, name: `${nameOf(entry.botId)} · ${entry.routineId}` })}
              // V 批 44pt：贴条触控行 36→44（同列表行口径）。
              style={{ minHeight: 44, justifyContent: "center" }}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 8,
                  paddingVertical: 6,
                  borderRadius: 8,
                  borderWidth: entry.circuit ? 1 : 0,
                  borderColor: colors.statusDanger,
                  backgroundColor: entry.circuit ? withAlpha(colors.statusDanger, 0.14) : colors.surface1,
                }}
              >
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: routinePropColor(theme, entry.prop) }} />
                <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 12, color: entry.circuit ? colors.statusDanger : colors.foreground }}>
                  {label}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

type RunRow = RpcOutput<typeof runsTailRpc>["runs"][number];

/**
 * 运行明细卡：贴条点开的按需 runs.tail（limit 1）明细——runId/state/起止/停因/
 * 是否写入产出/连续失败次数（02 §3.9.2 方案 C）。
 */
function RunDetailCard({
  theme,
  client,
  target,
  onClose,
}: {
  theme: PluginTheme;
  client: PluginClientContext;
  target: DetailTarget;
  onClose: () => void;
}) {
  const { colors } = theme;
  const [watch, setWatch] = useState<{ previousRunId: string | null; startedAtMs: number } | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  // watch 期间 1.5s 轮询 runs.tail；未 watch 时 intervalMs=null 只在挂载/input 变化时拉一次（不重置 data）。
  const tail = useRpcPoll(client, runsTailRpc, { botId: target.botId, routineId: target.routineId, limit: 1 }, watch !== null ? 1_500 : null);
  const run = tail.data?.runs[0] ?? null;
  const busyRetry = retrying || watch !== null;
  useEffect(() => {
    if (!watch) return;
    if (
      !shouldContinueRunWatch({
        previousRunId: watch.previousRunId,
        latest: run ? { runId: run.runId, state: run.state } : null,
        startedAtMs: watch.startedAtMs,
        nowMs: Date.now(),
      })
    ) {
      setWatch(null);
    }
  }, [run, watch]);
  useEffect(() => {
    if (!watch) return;
    const remaining = Math.max(0, 30_000 - (Date.now() - watch.startedAtMs));
    const timer = setTimeout(() => setWatch(null), remaining);
    return () => clearTimeout(timer);
  }, [watch]);
  useEffect(() => {
    setWatch(null);
    setRetryError(null);
  }, [target.botId, target.routineId]);
  /** F19：interrupted 的 run 可人工重放一次；入队后轮询到新 run 终态（或 30s 上限）才放开重试。 */
  async function retryRun() {
    if (retrying || watch) return;
    setRetrying(true);
    setRetryError(null);
    try {
      const result = await client.rpc(routinesRetryRpc, { botId: target.botId, routineId: target.routineId });
      if (!result.ok) {
        setRetryError(t(retryFailureReasonKey(result.reason)));
        return;
      }
      setWatch({ previousRunId: run?.runId ?? null, startedAtMs: Date.now() });
      tail.refresh();
    } catch (e) {
      setRetryError(errorText(e));
    } finally {
      setRetrying(false);
    }
  }
  const reasonText = (value: string | null) => {
    if (!value) return t("office.board.detail.none");
    const key = runStopReasonKey(value);
    return key ? t(key) : localizeServerError(value);
  };
  const row = (label: string, value: string) => (
    <View style={{ flexDirection: "row", gap: 8 }}>
      <Text style={{ color: colors.foregroundMuted, fontSize: 12, width: 92 }}>{label}</Text>
      <Text numberOfLines={2} style={{ flexShrink: 1, color: colors.foreground, fontSize: 12 }}>
        {value}
      </Text>
    </View>
  );
  const loadError = retryError ?? tail.error;
  return (
    <Modal title={t("office.board.detail.title")} open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Modal.Content>
        <View style={{ gap: 6, minWidth: 260 }}>
          <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
            {target.name}
          </Text>
          {tail.loading ? (
            <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{t("office.board.detail.loading")}</Text>
          ) : run === null ? (
            <>
              <Text style={{ color: loadError ? colors.statusDanger : colors.foregroundMuted, fontSize: 12 }}>
                {loadError !== null ? fmt(t("office.board.detail.error"), { message: loadError }) : t("office.board.detail.empty")}
              </Text>
            </>
          ) : (
            <>
              {row(t("office.board.detail.runId"), run.runId)}
              {row(t("office.board.detail.state"), runStateLabel(run.state))}
              {row(t("office.board.detail.started"), run.startedAt ?? t("office.board.detail.none"))}
              {row(t("office.board.detail.ended"), run.endedAt ?? t("office.board.detail.none"))}
              {row(t("office.board.detail.stopReason"), reasonText(run.stopReason))}
              {row(t("office.board.detail.bridgeStopReason"), reasonText(run.bridgeStopReason))}
              {row(t("office.board.detail.failures"), String(run.consecutiveFailures))}
              {row(t("office.board.detail.wrote"), run.writeOccurred ? t("office.board.detail.wroteYes") : t("office.board.detail.wroteNo"))}
              {loadError !== null ? <Text style={{ color: colors.statusDanger, fontSize: 12 }}>{loadError}</Text> : null}
              {run.state === "interrupted" || watch !== null ? (
                <View style={{ flexDirection: "row", paddingTop: 4 }}>
                  <Button
                    colors={colors}
                    variant="default"
                    label={busyRetry ? t("office.board.detail.retrying") : t("office.board.detail.retry")}
                    loading={busyRetry}
                    disabled={busyRetry}
                    onPress={() => void retryRun()}
                  />
                </View>
              ) : null}
            </>
          )}
        </View>
      </Modal.Content>
    </Modal>
  );
}
