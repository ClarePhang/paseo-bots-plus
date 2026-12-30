// client/editors/avatar-editor.tsx
/**
 * U3 ② → U 批：头像编辑器（纯 avatarSchema 字段，02-design §3.9）。
 * - seed：文本（随保存按钮提交）+ 重摇（随机种子，即时提交并回填输入）。
 * - palette：数字色板选一（null=自动），即时提交——序号由 client/avatar.tsx 渲染器映射
 *   （U 批 ⑦ 渲染器落地后与 PALETTE_COUNT 对齐：0..11 与自动）。
 * - shape：circle/rounded/square 三选，即时提交。
 * - imageUrl：http(s) 正则校验（不合法禁存）+ 清除（置 null，即时提交）。
 * - flag-first（U 批）：F29 关闭时调用方传 disabled=true——run 早退 + Save/全部控件禁用。
 */
import { useState } from "react";
import { View } from "react-native";
import { SettingsCard } from "@getpaseo/plugin/client/ui";
import { Button, InputField, SheetActions, StackedRow } from "../controls/index.ts";
import { t } from "../../shared/locales.ts";
import { PALETTE_COUNT } from "../avatar.tsx";
import { ChipSelect, CommitError, EditorFooter, useBotForm, useCommitRun, type EditorBaseProps } from "./common.tsx";

const URL_PATTERN = /^https?:\/\/\S+$/i;

/** 宿主全局：crypto.randomUUID（RN Hermes 无保证，运行时探测）。 */
const host = globalThis as unknown as { crypto?: { randomUUID?: () => string } };

function paletteOptions(): readonly { value: number | null; label: string }[] {
  return [
    { value: null, label: t("avatar.palette.auto") },
    ...Array.from({ length: PALETTE_COUNT }, (_, index) => ({ value: index, label: String(index) })),
  ];
}

function shapeOptions(): readonly { value: "circle" | "rounded" | "square"; label: string }[] {
  return [
    { value: "circle", label: t("avatar.shape.circle") },
    { value: "rounded", label: t("avatar.shape.rounded") },
    { value: "square", label: t("avatar.shape.square") },
  ];
}

export function AvatarEditor({ bot, onCommit, colors, onError, disabled: externalDisabled }: EditorBaseProps) {
  const { draft, setDraft, reset, remount, formKey, isDirty } = useBotForm(bot, (b) => ({ seed: b.avatar.seed, imageUrl: b.avatar.imageUrl ?? "" }));
  // U 批（F29 门控修正）：disabled 传入 useCommitRun 早退 + EditorFooter 禁用——输入件 disabled
  // 只挡交互，重摇/清除/色板/形状的即时提交与 Save 都要在运行器/按钮层再拦。
  const { run, busy, error } = useCommitRun(onCommit, onError, externalDisabled);
  const disabled = externalDisabled || busy;
  const urlInvalid = draft.imageUrl.trim().length > 0 && !URL_PATTERN.test(draft.imageUrl.trim());

  function save() {
    if (urlInvalid) return;
    const seed = draft.seed.trim();
    const imageUrl = draft.imageUrl.trim();
    void run((current) => ({ id: current.id, avatar: { ...current.avatar, seed, imageUrl: imageUrl.length > 0 ? imageUrl : null } }));
  }

  function reroll() {
    const seed = randomSeed();
    setDraft((d) => ({ ...d, seed }));
    remount(); // InputField 非受控：重挂以显示新种子。
    void run((current) => ({ id: current.id, avatar: { ...current.avatar, seed } }));
  }

  function clearImageUrl() {
    setDraft((d) => ({ ...d, imageUrl: "" }));
    remount();
    void run((current) => ({ id: current.id, avatar: { ...current.avatar, imageUrl: null } }));
  }

  return (
    <SettingsCard>
      <View key={formKey}>
        <InputField
          colors={colors}
          label={t("avatar.seed")}
          initialValue={draft.seed}
          onChangeText={(seed) => setDraft((d) => ({ ...d, seed }))}
          disabled={disabled}
        />
      </View>
      <SheetActions>
        <Button colors={colors} label={t("avatar.seed.reroll")} icon="RefreshCw" variant="outline" disabled={disabled} onPress={reroll} />
      </SheetActions>
      <StackedRow colors={colors} label={t("avatar.palette")}>
        <ChipSelect
          colors={colors}
          value={bot.avatar.palette}
          options={paletteOptions()}
          disabled={disabled}
          onChange={(palette) => void run((current) => ({ id: current.id, avatar: { ...current.avatar, palette } }))}
        />
      </StackedRow>
      <StackedRow colors={colors} label={t("avatar.shape")}>
        <ChipSelect
          colors={colors}
          value={bot.avatar.shape}
          options={shapeOptions()}
          disabled={disabled}
          onChange={(shape) => void run((current) => ({ id: current.id, avatar: { ...current.avatar, shape } }))}
        />
      </StackedRow>
      <View key={`url-${formKey}`}>
        <InputField
          colors={colors}
          label={t("avatar.imageUrl")}
          hint={t("avatar.imageUrl.hint")}
          error={urlInvalid ? t("avatar.imageUrl.invalid") : null}
          initialValue={draft.imageUrl}
          onChangeText={(imageUrl) => setDraft((d) => ({ ...d, imageUrl }))}
          disabled={disabled}
          autoCapitalize="none"
          autoCorrect={false}
        />
      </View>
      <SheetActions>
        <Button colors={colors} label={t("avatar.imageUrl.clear")} variant="ghost" disabled={disabled} onPress={clearImageUrl} />
      </SheetActions>
      <View style={{ paddingHorizontal: 16, paddingBottom: 16, gap: 8 }}>
        <CommitError colors={colors} error={error} />
        <EditorFooter colors={colors} busy={busy} saveDisabled={urlInvalid} disabled={externalDisabled} isDirty={isDirty} onCancel={reset} onSave={save} />
      </View>
    </SettingsCard>
  );
}

/** 随机种子：crypto.randomUUID 可用时取短段，否则 Math.random 兜底（RN Hermes 无保证）。 */
function randomSeed(): string {
  const uuid = host.crypto?.randomUUID?.();
  if (uuid) return `bot-${uuid.slice(0, 8)}`;
  return `bot-${Math.random().toString(36).slice(2, 10)}`;
}
