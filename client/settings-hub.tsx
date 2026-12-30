/** Bots+ 统一设置页（参考上游只挂 1 个 settings 入口）：宽屏左竖导航双栏、窄屏顶部 Tab + 五个子设置面按 Tab 懒挂载。
 * 宿主 addSettingsScreen 无 params 且自带滚动，故该模式由宿主滚动；作为 screen 打开时（screenMode）宽屏左右各自滚动、窄屏外层包 ScrollView。 */
import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Icon, SettingsCard, SettingsSelect } from "@getpaseo/plugin/client/ui";
import type { PluginClientContext, PluginSurfaceProps } from "@getpaseo/plugin/client";
import { LOCALE_NATIVE_NAMES, t, type LocalePreference } from "../shared/locales.ts";
import { Button } from "./controls/index.ts";
import { nativeTokens } from "./controls/native.ts";
import { useModelCatalog } from "./bots-screen.tsx";
import { useBotsPlusUi } from "./use-ui-settings.ts";
import { usePresetsSettings } from "./presets-settings.tsx";
import { FlagsSettingsScreen } from "./flags-settings.tsx";
import { LibrarySettingsScreen } from "./library-settings.tsx";
import { PresetsSettingsScreen } from "./presets-settings.tsx";
import { CompatSettingsScreen } from "./compat-settings.tsx";
import { UsageReviewScreen } from "./usage-review.tsx";

import { HUB_TABS, resolveHubInitial, type HubTab } from "./hub-tabs.ts";
import { HUB_NAV_WIDTH, isVerticalHubNav } from "./workspace-layout.ts";

const TAB_LABEL_KEY: Record<HubTab, string> = {
  general: "settings.tab.general",
  flags: "screen.flags.title",
  library: "library.screen.title",
  presets: "presets.screen.title",
  compat: "compat.screen.title",
};

const TAB_ICONS: Record<HubTab, string> = {
  general: "Settings2",
  flags: "Flag",
  library: "Package",
  presets: "Bookmark",
  compat: "Layers",
};

const TAB_SUBTITLE_KEY: Record<HubTab, string> = {
  general: "settings.tabSub.general",
  flags: "settings.tabSub.flags",
  library: "settings.tabSub.library",
  presets: "settings.tabSub.presets",
  compat: "settings.tabSub.compat",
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
        <SettingsSelect
          label={t("settings.language.label")}
          hint={t("settings.language.hint")}
          value={values?.language ?? "auto"}
          options={[
            { label: t("settings.language.auto"), value: "auto" },
            { label: LOCALE_NATIVE_NAMES["zh-CN"], value: "zh-CN" },
            { label: LOCALE_NATIVE_NAMES.en, value: "en" },
          ]}
          disabled={!values}
          onValueChange={(v) => void commit((s) => ({ ...s, language: v as LocalePreference }))}
        />
      </SettingsCard>
      <View style={{ gap: 6 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>{t("settings.general.defaultsTitle")}</Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>{t("settings.general.defaultsInfo")}</Text>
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
      <View style={{ backgroundColor: theme.colors.surface1, borderRadius: 10, padding: 12 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>{t("settings.general.sidebarHint")}</Text>
      </View>
    </View>
  );
}

export interface BotsPlusSettingsHubProps extends PluginSurfaceProps {
  client: PluginClientContext;
  initialTab?: string;
  /** true 表示挂在 addScreen 下（无宿主滚动容器），外层补 ScrollView；false 挂在 addSettingsScreen 下交给宿主滚动。 */
  screenMode?: boolean;
}

export function BotsPlusSettingsHub(props: BotsPlusSettingsHubProps) {
  const { theme, layout, initialTab, screenMode = false } = props;
  const [tab, setTab] = useState<HubTab>(() => resolveHubInitial(initialTab).tab);
  const [usageOpen, setUsageOpen] = useState(() => resolveHubInitial(initialTab).openUsage);
  const [width, setWidth] = useState(0);
  const vertical = isVerticalHubNav(layout.compact, width);
  useEffect(() => {
    if (initialTab !== undefined) {
      const r = resolveHubInitial(initialTab);
      setTab(r.tab);
      if (r.openUsage) setUsageOpen(true);
    }
  }, [initialTab]);

  const pageHeader = (
    <View style={{ gap: 3, paddingHorizontal: 4, paddingBottom: 4 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 20, fontWeight: "700" }}>{t(TAB_LABEL_KEY[tab])}</Text>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>{t(TAB_SUBTITLE_KEY[tab])}</Text>
    </View>
  );

  const panels = (
    <>
      {pageHeader}
      {tab === "general" ? <GeneralSettingsPanel theme={theme} /> : null}
      {tab === "flags" ? (
        <>
          <FlagsSettingsScreen {...props} />
          <View style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 12, overflow: "hidden", marginTop: 4 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: usageOpen }}
              onPress={() => setUsageOpen((v) => !v)}
              style={({ pressed }) => ({ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14, opacity: pressed ? 0.75 : 1 })}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }}>{t("usage.screen.title")}</Text>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{t("settings.tabSub.usage")}</Text>
              </View>
              <Icon name={usageOpen ? "ChevronUp" : "ChevronDown"} size={16} color={theme.colors.foregroundMuted} />
            </Pressable>
            {usageOpen ? (
              <View style={{ borderTopWidth: 1, borderTopColor: theme.colors.border }}>
                <UsageReviewScreen {...props} />
              </View>
            ) : null}
          </View>
        </>
      ) : null}
      {tab === "library" ? <LibrarySettingsScreen {...props} /> : null}
      {tab === "presets" ? <PresetsSettingsScreen {...props} /> : null}
      {tab === "compat" ? <CompatSettingsScreen {...props} /> : null}
    </>
  );

  if (vertical) {
    const nav = (
      <View style={{ width: HUB_NAV_WIDTH, flexShrink: 0, borderRightWidth: 1, borderRightColor: theme.colors.border, backgroundColor: nativeTokens(theme.colors).surfaceSidebar, paddingHorizontal: 8, paddingTop: 16, paddingBottom: 12, gap: 2 }}>
        {HUB_TABS.map((key) => {
          const selected = tab === key;
          return (
            <Pressable
              key={key}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => setTab(key)}
              style={({ pressed }) => ({
                minHeight: 40,
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                paddingHorizontal: 10,
                borderRadius: 8,
                backgroundColor: selected ? nativeTokens(theme.colors).surfaceSidebarSelected : pressed ? theme.colors.surface1 : "transparent",
              })}
            >
              <Icon name={TAB_ICONS[key]} size={16} color={selected ? theme.colors.foreground : theme.colors.foregroundMuted} />
              <Text numberOfLines={1} style={{ flex: 1, color: selected ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: 13, fontWeight: selected ? "600" : "400" }}>
                {t(TAB_LABEL_KEY[key])}
              </Text>
            </Pressable>
          );
        })}
      </View>
    );
    if (screenMode) {
      return (
        <View style={{ flex: 1, flexDirection: "row", backgroundColor: theme.colors.surface0 }} onLayout={(e) => { const w = e.nativeEvent.layout.width; if (w > 0 && w !== width) setWidth(w); }}>
          {nav}
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: 24 }}>
            <View style={{ gap: 12 }}>{panels}</View>
          </ScrollView>
        </View>
      );
    }
    return (
      <View style={{ flexDirection: "row", alignItems: "stretch", backgroundColor: theme.colors.surface0 }} onLayout={(e) => { const w = e.nativeEvent.layout.width; if (w > 0 && w !== width) setWidth(w); }}>
        {nav}
        <View style={{ flex: 1, minWidth: 0, padding: 12 }}>
          {panels}
        </View>
      </View>
    );
  }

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
      {panels}
    </View>
  );

  if (screenMode) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }} onLayout={(e) => { const w = e.nativeEvent.layout.width; if (w > 0 && w !== width) setWidth(w); }}>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 24 }}>
          {body}
        </ScrollView>
      </View>
    );
  }
  return (
    <View style={{ backgroundColor: theme.colors.surface0 }} onLayout={(e) => { const w = e.nativeEvent.layout.width; if (w > 0 && w !== width) setWidth(w); }}>
      {body}
    </View>
  );
}
