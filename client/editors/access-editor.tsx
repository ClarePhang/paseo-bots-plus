// client/editors/access-editor.tsx
/**
 * U3 ② → U 批：访问控制编辑器（alwaysAllow / mcpServerIds）。
 * - alwaysAllow：列表编辑；`server/tool` 全名形态只做提示（不硬拦——放行语义在服务端
 *   审批网关），缺 server/ 前缀的条目出警告条。
 * - mcpServerIds：逗号（中英文）或逐个添加。
 * - flag-first（U 批 ②，02 §3.9 治理映射）：字段级门——alwaysAllow→F09、mcpServerIds→F13。
 *   flag 关闭的字段禁用并出提示；写路径经 useCommitRun 早退兜底。列表增删即时提交
 *   （fresh current 派生 + 去重），不丢兄弟条目。
 * - D1-A（2026-12-30）：上游兼容死字段 `cwd`（仅存储不消费）与 `apps`（F30 已退役）的
 *   编辑面移除；schema/导入导出仍保留存储，历史配置不丢失。
 */
import { SettingsCard } from "@getpaseo/plugin/client/ui";
import { View } from "react-native";
import { Alert } from "../controls/index.ts";
import { t } from "../../shared/locales.ts";
import { fmt } from "./form-logic.ts";
import { CommitError, StringListField, useCommitRun, type EditorBaseProps } from "./common.tsx";
import { fieldGateNote } from "../field-gate-note.ts";

/** 字段级 flag-first 门（false=该字段禁用+提示）。 */
export interface AccessFieldFlags {
  alwaysAllow: boolean;
  mcpServerIds: boolean;
}

export interface AccessEditorProps extends EditorBaseProps {
  fieldFlags?: AccessFieldFlags;
}

export function AccessEditor({ bot, onCommit, colors, onError, disabled: externalDisabled, fieldFlags }: AccessEditorProps) {
  const { run, busy, error } = useCommitRun(onCommit, onError, externalDisabled);
  const disabled = externalDisabled || busy;
  const alwaysAllowOn = fieldFlags?.alwaysAllow ?? true;
  const mcpOn = fieldFlags?.mcpServerIds ?? true;

  function addAlwaysAllow(entries: string[]) {
    void run((current) => ({ id: current.id, alwaysAllow: appendUnique(current.alwaysAllow, entries) }));
  }

  function addMcpServerIds(entries: string[]) {
    void run((current) => ({ id: current.id, mcpServerIds: appendUnique(current.mcpServerIds, entries) }));
  }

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
