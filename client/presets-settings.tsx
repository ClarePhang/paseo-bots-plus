// Presets 设置面（L3，02-design §3.15）：宿主 useSettings(botsPlusPresets) 插件级文档的管理面。
// 形态照抄上游 paseo-bots@0.2.0 BotsSettings 的 Presets 节（SettingsSection 组级 info + SettingsCard
// + 空态 CardNote + SettingsAction 删除 confirm destructive）；组级 info+行内 hint 口径沿 flags-settings。
// 写路径=usePresetsSettings 串行 commit 队列（上游 useBotSettings.commit 同构：revision 冲突
// reload 重试 3 次，toast fail-visible）；bots-screen「存为预设」与本面删除共用同一队列语义。
// host 设置面自带滚动（同 FlagsSettingsScreen/CompatSettingsScreen，不套 ScrollView）。
import { useRef } from "react";
import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useSettings } from "@getpaseo/plugin/client";
import type { SettingsState } from "@getpaseo/plugin/client";
import { Loading, SettingsAction, SettingsCard, SettingsSection, useToast } from "@getpaseo/plugin/client/ui";
import { View } from "react-native";
import { presetsSettings, type PresetEntry, type PresetsValues } from "../shared/settings-presets.ts";
import { t } from "../shared/locales.ts";
import { CardNote } from "./controls/index.ts";
import { confirmDialog } from "./controls/native.ts";
import { fmt } from "./editors/index.ts";

/**
 * 预设文档读写钩子：settings 状态 + 串行 commit 队列（上游 useBotSettings.commit 逐行同构）——
 * 每次写读 latest revision，冲突 reload 后重试 ≤3 次；重试耗尽/not-ready 走 toast（fail-visible）。
 * 多写入面（bot 详情存预设、设置页删除）各自实例的队列 + revision 乐观锁防互踩。
 */
/** 预设 settings 文档状态（SDK SettingsState）：bots-screen 新建面板只读消费（presets 列表）。 */
export type PresetsSettingsState = SettingsState<typeof presetsSettings.schema>;

export function usePresetsSettings() {
  const settings = useSettings(presetsSettings);
  const toast = useToast();
  const latest = useRef(settings);
  latest.current = settings;
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const commit = (mutate: (values: PresetsValues) => PresetsValues): Promise<boolean> => {
    const run = async (): Promise<boolean> => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const current = latest.current;
        if (current.status !== "ready") {
          toast.error(t("presets.doc.error"));
          return false;
        }
        if (await current.save(mutate(current.values), current.revision)) {
          // 让 hook 先渲染新 revision，下一个排队写才能读到它（上游同款让路）。
          const { promise, resolve } = Promise.withResolvers<void>();
          setTimeout(resolve, 0);
          await promise;
          return true;
        }
        await current.reload();
        const { promise: retryGap, resolve: gapResolve } = Promise.withResolvers<void>();
        setTimeout(gapResolve, 50);
        await retryGap;
      }
      toast.error(latest.current.saveError ?? t("presets.doc.error"));
      return false;
    };
    const result = queue.current.then(run);
    queue.current = result.catch(() => false);
    return result;
  };

  return { settings, commit };
}

/** 设置 → 插件 → 预设：预设列表 + 删除确认（上游 Presets SettingsSection 同款形态）。 */
export function PresetsSettingsScreen({ theme }: PluginSurfaceProps) {
  const colors = theme.colors;
  const { settings, commit } = usePresetsSettings();
  const toast = useToast();
  if (settings.status !== "ready") {
    return (
      <View style={{ gap: 12, paddingVertical: 8 }}>
        {settings.status === "loading" ? <Loading /> : <CardNote colors={colors} text={t("presets.doc.error")} />}
      </View>
    );
  }
  const presets = settings.values.presets;

  /** 删除=只删模板条目，已由它创建的 bot 不受影响（confirm destructive → commit filter → toast）。 */
  async function removePreset(preset: PresetEntry) {
    const ok = await confirmDialog({
      title: t("presets.delete.title"),
      message: fmt(t("presets.delete.body"), { name: preset.name }),
      confirmLabel: t("presets.delete.action"),
      cancelLabel: t("editors.cancel"),
      destructive: true,
    });
    if (!ok) return;
    const saved = await commit((current) => ({ presets: current.presets.filter((entry) => entry.id !== preset.id) }));
    if (saved) toast.show(fmt(t("presets.delete.toast"), { name: preset.name }), { variant: "success" });
  }

  return (
    <View style={{ gap: 12, paddingVertical: 8 }}>
      <SettingsSection title={t("presets.screen.title")} info={t("presets.section.info")}>
        <SettingsCard>
          {presets.length === 0 ? <CardNote colors={colors} text={t("presets.empty")} /> : null}
          {presets.map((preset) => (
            <SettingsAction
              key={preset.id}
              label={preset.name}
              hint={preset.draft.title || preset.draft.description || undefined}
              actionLabel={t("presets.delete.action")}
              onPress={() => void removePreset(preset)}
            />
          ))}
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}
