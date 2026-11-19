// client/editors/soul-editor.tsx
/**
 * U3 ②：灵魂设定编辑器（bot.soul，多行）。
 * 字节预算手动按 UTF-8 计（client 禁 DOM；TextEncoder 是 DOM/Node 全局，RN Hermes 侧
 * 无保证——不用）：24KB UI 预算（上游前端校验水位），>80% 变黄提示；>64KiB（服务端
 * botSchema soul 上限）禁存 + 错误条。写入仍以服务端校验为准。
 */
import { View } from "react-native";
import { SettingsCard } from "@getpaseo/plugin/client/ui";
import { Alert, SectionMeta, TextAreaField } from "../controls/index.ts";
import { t } from "../../shared/locales.ts";
import { SOUL_HARD_BYTES, SOUL_WARN_BYTES, fmt, utf8ByteLength } from "./form-logic.ts";
import { CommitError, EditorFooter, useBotForm, useCommitRun, type EditorBaseProps } from "./common.tsx";

export { SOUL_WARN_BYTES, SOUL_HARD_BYTES, utf8ByteLength };

export function SoulEditor({ bot, onCommit, colors, onError, disabled: externalDisabled }: EditorBaseProps) {
  const { draft, setDraft, reset, isDirty } = useBotForm(bot, (b) => b.soul);
  // U 批（flag-first 门控）：disabled 传入 useCommitRun 早退 + EditorFooter 禁用（F01 由调用方传入）。
  const { run, busy, error } = useCommitRun(onCommit, onError, externalDisabled);
  const disabled = externalDisabled || busy;
  const bytes = utf8ByteLength(draft);
  const overHard = bytes > SOUL_HARD_BYTES;
  const overWarn = !overHard && bytes > SOUL_WARN_BYTES * 0.8;
  const percent = Math.round((bytes / SOUL_WARN_BYTES) * 100);

  function save() {
    if (overHard) return;
    void run((current) => ({ id: current.id, soul: draft }));
  }

  return (
    <SettingsCard>
      <TextAreaField
        colors={colors}
        label={t("soul.title")}
        hint={t("soul.hint")}
        minHeight={140}
        value={draft}
        onChangeText={setDraft}
        editable={!disabled}
      />
      <View style={{ paddingHorizontal: 16, paddingBottom: 16, gap: 8 }}>
        <SectionMeta
          colors={colors}
          text={fmt(t("soul.budget"), { bytes, percent })}
          tone={overHard ? "danger" : overWarn ? "warning" : undefined}
        />
        {overHard ? <Alert colors={colors} variant="error" title={t("soul.budget.exceeded")} /> : overWarn ? <Alert colors={colors} variant="warning" title={t("soul.budget.warn")} /> : null}
        <CommitError colors={colors} error={error} />
        <EditorFooter colors={colors} busy={busy} saveDisabled={overHard} disabled={externalDisabled} isDirty={isDirty} onCancel={reset} onSave={save} />
      </View>
    </SettingsCard>
  );
}
