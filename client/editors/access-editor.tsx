// client/editors/access-editor.tsx
/**
 * U3 ② → U 批：访问控制编辑器（cwd / alwaysAllow / mcpServerIds / apps）。
 * - cwd：文本（留空=null，上游兼容字段——仅存储配置，当前运行面不消费，收纳在折叠区）。
 * - alwaysAllow：列表编辑；`server/tool` 全名形态只做提示（不硬拦——放行语义在服务端
 *   审批网关），缺 server/ 前缀的条目出警告条。
 * - mcpServerIds：逗号（中英文）或逐个添加。
 * - apps：字符串列表（F30 尚未接入运行时，收纳在未接入字段折叠区）。
 * - flag-first（U 批 ②，02 §3.9 治理映射）：字段级门——alwaysAllow→F09、mcpServerIds→F13、
 *   apps→F30（cwd 在治理映射中无专属 flag，仅随编辑器整体禁用门控）。flag 关闭的字段禁用
 *   并出提示；写路径经 useCommitRun 早退兜底。列表增删即时提交（fresh current 派生 + 去重），
 *   不丢兄弟条目。
 */
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Icon, SettingsCard } from "@getpaseo/plugin/client/ui";
import { Alert, InputField } from "../controls/index.ts";
import type { Colors } from "../controls/native.ts";
import { t } from "../../shared/locales.ts";
import { fmt } from "./form-logic.ts";
import { CommitError, StringListField, useCommitRun, type EditorBaseProps } from "./common.tsx";
import { fieldGateNote } from "../field-gate-note.ts";

/** 字段级 flag-first 门（false=该字段禁用+提示）；cwd 无专属 flag，不在此列。 */
export interface AccessFieldFlags {
  alwaysAllow: boolean;
  mcpServerIds: boolean;
  apps: boolean;
}

export interface AccessEditorProps extends EditorBaseProps {
  fieldFlags?: AccessFieldFlags;
}

export function AccessEditor({ bot, onCommit, colors, onError, disabled: externalDisabled, fieldFlags }: AccessEditorProps) {
  const { run, busy, error } = useCommitRun(onCommit, onError, externalDisabled);
  const disabled = externalDisabled || busy;
  const alwaysAllowOn = fieldFlags?.alwaysAllow ?? true;
  const mcpOn = fieldFlags?.mcpServerIds ?? true;
  const appsOn = fieldFlags?.apps ?? true;

  function addAlwaysAllow(entries: string[]) {
    void run((current) => ({ id: current.id, alwaysAllow: appendUnique(current.alwaysAllow, entries) }));
  }

  function addMcpServerIds(entries: string[]) {
    void run((current) => ({ id: current.id, mcpServerIds: appendUnique(current.mcpServerIds, entries) }));
  }

  function addApps(entries: string[]) {
    void run((current) => ({ id: current.id, apps: appendUnique(current.apps, entries) }));
  }

  // cwd 草稿化（advisor-2 R6：per-keystroke 提交=每字符一次 bots.update 审计/快照噪声+busy 期丢字）；失焦提交。
  const [cwdDraft, setCwdDraft] = useState(bot.cwd ?? "");
  const [compatOpen, setCompatOpen] = useState(false);
  const cwdPathInvalid = cwdDraft.trim().length > 0 && !cwdDraft.trim().startsWith("/");
  function commitCwd() {
    if (cwdPathInvalid) return; // 非法路径不落盘（错误已就地显示——advisor-2 收口 1）
    const trimmed = cwdDraft.trim();
    if (trimmed === (bot.cwd ?? "")) return;
    void run((current) => ({ id: current.id, cwd: trimmed.length > 0 ? trimmed : null }));
  }
  // 切 bot 重播种（宿主复用 screen 实例时残留上一 bot 的 cwd 会在失焦写错 bot——advisor-2 收口 1）
  useEffect(() => {
    setCwdDraft(bot.cwd ?? "");
  }, [bot.id]); // eslint-disable-line react-hooks/exhaustive-deps -- bot.id 为播种键

  const badShape = bot.alwaysAllow.filter((entry) => !entry.includes("/"));

  return (
    <SettingsCard>
      <StringListField
        colors={colors}
        label={t("access.alwaysAllow")}
        hint={t("access.alwaysAllow.hint")}
        gateNote={fieldGateNote("F09", alwaysAllowOn)}
        entries={bot.alwaysAllow}
        addPlaceholder="server/tool"
        disabled={disabled || !alwaysAllowOn}
        onAdd={addAlwaysAllow}
        onRemove={(entry) => void run((current) => ({ id: current.id, alwaysAllow: current.alwaysAllow.filter((item) => item !== entry) }))}
      />
      {badShape.length > 0 ? <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}><Alert colors={colors} variant="warning" description={fmt(t("access.alwaysAllow.badShape"), { entries: badShape.join(", ") })} /></View> : null}
      <StringListField
        colors={colors}
        label={t("access.mcpServerIds")}
        hint={t("access.mcpServerIds.hint")}
        gateNote={fieldGateNote("F13", mcpOn)}
        entries={bot.mcpServerIds}
        splitCommas
        disabled={disabled || !mcpOn}
        onAdd={addMcpServerIds}
        onRemove={(entry) => void run((current) => ({ id: current.id, mcpServerIds: current.mcpServerIds.filter((item) => item !== entry) }))}
      />
      <View style={{ borderTopWidth: 1, borderTopColor: colors.border }}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: compatOpen }}
          onPress={() => setCompatOpen((v) => !v)}
          style={({ pressed }) => ({ minHeight: 44, flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 10, opacity: pressed ? 0.7 : 1 })}
        >
          <Text style={{ flex: 1, color: colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>{t("access.compatFields.toggle")}</Text>
          <Icon name={compatOpen ? "ChevronUp" : "ChevronDown"} size={16} color={colors.foregroundMuted} />
        </Pressable>
        {compatOpen ? (
          <View>
            <InputField
              key={bot.id}
              colors={colors}
              label={t("access.cwd")}
              hint={t("access.cwd.hint")}
              initialValue={bot.cwd ?? ""}
              onChangeText={setCwdDraft}
              onEndEditing={commitCwd}
              error={cwdPathInvalid ? t("access.cwd.invalid") : null}
              disabled={disabled}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <StringListField
              colors={colors}
              label={t("access.apps")}
              hint={t("access.apps.hint")}
              gateNote={fieldGateNote("F30", appsOn)}
              entries={bot.apps}
              disabled={disabled || !appsOn}
              onAdd={addApps}
              onRemove={(entry) => void run((current) => ({ id: current.id, apps: current.apps.filter((item) => item !== entry) }))}
            />
          </View>
        ) : null}
      </View>
      <View style={{ paddingHorizontal: 16, paddingBottom: 16 }}>
        <CommitError colors={colors} error={error} />
      </View>
    </SettingsCard>
  );
}

/** 追加并去重（保持既有顺序）。 */
function appendUnique(list: readonly string[], entries: readonly string[]): string[] {
  return [...list, ...entries.filter((entry) => !list.includes(entry))];
}
