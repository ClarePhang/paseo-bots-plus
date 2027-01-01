import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import { usePaseo } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/react-native";
import { Icon, Loading, Modal, SettingsCard, SettingsSection, SettingsSelect, SettingsSwitch, useToast } from "@getpaseo/plugin/client/ui";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { RpcOutput } from "@getpaseo/plugin";
import type { PaseoProviderSnapshotResult } from "./host-types.ts";
import { expandProviderSnapshotEntries } from "./provider-snapshot.ts";
import {
  approvalsPendingRpc,
  auditTailRpc,
  botsArchiveRpc,
  botsCreateRpc,
  botsGetRpc,
  botsListRpc,
  botsSendRpc,
  doctorRunRpc,
  dreamRunRpc,
  flagsListRpc,
  flagsSetRpc,
  librarySkillsLearnRpc,
  memoryListRpc,
  memoryLogsDeleteRpc,
  memoryLogsListRpc,
  memoryLogsReadRpc,
  memoryReadRpc,
  memoryUndoRpc,
  memoryWriteRpc,
  nightmareRunRpc,
  routinesStatusRpc,
  webhookRotateSecretRpc,
} from "../shared/contracts.ts";
import { auditLineMatchesBot, botCircuitIssues } from "./doctor-model.ts";
import { FLAGS } from "../shared/flags.ts";
import { SidebarPinRow } from "./sidebar-item.tsx";
import { RunHistorySection } from "./run-history.tsx";
import { summarizeBotRoutineIssues } from "./run-history-model.ts";
import { sortBotsForList, visibleBotsForList } from "./bot-list-model.ts";
import {
  WORKSPACE_LIST_WIDTH,
  WORKSPACE_RAIL_WIDTH,
  consumeNewBotIntent,
  isSplitWorkspace,
  resolveBotRowPress,
  resolveWorkspaceRightPane,
  retainSelectedBot,
  subscribeNewBotIntent,
  summarizeBotsOverview,
  type WorkspacePaneTab,
} from "./workspace-layout.ts";
import { togglePinnedBot } from "./sidebar-settings.ts";
import { detailSectionIcon, filterDetailSections } from "./detail-nav.ts";
import type { Bot, RoutineSchedule } from "../shared/bot-schema.ts";
import { blankNewBotDraft, botIdError, newBotFormError, newBotInput, presetFromBot, seedNewBotDraft, type NewBotDraft } from "../shared/settings-presets.ts";
import { useBotsPlusUi } from "./use-ui-settings.ts";
import { t } from "../shared/locales.ts";
import {
  AccessEditor,
  AvatarEditor,
  ModelEditor,
  PlaybooksEditor,
  RoutineEditor,
  SoulEditor,
  fmt,
  useBotForm,
  useCommitRun,
  useWriteQueue,
  type BotCommit,
  type ModelCatalog,
} from "./editors/index.ts";
import { Avatar } from "./avatar.tsx";
import { TeamsSection } from "./teams-editor.tsx";
import { Alert, Button, FormTextArea, InputField, KebabButton, RowText, SearchField, SheetActions, SheetFooter, StatusBadge, useMenu } from "./controls/index.ts";
import { confirmDialog, errorText, MONO_FONT, MONO_PROPS, nativeTokens, useHover } from "./controls/native.ts";
import { useRpcPoll } from "./use-rpc-poll.ts";
import { OwnerGate, isOwnerGateError } from "./owner-gate.tsx";
import { usePresetsSettings, type PresetsSettingsState } from "./presets-settings.tsx";

const pollMs = 5_000;

/** bots.list 行投影（SDK z.input 侧）——卡片只消费列表行字段（teams-editor BotRow 同法）。 */
type BotListRow = RpcOutput<typeof botsListRpc>["bots"][number];

/** R 批 ③：等 daemon 懒发现完成的上限；超时按已得数据落定（字段退自由文本）。 */
const CATALOG_WAIT_TIMEOUT_MS = 15_000;

function scheduleText(s: RoutineSchedule): string {
  if ("daily" in s) {
    const days = s.daily.weekdays.length > 0 ? ` · ${fmt(t("bots.schedule.weekdays"), { days: s.daily.weekdays.join("/") })}` : "";
    return `${fmt(t("bots.schedule.daily"), { time: s.daily.time })}${days}`;
  }
  if ("interval" in s) return fmt(t("bots.schedule.interval"), { minutes: s.interval.minutes });
  if ("once" in s) return fmt(t("bots.schedule.once"), { at: s.once.at });
  if ("cron" in s) return fmt(t("bots.schedule.cron"), { expr: s.cron.expr });
  return t("bots.schedule.webhook");
}

function Row({ theme, label, value, tone }: { theme: PluginScreenProps["theme"]; label: string; value: string; tone?: "warn" | "ok" }) {
  return (
    <View style={{ flexDirection: "row", paddingVertical: 5, gap: 12 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, width: 90 }}>{label}</Text>
      <Text
        selectable
        style={{
          color: tone === "warn" ? theme.colors.statusWarning : tone === "ok" ? theme.colors.statusSuccess : theme.colors.foreground,
          fontSize: 13,
          flex: 1,
        }}
      >
        {value}
      </Text>
    </View>
  );
}

function Card({ theme, title, children }: { theme: PluginScreenProps["theme"]; title: string; children: ReactNode }) {
  return (
    <View style={{ backgroundColor: theme.colors.surface1, borderRadius: 10, padding: 12, gap: 4 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, marginBottom: 4 }}>{title}</Text>
      {children}
    </View>
  );
}

/** 分区面板骨架：五组（02-design §3.9 分组）+ 每组若干区块；chips 选组、SearchField 按标题/关键词过滤。 */
type SectionGroup = "bot" | "knowledge" | "automation" | "agent" | "activity";

const GROUPS: readonly { id: SectionGroup; labelKey: string }[] = [
  { id: "bot", labelKey: "bots.group.bot" },
  { id: "knowledge", labelKey: "bots.group.knowledge" },
  { id: "automation", labelKey: "bots.group.automation" },
  { id: "agent", labelKey: "bots.group.agent" },
  { id: "activity", labelKey: "bots.group.activity" },
];

interface SectionSpec {
  id: string;
  group: SectionGroup;
  title: string;
  /** 过滤兜底词（含英文别名），供 SearchField 命中。 */
  keywords: string;
  content: ReactNode;
}

function Chip({ theme, label, selected, onPress }: { theme: PluginScreenProps["theme"]; label: string; selected: boolean; onPress(): void }) {
  // V 批：hitSlop 9（26pt 内容→44pt 触控）+ hover surface1（WIG）。
  const { hovered, hoverProps } = useHover();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      {...hoverProps}
      hitSlop={9}
      style={{
        borderRadius: 999,
        borderWidth: 1,
        borderColor: selected ? theme.colors.accent : theme.colors.border,
        backgroundColor: selected ? theme.colors.accent : hovered ? theme.colors.surface1 : "transparent",
        paddingVertical: 4,
        paddingHorizontal: 10,
      }}
    >
      <Text style={{ color: selected ? theme.colors.accentForeground : theme.colors.foregroundMuted, fontSize: 12 }}>{label}</Text>
    </Pressable>
  );
}

function EntryRow({ theme, icon, tint, label, onPress, active }: {
  theme: PluginScreenProps["theme"];
  icon: string;
  tint: string;
  label: string;
  onPress(): void;
  /** 常亮底（待审批 >0 的 surface1）。 */
  active?: boolean;
}) {
  const { hovered, hoverProps } = useHover();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      {...hoverProps}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        backgroundColor: active || hovered || pressed ? theme.colors.surface1 : "transparent",
        borderRadius: 10,
        padding: 10,
        minHeight: 44,
      })}
    >
      <Icon name={icon} size={16} color={tint} />
      <Text style={{ color: tint, fontSize: 14 }}>{label}</Text>
    </Pressable>
  );
}

/**
 * providers.snapshot() 级联目录（U 批 ⑤，沿 vendor data.ts useProviders/AgentSections）：
 * 一次调用取全量——enabled provider 列表 + 每 provider 的 models（含 thinkingOptions/isDefault）
 * 与 modes、defaultModeId。R 批 ③：daemon 懒发现未完成（entry.status="loading"）时不再立刻
 * 落定——置 loading 并 waitForReady 等一次（有界超时），到位后整表刷新；超时/失败按已得数据
 * 落定（编辑器对加载中字段渲染「目录加载中…」，超时后退自由文本），不轮询、不阻塞编辑器。
 */
export function useModelCatalog(): ModelCatalog {
  const paseo = usePaseo();
  const [catalog, setCatalog] = useState<ModelCatalog>({ loading: true, error: null, providers: [] });
  useEffect(() => {
    let alive = true;
    const toProviders = (snapshot: PaseoProviderSnapshotResult): ModelCatalog["providers"] =>
      expandProviderSnapshotEntries(snapshot)
        .filter((entry) => entry.enabled)
        .map((entry) => ({
          id: entry.provider,
          // V 批复核 P2-1：label 不拼状态后缀（error 语义走 disabled 样式+统一提示行）。
          label: entry.label ?? entry.provider,
          status: entry.status,
          models: (entry.models ?? [])
            .filter((model) => model.isSelectable !== false)
            .map((model) => ({
              id: model.id,
              label: model.label,
              isDefault: model.isDefault === true,
              thinkingOptions: (model.thinkingOptions ?? []).map((option) => ({ id: option.id, label: option.label })),
            })),
          modes: (entry.modes ?? []).map((mode) => ({ id: mode.id, label: mode.label })),
          defaultModeId: entry.defaultModeId ?? null,
        }));
    paseo.providers
      .snapshot()
      .then((snapshot) => {
        if (!alive) return;
        setCatalog({ loading: false, error: null, providers: toProviders(snapshot) });
        // R 批 ③：懒发现进行中（enabled provider 仍在 loading）→ 等一次再刷新目录。
        if (!expandProviderSnapshotEntries(snapshot).some((entry) => entry.enabled && entry.status === "loading")) return;
        setCatalog({ loading: true, error: null, providers: toProviders(snapshot) });
        paseo.providers
          .waitForReady({ timeoutMs: CATALOG_WAIT_TIMEOUT_MS })
          .then((ready) => {
            if (alive) setCatalog({ loading: false, error: null, providers: toProviders(ready) });
          })
          .catch(() => {
            // 超时（懒发现迟迟不完成）或 client 已释放：按已得数据落定，编辑器字段退自由文本。
            if (alive) setCatalog({ loading: false, error: null, providers: toProviders(snapshot) });
          });
      })
      .catch((error) => {
        if (alive) setCatalog({ loading: false, error: errorText(error), providers: [] });
      });
    return () => {
      alive = false;
    };
  }, [paseo]);
  return catalog;
}

function IconBoxButton({ theme, icon, label, onPress, badge, selected }: { theme: PluginScreenProps["theme"]; icon: string; label: string; onPress(): void; badge?: boolean; selected?: boolean }) {
  const { hovered, hoverProps } = useHover();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={selected !== undefined ? { selected } : undefined}
      onPress={onPress}
      {...hoverProps}
      style={({ pressed }) => ({
        width: 34,
        height: 34,
        borderRadius: 8,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: selected ? nativeTokens(theme.colors).surfaceSidebarSelected : hovered || pressed ? theme.colors.surface1 : "transparent",
      })}
    >
      <Icon name={icon} size={16} color={selected ? theme.colors.foreground : theme.colors.foregroundMuted} />
      {badge ? <View style={{ position: "absolute", top: 4, right: 4, width: 7, height: 7, borderRadius: 4, backgroundColor: theme.colors.statusWarning }} /> : null}
    </Pressable>
  );
}

/** 列表 bot 行：主点击区与 pin/kebab 兄弟节点分离；分栏左列用 selected 高亮替代 ChevronRight。 */
function BotRowCard({ theme, bot, pinned, pinDisabled, selected, compact, routineIssueCount = 0, onPress, onTogglePin, onOpenMenu }: {
  theme: PluginScreenProps["theme"];
  bot: BotListRow;
  routineIssueCount?: number;
  pinned: boolean;
  pinDisabled: boolean;
  selected?: boolean;
  compact?: boolean;
  onPress(): void;
  onTogglePin(): void;
  onOpenMenu(anchor: Parameters<ReturnType<typeof useMenu>["open"]>[0]["anchor"]): void;
}) {
  const unmetCount = Object.keys(bot.unmetRequires ?? {}).length;
  const displayName = bot.title || bot.name || bot.id;
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        borderRadius: 12,
        backgroundColor: selected ? nativeTokens(theme.colors).surfaceSidebarSelected : theme.colors.surface1,
        borderWidth: 1,
        borderColor: selected ? theme.colors.accent : theme.colors.border,
        minHeight: compact ? 52 : 60,
        opacity: bot.archived ? 0.65 : 1,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={displayName}
        accessibilityState={selected !== undefined ? { selected } : undefined}
        onPress={onPress}
        style={({ pressed }) => ({ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10, padding: compact ? 8 : 10, opacity: pressed ? 0.75 : 1 })}
      >
        <Avatar avatar={bot.avatar} size={compact ? 30 : 34} dark={nativeTokens(theme.colors).dark} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600", flexShrink: 1 }}>{displayName}</Text>
            {bot.archived ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 4, paddingHorizontal: 4 }}>{t("bots.archivedBadge")}</Text>
            ) : null}
          </View>
          <Text numberOfLines={1} style={{ color: unmetCount > 0 || routineIssueCount > 0 ? theme.colors.statusWarning : theme.colors.foregroundMuted, fontSize: 11 }}>
            {[displayName !== bot.id ? bot.id : null, unmetCount > 0 ? fmt(t("bots.missingRequires"), { count: unmetCount }) : null, routineIssueCount > 0 ? fmt(t("bots.routineIssues"), { count: routineIssueCount }) : null].filter(Boolean).join(" · ") || (bot.team ? `team: ${bot.team}` : "")}
          </Text>
        </View>
        {compact ? null : <Icon name="ChevronRight" size={16} color={theme.colors.foregroundMuted} />}
      </Pressable>
      <View style={{ flexDirection: "row", alignItems: "center", paddingRight: 4 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={pinned ? t("sidebar.settings.unpinBot") : t("sidebar.settings.pinThis")}
          accessibilityState={{ selected: pinned }}
          hitSlop={6}
          disabled={pinDisabled}
          onPress={onTogglePin}
          style={({ pressed }) => ({ minWidth: compact ? 32 : 40, minHeight: 44, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.6 : 1 })}
        >
          <Icon name="Pin" size={15} color={pinned ? theme.colors.accent : theme.colors.foregroundMuted} />
        </Pressable>
        <KebabButton
          colors={theme.colors}
          label={fmt(t("bots.row.actionsA11y"), { name: displayName })}
          onOpen={onOpenMenu}
        />
      </View>
    </View>
  );
}

/** 分栏工作台未选中 bot 时的右屏概览：统计、快捷入口与快速选 bot（新建 bot 统一走左列底部主入口，团队走左列团队视图）。 */
function BotOverviewDashboard({ theme, list, pinnedBots, pendingCount, onSelectBot, onOpenApprovals, onOpenDoctor, onOpenSettings }: {
  theme: PluginScreenProps["theme"];
  list: readonly BotListRow[];
  pinnedBots: readonly string[];
  pendingCount: number;
  onSelectBot(id: string): void;
  onOpenApprovals(): void;
  onOpenDoctor(): void;
  onOpenSettings(): void;
}) {
  const summary = summarizeBotsOverview(list);
  const preview = sortBotsForList(list.filter((b) => !b.archived), pinnedBots).slice(0, 6);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: 24, gap: 16 }}>
      <View style={{ gap: 4 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 22, fontWeight: "700" }}>{t("bots.workspace.overviewTitle")}</Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>{t("bots.workspace.overviewHint")}</Text>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        <View style={{ flex: 1, minWidth: 150, backgroundColor: theme.colors.surface1, borderRadius: 12, padding: 14, gap: 4 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: 26, fontWeight: "700" }}>{summary.activeCount}</Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{t("bots.workspace.statActive")}</Text>
          {summary.archivedCount > 0 ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{fmt(t("bots.workspace.statArchivedSub"), { count: summary.archivedCount })}</Text> : null}
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={onOpenApprovals}
          style={({ pressed }) => ({ flex: 1, minWidth: 150, backgroundColor: theme.colors.surface1, borderRadius: 12, padding: 14, gap: 4, opacity: pressed ? 0.8 : 1 })}
        >
          <Text style={{ color: pendingCount > 0 ? theme.colors.statusWarning : theme.colors.foreground, fontSize: 26, fontWeight: "700" }}>{pendingCount}</Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{t("screen.approvals.title")}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={onOpenDoctor}
          style={({ pressed }) => ({ flex: 1, minWidth: 150, backgroundColor: theme.colors.surface1, borderRadius: 12, padding: 14, gap: 4, opacity: pressed ? 0.8 : 1 })}
        >
          <Text style={{ color: summary.unmetBotCount > 0 ? theme.colors.statusWarning : theme.colors.foreground, fontSize: 26, fontWeight: "700" }}>{summary.unmetBotCount}</Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{t("bots.workspace.statUnmet")}</Text>
        </Pressable>
      </View>
      <View style={{ gap: 8 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>{t("bots.workspace.quickActions")}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button colors={theme.colors} variant="outline" icon="ShieldCheck" label={t("screen.approvals.title")} onPress={onOpenApprovals} />
          <Button colors={theme.colors} variant="outline" icon="Stethoscope" label={t("bots.doctorEntry")} onPress={onOpenDoctor} />
          <Button colors={theme.colors} variant="outline" icon="Settings2" label={t("settings.hub.title")} onPress={onOpenSettings} />
        </View>
      </View>
      {preview.length > 0 ? (
        <View style={{ gap: 8 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }}>{t("bots.workspace.pickBot")}</Text>
          <SettingsCard>
            {preview.map((bot, idx) => {
              const displayName = bot.title || bot.name || bot.id;
              const unmetCount = Object.keys(bot.unmetRequires ?? {}).length;
              return (
                <Pressable
                  key={bot.id}
                  accessibilityRole="button"
                  accessibilityLabel={displayName}
                  onPress={() => onSelectBot(bot.id)}
                  style={({ pressed }) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    padding: 10,
                    minHeight: 50,
                    borderBottomWidth: idx === preview.length - 1 ? 0 : 1,
                    borderBottomColor: theme.colors.border,
                    opacity: pressed ? 0.75 : 1,
                  })}
                >
                  <Avatar avatar={bot.avatar} size={28} dark={nativeTokens(theme.colors).dark} />
                  <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: 14, fontWeight: "500" }}>{displayName}</Text>
                  {unmetCount > 0 ? <Text style={{ color: theme.colors.statusWarning, fontSize: 11 }}>{fmt(t("bots.missingRequires"), { count: unmetCount })}</Text> : null}
                  <Icon name="ChevronRight" size={16} color={theme.colors.foregroundMuted} />
                </Pressable>
              );
            })}
          </SettingsCard>
        </View>
      ) : null}
    </ScrollView>
  );
}

/** Bots 主页面：宽屏分栏（左 300px 列表列可收成 56px 图标轨 + 右概览/团队/bot 详情），窄屏保持单栏列表跳详情路由。 */
export function BotsScreen({ theme, host, layout, params, navigation, client }: PluginScreenProps & { client: PluginClientContext }) {
  const bots = useRpcPoll(client, botsListRpc, {}, pollMs);
  const approvals = useRpcPoll(client, approvalsPendingRpc, {}, pollMs);
  const routinesPoll = useRpcPoll(client, routinesStatusRpc, { botId: null }, 30_000);
  const routineIssueMap = useMemo(() => summarizeBotRoutineIssues(routinesPoll.data?.routines ?? []), [routinesPoll.data]);
  const presets = usePresetsSettings();
  const { settings: uiSettings, commit: uiCommit } = useBotsPlusUi();
  const pinnedBots = uiSettings.status === "ready" ? uiSettings.values.pinnedBots : [];
  const listCollapsed = uiSettings.status === "ready" ? uiSettings.values.workspaceListCollapsed : false;
  const [creating, setCreating] = useState(false);
  const flags = useRpcPoll(client, flagsListRpc, { botId: null }, 30_000);
  const f24On = flags.data?.flags.find((f) => f.id === "F24")?.effective ?? false;
  const f31On = flags.data?.flags.find((f) => f.id === "F31")?.effective ?? false;
  const list = bots.data?.bots ?? [];
  const [surfaceWidth, setSurfaceWidth] = useState(0);
  const split = isSplitWorkspace(layout.compact, surfaceWidth);
  const [selectedBotId, setSelectedBotId] = useState<string | null>(() => (typeof params.botId === "string" && params.botId ? params.botId : null));
  const [paneTab, setPaneTab] = useState<WorkspacePaneTab>("overview");
  const [botQuery, setBotQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [teamsOpen, setTeamsOpen] = useState(false);
  const pendingCount = approvals.data?.cards.length ?? 0;
  const { rows, totalArchived, hiddenArchived } = visibleBotsForList(list, { query: botQuery, showArchived, pinnedBots });
  const toast = useToast();
  const menu = useMenu();

  useEffect(() => {
    if (typeof params.botId === "string" && params.botId) setSelectedBotId(params.botId);
  }, [params.botId]);

  useEffect(() => {
    if (!bots.data) return;
    setSelectedBotId((cur) => retainSelectedBot(cur, bots.data?.bots ?? []));
  }, [bots.data]);

  async function togglePin(botId: string) {
    if (uiSettings.status !== "ready") return;
    const next = togglePinnedBot(uiSettings.values.pinnedBots, botId);
    if (!uiSettings.values.pinnedBots.includes(botId) && next.length === uiSettings.values.pinnedBots.length) {
      toast.show(t("sidebar.settings.pinFull"), { variant: "warning" });
      return;
    }
    await uiCommit((v) => ({ ...v, pinnedBots: togglePinnedBot(v.pinnedBots, botId) }));
  }

  async function saveRowPreset(botId: string) {
    try {
      const r = await client.rpc(botsGetRpc, { id: botId });
      const fullBot = (r as { bot: Bot }).bot;
      const saved = await presets.commit((v) => ({ presets: [...v.presets, presetFromBot(fullBot)] }));
      if (saved) toast.show(fmt(t("presets.save.toast"), { name: fullBot.name }), { variant: "success" });
    } catch (e) {
      toast.error(errorText(e));
    }
  }

  // 命令中心/侧栏齿轮请求「新建 bot」：冷挂载消费一次 + 已在本页时订阅即时弹出。
  useEffect(() => {
    const openIfPending = () => {
      if (consumeNewBotIntent()) setCreating(true);
    };
    openIfPending();
    return subscribeNewBotIntent(openIfPending);
  }, []);

  function openSettingsHub() {
    client.openScreen({ screenId: "bots-plus-settings-screen", params: { tab: "general" } });
  }

  function showOverview() {
    setSelectedBotId(null);
    setPaneTab("overview");
  }

  function showTeamsView() {
    setSelectedBotId(null);
    setPaneTab("teams");
  }

  function handleBotCreated(botId: string, title: string) {
    setCreating(false);
    setBotQuery("");
    setShowArchived(false);
    if (split) setSelectedBotId(botId);
    else client.openScreen({ screenId: "bot-detail", params: { botId, title } });
  }

  async function toggleBotArchive(bot: BotListRow) {
    const displayName = bot.title || bot.name || bot.id;
    if (!bot.archived) {
      const ok = await confirmDialog({
        title: t("bots.archive.confirm.title"),
        message: fmt(t("bots.archive.confirm.body"), { name: displayName }),
        confirmLabel: t("bots.archive.action"),
        cancelLabel: t("editors.cancel"),
        destructive: true,
      });
      if (!ok) return;
    }
    try {
      await client.rpc(botsArchiveRpc, { id: bot.id, archived: !bot.archived });
      toast.show(fmt(bot.archived ? t("bots.unarchive.toast") : t("bots.archive.toast"), { name: displayName }), { variant: "success" });
      if (!bot.archived && uiSettings.status === "ready" && uiSettings.values.pinnedBots.includes(bot.id)) {
        await uiCommit((v) => ({ ...v, pinnedBots: v.pinnedBots.filter((id) => id !== bot.id) }));
      }
      if (!bot.archived && selectedBotId === bot.id) showOverview();
      bots.refresh();
    } catch (e) {
      toast.error(errorText(e));
    }
  }

  function pressBot(botId: string) {
    const next = resolveBotRowPress({ split, botId });
    if (next.openStandaloneDetail) {
      const bot = list.find((b) => b.id === botId);
      const displayName = bot ? bot.title || bot.name || bot.id : botId;
      client.openScreen({ screenId: "bot-detail", params: { botId, title: displayName } });
    } else if (next.selectedBotId) {
      setSelectedBotId(next.selectedBotId);
    }
  }

  const rowMenu = (bot: BotListRow, displayName: string, pinned: boolean) => (anchor: Parameters<typeof menu.open>[0]["anchor"]) =>
    menu.open({
      anchor,
      title: displayName,
      closeLabel: t("editors.menuClose"),
      entries: [
        ...(bot.archived ? [] : [{ label: pinned ? t("sidebar.settings.unpinBot") : t("sidebar.settings.pinThis"), icon: "Pin", onSelect: () => void togglePin(bot.id) }]),
        { label: t("presets.menu.save"), icon: "BookmarkPlus", onSelect: () => void saveRowPreset(bot.id) },
        {
          label: bot.archived ? t("bots.unarchive.action") : t("bots.archive.action"),
          icon: bot.archived ? "RotateCcw" : "Archive",
          destructive: !bot.archived,
          onSelect: () => void toggleBotArchive(bot),
        },
      ],
    });

  const tokens = nativeTokens(theme.colors);
  const railBots = sortBotsForList(list.filter((b) => !b.archived), pinnedBots);

  // Q60：非 Owner 协作者打开时全部 RPC 被宿主拒绝——友好权限空态替代满屏红字（fail-open：其余错误原样呈现）。
  if (isOwnerGateError(bots.error)) return <OwnerGate colors={theme.colors} error={bots.error} />;

  return (
    <View
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width;
        if (w > 0 && w !== surfaceWidth) setSurfaceWidth(w);
      }}
    >
      <>
        {split ? (
          <View style={{ flex: 1, flexDirection: "row", backgroundColor: theme.colors.surface0 }}>
            {listCollapsed ? (
              <View style={{ width: WORKSPACE_RAIL_WIDTH, backgroundColor: tokens.surfaceSidebar, borderRightWidth: 1, borderRightColor: theme.colors.border, alignItems: "center", paddingTop: 8, paddingBottom: 8, gap: 6 }}>
                <IconBoxButton theme={theme} icon="ChevronsRight" label={t("bots.workspace.expandList")} onPress={() => void uiCommit((v) => ({ ...v, workspaceListCollapsed: false }))} />
                <IconBoxButton theme={theme} icon="LayoutGrid" label={t("bots.workspace.overview")} selected={selectedBotId === null && paneTab === "overview"} onPress={showOverview} />
                <IconBoxButton theme={theme} icon="Plus" label={t("presets.new.title")} onPress={() => setCreating(true)} />
                <ScrollView style={{ flex: 1, width: "100%" }} contentContainerStyle={{ alignItems: "center", gap: 6, paddingVertical: 4 }}>
                  {railBots.map((bot) => (
                    <Pressable
                      key={bot.id}
                      accessibilityRole="button"
                      accessibilityLabel={bot.title || bot.name || bot.id}
                      accessibilityState={{ selected: selectedBotId === bot.id }}
                      onPress={() => setSelectedBotId(bot.id)}
                      style={({ pressed }) => ({
                        width: 42,
                        height: 42,
                        borderRadius: 10,
                        alignItems: "center",
                        justifyContent: "center",
                        borderWidth: 1,
                        borderColor: selectedBotId === bot.id ? theme.colors.accent : "transparent",
                        backgroundColor: selectedBotId === bot.id ? tokens.surfaceSidebarSelected : pressed ? theme.colors.surface1 : "transparent",
                      })}
                    >
                      <Avatar avatar={bot.avatar} size={28} dark={tokens.dark} />
                    </Pressable>
                  ))}
                </ScrollView>
                <IconBoxButton theme={theme} icon="ShieldCheck" label={t("screen.approvals.title")} badge={pendingCount > 0} onPress={() => client.openScreen({ screenId: "approvals" })} />
                <IconBoxButton theme={theme} icon="Settings2" label={t("settings.hub.title")} onPress={openSettingsHub} />
              </View>
            ) : (
              <View style={{ width: WORKSPACE_LIST_WIDTH, backgroundColor: tokens.surfaceSidebar, borderRightWidth: 1, borderRightColor: theme.colors.border }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, paddingTop: 10, paddingBottom: 6 }}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <SearchField colors={theme.colors} value={botQuery} onChangeText={setBotQuery} placeholder={t("bots.search.placeholder")} clearLabel={t("flags.search.clear")} />
                  </View>
                  <IconBoxButton theme={theme} icon="ChevronsLeft" label={t("bots.workspace.collapseList")} onPress={() => void uiCommit((v) => ({ ...v, workspaceListCollapsed: true }))} />
                </View>
                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, paddingHorizontal: 8, paddingBottom: 6 }}>
                  <Button colors={theme.colors} size="xs" variant={selectedBotId === null && paneTab === "overview" ? "default" : "ghost"} icon="LayoutGrid" label={t("bots.workspace.overview")} onPress={showOverview} />
                  <Button colors={theme.colors} size="xs" variant={selectedBotId === null && paneTab === "teams" ? "default" : "ghost"} icon="Users" label={t("bots.workspace.teams")} onPress={showTeamsView} />
                </View>
                {bots.error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 12, paddingHorizontal: 12 }}>{bots.error}</Text> : null}
                <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 8, paddingTop: 4, paddingBottom: 12, gap: 6 }}>
                  {bots.loading ? <Loading /> : null}
                  {bots.data && list.length === 0 ? (
                    <View style={{ alignItems: "center", paddingVertical: 24, gap: 6 }}>
                      <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{t("bots.empty.title")}</Text>
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, textAlign: "center" }}>{t("bots.empty.body")}</Text>
                    </View>
                  ) : null}
                  {list.length > 0 && rows.length === 0 ? (
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, textAlign: "center", paddingVertical: 20 }}>
                      {botQuery.trim() !== "" ? t("flags.search.empty") : t("bots.allArchivedEmpty")}
                    </Text>
                  ) : null}
                  {rows.map((bot) => {
                    const pinned = pinnedBots.includes(bot.id);
                    return (
                      <BotRowCard
                        key={bot.id}
                        theme={theme}
                        bot={bot}
                        routineIssueCount={routineIssueMap.get(bot.id) ?? 0}
                        pinned={pinned}
                        pinDisabled={uiSettings.status !== "ready"}
                        selected={selectedBotId === bot.id}
                        compact
                        onPress={() => pressBot(bot.id)}
                        onTogglePin={() => void togglePin(bot.id)}
                        onOpenMenu={rowMenu(bot, bot.title || bot.name || bot.id, pinned)}
                      />
                    );
                  })}
                  {totalArchived > 0 ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: showArchived }}
                      onPress={() => setShowArchived((v) => !v)}
                      style={({ pressed }) => ({ minHeight: 40, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 8, borderRadius: 8, backgroundColor: pressed ? theme.colors.surface1 : "transparent" })}
                    >
                      <Icon name="Archive" size={13} color={theme.colors.foregroundMuted} />
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                        {showArchived ? fmt(t("bots.archived.hideCount"), { count: hiddenArchived }) : fmt(t("bots.archived.showCount"), { count: totalArchived })}
                      </Text>
                    </Pressable>
                  ) : null}
                </ScrollView>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setCreating(true)}
                    style={({ pressed }) => ({ flex: 1, minHeight: 36, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8, borderRadius: 8, backgroundColor: pressed ? theme.colors.surface1 : "transparent" })}
                  >
                    <Icon name="Plus" size={15} color={theme.colors.foregroundMuted} />
                    <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 13 }}>{t("presets.new.title")}</Text>
                  </Pressable>
                  <IconBoxButton theme={theme} icon="ShieldCheck" label={`${t("screen.approvals.title")}${pendingCount > 0 ? ` (${pendingCount})` : ""}`} badge={pendingCount > 0} onPress={() => client.openScreen({ screenId: "approvals" })} />
                  <IconBoxButton theme={theme} icon="Stethoscope" label={t("bots.doctorEntry")} onPress={() => client.openScreen({ screenId: "doctor" })} />
                  <IconBoxButton theme={theme} icon="Settings2" label={t("settings.hub.title")} onPress={openSettingsHub} />
                </View>
              </View>
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              {resolveWorkspaceRightPane(selectedBotId, paneTab) === "bot" && selectedBotId ? (
                <BotDetailScreen
                  key={selectedBotId}
                  theme={theme}
                  host={host}
                  layout={layout}
                  params={{ botId: selectedBotId }}
                  navigation={navigation}
                  openScreen={(input) => client.openScreen(input)}
                  client={client}
                  embedded
                />
              ) : resolveWorkspaceRightPane(selectedBotId, paneTab) === "teams" ? (
                f24On ? (
                  <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: 20, gap: 12 }}>
                    <TeamsSection theme={theme} client={client} bots={list} canImportPack={f31On} pageMode />
                  </ScrollView>
                ) : (
                  <View style={{ flex: 1, backgroundColor: theme.colors.surface0, alignItems: "center", justifyContent: "center", padding: 24 }}>
                    <View style={{ maxWidth: 420, width: "100%", backgroundColor: theme.colors.surface1, borderRadius: 12, padding: 20, gap: 12, alignItems: "center" }}>
                      <Icon name="Users" size={24} color={theme.colors.foregroundMuted} />
                      <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "600" }}>{t("bots.workspace.teams")}</Text>
                      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, textAlign: "center", lineHeight: 20 }}>{t("bots.workspace.teamsOffBody")}</Text>
                      <Button
                        colors={theme.colors}
                        variant="default"
                        icon="Flag"
                        label={t("office.panel.openFlags")}
                        onPress={() => client.openScreen({ screenId: "bots-plus-settings-screen", params: { tab: "flags" } })}
                      />
                    </View>
                  </View>
                )
              ) : (
                <BotOverviewDashboard
                  theme={theme}
                  list={list}
                  pinnedBots={pinnedBots}
                  pendingCount={pendingCount}
                  onSelectBot={setSelectedBotId}
                  onOpenApprovals={() => client.openScreen({ screenId: "approvals" })}
                  onOpenDoctor={() => client.openScreen({ screenId: "doctor" })}
                  onOpenSettings={openSettingsHub}
                />
              )}
            </View>
          </View>
        ) : (
          <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: layout.compact ? 12 : 20, gap: 10 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <SearchField colors={theme.colors} value={botQuery} onChangeText={setBotQuery} placeholder={t("bots.search.placeholder")} clearLabel={t("flags.search.clear")} />
              </View>
              <Button colors={theme.colors} variant="default" icon="Plus" label={t("presets.new.title")} onPress={() => setCreating(true)} />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("settings.hub.title")}
                onPress={openSettingsHub}
                style={({ pressed }) => ({ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.6 : 1 })}
              >
                <Icon name="Settings2" size={18} color={theme.colors.foregroundMuted} />
              </Pressable>
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
              <Button
                colors={theme.colors}
                size="sm"
                variant={pendingCount > 0 ? "default" : "outline"}
                icon="ShieldCheck"
                label={pendingCount > 0 ? `${t("screen.approvals.title")} (${pendingCount})` : t("screen.approvals.title")}
                onPress={() => client.openScreen({ screenId: "approvals" })}
              />
              <Button
                colors={theme.colors}
                size="sm"
                variant="outline"
                icon="Stethoscope"
                label={t("bots.doctorEntry")}
                onPress={() => client.openScreen({ screenId: "doctor" })}
              />
              {totalArchived > 0 ? (
                <Button
                  colors={theme.colors}
                  size="sm"
                  variant={showArchived ? "secondary" : "ghost"}
                  icon="Archive"
                  label={showArchived ? fmt(t("bots.archived.hideCount"), { count: hiddenArchived }) : fmt(t("bots.archived.showCount"), { count: totalArchived })}
                  onPress={() => setShowArchived((v) => !v)}
                />
              ) : null}
            </View>
            {f24On ? (
              <View style={{ gap: 6 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: teamsOpen }}
                  onPress={() => setTeamsOpen((v) => !v)}
                  style={({ pressed }) => ({ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, borderRadius: 10, backgroundColor: pressed ? theme.colors.surface1 : "transparent" })}
                >
                  <Icon name="Users" size={16} color={theme.colors.foregroundMuted} />
                  <Text style={{ flex: 1, color: theme.colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>{t("bots.teams.toggleLabel")}</Text>
                  <Icon name={teamsOpen ? "ChevronUp" : "ChevronDown"} size={16} color={theme.colors.foregroundMuted} />
                </Pressable>
                {teamsOpen ? <TeamsSection theme={theme} client={client} bots={list} canImportPack={f31On} /> : null}
              </View>
            ) : null}
            {bots.error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{bots.error}</Text> : null}
            {approvals.error ? <Text style={{ color: theme.colors.statusWarning, fontSize: 12 }}>{fmt(t("bots.approvalsError"), { message: approvals.error })}</Text> : null}
            {bots.loading ? <Loading /> : null}
            {bots.data && list.length === 0 ? (
              <View style={{ alignItems: "center", paddingVertical: 32, gap: 6 }}>
                <Text style={{ color: theme.colors.foreground, fontSize: 14 }}>{t("bots.empty.title")}</Text>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, textAlign: "center" }}>{t("bots.empty.body")}</Text>
              </View>
            ) : null}
            {list.length > 0 && rows.length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, textAlign: "center", paddingVertical: 20 }}>
                {botQuery.trim() !== "" ? t("flags.search.empty") : t("bots.allArchivedEmpty")}
              </Text>
            ) : null}
            {rows.map((bot) => {
              const pinned = pinnedBots.includes(bot.id);
              return (
                <BotRowCard
                  key={bot.id}
                  theme={theme}
                  bot={bot}
                  routineIssueCount={routineIssueMap.get(bot.id) ?? 0}
                  pinned={pinned}
                  pinDisabled={uiSettings.status !== "ready"}
                  onPress={() => pressBot(bot.id)}
                  onTogglePin={() => void togglePin(bot.id)}
                  onOpenMenu={rowMenu(bot, bot.title || bot.name || bot.id, pinned)}
                />
              );
            })}
            {!bots.loading && list.length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, padding: 12 }}>{t("bots.empty")}</Text>
            ) : null}
          </ScrollView>
        )}
      </>
      {creating ? <NewBotSheet theme={theme} client={client} settings={presets.settings} onClose={() => setCreating(false)} onCreated={handleBotCreated} /> : null}
    </View>
  );
}

/** 新建 bot 面板（L3 §3.15）：预设 chips 单选起步（选中即 draft 预填）+ id/name/provider 三必填；
 *  其余 bot 字段走 botSchema 默认（服务端 botSchemaWithIronLaws 把关）。预设文档只读——非 ready
 *  时预设节降级为 Loading/error 文案，创建主路径不受预设文档健康状况牵连。dirty 取消确认沿
 *  teams M4（editors.dirty.*）；provider 取 providers.snapshot 目录（useModelCatalog 同源）。 */
function NewBotSheet({ theme, client, settings, onClose, onCreated }: {
  theme: PluginScreenProps["theme"];
  client: PluginClientContext;
  settings: PresetsSettingsState;
  onClose(): void;
  onCreated(botId: string, title: string): void;
}) {
  const colors = theme.colors;
  const toast = useToast();
  const catalog = useModelCatalog();
  const { settings: uiSettings } = useBotsPlusUi();
  const [draft, setDraft] = useState<NewBotDraft>(blankNewBotDraft);
  const [baseDraft, setBaseDraft] = useState<NewBotDraft>(blankNewBotDraft);
  const [seeded, setSeeded] = useState(false);
  const [touched, setTouched] = useState({ id: false, name: false, provider: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const presets = settings.status === "ready" ? settings.values.presets : [];
  // 两份本地设置文档就绪后播种一次「新建默认值」草稿并冻结脏检查基准（此后用户手改不重置基准）。
  useEffect(() => {
    if (seeded || uiSettings.status !== "ready" || settings.status === "loading") return;
    const next = seedNewBotDraft(uiSettings.values, presets);
    setDraft(next);
    setBaseDraft(next);
    setSeeded(true);
  }, [seeded, uiSettings, settings.status, presets]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseDraft);

  /** 预设单选：再点取消；name 只在空时被预填（用户手填的 name/id/provider 恒优先，preset draft 只补其余）。 */
  function selectPreset(presetId: string | null) {
    if (busy) return;
    setDraft((d) => {
      const preset = presetId !== null ? (presets.find((entry) => entry.id === presetId) ?? null) : null;
      if (preset === null) return { ...d, presetId: null };
      return { ...d, presetId, name: d.name.trim().length > 0 ? d.name : preset.draft.name };
    });
  }

  async function closeForm() {
    if (busy) return;
    if (dirty) {
      const discard = await confirmDialog({
        title: t("editors.dirty.title"),
        message: t("editors.dirty.body"),
        confirmLabel: t("editors.dirty.discard"),
        cancelLabel: t("editors.dirty.keep"),
        destructive: true,
      });
      if (!discard) return;
    }
    onClose();
  }

  async function create() {
    if (busy || newBotFormError(draft) !== null) return;
    setBusy(true);
    setError(null);
    try {
      const input = newBotInput(draft, presets);
      const r = (await client.rpc(botsCreateRpc, { bot: input })) as { bot: Bot };
      toast.show(fmt(t("presets.create.toast"), { name: input.name }), { variant: "success" });
      onCreated(r.bot.id, r.bot.title || r.bot.name || r.bot.id);
    } catch (e) {
      const message = errorText(e);
      setError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onOpenChange={(open) => { if (!open) void closeForm(); }} title={t("presets.new.title")}>
      <Modal.Content>
        <View style={{ gap: 4 }}>
          <View style={{ paddingHorizontal: 16, paddingVertical: 8, gap: 8 }}>
            <RowText colors={colors} label={t("presets.new.preset.label")} hint={t("presets.new.preset.hint")} />
            {settings.status !== "ready" ? (
              settings.status === "loading" ? <Loading /> : <Text style={{ fontSize: 13, color: colors.foregroundMuted }}>{t("presets.doc.error")}</Text>
            ) : presets.length === 0 ? (
              <Text style={{ fontSize: 13, color: colors.foregroundMuted }}>{t("presets.new.preset.none")}</Text>
            ) : (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {presets.map((preset) => (
                  <Chip key={preset.id} theme={theme} label={preset.name} selected={draft.presetId === preset.id} onPress={() => selectPreset(draft.presetId === preset.id ? null : preset.id)} />
                ))}
              </View>
            )}
          </View>
          {!seeded ? (
            <Loading />
          ) : (
            <>
              <InputField
                colors={colors}
                label={t("presets.new.id")}
                hint={t("presets.new.id.hint")}
                error={touched.id ? botIdError(draft.id) : null}
                initialValue={draft.id}
                onChangeText={(id) => setDraft((d) => ({ ...d, id }))}
                onBlur={() => setTouched((t) => ({ ...t, id: true }))}
                disabled={busy}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <InputField
                key={`name-${draft.presetId ?? "none"}`}
                colors={colors}
                label={t("presets.new.name")}
                error={touched.name && draft.name.trim().length === 0 ? t("presets.new.name.required") : null}
                initialValue={draft.name}
                onChangeText={(name) => setDraft((d) => ({ ...d, name }))}
                onBlur={() => setTouched((t) => ({ ...t, name: true }))}
                disabled={busy}
              />
              <View style={{ paddingTop: 4 }}>
                <SettingsSelect
                  label={t("bots.label.provider")}
                  hint={catalog.loading ? t("presets.new.provider.loading") : catalog.providers.length === 0 ? (catalog.error ?? t("presets.new.provider.empty")) : undefined}
                  error={touched.provider && draft.provider.trim().length === 0 ? t("presets.new.provider.required") : null}
                  value={draft.provider}
                  options={[{ label: t("presets.new.provider.placeholder"), value: "" }, ...catalog.providers.map((entry) => ({ label: entry.label, value: entry.id }))]}
                  onValueChange={(provider) => {
                    setTouched((t) => ({ ...t, provider: true }));
                    setDraft((d) => ({ ...d, provider }));
                  }}
                  disabled={busy || catalog.loading || catalog.providers.length === 0}
                />
              </View>
            </>
          )}
          {error !== null ? <View style={{ paddingHorizontal: 16 }}><Alert colors={colors} variant="error" description={error} /></View> : null}
          <View style={{ paddingHorizontal: 16, paddingVertical: 16 }}>
            <SheetFooter>
              <Button colors={colors} label={t("editors.cancel")} onPress={() => void closeForm()} variant="ghost" disabled={busy} style={{ flex: 1 }} />
              <Button colors={colors} label={t("presets.new.create")} onPress={() => void create()} variant="default" loading={busy} disabled={busy || newBotFormError(draft) !== null} style={{ flex: 1 }} />
            </SheetFooter>
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}

/** flags.list({botId}) 的轮询面（由 BotDetailScreen 持有，FlagSwitches 与 problems 行共用一份轮询）。 */
type FlagsPoll = {
  data: RpcOutput<typeof flagsListRpc> | null;
  error: string | null;
  loading: boolean;
  refresh: () => void;
};

function FlagSwitches({ theme, client, botId, flags }: { theme: PluginScreenProps["theme"]; client: PluginClientContext; botId: string; flags: FlagsPoll }) {
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  // 整组串行：并发 flags.set 会撞服务端乐观锁（getBot→updateBot 同 revision）——写期间禁用全部开关。
  async function toggle(id: string, current: boolean) {
    setBusy(true);
    try {
      await client.rpc(flagsSetRpc, { scope: "bot", botId, id, value: !current });
      flags.refresh();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const allFlags = flags.data?.flags ?? [];
  const rings = ["core", "guard", "channel", "smart"] as const;
  const q = query.trim().toLowerCase();
  const matches = (f: { id: string }) => q === "" || f.id.toLowerCase().includes(q) || t(`flags.title.${f.id}`).toLowerCase().includes(q) || t(`flags.description.${f.id}`).toLowerCase().includes(q);
  const unmetNames = (unmet: readonly string[]) => unmet.map((dep) => t(`flags.title.${dep}`)).join(t("common.listSeparator"));

  function renderSwitch(f: (typeof allFlags)[number]) {
    const unmet = f.requiresUnmet;
    return (
      <SettingsSwitch
        key={f.id}
        label={`${t(`flags.title.${f.id}`)}（${f.id}）`}
        hint={`${t(`flags.description.${f.id}`)}\n${fmt(t("flags.sourceHint"), { source: t(`common.source.${f.source}`) })}`}
        error={unmet.length > 0 ? fmt(t("flags.requiresUnmet"), { deps: unmetNames(unmet) }) : null}
        value={f.requested ?? f.effective}
        disabled={busy}
        onValueChange={(next) => {
          if (next && unmet.length > 0) {
            toast.show(fmt(t("flags.requiresUnmet"), { deps: unmetNames(unmet) }), { variant: "warning" });
            return;
          }
          void toggle(f.id, f.requested ?? f.effective);
        }}
      />
    );
  }

  const anyMainMatch = allFlags.some((f) => matches(f));
  return (
    <View style={{ gap: 12, padding: 12 }}>
      <SearchField colors={theme.colors} value={query} onChangeText={setQuery} placeholder={t("flags.search.placeholder")} clearLabel={t("flags.search.clear")} />
      {flags.error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{flags.error}</Text> : null}
      {flags.loading ? <Loading /> : null}
      {flags.data && !anyMainMatch ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, textAlign: "center", paddingVertical: 16 }}>{t("flags.search.empty")}</Text> : null}
      {rings.map((ring) => {
        const rows = allFlags.filter((f) => FLAGS.find((d) => d.id === f.id)?.ring === ring && matches(f));
        if (rows.length === 0) return null;
        return (
          <SettingsSection key={ring} title={fmt(t("flags.ringSection"), { ring: t(`common.ring.${ring}`), count: allFlags.filter((f) => FLAGS.find((d) => d.id === f.id)?.ring === ring).length })}>
            <SettingsCard>{rows.map((f) => renderSwitch(f))}</SettingsCard>
          </SettingsSection>
        );
      })}
    </View>
  );
}

// ---------------------------------------------------------------- 详情分区

/** 身份区：name/title 编辑（写路径走 useWriteQueue，错误就地 + onError 旁路 toast）。
 * U 批（flag-first 门控）：F01 关闭时整体禁用（run 早退 + Save/输入件禁用）。 */
function IdentitySection({ theme, bot, onCommit, onError, disabled: externalDisabled }: { theme: PluginScreenProps["theme"]; bot: Bot; onCommit: BotCommit; onError: (message: string) => void; disabled?: boolean }) {
  const colors = theme.colors;
  const { draft, setDraft, reset, formKey, isDirty } = useBotForm(bot, (b) => ({ name: b.name, title: b.title }));
  const { run, busy, error } = useCommitRun(onCommit, onError, externalDisabled);
  const disabled = externalDisabled || busy;
  const nameTrim = draft.name.trim();
  const invalid = nameTrim.length === 0;
  // M4（UI 评审 P1-1）：identity 草稿 dirty 时取消走 confirmDialog（双轨；web 缺桥=保守不丢稿）。
  async function cancelEdit() {
    if (isDirty) {
      const discard = await confirmDialog({
        title: t("editors.dirty.title"),
        message: t("editors.dirty.body"),
        confirmLabel: t("editors.dirty.discard"),
        cancelLabel: t("editors.dirty.keep"),
        destructive: true,
      });
      if (!discard) return;
    }
    reset();
  }
  function save() {
    if (invalid) return;
    void run((current) => ({ id: current.id, name: nameTrim, title: draft.title.trim() }));
  }
  return (
    <View key={formKey}>
      <InputField
        colors={colors}
        label={t("bots.identity.name")}
        initialValue={draft.name}
        onChangeText={(name) => setDraft((d) => ({ ...d, name }))}
        error={invalid ? t("bots.identity.name.required") : null}
        disabled={disabled}
      />
      <InputField
        colors={colors}
        label={t("bots.identity.title")}
        hint={t("bots.identity.title.hint")}
        initialValue={draft.title}
        onChangeText={(title) => setDraft((d) => ({ ...d, title }))}
        disabled={disabled}
      />
      <View style={{ paddingHorizontal: 16, paddingBottom: 16, gap: 8 }}>
        {error ? <Text accessibilityRole="alert" style={{ fontSize: 12, color: colors.statusDanger }}>{error}</Text> : null}
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button colors={colors} label={t("editors.cancel")} variant="ghost" disabled={busy} onPress={() => void cancelEdit()} />
          <Button colors={colors} label={t("editors.save")} variant="default" disabled={disabled || invalid} loading={busy} onPress={save} />
        </View>
      </View>
    </View>
  );
}

/** 技能区（只读）：skillIds 展示 + 「Needs review」态——F12 评审门的状态面无 RPC，随后续批次。 */
function SkillsSection({ theme, bot, client, canLearn }: { theme: PluginScreenProps["theme"]; bot: Bot; client: PluginClientContext; canLearn: boolean }) {
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  async function learn() {
    if (busy || !title.trim() || !body.trim()) return;
    setBusy(true);
    try {
      const { skill } = await client.rpc(librarySkillsLearnRpc, { botId: bot.id, title: title.trim(), body });
      toast.show(fmt(t("bots.skills.learn.done"), { id: skill.id }), { variant: "success" });
      setTitle("");
      setBody("");
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: 6, padding: 12 }}>
      {bot.skillIds.length === 0 ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>{t("bots.skills.empty")}</Text>
      ) : (
        bot.skillIds.map((id) => (
          <View key={id} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text style={{ flex: 1, color: theme.colors.foreground, fontSize: 13 }} numberOfLines={1} selectable>
              {id}
            </Text>
            <StatusBadge colors={theme.colors} label={t("bots.skills.needsReview")} variant="warning" />
          </View>
        ))
      )}
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{t("bots.skills.note")}</Text>
      {canLearn ? (
        <View style={{ gap: 8, marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
          <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{t("bots.skills.learn.title")}</Text>
          <FormTextArea
            colors={theme.colors}
            accessibilityLabel={t("bots.skills.learn.name")}
            placeholder={t("bots.skills.learn.name")}
            value={title}
            minHeight={44}
            editable={!busy}
            onChangeText={setTitle}
          />
          <FormTextArea
            colors={theme.colors}
            accessibilityLabel={t("bots.skills.learn.body")}
            placeholder={t("bots.skills.learn.body")}
            value={body}
            minHeight={100}
            editable={!busy}
            onChangeText={setBody}
          />
          <SheetActions>
            <Button
              colors={theme.colors}
              variant="outline"
              label={busy ? t("bots.skills.learn.busy") : t("bots.skills.learn.action")}
              loading={busy}
              disabled={busy || !title.trim() || !body.trim()}
              onPress={() => void learn()}
            />
          </SheetActions>
        </View>
      ) : null}
    </View>
  );
}

/** F04 日志面：按日查看/删除 `logs/chats/YYYY-MM-DD.md`（只读；写入由调度终态与文件工具承担）。 */
function LogsSection({ theme, bot, client, enabled }: { theme: PluginScreenProps["theme"]; bot: Bot; client: PluginClientContext; enabled: boolean }) {
  const toast = useToast();
  const days = useRpcPoll(client, memoryLogsListRpc, { botId: bot.id }, enabled ? 30_000 : null);
  const [day, setDay] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const active = day ?? days.data?.days[0] ?? null;
  useEffect(() => {
    if (!enabled || !active) return;
    let alive = true;
    setBusy(true);
    client
      .rpc(memoryLogsReadRpc, { botId: bot.id, day: active })
      .then((r) => {
        if (alive) setText(r.text);
      })
      .catch((e: unknown) => {
        if (alive) toast.error(errorText(e));
      })
      .finally(() => {
        if (alive) setBusy(false);
      });
    return () => {
      alive = false;
    };
  }, [client, bot.id, active, enabled, toast]);
  async function removeDay() {
    if (busy || !active) return;
    const ok = await confirmDialog({ title: t("bots.logs.deleteTitle"), message: t("bots.logs.deleteBody"), destructive: true });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await client.rpc(memoryLogsDeleteRpc, { botId: bot.id, day: active });
      toast.show(r.ok ? t("bots.logs.deleted") : t("bots.logs.empty"), { variant: r.ok ? "success" : "default" });
      setDay(null);
      setText("");
      days.refresh();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ padding: 12, gap: 8 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{t("bots.logs.info")}</Text>
      {(days.data?.days ?? []).length === 0 ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{t("bots.logs.empty")}</Text>
      ) : (
        <>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {(days.data?.days ?? []).map((d) => (
              <Button key={d} colors={theme.colors} variant={d === active ? "default" : "secondary"} label={d} disabled={busy} onPress={() => setDay(d)} />
            ))}
          </View>
          <FormTextArea colors={theme.colors} accessibilityLabel={active ?? ""} value={text} minHeight={200} monospace editable={false} onChangeText={() => {}} />
          <SheetActions>
            <Button colors={theme.colors} variant="secondary" label={t("bots.logs.delete")} disabled={busy} onPress={() => void removeDay()} />
          </SheetActions>
        </>
      )}
    </View>
  );
}

/** 详情审计分区：仅在该分区展开挂载时 5s 轮询 audit.tail，折叠即卸载停止轮询（M12）。 */
function AuditSection({ theme, botId, client }: { theme: PluginScreenProps["theme"]; botId: string; client: PluginClientContext }) {
  const audit = useRpcPoll(client, auditTailRpc, { n: 20 }, pollMs);
  const lines = useMemo(() => (audit.data?.lines ?? []).filter((line) => auditLineMatchesBot(line, botId)), [audit.data, botId]);
  return (
    <View style={{ gap: 2, padding: 12 }}>
      {audit.error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>{audit.error}</Text> : null}
      {lines.length === 0 && !audit.error ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>{audit.loading ? "…" : t("bots.audit.none")}</Text>
      ) : (
        lines.map((line, i) => (
          <Text key={i} {...MONO_PROPS} style={{ color: theme.colors.foregroundMuted, fontSize: 10, fontFamily: MONO_FONT, paddingVertical: 1 }} selectable>
            {line}
          </Text>
        ))
      )}
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, marginTop: 6 }}>{t("bots.usage.settingsHint")}</Text>
    </View>
  );
}

/** L4 webhook secret 轮换：新 secret 仅在内存态弹窗展示一次，关闭即清空（不持久化、不记日志）。 */
function WebhookSecretPanel({ theme, bot, client }: { theme: PluginScreenProps["theme"]; bot: Bot; client: PluginClientContext }) {
  const toast = useToast();
  const hooks = useMemo(() => bot.routines.filter((r) => "webhook" in r.schedule), [bot.routines]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ routineLabel: string; hookId: string; secret: string } | null>(null);
  if (hooks.length === 0) return null;

  async function rotate(r: Bot["routines"][number]) {
    if (busyId !== null) return;
    setBusyId(r.id);
    try {
      const res = await client.rpc(webhookRotateSecretRpc, { botId: bot.id, routineId: r.id });
      setIssued({ routineLabel: r.name || r.id, hookId: res.hookId, secret: res.secret });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusyId(null);
    }
  }

  async function copySecret(value: string) {
    try {
      await copyText(value);
      toast.show(t("bots.webhook.rotate.copied"), { variant: "success" });
    } catch (e) {
      toast.error(errorText(e));
    }
  }

  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: 8, gap: 6 }}>
      {hooks.map((r) => (
        <View key={r.id} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: 13 }}>
            {`${r.name || r.id} · ${scheduleText(r.schedule)}`}
          </Text>
          <Button
            colors={theme.colors}
            size="sm"
            variant="outline"
            label={t("bots.webhook.rotate.action")}
            disabled={busyId !== null}
            loading={busyId === r.id}
            onPress={() => void rotate(r)}
          />
        </View>
      ))}
      {issued !== null ? (
        <Modal title={t("bots.webhook.rotate.resultTitle")} open onOpenChange={(open) => { if (!open) setIssued(null); }}>
          <Modal.Content>
            <View style={{ gap: 10, paddingBottom: 8 }}>
              <Text style={{ color: theme.colors.statusWarning, fontSize: 12 }}>{t("bots.webhook.rotate.onceHint")}</Text>
              <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 12 }} selectable>
                {`${issued.routineLabel} · ${t("bots.webhook.rotate.hookId")}: ${issued.hookId}`}
              </Text>
              <Text {...MONO_PROPS} selectable style={{ color: theme.colors.foreground, fontSize: 13, fontFamily: MONO_FONT, padding: 10, backgroundColor: theme.colors.surface1 }}>
                {issued.secret}
              </Text>
              <SheetFooter>
                <Button colors={theme.colors} label={t("bots.webhook.rotate.copy")} onPress={() => void copySecret(issued.secret)} variant="default" style={{ flex: 1 }} />
                <Button colors={theme.colors} label={t("approvals.close")} onPress={() => setIssued(null)} variant="outline" style={{ flex: 1 }} />
              </SheetFooter>
            </View>
          </Modal.Content>
        </Modal>
      ) : null}
    </View>
  );
}

/** F04 记忆面：MEMORY.md/topics 查看、编辑（journal 先于写 + expectedSha 乐观锁）、按条目撤销与最近 undo。 */
function MemorySection({ theme, bot, client, enabled }: { theme: PluginScreenProps["theme"]; bot: Bot; client: PluginClientContext; enabled: boolean }) {
  const toast = useToast();
  const files = useRpcPoll(client, memoryListRpc, { botId: bot.id }, enabled ? 30_000 : null);
  const [name, setName] = useState("MEMORY.md");
  const [text, setText] = useState("");
  const [revision, setRevision] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    setBusy(true);
    client
      .rpc(memoryReadRpc, { botId: bot.id, name })
      .then((r) => {
        if (alive) { setText(r.text); setRevision(r.revision); }
      })
      .catch((e: unknown) => {
        if (alive) toast.error(errorText(e));
      })
      .finally(() => {
        if (alive) setBusy(false);
      });
    return () => {
      alive = false;
    };
  }, [client, bot.id, name, enabled, toast]);
  async function reloadFresh() {
    const fresh = await client.rpc(memoryReadRpc, { botId: bot.id, name });
    setText(fresh.text);
    setRevision(fresh.revision);
    files.refresh();
  }
  async function save() {
    if (busy || !enabled) return;
    const ok = await confirmDialog({ title: t("bots.memory.confirmTitle"), message: t("bots.memory.confirmBody") });
    if (!ok) return;
    setBusy(true);
    try {
      await client.rpc(memoryWriteRpc, { botId: bot.id, name, text, ...(revision !== undefined ? { expectedSha256: revision } : {}) });
      toast.show(t("bots.memory.saved"), { variant: "success" });
      await reloadFresh(); // 刷新 revision 与截断后真实内容
    } catch (e) {
      toast.error(errorText(e)); // CAS 冲突时保留用户草稿 text 不覆盖
    } finally {
      setBusy(false);
    }
  }
  async function undo() {
    if (busy || !enabled) return;
    setBusy(true);
    try {
      const r = await client.rpc(memoryUndoRpc, { botId: bot.id, n: 1 });
      toast.show(r.ok ? t("bots.memory.undone") : t("bots.memory.undoNone"), { variant: r.ok ? "success" : "default" });
      if (r.ok) await reloadFresh();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function undoEntry(entryId: string) {
    if (busy || !enabled) return;
    setBusy(true);
    try {
      const r = await client.rpc(memoryUndoRpc, { botId: bot.id, n: 1, entryId });
      if (r.ok) {
        toast.show(t("bots.memory.undone"), { variant: "success" });
        await reloadFresh();
      } else {
        toast.show(r.reason === "conflict" ? t("bots.memory.undoConflict") : t("bots.memory.undoNone"), { variant: "warning" });
      }
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const journal = (files.data?.journal ?? []).slice(0, 8);
  return (
    <View style={{ padding: 12, gap: 8 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{t("bots.memory.info")}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {(files.data?.files ?? []).map((f) => (
          <Button
            key={f.name}
            colors={theme.colors}
            variant={f.name === name ? "default" : "secondary"}
            label={fmt(t("bots.memory.linesChip"), { name: f.name, lines: String(f.lines) })}
            disabled={busy}
            onPress={() => setName(f.name)}
          />
        ))}
      </View>
      <FormTextArea
        colors={theme.colors}
        accessibilityLabel={name}
        value={text}
        minHeight={160}
        monospace
        editable={!busy && enabled}
        onChangeText={setText}
      />
      <SheetActions>
        <Button colors={theme.colors} variant="default" label={busy ? t("bots.memory.busy") : t("bots.memory.save")} loading={busy} disabled={!enabled || busy} onPress={() => void save()} />
        <Button colors={theme.colors} variant="secondary" label={t("bots.memory.undo")} disabled={!enabled || busy} onPress={() => void undo()} />
      </SheetActions>
      {journal.length > 0 ? (
        <View style={{ gap: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{t("bots.memory.journalTitle")}</Text>
          {journal.map((item) => (
            <View key={item.id} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <Text numberOfLines={2} style={{ flex: 1, minWidth: 200, fontSize: 12, color: theme.colors.foregroundMuted }}>
                {item.ts.slice(5, 16).replace("T", " ")} · {item.summary}
              </Text>
              <Button
                colors={theme.colors}
                size="sm"
                variant="outline"
                label={t("bots.memory.undoEntry")}
                disabled={busy || !enabled}
                onPress={() => void undoEntry(item.id)}
              />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** F26：dream 手动触发（四阶段固化；产出 diff 预览 → 审批面确认 → dream.apply 写回）。 */
function DreamSection({ theme, bot, client, enabled }: { theme: PluginScreenProps["theme"]; bot: Bot; client: PluginClientContext; enabled: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<RpcOutput<typeof dreamRunRpc> | null>(null);
  async function run() {
    if (busy || !enabled) return;
    setBusy(true);
    try {
      const r = await client.rpc(dreamRunRpc, { botId: bot.id });
      setResult(r);
      if (r.reason === "proposed") toast.show(t("bots.dream.proposed"), { variant: "success" });
      else if (r.reason === "no-changes") toast.show(t("bots.dream.nochanges"));
      else toast.error(t("bots.dream.failed"));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ padding: 12, gap: 8 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{t("bots.dream.info")}</Text>
      <SheetActions>
        <Button
          colors={theme.colors}
          variant="outline"
          label={busy ? t("bots.dream.busy") : t("bots.dream.action")}
          loading={busy}
          disabled={!enabled || busy}
          onPress={() => void run()}
        />
      </SheetActions>
      {result ? (
        <>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
            {fmt(t("bots.dream.reason"), { reason: result.reason, topics: result.topicsRead })}
          </Text>
          {result.diff ? (
            <FormTextArea colors={theme.colors} accessibilityLabel="diff" value={result.diff} minHeight={160} monospace editable={false} onChangeText={() => {}} />
          ) : null}
          {result.pruneSuggestions.length > 0 ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
              {fmt(t("bots.dream.prune"), { list: result.pruneSuggestions.join(", ") })}
            </Text>
          ) : null}
          {result.cardId ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{t("bots.dream.approvalHint")}</Text> : null}
        </>
      ) : null}
    </View>
  );
}

/** F34：nightmare 手动复盘（失败聚合 → 雷区记忆）。 */
function NightmareSection({ theme, bot, client, enabled }: { theme: PluginScreenProps["theme"]; bot: Bot; client: PluginClientContext; enabled: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  async function run() {
    if (busy || !enabled) return;
    setBusy(true);
    try {
      const r = await client.rpc(nightmareRunRpc, { botId: bot.id });
      setResult(r.ok ? fmt(t("bots.nightmare.done"), { id: r.pitfallId ?? "" }) : fmt(t("bots.nightmare.reason"), { reason: r.reason ?? "unknown" }));
      if (!r.ok) toast.error(t("bots.nightmare.failed"));
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ padding: 12, gap: 8 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{t("bots.nightmare.info")}</Text>
      <SheetActions>
        <Button
          colors={theme.colors}
          variant="outline"
          label={busy ? t("bots.nightmare.busy") : t("bots.nightmare.action")}
          loading={busy}
          disabled={!enabled || busy}
          onPress={() => void run()}
        />
      </SheetActions>
      {result ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{result}</Text> : null}
    </View>
  );
}

/** doctor.run 映射的 Needs attention 行（archived / 未 provision / 缺依赖 / 熔断）。 */
function ProblemRow({ theme, text }: { theme: PluginScreenProps["theme"]; text: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Icon name="AlertTriangle" size={14} color={theme.colors.statusWarning} />
      <Text style={{ color: theme.colors.statusWarning, fontSize: 12, flex: 1 }}>{text}</Text>
    </View>
  );
}

/** flag-first 门控提示行（02 §3.9 治理映射：flag 关闭时对应编辑区禁用并提示）。 */
export function FlagOffNote({ theme, flagId }: { theme: PluginScreenProps["theme"]; flagId: string }) {
  const title = t(`flags.title.${flagId}`);
  return <Text style={{ color: theme.colors.statusWarning, fontSize: 12, paddingHorizontal: 16, paddingTop: 12 }}>{fmt(t("bots.flag.off"), { flag: flagId, title })}</Text>;
}

/**
 * UI1：Bot 详情——分区面板（17 区块可折叠 · 五组导航）+ 8 编辑器接入。
 * 写路径统一 useWriteQueue（per-bot 串行 + 乐观锁重试）；编辑器 onError 旁路 toast。
 * 既有能力全保留：per-bot flags 开关区（FlagSwitches）、聊天入口（navigation.openAgent）。
 */
function DetailSectionRow({
  theme,
  icon,
  title,
  hint,
  onPress,
  last,
}: {
  theme: PluginScreenProps["theme"];
  icon: string;
  title: string;
  hint?: string;
  onPress(): void;
  last?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={hint ? `${title} · ${hint}` : title}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 52,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: theme.colors.border,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Icon name={icon} size={17} color={theme.colors.foregroundMuted} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "500" }}>{title}</Text>
        {hint ? <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{hint}</Text> : null}
      </View>
      <Icon name="ChevronRight" size={16} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}

export function BotDetailScreen({ theme, layout, params, navigation, client, embedded = false }: PluginScreenProps & { client: PluginClientContext; embedded?: boolean }) {
  const botId = params.botId ?? "";
  const detail = useRpcPoll(client, botsGetRpc, { id: botId }, pollMs);
  // SDK RpcOutput 是 z.input 侧（default 字段可选）；服务端 output 校验后实发全量——边界处按 output 断言。
  const bot = (detail.data?.bot ?? null) as Bot | null;
  const flags = useRpcPoll(client, flagsListRpc, { botId }, pollMs);
  const queue = useWriteQueue(client);
  const toast = useToast();
  const catalog = useModelCatalog();
  const menu = useMenu();
  // 存为预设（L3 §3.15）：详情头部 kebab → presetFromBot 投影 → 预设文档 commit 追加。
  const presets = usePresetsSettings();
  const [query, setQuery] = useState("");
  const [provisioning, setProvisioning] = useState(false);
  const [openSectionId, setOpenSectionId] = useState<string | null>(() =>
    typeof params.section === "string" && params.section ? params.section : embedded ? "basic" : null,
  );
  const [bodyWidth, setBodyWidth] = useState(0);
  useEffect(() => {
    if (typeof params.section === "string" && params.section) setOpenSectionId(params.section);
  }, [params.section]);
  // doctor.run 映射：一次性拉取（沿 DoctorScreen 手动触发语义），只取本 bot 的熔断态。
  const [doctor, setDoctor] = useState<RpcOutput<typeof doctorRunRpc> | null>(null);
  useEffect(() => {
    let alive = true;
    client
      .rpc(doctorRunRpc, {})
      .then((report) => {
        if (alive) setDoctor(report);
      })
      .catch(() => {
        // doctor 不可用不阻塞详情页：problems 降级为 bot/flags 数据推导的行。
      });
    return () => {
      alive = false;
    };
  }, [client, botId]);

  // flag-first 门控（02 §3.9 治理映射）：identity/soul/playbooks→F01、model→F03、routines→F05、
  // alwaysAllow→F09、mcp→F13；memory/dream/logs/skills/nightmare 分区内各自门控（F04/F26/F14/F34）；来源=bots.get effectiveFlags。
  const effectiveFlags = detail.data?.effectiveFlags ?? {};
  function flagOn(id: string) {
    return effectiveFlags[id] === true;
  }
  const onCommit = useCallback<BotCommit>((mutate) => queue.commit(botId, mutate), [queue, botId]);
  const onError = useCallback((message: string) => toast.error(message), [toast]);
  const canOpenAgent = typeof navigation?.openAgent === "function";

  /** 存为预设（L3 §3.15）：当前 bot 投影 draft 追加（上游 onSaveAsPreset 同构，无确认弹窗）；
   *  失败/not-ready 由 commit 内 toast（fail-visible）。 */
  async function saveAsPreset() {
    if (!bot) return;
    const saved = await presets.commit((values) => ({ presets: [...values.presets, presetFromBot(bot)] }));
    if (saved) toast.show(fmt(t("presets.save.toast"), { name: bot.name }), { variant: "success" });
  }

  async function provisionAndOpen() {
    if (!bot || provisioning) return;
    setProvisioning(true);
    try {
      const r = await client.rpc(botsSendRpc, { botId: bot.id });
      detail.refresh();
      if (navigation?.openAgent) navigation.openAgent({ agentId: r.primaryChatId });
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setProvisioning(false);
    }
  }

  function renderChatActions() {
    if (!bot || bot.archived) return null;
    const hasPrimary = Boolean(bot.primaryChatId);
    if (!hasPrimary && !bot.routineChatId) {
      return (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button colors={theme.colors} size="sm" variant="default" icon="MessageSquare" label={provisioning ? t("bots.provision.busy") : t("bots.chat.provisionAndOpen")} loading={provisioning} disabled={provisioning} onPress={() => void provisionAndOpen()} />
        </View>
      );
    }
    if (!canOpenAgent) return null;
    return (
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {bot.primaryChatId ? <Button colors={theme.colors} size="sm" variant="default" icon="MessageSquare" label={t("bots.chat.openPrimary")} onPress={() => navigation?.openAgent({ agentId: bot.primaryChatId! })} /> : null}
        {bot.routineChatId ? <Button colors={theme.colors} size="sm" variant="outline" icon="Clock" label={t("bots.chat.openRoutine")} onPress={() => navigation?.openAgent({ agentId: bot.routineChatId! })} /> : null}
      </View>
    );
  }

  async function toggleDetailArchive() {
    if (!bot) return;
    if (!bot.archived) {
      const ok = await confirmDialog({
        title: t("bots.archive.confirm.title"),
        message: fmt(t("bots.archive.confirm.body"), { name: bot.title || bot.name || bot.id }),
        confirmLabel: t("bots.archive.action"),
        cancelLabel: t("editors.cancel"),
        destructive: true,
      });
      if (!ok) return;
    }
    try {
      await client.rpc(botsArchiveRpc, { id: bot.id, archived: !bot.archived });
      toast.show(fmt(bot.archived ? t("bots.unarchive.toast") : t("bots.archive.toast"), { name: bot.title || bot.name }), { variant: "success" });
      detail.refresh();
    } catch (e) {
      toast.error(errorText(e));
    }
  }

  const problems = useMemo(() => {
    if (!bot) return [];
    const rows: string[] = [];
    if (bot.archived) rows.push(t("bots.problem.archived"));
    if (!bot.workspaceId) rows.push(t("bots.problem.noWorkspace"));
    else if (!bot.primaryChatId) rows.push(t("bots.problem.noPrimaryChat"));
    const deps = [...new Set((flags.data?.flags ?? []).flatMap((f) => f.requiresUnmet))].sort();
    if (deps.length > 0) rows.push(fmt(t("bots.problem.unmetRequires"), { deps: deps.join(t("common.listSeparator")) }));
    for (const issue of botCircuitIssues(doctor?.circuitStates, botId)) {
      rows.push(fmt(t("bots.problem.circuit"), { state: `${issue.routineId} (${issue.state})` }));
    }
    return rows;
  }, [bot, flags.data, doctor, botId]);

  function ChatLink({ label, agentId }: { label: string; agentId: string }) {
    // V 批：hitSlop 5（34pt 内容→44pt 触控）+ hover surface1（WIG）。
    const { hovered, hoverProps } = useHover();
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => navigation?.openAgent({ agentId })}
        hitSlop={5}
        {...hoverProps}
        style={({ pressed }) => ({
          borderWidth: 1,
          borderColor: theme.colors.border,
          borderRadius: 8,
          paddingVertical: 8,
          paddingHorizontal: 12,
          backgroundColor: hovered || pressed ? theme.colors.surface1 : "transparent",
        })}
      >
        <Text style={{ color: theme.colors.foreground, fontSize: 13 }}>{label}</Text>
      </Pressable>
    );
  }

  // 分区元数据（语音分区不在主列表挂载）：列表页只渲染行，进入分区后才挂载其 content。
  const sections: SectionSpec[] = bot
    ? [
        {
          id: "identity",
          group: "bot",
          title: t("bots.section.identity"),
          keywords: "identity name title 名称 显示名",
          content: (
            <>
              {!flagOn("F01") ? <FlagOffNote theme={theme} flagId="F01" /> : null}
              <IdentitySection theme={theme} bot={bot} onCommit={onCommit} onError={onError} disabled={!flagOn("F01")} />
            </>
          ),
        },
        {
          id: "basic",
          group: "bot",
          title: t("bots.section.basic"),
          keywords: "basic provider provision workspace revision revision 状态",
          content: (
            <View style={{ padding: 12 }}>
              <Row theme={theme} label={t("bots.label.id")} value={bot.id} />
              <SidebarPinRow botId={bot.id} />
              <Row theme={theme} label={t("bots.label.provider")} value={bot.provider} />
              <Row theme={theme} label={t("bots.label.model")} value={bot.model ?? t("common.value.default")} />
              <Row theme={theme} label={t("bots.label.modeId")} value={bot.modeId ?? t("common.value.default")} />
              <Row theme={theme} label={t("bots.label.thinking")} value={bot.thinkingOptionId ?? t("common.value.default")} />
              <Row theme={theme} label={t("bots.label.workspace")} value={bot.workspaceId ?? t("bots.value.notProvisioned")} tone={bot.workspaceId ? "ok" : "warn"} />
              <Row theme={theme} label={t("bots.label.primaryChat")} value={bot.primaryChatId ?? t("bots.value.notProvisioned")} tone={bot.primaryChatId ? "ok" : "warn"} />
              <Row theme={theme} label={t("bots.label.routineChat")} value={bot.routineChatId ?? t("bots.value.routineNotMigrated")} tone={bot.routineChatId ? "ok" : "warn"} />
              <Row theme={theme} label={t("bots.label.revision")} value={String(bot.revision)} />
            </View>
          ),
        },
        {
          id: "avatar",
          group: "bot",
          title: t("bots.section.avatar"),
          keywords: "avatar 头像 image seed palette shape",
          content: (
            <AvatarEditor bot={bot} onCommit={onCommit} colors={theme.colors} onError={onError} disabled={false} />
          ),
        },
        {
          id: "soul",
          group: "knowledge",
          title: t("bots.section.soul"),
          keywords: "soul 灵魂设定 persona 人格",
          content: (
            <>
              {!flagOn("F01") ? <FlagOffNote theme={theme} flagId="F01" /> : null}
              <SoulEditor bot={bot} onCommit={onCommit} colors={theme.colors} onError={onError} disabled={!flagOn("F01")} />
            </>
          ),
        },
        {
          id: "playbooks",
          group: "knowledge",
          title: t("bots.section.playbooks"),
          keywords: "playbooks 剧本 triggers 触发词 steps 步骤",
          content: (
            <>
              {!flagOn("F01") ? <FlagOffNote theme={theme} flagId="F01" /> : null}
              <PlaybooksEditor bot={bot} onCommit={onCommit} colors={theme.colors} onError={onError} disabled={!flagOn("F01")} />
            </>
          ),
        },
        {
          id: "skills",
          group: "knowledge",
          title: t("bots.section.skills"),
          keywords: "skills 技能 skillIds review 评审",
          content: <SkillsSection theme={theme} bot={bot} client={client} canLearn={flagOn("F14")} />,
        },
        {
          id: "memory",
          group: "knowledge",
          title: t("bots.section.memory"),
          keywords: "memory 记忆 MEMORY.md topics undo 撤销",
          content: (
            <>
              {!flagOn("F04") ? <FlagOffNote theme={theme} flagId="F04" /> : null}
              <MemorySection theme={theme} bot={bot} client={client} enabled={flagOn("F04")} />
            </>
          ),
        },
        {
          id: "dream",
          group: "knowledge",
          title: t("bots.section.dream"),
          keywords: "dream 固化 记忆 consolidation prune 归档 F26",
          content: (
            <>
              {!flagOn("F26") ? <FlagOffNote theme={theme} flagId="F26" /> : null}
              <DreamSection theme={theme} bot={bot} client={client} enabled={flagOn("F26")} />
            </>
          ),
        },
        {
          id: "logs",
          group: "knowledge",
          title: t("bots.section.logs"),
          keywords: "logs 日志 chats 聊天记录 每日",
          content: (
            <>
              {!flagOn("F04") ? <FlagOffNote theme={theme} flagId="F04" /> : null}
              <LogsSection theme={theme} bot={bot} client={client} enabled={flagOn("F04")} />
            </>
          ),
        },
        {
          id: "routines",
          group: "automation",
          title: fmt(t("bots.section.routines"), { count: bot.routines.length }),
          keywords: "routines 例行 schedule 计划 cron 熔断 circuit",
          content: (
            <>
              {!flagOn("F05") ? <FlagOffNote theme={theme} flagId="F05" /> : null}
              <RoutineEditor bot={bot} onCommit={onCommit} colors={theme.colors} onError={onError} disabled={!flagOn("F05")} client={client} />
              <WebhookSecretPanel key={bot.id} theme={theme} bot={bot} client={client} />
              {flagOn("F05") ? (
                <RunHistorySection theme={theme} client={client} bot={bot} onOpenAgent={canOpenAgent ? (id) => navigation?.openAgent({ agentId: id }) : undefined} />
              ) : null}
            </>
          ),
        },
        {
          id: "nightmare",
          group: "automation",
          title: t("bots.section.nightmare"),
          keywords: "nightmare 复盘 pitfall 雷区 失败",
          content: (
            <>
              {!flagOn("F34") ? <FlagOffNote theme={theme} flagId="F34" /> : null}
              <NightmareSection theme={theme} bot={bot} client={client} enabled={flagOn("F34")} />
            </>
          ),
        },
        {
          id: "model",
          group: "agent",
          title: t("bots.section.model"),
          keywords: "model 模型 provider modeId thinking 档位",
          content: (
            <>
              {!flagOn("F03") ? <FlagOffNote theme={theme} flagId="F03" /> : null}
              <ModelEditor bot={bot} onCommit={onCommit} colors={theme.colors} onError={onError} disabled={!flagOn("F03")} catalog={catalog} f10={flagOn("F10")} />
            </>
          ),
        },
        {
          id: "access",
          group: "agent",
          title: t("bots.section.access"),
          keywords: "access 访问 alwaysAllow 白名单 mcp",
          content: (
            <AccessEditor
              bot={bot}
              onCommit={onCommit}
              colors={theme.colors}
              onError={onError}
              fieldFlags={{ alwaysAllow: flagOn("F09"), mcpServerIds: flagOn("F13") }}
            />
          ),
        },
        {
          id: "flags",
          group: "agent",
          title: t("bots.section.flags"),
          keywords: "flags 开关 rings 环 特性",
          content: <FlagSwitches theme={theme} client={client} botId={botId} flags={flags} />,
        },
        {
          id: "chats",
          group: "activity",
          title: t("bots.section.chats"),
          keywords: "chats 聊天 openAgent 主聊天 例行聊天",
          content:
            !canOpenAgent ? null : bot.primaryChatId || bot.routineChatId ? (
              <View style={{ flexDirection: "row", gap: 10, flexWrap: "wrap", padding: 12 }}>
                {bot.primaryChatId ? <ChatLink label={t("bots.chat.openPrimary")} agentId={bot.primaryChatId} /> : null}
                {bot.routineChatId ? <ChatLink label={t("bots.chat.openRoutine")} agentId={bot.routineChatId} /> : null}
              </View>
            ) : (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, padding: 12 }}>{t("bots.chats.none")}</Text>
            ),
        },
        {
          id: "audit",
          group: "activity",
          title: t("bots.section.audit"),
          keywords: "audit 审计 usage 用量 tail",
          content: (
            <AuditSection theme={theme} botId={botId} client={client} />
          ),
        },
      ]
    : [];

  const filtering = query.trim().length > 0;
  const visible = filterDetailSections(sections, query);
  const openSection = openSectionId !== null ? sections.find((s) => s.id === openSectionId) ?? null : null;
  const groupLabelKey = (groupId: SectionGroup): string => GROUPS.find((g) => g.id === groupId)?.labelKey ?? "bots.group.bot";
  const twoCol = embedded && bodyWidth >= 720;

  function renderSectionRows(items: SectionSpec[], hintFor: (sec: SectionSpec) => string | undefined) {
    if (twoCol) {
      return (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
          {items.map((sec) => (
            <View key={sec.id} style={{ flexGrow: 1, flexBasis: 280, borderRadius: 12, backgroundColor: theme.colors.surface1, overflow: "hidden" }}>
              <DetailSectionRow theme={theme} icon={detailSectionIcon(sec.id)} title={sec.title} hint={hintFor(sec)} onPress={() => setOpenSectionId(sec.id)} last />
            </View>
          ))}
        </View>
      );
    }
    return (
      <SettingsCard>
        {items.map((sec, idx) => (
          <DetailSectionRow theme={theme} key={sec.id} icon={detailSectionIcon(sec.id)} title={sec.title} hint={hintFor(sec)} onPress={() => setOpenSectionId(sec.id)} last={idx === items.length - 1} />
        ))}
      </SettingsCard>
    );
  }

  // MenuProvider 由 index.client.tsx 在 screen 外层挂载（本组件体与子行共用同一 context）。
  // 独立页为分组行卡片列表；工作台嵌入态默认直达 basic 分区，目录在宽右栏双列展示。
  if (isOwnerGateError(detail.error)) return <OwnerGate colors={theme.colors} error={detail.error} />;
  return (
    <ScrollView
        style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
        contentContainerStyle={{ padding: embedded ? 16 : layout.compact ? 12 : 20, gap: 10 }}
        onLayout={(e) => { const w = e.nativeEvent.layout.width; if (w > 0 && w !== bodyWidth) setBodyWidth(w); }}
      >
        {detail.error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{detail.error}</Text> : null}
        {detail.loading ? <Loading /> : null}
        {bot && openSection ? (
          <>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Button
                colors={theme.colors}
                size="sm"
                variant="ghost"
                icon="ArrowLeft"
                label={t("bots.section.backToList")}
                onPress={() => setOpenSectionId(null)}
              />
              <Icon name={detailSectionIcon(openSection.id)} size={16} color={theme.colors.foregroundMuted} />
              <Text style={{ color: theme.colors.foreground, fontSize: 16, fontWeight: "600", flex: 1 }}>{openSection.title}</Text>
            </View>
            {renderChatActions()}
            <View style={{ backgroundColor: theme.colors.surface1, borderRadius: 12, overflow: "hidden" }}>
              {openSection.content}
            </View>
          </>
        ) : null}
        {bot && !openSection ? (
          <>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10 }}>
                <Avatar avatar={bot.avatar} size={44} dark={nativeTokens(theme.colors).dark} />
                <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 22, fontWeight: "700", flexShrink: 1 }}>{bot.title || bot.name}</Text>
              </View>
              <KebabButton
                colors={theme.colors}
                label={t("presets.menu.a11y")}
                onOpen={(anchor) =>
                  menu.open({
                    anchor,
                    title: t("presets.menu.a11y"),
                    closeLabel: t("editors.menuClose"),
                    entries: [
                      { label: t("presets.menu.save"), icon: "BookmarkPlus", onSelect: () => void saveAsPreset() },
                      {
                        label: bot.archived ? t("bots.unarchive.action") : t("bots.archive.action"),
                        icon: bot.archived ? "RotateCcw" : "Archive",
                        destructive: !bot.archived,
                        onSelect: () => void toggleDetailArchive(),
                      },
                    ],
                  })
                }
              />
            </View>
            {renderChatActions()}
            <View style={{ backgroundColor: theme.colors.surface1, borderRadius: 10, padding: 12, gap: 6 }}>
              {problems.length === 0 ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{t("bots.problem.none")}</Text>
              ) : (
                problems.map((text) => <ProblemRow key={text} theme={theme} text={text} />)
              )}
            </View>
            <SearchField
              colors={theme.colors}
              value={query}
              onChangeText={setQuery}
              placeholder={t("bots.detail.searchPlaceholder")}
              clearLabel={t("bots.detail.searchClear")}
            />
            {filtering ? (
              visible.length === 0 ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, textAlign: "center", paddingVertical: 24 }}>
                  {t("bots.detail.searchEmpty")}
                </Text>
              ) : (
                renderSectionRows(visible, (sec) => t(groupLabelKey(sec.group)))
              )
            ) : (
              GROUPS.map(({ id: groupId, labelKey }) => {
                const groupSections = sections.filter((s) => s.group === groupId);
                if (groupSections.length === 0) return null;
                return (
                  <View key={groupId} style={{ gap: 6 }}>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600", letterSpacing: 0.5, paddingHorizontal: 4 }}>
                      {t(labelKey)}
                    </Text>
                    {renderSectionRows(groupSections, (sec) => (sec.id === "basic" ? `${bot.provider} · ${bot.model ?? t("common.value.default")}` : undefined))}
                  </View>
                );
              })
            )}
          </>
        ) : null}
      </ScrollView>
  );
}
