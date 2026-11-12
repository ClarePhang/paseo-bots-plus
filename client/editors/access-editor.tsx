// client/editors/access-editor.tsx
/**
 * U3 ② → U 批：访问控制编辑器（cwd / alwaysAllow / mcpServerIds / apps）。
 * - cwd：文本（留空=null，上游兼容字段——本插件聊天/例行固定在插件 workspace 内运行，
 *   该值暂不被运行面消费；跨 host 分派（F32）启用后才有运行语义）。
 * - alwaysAllow：列表编辑；`server/tool` 全名形态只做提示（不硬拦——放行语义在服务端
 *   审批网关），缺 server/ 前缀的条目出警告条。
 * - mcpServerIds：逗号（中英文）或逐个添加。
 * - apps：字符串列表。
 * - flag-first（U 批 ②，02 §3.9 治理映射）：字段级门——alwaysAllow→F09、mcpServerIds→F13、
 *   apps→F30（cwd 在治理映射中无专属 flag，仅随编辑器整体禁用门控）。flag 关闭的字段禁用
 *   并出提示；写路径经 useCommitRun 早退兜底。列表增删即时提交（fresh current 派生 + 去重），
 *   不丢兄弟条目。
 */
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { SettingsCard } from "@getpaseo/plugin/client/ui";
import { Alert, InputField } from "../controls/index.ts";
import type { Colors } from "../controls/native.ts";
import { t } from "../../shared/locales.ts";
import { fmt } from "./form-logic.ts";
import { CommitError, StringListField, useCommitRun, type EditorBaseProps } from "./common.tsx";
import type { ReactNode } from "react";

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
      <View style={{ paddingHorizontal: 16, paddingTop: 16 }}>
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
      </View>
      <FieldGate colors={colors} flagId="F09" on={alwaysAllowOn}>
        <StringListField
          colors={colors}
          label={t("access.alwaysAllow")}
          hint={t("access.alwaysAllow.hint")}
          entries={bot.alwaysAllow}
          addPlaceholder="server/tool"
          disabled={disabled || !alwaysAllowOn}
          onAdd={addAlwaysAllow}
          onRemove={(entry) => void run((current) => ({ id: current.id, alwaysAllow: current.alwaysAllow.filter((item) => item !== entry) }))}
        />
        {badShape.length > 0 ? <View style={{ paddingHorizontal: 16 }}><Alert colors={colors} variant="warning" description={fmt(t("access.alwaysAllow.badShape"), { entries: badShape.join(", ") })} /></View> : null}
      </FieldGate>
      <FieldGate colors={colors} flagId="F13" on={mcpOn}>
        <StringListField
          colors={colors}
          label={t("access.mcpServerIds")}
          hint={t("access.mcpServerIds.hint")}
          entries={bot.mcpServerIds}
          splitCommas
          disabled={disabled || !mcpOn}
          onAdd={addMcpServerIds}
          onRemove={(entry) => void run((current) => ({ id: current.id, mcpServerIds: current.mcpServerIds.filter((item) => item !== entry) }))}
        />
      </FieldGate>
      <FieldGate colors={colors} flagId="F30" on={appsOn}>
        <StringListField
          colors={colors}
          label={t("access.apps")}
          hint={t("access.apps.hint")}
          entries={bot.apps}
          disabled={disabled || !appsOn}
          onAdd={addApps}
          onRemove={(entry) => void run((current) => ({ id: current.id, apps: current.apps.filter((item) => item !== entry) }))}
        />
      </FieldGate>
      <View style={{ paddingHorizontal: 16, paddingBottom: 16 }}>
        <CommitError colors={colors} error={error} />
      </View>
    </SettingsCard>
  );
}

/** 字段级 flag 门的面：off 时该字段禁用 + 顶部提示行（flag-first：编辑面不得在 flag off 时可用）。 */
function FieldGate({ colors, flagId, on, children }: { colors: Colors; flagId: string; on: boolean; children: ReactNode }) {
  return (
    <>
      {!on ? <Text style={{ color: colors.statusWarning, fontSize: 12, paddingHorizontal: 16, paddingTop: 12 }}>{fmt(t("access.field.off"), { flag: flagId })}</Text> : null}
      {children}
    </>
  );
}

/** 追加并去重（保持既有顺序）。 */
function appendUnique(list: readonly string[], entries: readonly string[]): string[] {
  return [...list, ...entries.filter((entry) => !list.includes(entry))];
}
