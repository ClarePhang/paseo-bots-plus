// client/editors/model-editor.tsx
/**
 * U3 ② → U 批升级：模型编辑器（provider/model/modeId/thinkingOptionId/providerOptions）。
 * - 级联目录（U 批 ⑤，沿 vendor AgentSections.ModelSection）：catalog 由调用方传入
 *   （bots-screen useModelCatalog：providers.snapshot() 一次取全量——enabled provider 列表 +
 *   每 provider models（含 thinkingOptions/isDefault）/modes/defaultModeId）。editor 保持纯 props。
 *   catalog 缺省/加载失败/该 provider 未发现（daemon 懒发现未完成）→ 对应字段退回自由文本（不锁死）。
 * - 级联语义：换 provider → 清 model/thinking、modeId 取该 provider defaultModeId；
 *   换 model → 清 thinking（thinking 选项跟随所选 model，缺省取 isDefault model 的）。
 * - provider/model 自由文本输入仍保留（catalog 不可用时的降级面；bot 现值不在目录时并入选项，防丢）。
 *   R 批 ③：catalog.loading=true（懒发现未完成）→ 有目录的字段对缺数据渲染「目录加载中…」
 *   占位行；落定仍空 → 退自由文本 InputField（旧行为）。
 * - R 批 ⑤（F10 clamp 对齐，f10 由调用方传 effectiveFlags）：mode 下拉按 safeModeId 过滤
 *   危险/未知档位；providerOptions 增键限定 policy-gate 白名单（未知键拒加+提示）；既有
 *   不合规 modeId / 键显示警告条（不静默）。F10 关 → 全部行为不变。
 * - providerOptions：键值编辑（添加/移除即时提交；改值=删了重加）。值按字面收敛：
 *   true/false→布尔、数字串→数字、其余→字符串（rpcTimeoutMs 类数字键需要）。
 *   F10 clamp 允许值提示见 providerOptions.hint（键白名单文案）；服务端错误经 onCommit reject
 *   就地回显（CommitError）。
 * - flag-first（U 批）：F03 关闭时调用方传 disabled=true——run 早退 + Save/输入件全禁用。
 */
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Icon, SettingsCard, TextInput } from "@getpaseo/plugin/client/ui";
import { Button, InputField, StackedRow } from "../controls/index.ts";
import type { Colors } from "../controls/native.ts";
import { t } from "../../shared/locales.ts";
import { PROVIDER_OPTION_ALLOWLIST, safeModeId } from "../../shared/policy-gate.ts";
import { coerceOptionValue, fmt } from "./form-logic.ts";
import { ChipSelect, CommitError, EditorFooter, useBotForm, useCommitRun, type EditorBaseProps } from "./common.tsx";

export interface ProviderModelOption {
  id: string;
  label: string;
  isDefault: boolean;
  /** 该 model 的思考档位（daemon 未发现时为空数组）。 */
  thinkingOptions: readonly { id: string; label: string }[];
}

export interface ProviderCatalogEntry {
  id: string;
  /** 展示名（entry.label ?? provider）；非 ready 附状态后缀。 */
  label: string;
  models: readonly ProviderModelOption[];
  modes: readonly { id: string; label: string }[];
  defaultModeId: string | null;
}

export interface ModelCatalog {
  loading: boolean;
  /** snapshot() 失败原因（下拉降级为自由文本，不阻塞编辑器）。 */
  error: string | null;
  providers: readonly ProviderCatalogEntry[];
}

export interface ModelEditorProps extends EditorBaseProps {
  /** providers.snapshot() 级联目录；不传=全自由文本（旧行为）。 */
  catalog?: ModelCatalog;
  /** F10（审批网关）生效（BotDetailScreen 按 effectiveFlags 传入）：mode 选项按
   * safeModeId 过滤、providerOptions 键限定白名单、既有不合规值显示警告条。缺省=false。 */
  f10?: boolean;
}

interface ModelDraft {
  provider: string;
  model: string;
  modeId: string;
  thinkingOptionId: string;
}

/** 目录懒发现进行中：缺数据字段的占位行（R 批 ③）——替代「空白 chips/盲填自由文本」。 */
function CatalogLoadingRow({ colors }: { colors: Colors }) {
  return <Text style={{ fontSize: 12, color: colors.foregroundMuted, paddingHorizontal: 16, paddingVertical: 4 }}>{t("model.catalog.loading")}</Text>;
}

function optionValueText(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value) ?? String(value);
}

export function ModelEditor({ bot, onCommit, colors, onError, disabled: externalDisabled, catalog, f10 = false }: ModelEditorProps) {
  const { draft, setDraft, reset, formKey } = useBotForm(bot, (b) => ({
    provider: b.provider,
    model: b.model ?? "",
    modeId: b.modeId ?? "",
    thinkingOptionId: b.thinkingOptionId ?? "",
  }));
  // U 批（flag-first 门控）：disabled 传入 useCommitRun 早退 + EditorFooter 禁用（F03 由调用方传入）。
  const { run, busy, error } = useCommitRun(onCommit, onError, externalDisabled);
  const disabled = externalDisabled || busy;
  const [optionKey, setOptionKey] = useState("");
  const [optionValue, setOptionValue] = useState("");

  const providerInvalid = draft.provider.trim().length === 0;
  const provider = draft.provider.trim();
  const catalogUsable = catalog !== undefined && catalog.error === null;
  // R 批 ③：目录仍在懒发现（waitForReady 未落定）→ 有目录的编辑器对缺数据的字段渲染
  // 「目录加载中…」，而不是退自由文本让用户在半就绪目录上盲填。
  const catalogLoading = catalogUsable && catalog.loading;
  const entry = catalogUsable ? catalog.providers.find((p) => p.id === provider) ?? null : null;
  const models = entry?.models ?? [];
  const selectedModel = models.find((m) => m.id === draft.model.trim()) ?? null;
  const thinkingOptions = selectedModel?.thinkingOptions.length
    ? selectedModel.thinkingOptions
    : models.find((m) => m.isDefault)?.thinkingOptions ?? [];
  // R 批 ⑤a（F10 clamp 对齐）：mode 选项按 safeModeId 的 safe 语义过滤——危险/未知档位
  // 不渲染（F10 关时 safeModeId 恒等，行为不变）。
  const modes = entry ? entry.modes.filter((mode) => safeModeId(provider, mode.id, f10) === mode.id) : [];
  // bot 现值不在目录（未发现/未启用）时并入选项，保证当前值可选且不被级联清掉。
  const providerOptions =
    catalogUsable && catalog.providers.length > 0
      ? [
          ...catalog.providers.map((p) => ({ value: p.id, label: p.label })),
          ...(catalog.providers.some((p) => p.id === provider) || provider === "" ? [] : [{ value: provider, label: fmt(t("model.provider.custom"), { provider }) }]),
        ]
      : null;
  const modelOptions = entry
    ? [
        ...models.map((m) => ({ value: m.id, label: m.label })),
        ...(models.some((m) => m.id === draft.model.trim()) || draft.model.trim() === "" ? [] : [{ value: draft.model.trim(), label: draft.model.trim() }]),
      ]
    : null;

  // R 批 ⑤b（F10 clamp 对齐）：providerOptions 增删键限定为 policy-gate 白名单；
  // 既有不合规键与不安全 modeId 不静默——显示警告条（服务端会剥离/拒绝）。
  const keyAllowed = (key: string) => PROVIDER_OPTION_ALLOWLIST[provider]?.[key] === true;
  const keyRejected = f10 && optionKey.trim().length > 0 && !keyAllowed(optionKey.trim());
  const unsafeKeys = f10 ? Object.keys(bot.providerOptions).filter((key) => !keyAllowed(key)) : [];
  const modeUnsafe = f10 && draft.modeId.trim().length > 0 && safeModeId(provider, draft.modeId.trim(), f10) !== draft.modeId.trim();

  function pickProvider(provider: string) {
    if (provider.trim() === draft.provider.trim()) return; // 同值点击不清级联（advisor-2 R7：误存丢配置）
    const next = catalog?.providers.find((p) => p.id === provider) ?? null;
    // vendor 级联语义：换 provider 清 model/thinking，modeId 取该 provider 的 defaultModeId。
    setDraft((d) => ({ ...d, provider, model: "", thinkingOptionId: "", modeId: next?.defaultModeId ?? "" }));
  }

  function pickModel(model: string) {
    if (model === draft.model) return; // 同值不清 thinking
    // vendor 级联语义：换 model 清 thinking（选项跟随新 model）。
    setDraft((d) => ({ ...d, model, thinkingOptionId: "" }));
  }

  function save() {
    if (providerInvalid) return;
    const model = draft.model.trim();
    const modeId = draft.modeId.trim();
    const thinkingOptionId = draft.thinkingOptionId.trim();
    void run((current) => ({
      id: current.id,
      provider: draft.provider.trim(),
      model: model.length > 0 ? model : null,
      modeId: modeId.length > 0 ? modeId : null,
      thinkingOptionId: thinkingOptionId.length > 0 ? thinkingOptionId : null,
    }));
  }

  function addOption() {
    const key = optionKey.trim();
    if (key.length === 0) return;
    // R 批 ⑤b：F10 生效时白名单外的键拒加（提示条已就位，Add 按钮同禁）。
    if (f10 && !keyAllowed(key)) return;
    const value = coerceOptionValue(optionValue);
    setOptionKey("");
    setOptionValue("");
    void run((current) => ({ id: current.id, providerOptions: { ...current.providerOptions, [key]: value } }));
  }

  function removeOption(key: string) {
    void run((current) => {
      const next = { ...current.providerOptions };
      delete next[key];
      return { id: current.id, providerOptions: next };
    });
  }

  const optionEntries = Object.entries(bot.providerOptions);

  return (
    <SettingsCard>
      <View key={formKey}>
        {catalog?.error ? <Text style={{ fontSize: 12, color: colors.statusWarning, paddingHorizontal: 16 }}>{fmt(t("model.catalog.error"), { message: catalog.error })}</Text> : null}
        {providerOptions ? (
          <StackedRow colors={colors} label={t("model.provider")}>
            {/* provider 列表在懒发现期间已完整（status 后缀标注），保持可选。 */}
            <ChipSelect colors={colors} value={draft.provider} options={providerOptions} disabled={disabled} onChange={pickProvider} />
          </StackedRow>
        ) : catalogLoading ? (
          <CatalogLoadingRow colors={colors} />
        ) : (
          <InputField
            colors={colors}
            label={t("model.provider")}
            error={providerInvalid ? t("model.provider.required") : null}
            initialValue={draft.provider}
            onChangeText={(provider) => setDraft((d) => ({ ...d, provider }))}
            disabled={disabled}
            autoCapitalize="none"
            autoCorrect={false}
          />
        )}
        {providerInvalid && providerOptions ? <Text style={{ fontSize: 12, color: colors.statusDanger, paddingHorizontal: 16 }}>{t("model.provider.required")}</Text> : null}
        {modelOptions && models.length > 0 ? (
          <StackedRow colors={colors} label={t("model.model")} hint={t("model.model.hint")}>
            <ChipSelect
              colors={colors}
              value={draft.model}
              options={[{ value: "", label: t("common.value.default") }, ...modelOptions]}
              disabled={disabled}
              onChange={pickModel}
            />
          </StackedRow>
        ) : catalogLoading ? (
          <CatalogLoadingRow colors={colors} />
        ) : (
          <InputField
            colors={colors}
            label={t("model.model")}
            hint={t("model.model.hint")}
            initialValue={draft.model}
            onChangeText={(model) => setDraft((d) => ({ ...d, model }))}
            disabled={disabled}
            autoCapitalize="none"
            autoCorrect={false}
          />
        )}
        {modes.length > 0 ? (
          <StackedRow colors={colors} label={t("model.modeId")} hint={t("model.modeId.hint")}>
            <ChipSelect
              colors={colors}
              value={draft.modeId}
              options={[{ value: "", label: t("common.value.default") }, ...modes.map((mode) => ({ value: mode.id, label: mode.label }))]}
              disabled={disabled}
              onChange={(modeId) => setDraft((d) => ({ ...d, modeId }))}
            />
          </StackedRow>
        ) : catalogLoading ? (
          <CatalogLoadingRow colors={colors} />
        ) : (
          <InputField
            colors={colors}
            label={t("model.modeId")}
            hint={t("model.modeId.hint")}
            initialValue={draft.modeId}
            onChangeText={(modeId) => setDraft((d) => ({ ...d, modeId }))}
            disabled={disabled}
            autoCapitalize="none"
            autoCorrect={false}
          />
        )}
        {modeUnsafe ? (
          <Text accessibilityRole="alert" style={{ fontSize: 12, color: colors.statusWarning, paddingHorizontal: 16 }}>
            {fmt(t("model.modeId.unsafe"), { mode: draft.modeId.trim(), provider })}
          </Text>
        ) : null}
        {thinkingOptions.length > 0 ? (
          <StackedRow colors={colors} label={t("model.thinkingOptionId")} hint={t("model.thinkingOptionId.hint")}>
            <ChipSelect
              colors={colors}
              value={draft.thinkingOptionId}
              options={[{ value: "", label: t("common.value.default") }, ...thinkingOptions.map((option) => ({ value: option.id, label: option.label }))]}
              disabled={disabled}
              onChange={(thinkingOptionId) => setDraft((d) => ({ ...d, thinkingOptionId }))}
            />
          </StackedRow>
        ) : catalogLoading ? (
          <CatalogLoadingRow colors={colors} />
        ) : (
          <InputField
            colors={colors}
            label={t("model.thinkingOptionId")}
            hint={t("model.thinkingOptionId.hint")}
            initialValue={draft.thinkingOptionId}
            onChangeText={(thinkingOptionId) => setDraft((d) => ({ ...d, thinkingOptionId }))}
            disabled={disabled}
            autoCapitalize="none"
            autoCorrect={false}
          />
        )}
      </View>
      <StackedRow colors={colors} label={t("model.providerOptions")} hint={t("model.providerOptions.hint")}>
        {unsafeKeys.length > 0 ? (
          <Text accessibilityRole="alert" style={{ fontSize: 12, color: colors.statusWarning }}>
            {fmt(t("model.providerOptions.unsafeKeys"), { keys: unsafeKeys.join("、") })}
          </Text>
        ) : null}
        {optionEntries.length === 0 ? <Text style={{ fontSize: 13, color: colors.foregroundMuted }}>{t("model.providerOptions.empty")}</Text> : null}
        <View style={{ gap: 4 }}>
          {optionEntries.map(([key, value]) => (
            <View key={key} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text numberOfLines={1} style={{ fontSize: 13, color: colors.foreground }}>{key}</Text>
              <Text numberOfLines={1} ellipsizeMode="middle" style={{ flex: 1, minWidth: 0, fontSize: 13, color: colors.foregroundMuted }}>
                {optionValueText(value)}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={fmt(t("editors.removeA11y"), { value: key })}
                disabled={disabled}
                hitSlop={8}
                onPress={() => removeOption(key)}
                style={{ padding: 4 }}
              >
                <Icon name="X" size={14} color={colors.foregroundMuted} />
              </Pressable>
            </View>
          ))}
        </View>
        {optionEntries.length > 0 ? <Text style={{ fontSize: 12, color: colors.foregroundMuted }}>{t("model.providerOptions.editHint")}</Text> : null}
        {keyRejected ? (
          <Text accessibilityRole="alert" style={{ fontSize: 12, color: colors.statusWarning }}>
            {fmt(t("model.providerOptions.keyNotAllowed"), { key: optionKey.trim(), provider })}
          </Text>
        ) : null}
        <View style={{ gap: 8 }}>
          <TextInput
            accessibilityLabel={t("model.providerOptions.keyPlaceholder")}
            value={optionKey}
            onChangeText={setOptionKey}
            placeholder={t("model.providerOptions.keyPlaceholder")}
            placeholderTextColor={colors.foregroundMuted}
            editable={!disabled}
            autoCapitalize="none"
            autoCorrect={false}
            style={{ height: 32, paddingHorizontal: 12, borderRadius: 6, borderWidth: 1, borderColor: "transparent", backgroundColor: colors.surface2, color: colors.foreground, fontSize: 13 }}
          />
          <TextInput
            accessibilityLabel={t("model.providerOptions.valuePlaceholder")}
            value={optionValue}
            onChangeText={setOptionValue}
            onSubmitEditing={addOption}
            placeholder={t("model.providerOptions.valuePlaceholder")}
            placeholderTextColor={colors.foregroundMuted}
            editable={!disabled}
            autoCapitalize="none"
            autoCorrect={false}
            style={{ height: 32, paddingHorizontal: 12, borderRadius: 6, borderWidth: 1, borderColor: "transparent", backgroundColor: colors.surface2, color: colors.foreground, fontSize: 13 }}
          />
          <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
            <Button colors={colors} label={t("editors.add")} onPress={addOption} variant="outline" disabled={disabled || optionKey.trim().length === 0 || keyRejected} />
          </View>
        </View>
      </StackedRow>
      <View style={{ paddingHorizontal: 16, paddingBottom: 16, gap: 8 }}>
        <CommitError colors={colors} error={error} />
        <EditorFooter colors={colors} busy={busy} saveDisabled={providerInvalid} disabled={externalDisabled} onCancel={reset} onSave={save} />
      </View>
    </SettingsCard>
  );
}
