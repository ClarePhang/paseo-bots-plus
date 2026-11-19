// client/editors/playbooks-editor.tsx
/**
 * U3 ②：剧本编辑器（botSchema.playbooks：{id, name, triggers, instructions}）。
 * - 列表：名称 + 触发词计数，整行可进编辑，kebab 菜单（编辑/删除+confirmDialog 确认）。
 * - 表单（Modal）：name（80 字上限，禁存超限）、triggerWords 逗号输入（中英文逗号均拆）、
 *   steps 多行（instructions）。保存=整个 playbooks 数组按 id 替换/追加（fresh current 派生，
 *   不丢兄弟条目）。
 */
import { useState } from "react";
import { Text, View } from "react-native";
import { Modal, SettingsCard } from "@getpaseo/plugin/client/ui";
import { Button, InputField, KebabButton, PressableRow, SheetActions, SheetFooter, TextAreaField, ui, useMenu } from "../controls/index.ts";
import { confirmDialog, type Colors } from "../controls/native.ts";
import { t } from "../../shared/locales.ts";
import { fmt, nameError, newEditorId, parseTriggers, type Playbook } from "./form-logic.ts";
import { CommitError, useCommitRun, type EditorBaseProps } from "./common.tsx";

/** 表单草稿（视图态）：triggersRaw 为逗号原文，保存时经 parseTriggers 解析。 */
interface PlaybookDraft {
  /** null=新建。 */
  id: string | null;
  name: string;
  triggersRaw: string;
  instructions: string;
}

function toDraft(playbook: Playbook): PlaybookDraft {
  return { id: playbook.id, name: playbook.name, triggersRaw: playbook.triggers.join(", "), instructions: playbook.instructions };
}

function blankDraft(): PlaybookDraft {
  return { id: null, name: "", triggersRaw: "", instructions: "" };
}

export function PlaybooksEditor({ bot, onCommit, colors, onError, disabled: externalDisabled }: EditorBaseProps) {
  // U 批（flag-first 门控）：run 早退兜底（F01 由调用方传入）；表单 Save 按钮同步禁用。
  const { run, busy, error, clearError } = useCommitRun(onCommit, onError, externalDisabled);
  const disabled = externalDisabled || busy;
  const [form, setForm] = useState<PlaybookDraft | null>(null);
  const formInvalid = form === null || nameError(form.name) !== null;

  function openEdit(playbook: Playbook) {
    clearError();
    setForm(toDraft(playbook));
  }

  // M4（UI 评审 P1-1 补全）：草稿 dirty（编辑态 vs toDraft(playbook)；新增态 vs blank）→ confirm 防丢稿。
  async function closeForm() {
    if (form) {
      const seed = form.id === null ? null : bot.playbooks.find((p) => p.id === form.id) ?? null;
      const seedDraft = seed ? toDraft(seed) : blankDraft();
      if (JSON.stringify(form) !== JSON.stringify(seedDraft)) {
        const discard = await confirmDialog({
          title: t("editors.dirty.title"),
          message: t("editors.dirty.body"),
          confirmLabel: t("editors.dirty.discard"),
          cancelLabel: t("editors.dirty.keep"),
          destructive: true,
        });
        if (!discard) return;
      }
    }
    clearError();
    setForm(null);
  }
  function saveForm() {
    if (form === null || formInvalid) return;
    const name = form.name.trim();
    const triggers = parseTriggers(form.triggersRaw);
    const instructions = form.instructions;
    void run((current) => ({
      id: current.id,
      playbooks: form.id === null
        ? [...current.playbooks, { id: newEditorId("pb"), name, triggers, instructions }]
        : current.playbooks.map((p) => (p.id === form.id ? { ...p, name, triggers, instructions } : p)),
    })).then((ok) => {
      if (ok) setForm(null);
    });
  }

  function remove(playbook: Playbook) {
    void confirmDialog({
      title: t("playbooks.delete.confirm.title"),
      message: fmt(t("playbooks.delete.confirm.body"), { name: playbook.name }),
      confirmLabel: t("editors.delete"),
      cancelLabel: t("editors.cancel"),
      destructive: true,
    }).then((ok) => {
      if (!ok) return;
      void run((current) => ({ id: current.id, playbooks: current.playbooks.filter((p) => p.id !== playbook.id) }));
    });
  }

  return (
    <SettingsCard>
      {bot.playbooks.length === 0 ? <View style={{ padding: 16 }}><Text style={{ fontSize: ui(14), color: colors.foregroundMuted }}>{t("playbooks.empty")}</Text></View> : null}
      {bot.playbooks.map((playbook) => (
        <PlaybookRow
          key={playbook.id}
          colors={colors}
          playbook={playbook}
          disabled={disabled}
          onEdit={openEdit}
          onRemove={remove}
        />
      ))}
      <View style={{ paddingHorizontal: 16, paddingVertical: 16, gap: 8 }}>
        <CommitError colors={colors} error={error} />
        <SheetActions>
          <Button colors={colors} label={t("playbooks.add")} icon="Plus" variant="outline" disabled={disabled} onPress={() => { clearError(); setForm(blankDraft()); }} />
        </SheetActions>
      </View>
      <Modal
        open={form !== null}
        onOpenChange={(open) => {
          if (!open) void closeForm();
        }}
        title={form?.id === null ? t("playbooks.addTitle") : t("playbooks.editTitle")}
      >
        <Modal.Content>
          {form !== null ? (
            <View style={{ gap: 4 }}>
              <InputField
                colors={colors}
                label={t("playbooks.name")}
                error={nameError(form.name)}
                initialValue={form.name}
                onChangeText={(name) => setForm({ ...form, name })}
              />
              <InputField
                colors={colors}
                label={t("playbooks.triggers")}
                hint={t("playbooks.triggers.hint")}
                initialValue={form.triggersRaw}
                onChangeText={(triggersRaw) => setForm({ ...form, triggersRaw })}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <TextAreaField
                colors={colors}
                label={t("playbooks.steps")}
                hint={t("playbooks.steps.hint")}
                value={form.instructions}
                onChangeText={(instructions) => setForm({ ...form, instructions })}
              />
              <View style={{ paddingHorizontal: 16, paddingVertical: 16 }}>
                <SheetFooter>
                  <Button colors={colors} label={t("editors.cancel")} onPress={() => void closeForm()} variant="ghost" disabled={busy} style={{ flex: 1 }} />
                  <Button colors={colors} label={t("editors.save")} onPress={saveForm} variant="default" loading={busy} disabled={disabled || formInvalid} style={{ flex: 1 }} />
                </SheetFooter>
              </View>
            </View>
          ) : null}
        </Modal.Content>
      </Modal>
    </SettingsCard>
  );
}

function PlaybookRow({ colors, playbook, disabled, onEdit, onRemove }: {
  colors: Colors;
  playbook: Playbook;
  /** flag-first/写入中门控：off 时菜单条目禁用（不出现可点但无响应的项）。 */
  disabled?: boolean;
  onEdit(playbook: Playbook): void;
  onRemove(playbook: Playbook): void;
}) {
  const menu = useMenu();
  return (
    <PressableRow colors={colors} onPress={() => onEdit(playbook)} accessibilityLabel={fmt(t("playbooks.a11y.edit"), { name: playbook.name })}>
      {() => (
        <>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text numberOfLines={1} style={{ fontSize: ui(14), fontWeight: "500", color: colors.foreground }}>{playbook.name}</Text>
            <Text numberOfLines={1} style={{ fontSize: ui(12), color: colors.foregroundMuted }}>
              {playbook.triggers.length > 0 ? fmt(t("playbooks.triggerCount"), { count: playbook.triggers.length }) : t("playbooks.noTriggers")}
            </Text>
          </View>
          <KebabButton
            colors={colors}
            label={t("playbooks.a11y.menu")}
            onOpen={(anchor) =>
              menu.open({
                anchor,
                title: t("playbooks.a11y.menu"),
                closeLabel: t("editors.menuClose"),
                entries: [
                  { label: t("editors.edit"), icon: "Pencil", disabled: disabled === true, onSelect: () => onEdit(playbook) },
                  { label: t("editors.delete"), icon: "Trash2", destructive: true, disabled: disabled === true, onSelect: () => onRemove(playbook) },
                ],
              })
            }
          />
        </>
      )}
    </PressableRow>
  );
}
