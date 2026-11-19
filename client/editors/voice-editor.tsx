// client/editors/voice-editor.tsx
/**
 * U3 ②：语音编辑器（voiceSchema：name + readReplies）。
 * U 批如实降级（09）：SDK 0.15.2 无 speech 枚举面（无语音设备/音色枚举 RPC，也无试听播放面）——
 * **不实现假下拉/假试听**：voice.name 为自由文本（留空=null 默认），hint 说明；readReplies
 * 开关即时提交。待上游补枚举/播放面再收敛为真下拉+试听（届时改本文件 + OVERVIEW 限制段）。
 */
import { View } from "react-native";
import { SettingsCard } from "@getpaseo/plugin/client/ui";
import { InputField, Switch } from "../controls/index.ts";
import { t } from "../../shared/locales.ts";
import { CommitError, EditorFooter, useBotForm, useCommitRun, type EditorBaseProps } from "./common.tsx";

export function VoiceEditor({ bot, onCommit, colors, onError, disabled: externalDisabled }: EditorBaseProps) {
  const { draft, setDraft, reset, formKey, isDirty } = useBotForm(bot, (b) => b.voice.name ?? "");
  // U 批（F29 门控修正）：同 avatar-editor——disabled 贯通运行器与 Save。
  const { run, busy, error } = useCommitRun(onCommit, onError, externalDisabled);
  const disabled = externalDisabled || busy;

  function save() {
    const name = draft.trim();
    void run((current) => ({ id: current.id, voice: { ...current.voice, name: name.length > 0 ? name : null } }));
  }

  return (
    <SettingsCard>
      <View key={formKey}>
        <InputField
          colors={colors}
          label={t("voice.name")}
          hint={t("voice.name.hint")}
          initialValue={draft}
          onChangeText={(name) => setDraft(name)}
          disabled={disabled}
        />
      </View>
      <View style={{ paddingHorizontal: 16, paddingVertical: 16 }}>
        <Switch
          colors={colors}
          label={t("voice.readReplies")}
          value={bot.voice.readReplies}
          disabled={disabled}
          onValueChange={(readReplies) => void run((current) => ({ id: current.id, voice: { ...current.voice, readReplies } }))}
        />
      </View>
      <View style={{ paddingHorizontal: 16, paddingBottom: 16, gap: 8 }}>
        <CommitError colors={colors} error={error} />
        <EditorFooter colors={colors} busy={busy} disabled={externalDisabled} isDirty={isDirty} onCancel={reset} onSave={save} />
      </View>
    </SettingsCard>
  );
}
