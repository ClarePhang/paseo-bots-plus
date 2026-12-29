/** 左侧栏 Bots+ 入口：主行（待批角标与侧栏设置齿轮）、置顶 bot 行与入口设置弹窗（含新建 bot / 完整设置出口）。 */
import { openExternalUrl, usePaseo, type PluginClientContext, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { Icon, Modal, SettingsCard, SettingsSelect, SettingsSwitch, SidebarRow, useToast } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { approvalsPendingRpc, botsListRpc } from "../shared/contracts.ts";
import { t } from "../shared/locales.ts";
import { fmt } from "./editors/form-logic.ts";
import { Button } from "./controls/index.ts";
import { stateColor } from "./office-view.tsx";
import { BOT_LABEL, botOf, crewState } from "./model.ts";
import { useCrew } from "./crew-state.ts";
import { DEFAULT_BOTS_PLUS_UI, MAX_SIDEBAR_PINS, mainChatAgentId, summarizeBotStates, togglePinnedBot, type PinnedDotState } from "./sidebar-settings.ts";
import { useBotsPlusUi } from "./use-ui-settings.ts";
import { useRpcPoll } from "./use-rpc-poll.ts";
import { requestNewBotIntent } from "./workspace-layout.ts";

function dotColor(theme: PluginSidebarItemProps["theme"], s: PinnedDotState): string {
  if (s === "idle") return theme.colors.foregroundMuted;
  return stateColor(theme, s);
}

function SettingsGear({ theme, onPress }: { theme: PluginSidebarItemProps["theme"]; onPress(): void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("sidebar.settings.title")}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => ({ minWidth: 32, minHeight: 32, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.6 : 1 })}
    >
      <Icon name="Settings2" size={15} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}

export function BotsPlusSidebarItem(props: PluginSidebarItemProps & { client: PluginClientContext }) {
  const { theme, client, currentScreen, openScreen } = props;
  const paseo = usePaseo();
  const toast = useToast();
  const { settings, commit } = useBotsPlusUi();
  const values = settings.status === "ready" ? settings.values : DEFAULT_BOTS_PLUS_UI;
  const [gearOpen, setGearOpen] = useState(false);

  const pinnedIds = values.pinnedBots;
  const bots = useRpcPoll(client, botsListRpc, {}, pinnedIds.length > 0 || gearOpen ? 30_000 : null);
  const approvals = useRpcPoll(client, approvalsPendingRpc, {}, 10_000);
  const crew = useCrew(paseo, pinnedIds.length > 0);

  const botList = useMemo(() => (bots.data?.bots ?? []).filter((b) => !b.archived), [bots.data]);
  const pinnedBots = useMemo(
    () => pinnedIds.map((id) => botList.find((b) => b.id === id)).filter((b): b is NonNullable<typeof b> => Boolean(b)),
    [pinnedIds, botList],
  );

  const dotStateByBot = useMemo(() => {
    const out = new Map<string, PinnedDotState>();
    for (const bot of pinnedBots) {
      const states: string[] = [];
      for (const agent of crew.agents.values()) {
        if (botOf(agent) === bot.id) {
          states.push(crewState(agent));
        }
      }
      out.set(bot.id, summarizeBotStates(states));
    }
    return out;
  }, [pinnedBots, crew.agents]);

  const screenId = currentScreen?.screenId ?? null;
  const onBots = screenId === "bots" || screenId === "bot-detail" || screenId === "approvals" || screenId === "doctor";
  const pendingCount = approvals.data?.cards.length ?? 0;
  const pinnedActive = pinnedBots.some((b) => screenId === "bot-detail" && currentScreen?.params.botId === b.id);

  const openPinned = (botId: string) => {
    const chatId = values.pinnedOpen === "chat" ? mainChatAgentId(botId, crew.agents.values(), BOT_LABEL) : null;
    if (values.pinnedOpen === "chat" && chatId) {
      void openExternalUrl(`paseo://h/${encodeURIComponent(props.host.id)}/agent/${encodeURIComponent(chatId)}`);
      return;
    }
    openScreen({ screenId: "bot-detail", params: { botId } });
  };

  async function togglePin(botId: string) {
    const next = togglePinnedBot(values.pinnedBots, botId);
    if (!values.pinnedBots.includes(botId) && next.length === values.pinnedBots.length) {
      toast.show(t("sidebar.settings.pinFull"), { variant: "warning" });
      return;
    }
    await commit((v) => ({ ...v, pinnedBots: togglePinnedBot(v.pinnedBots, botId) }));
  }

  return (
    <>
      <SidebarRow
        id="bots"
        icon="Bot"
        label="Bots+"
        active={onBots && !pinnedActive}
        onPress={() => openScreen({ screenId: "bots" })}
        trailing={
          <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
            {pendingCount > 0 ? (
              <View
                accessibilityLabel={fmt(t("sidebar.pendingBadgeA11y"), { count: pendingCount })}
                style={{
                  minWidth: 20,
                  paddingHorizontal: 6,
                  paddingVertical: 2,
                  borderRadius: 10,
                  backgroundColor: theme.colors.statusWarning,
                  alignItems: "center",
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: "700", color: theme.colors.surface0 }}>{pendingCount}</Text>
              </View>
            ) : null}
            <SettingsGear theme={theme} onPress={() => setGearOpen(true)} />
          </View>
        }
      />
      {pinnedBots.map((bot) => {
        const dot = dotStateByBot.get(bot.id) ?? "idle";
        return (
          <SidebarRow
            key={bot.id}
            id={`pin:${bot.id}`}
            icon="Pin"
            label={bot.name || bot.title || bot.id}
            active={screenId === "bot-detail" && currentScreen?.params.botId === bot.id}
            onPress={() => openPinned(bot.id)}
            trailing={
              <View
                accessibilityLabel={t(`crew.state.${dot}`)}
                style={{ width: 10, height: 10, borderRadius: 5, marginRight: 8, backgroundColor: dotColor(theme, dot) }}
              />
            }
          />
        );
      })}
      <Modal
        title={t("sidebar.settings.title")}
        open={gearOpen}
        onOpenChange={(open) => {
          if (!open) setGearOpen(false);
        }}
      >
        <Modal.Content>
          <ScrollView style={{ maxHeight: 520 }} contentContainerStyle={{ gap: 12, paddingBottom: 12 }}>
            <SettingsCard>
              <SettingsSelect
                label={t("sidebar.settings.pinnedOpen")}
                value={values.pinnedOpen}
                options={[
                  { label: t("sidebar.settings.openDetail"), value: "detail" },
                  { label: t("sidebar.settings.openChat"), value: "chat" },
                ]}
                onValueChange={(v) => void commit((s) => ({ ...s, pinnedOpen: v }))}
              />
            </SettingsCard>
            <View style={{ gap: 6 }}>
              <Text style={{ fontSize: 12, color: theme.colors.foregroundMuted }}>
                {`${t("sidebar.settings.pinnedList")} (${values.pinnedBots.length}/${MAX_SIDEBAR_PINS})`}
              </Text>
              {botList.length === 0 ? (
                <Text style={{ fontSize: 13, color: theme.colors.foregroundMuted }}>{t("bots.empty.title")}</Text>
              ) : (
                botList.map((b) => (
                  <Button
                    key={b.id}
                    colors={theme.colors}
                    variant={values.pinnedBots.includes(b.id) ? "secondary" : "outline"}
                    label={values.pinnedBots.includes(b.id) ? `✓ ${b.name || b.id}` : b.name || b.id}
                    disabled={settings.status !== "ready"}
                    onPress={() => void togglePin(b.id)}
                  />
                ))
              )}
            </View>
            {settings.status === "error" || settings.status === "invalid" ? (
              <Text style={{ fontSize: 12, color: theme.colors.statusDanger }}>{settings.error}</Text>
            ) : null}
            <View style={{ gap: 8, paddingTop: 4 }}>
              <Button
                colors={theme.colors}
                variant="default"
                icon="Plus"
                label={t("bots.command.newBot")}
                onPress={() => {
                  setGearOpen(false);
                  requestNewBotIntent();
                  openScreen({ screenId: "bots" });
                }}
              />
              <Button
                colors={theme.colors}
                variant="outline"
                icon="Settings2"
                label={t("settings.hub.title")}
                onPress={() => {
                  setGearOpen(false);
                  openScreen({ screenId: "bots-plus-settings-screen", params: { tab: "general" } });
                }}
              />
            </View>
          </ScrollView>
        </Modal.Content>
      </Modal>
    </>
  );
}

/** Bot 详情基本信息里的「在左侧栏固定」开关。 */
export function SidebarPinRow({ botId }: { botId: string }) {
  const toast = useToast();
  const { settings, commit } = useBotsPlusUi();
  const values = settings.status === "ready" ? settings.values : null;
  const checked = values ? values.pinnedBots.includes(botId) : false;
  return (
    <SettingsSwitch
      label={t("sidebar.settings.pinThis")}
      hint={t("sidebar.settings.pinThisHint")}
      value={checked}
      disabled={!values}
      onValueChange={() => {
        if (!values) return;
        const next = togglePinnedBot(values.pinnedBots, botId);
        if (!checked && next.length === values.pinnedBots.length) {
          toast.show(t("sidebar.settings.pinFull"), { variant: "warning" });
          return;
        }
        void commit((v) => ({ ...v, pinnedBots: togglePinnedBot(v.pinnedBots, botId) }));
      }}
    />
  );
}
