/** Bots+ 统一设置页（批 M，参考上游只挂 1 个 settings 入口）：Tab 分段 + 常规面板 + 五个子设置面按 Tab 懒挂载。
 * 宿主 addSettingsScreen 无 params，故纯壳不自带 ScrollView（宿主设置页自带滚动）；作为 screen 打开时由外层包 ScrollView。 */
import { useEffect, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { SettingsCard, SettingsSelect, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import type { PluginClientContext, PluginSurfaceProps } from "@getpaseo/plugin/client";
import { t } from "../shared/locales.ts";
import { Button } from "./controls/index.ts";
import { useModelCatalog } from "./bots-screen.tsx";
import { useBotsPlusUi } from "./use-ui-settings.ts";
import { usePresetsSettings } from "./presets-settings.tsx";
import { FlagsSettingsScreen } from "./flags-settings.tsx";
import { LibrarySettingsScreen } from "./library-settings.tsx";
import { PresetsSettingsScreen } from "./presets-settings.tsx";
import { CompatSettingsScreen } from "./compat-settings.tsx";
import { UsageReviewScreen } from "./usage-review.tsx";

import { HUB_TABS, type HubTab } from "./hub-tabs.ts";

const TAB_LABEL_KEY: Record<HubTab, string> = {
  general: "settings.tab.general",
  flags: "screen.flags.title",
  library: "library.screen.title",
  presets: "presets.screen.title",
  compat: "compat.screen.title",
  usage: "usage.screen.title",
};

function GeneralSettingsPanel({ theme }: { theme: PluginSurfaceProps["theme"] }) {
  const { settings, commit } = useBotsPlusUi();
  const values = settings.status === "ready" ? settings.values : null;
  const catalog = useModelCatalog();
  const presetsState = usePresetsSettings();
  const presets = presetsState.settings.status === "ready" ? presetsState.settings.values.presets : [];

  const providerOptions = [
    { label: t("settings.general.defaultProviderAuto"), value: "" },
    ...catalog.providers.map((entry) => ({ label: entry.label, value: entry.id })),
    ...(values && values.defaultProvider && !catalog.providers.some((p) => p.id === values.defaultProvider)
      ? [{ label: values.defaultProvider, value: values.defaultProvider }]
      : []),
  ];

  return (
    <View style={{ gap: 14 }}>
      <SettingsCard>
        <SettingsSwitch
          label={t("sidebar.settings.showShortcuts")}
          hint={t("sidebar.settings.showShortcutsHint")}
          value={values?.showShortcuts ?? true}
          disabled={!values}
          onValueChange={(v) => void commit((s) => ({ ...s, showShortcuts: v }))}
        />
        <SettingsSelect
          label={t("sidebar.settings.pinnedOpen")}
          value={values?.pinnedOpen ?? "detail"}
          options={[
            { label: t("sidebar.settings.openDetail"), value: "detail" },
            { label: t("sidebar.settings.openChat"), value: "chat" },
          ]}
          disabled={!values}
          onValueChange={(v) => void commit((s) => ({ ...s, pinnedOpen: v }))}
        />
      </SettingsCard>
      <View style={{ gap: 6 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{t("settings.general.defaultsInfo")}</Text>
        <SettingsCard>
          <SettingsSelect
            label={t("settings.general.defaultProvider")}
            hint={catalog.error ?? undefined}
            value={values?.defaultProvider ?? ""}
            options={providerOptions}
            disabled={!values || catalog.loading}
            onValueChange={(v) => void commit((s) => ({ ...s, defaultProvider: v }))}
          />
          <SettingsSelect
            label={t("settings.general.defaultPreset")}
            value={values?.defaultPresetId ?? ""}
            options={[
              { label: t("settings.general.noDefaultPreset"), value: "" },
              ...presets.map((entry) => ({ label: entry.name, value: entry.id })),
            ]}
            disabled={!values}
            onValueChange={(v) => void commit((s) => ({ ...s, defaultPresetId: v }))}
          />
        </SettingsCard>
      </View>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{t("settings.general.sidebarHint")}</Text>
    </View>
  );
}

export interface BotsPlusSettingsHubProps extends PluginSurfaceProps {
  client: PluginClientContext;
  initialTab?: HubTab;
  /** true 表示挂在 addScreen 下（无宿主滚动容器），外层补 ScrollView；false 挂在 addSettingsScreen 下交给宿主滚动。 */
  screenMode?: boolean;
}

export function BotsPlusSettingsHub(props: BotsPlusSettingsHubProps) {
  const { theme, initialTab, screenMode = false } = props;
  const [tab, setTab] = useState<HubTab>(initialTab ?? "general");
  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  const body = (
    <View style={{ gap: 12, padding: 12 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {HUB_TABS.map((key) => (
          <Button
            key={key}
            colors={theme.colors}
            size="sm"
            variant={tab === key ? "default" : "outline"}
            label={t(TAB_LABEL_KEY[key])}
            onPress={() => setTab(key)}
          />
        ))}
      </View>
      {tab === "general" ? <GeneralSettingsPanel theme={theme} /> : null}
      {tab === "flags" ? <FlagsSettingsScreen {...props} /> : null}
      {tab === "library" ? <LibrarySettingsScreen {...props} /> : null}
      {tab === "presets" ? <PresetsSettingsScreen {...props} /> : null}
      {tab === "compat" ? <CompatSettingsScreen {...props} /> : null}
      {tab === "usage" ? <UsageReviewScreen {...props} /> : null}
    </View>
  );

  if (screenMode) {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ paddingBottom: 24 }}>
        {body}
      </ScrollView>
    );
  }
  return <View style={{ backgroundColor: theme.colors.surface0 }}>{body}</View>;
}
