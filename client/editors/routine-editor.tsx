// client/editors/routine-editor.tsx
/**
 * U3 ②：例行编辑器（botSchema.routines，strict 全对象）。纯逻辑在 form-logic.ts（node 可验证）。
 * - 列表行：名称/cadence 描述/启停 StatusBadge/操作菜单（编辑、启停、删除+confirmDialog）。
 * - 表单（Modal）：name/prompt/schedule（daily time+weekdays、interval minutes、once at、
 *   cron expr）+ circuitBreaker.maxConsecutiveFailures。
 * - cron 提交前客户端校验（shared/cron.ts）：parseCron 语法错误不静默；cronFrequency
 *   预检铁律 2（全年 0 次触发 / 最小间隔 <15min）——服务端必拒的写入在 UI 拦下。
 * - strict 保留完整 routine 对象：编辑既有 routine 以 fresh current 里同 id 对象为底、
 *   只覆盖表单字段（enabled/resultsChatId/lease 不丢）；新建补默认（enabled=true、
 *   circuitBreaker 10、lease manualRetry）。webhook schedule 不可在此编辑时间，原样保留。
 */
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Modal, SettingsCard, SettingsSwitch, useToast } from "@getpaseo/plugin/client/ui";
import { Button, InputField, KebabButton, PressableRow, SectionMeta, SheetActions, SheetFooter, StatusBadge, TextAreaField, ui, useMenu } from "../controls/index.ts";
import { confirmDialog, errorText, useHover, type Colors } from "../controls/native.ts";
import { t } from "../../shared/locales.ts";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { routinesTriggerRpc } from "../../shared/contracts.ts";
import {
  ROUTINES_MAX,
  blankRoutineDraft,
  buildSchedule,
  cadenceText,
  cronErrorText,
  fmt,
  newEditorId,
  routineFormError,
  toRoutineDraft,
  type Routine,
  type RoutineDraft,
  type ScheduleKind,
} from "./form-logic.ts";
import { ChipSelect, CommitError, useCommitRun, type EditorBaseProps } from "./common.tsx";

const TIME_PATTERN = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const WEEKDAYS_ALL = [0, 1, 2, 3, 4, 5, 6];

export function RoutineEditor({ bot, onCommit, colors, onError, disabled: externalDisabled, client }: EditorBaseProps & { client?: PluginClientContext }) {
  const toast = useToast();
  const [runningId, setRunningId] = useState<string | null>(null);

  function runRoutineNow(routine: Routine) {
    if (!client || runningId || externalDisabled) return;
    setRunningId(routine.id);
    client.rpc(routinesTriggerRpc, { botId: bot.id, routineId: routine.id })
      .then((r) => {
        if (r.triggered) toast.show(t("runs.trigger.started"), { variant: "success" });
        else toast.error(t(`runs.trigger.${r.reason === "not-found" ? "notFound" : r.reason === "f05-off" ? "f05Off" : r.reason === "circuit-open" ? "circuit" : "busy"}`));
      })
      .catch((e) => toast.error(errorText(e)))
      .finally(() => setRunningId(null));
  }
  // U 批（flag-first 门控）：run 早退兜底（F05 由调用方传入）；表单 Save 按钮同步禁用。
  const { run, busy, error, clearError } = useCommitRun(onCommit, onError, externalDisabled);
  const disabled = externalDisabled || busy;
  const [form, setForm] = useState<RoutineDraft | null>(null);
  const formInvalid = form === null || routineFormError(form) !== null;

  function openEdit(routine: Routine) {
    clearError();
    setForm(toRoutineDraft(routine));
  }

  // M4（UI 评审 P1-1 补全）：表单草稿 dirty 时关闭走 confirmDialog（编辑态 vs 原 routine 的
  // toRoutineDraft 投影；新增态 vs blank）——Modal 背景关闭与 Cancel 钮同路，防静默丢稿。
  async function closeForm() {
    if (form) {
      const seedRoutine = form.id === null ? null : bot.routines.find((r) => r.id === form.id) ?? null;
      const seedDraft = seedRoutine ? toRoutineDraft(seedRoutine) : blankRoutineDraft();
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
    const prompt = form.prompt.trim();
    void run((current) => {
      const previous = form.id === null ? null : current.routines.find((r) => r.id === form.id) ?? null;
      // strict 全对象：以 fresh current 的既有 routine 为底合并表单字段；并发删除后回退为补默认新建（id 不变）。
      const built: Routine = previous
        ? { ...previous, name, prompt, schedule: buildSchedule(form, previous), notifyOnSuccess: form.notifyOnSuccess, deliveryMode: form.deliveryMode, circuitBreaker: { ...previous.circuitBreaker, maxConsecutiveFailures: Number(form.circuitMax) } }
        : { id: form.id ?? newEditorId("rt"), name, prompt, enabled: true, schedule: buildSchedule(form, null), resultsChatId: null, notifyOnSuccess: form.notifyOnSuccess, deliveryMode: form.deliveryMode, circuitBreaker: { maxConsecutiveFailures: Number(form.circuitMax) }, lease: { interruptPolicy: "manualRetry" } };
      if (previous === null && current.routines.length >= ROUTINES_MAX) throw new Error(t("routine.limitMax"));
      const routines = previous ? current.routines.map((r) => (r.id === form.id ? built : r)) : [...current.routines, built];
      return { id: current.id, routines };
    }).then((ok) => {
      if (ok) setForm(null);
    });
  }

  function toggle(routine: Routine) {
    void run((current) => ({ id: current.id, routines: current.routines.map((r) => (r.id === routine.id ? { ...r, enabled: !r.enabled } : r)) }));
  }

  function remove(routine: Routine) {
    void confirmDialog({
      title: t("routine.delete.confirm.title"),
      message: fmt(t("routine.delete.confirm.body"), { name: routine.name }),
      confirmLabel: t("editors.delete"),
      cancelLabel: t("editors.cancel"),
      destructive: true,
    }).then((ok) => {
      if (!ok) return;
      void run((current) => ({ id: current.id, routines: current.routines.filter((r) => r.id !== routine.id) }));
    });
  }

  return (
    <SettingsCard>
      {bot.routines.length === 0 ? <View style={{ padding: 16 }}><Text style={{ fontSize: ui(14), color: colors.foregroundMuted }}>{t("routine.empty")}</Text></View> : null}
      {bot.routines.map((routine) => (
        <RoutineRow key={routine.id} colors={colors} routine={routine} disabled={disabled || busy} onEdit={openEdit} onToggle={toggle} onRemove={remove} onRun={client ? runRoutineNow : undefined} />
      ))}
      <View style={{ paddingHorizontal: 16, paddingVertical: 16, gap: 8 }}>
        <CommitError colors={colors} error={error} />
        <SheetActions>
          <Button colors={colors} label={t("routine.add")} icon="Plus" variant="outline" disabled={disabled} onPress={() => { clearError(); setForm(blankRoutineDraft()); }} />
        </SheetActions>
      </View>
      <Modal
        open={form !== null}
        onOpenChange={(open) => {
          if (!open) void closeForm();
        }}
        title={form?.id === null ? t("routine.addTitle") : t("routine.editTitle")}
      >
        <Modal.Content>
          {form !== null ? (
            <View style={{ gap: 4 }}>
              <InputField
                colors={colors}
                label={t("routine.name")}
                error={form.name.trim().length === 0 ? t("routine.name.required") : null}
                initialValue={form.name}
                onChangeText={(name) => setForm({ ...form, name })}
              />
              <TextAreaField
                colors={colors}
                label={t("routine.prompt")}
                value={form.prompt}
                onChangeText={(prompt) => setForm({ ...form, prompt })}
                minHeight={96}
              />
              <ScheduleForm colors={colors} draft={form} onDraft={(next) => setForm(next)} />
              <InputField
                colors={colors}
                label={t("routine.circuitBreaker")}
                hint={t("routine.circuitBreaker.hint")}
                error={Number.isInteger(Number(form.circuitMax)) && Number(form.circuitMax) >= 1 ? null : t("routine.circuitBreaker.invalid")}
                initialValue={form.circuitMax}
                onChangeText={(circuitMax) => setForm({ ...form, circuitMax })}
                keyboardType="number-pad"
              />
              <View style={{ paddingHorizontal: 16 }}>
                <SettingsSwitch
                  label={t("routine.delivery.fresh")}
                  hint={t("routine.delivery.hint")}
                  value={form.deliveryMode === "fresh"}
                  disabled={disabled}
                  onValueChange={(fresh) => setForm({ ...form, deliveryMode: fresh ? "fresh" : "reuse" })}
                />
                <SettingsSwitch
                  label={t("routine.notifyOnSuccess")}
                  hint={t("routine.notifyOnSuccess.hint")}
                  value={form.notifyOnSuccess}
                  disabled={disabled}
                  onValueChange={(notifyOnSuccess) => setForm({ ...form, notifyOnSuccess })}
                />
              </View>
              <View style={{ paddingHorizontal: 16, paddingVertical: 16, gap: 8 }}>
                <CommitError colors={colors} error={error} />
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

// ---------------------------------------------------------------- schedule form

function ScheduleForm({ colors, draft, onDraft }: { colors: Colors; draft: RoutineDraft; onDraft(next: RoutineDraft): void }) {
  const kindOptions: readonly { value: ScheduleKind; label: string }[] = [
    { value: "daily", label: t("routine.schedule.kind.daily") },
    { value: "interval", label: t("routine.schedule.kind.interval") },
    { value: "once", label: t("routine.schedule.kind.once") },
    { value: "cron", label: t("routine.schedule.kind.cron") },
  ];
  const weekdayOptions = WEEKDAYS_ALL.map((day) => ({ value: day, label: t(`routine.weekday.${day}`) }));
  return (
    <View style={{ paddingVertical: 16, paddingHorizontal: 16, gap: 12 }}>
      <SectionMeta colors={colors} text={t("routine.schedule")} />
      {draft.kind === "webhook" ? (
        <Text style={{ fontSize: ui(13), color: colors.foregroundMuted }}>{t("routine.schedule.webhookNote")}</Text>
      ) : (
        <ChipSelect colors={colors} value={draft.kind} options={kindOptions} onChange={(kind) => onDraft({ ...draft, kind })} />
      )}
      {draft.kind === "daily" ? (
        <>
          <InputField
            colors={colors}
            label={t("routine.schedule.daily.time")}
            error={TIME_PATTERN.test(draft.dailyTime.trim()) ? null : t("routine.schedule.daily.time.invalid")}
            initialValue={draft.dailyTime}
            onChangeText={(dailyTime) => onDraft({ ...draft, dailyTime })}
          />
          <WeekdayChips colors={colors} selected={draft.dailyWeekdays} onToggle={(day) => onDraft({ ...draft, dailyWeekdays: draft.dailyWeekdays.includes(day) ? draft.dailyWeekdays.filter((d) => d !== day) : [...draft.dailyWeekdays, day] })} options={weekdayOptions} />
        </>
      ) : null}
      {draft.kind === "interval" ? (
        <InputField
          colors={colors}
          label={t("routine.schedule.interval.minutes")}
          error={(() => {
            const minutes = Number(draft.intervalMinutes);
            return Number.isInteger(minutes) && minutes >= 15 && minutes <= 1440 ? null : t("routine.schedule.interval.minutes.invalid");
          })()}
          initialValue={draft.intervalMinutes}
          onChangeText={(intervalMinutes) => onDraft({ ...draft, intervalMinutes })}
          keyboardType="number-pad"
        />
      ) : null}
      {draft.kind === "once" ? (
        <InputField
          colors={colors}
          label={t("routine.schedule.once.at")}
          hint={t("routine.schedule.once.at.hint")}
          error={Number.isNaN(new Date(draft.onceAt.trim()).getTime()) ? t("routine.schedule.once.at.invalid") : null}
          initialValue={draft.onceAt}
          onChangeText={(onceAt) => onDraft({ ...draft, onceAt })}
          autoCapitalize="none"
          autoCorrect={false}
        />
      ) : null}
      {draft.kind === "cron" ? (
        <InputField
          colors={colors}
          label={t("routine.schedule.cron.expr")}
          error={cronErrorText(draft.cronExpr)}
          initialValue={draft.cronExpr}
          onChangeText={(cronExpr) => onDraft({ ...draft, cronExpr })}
          monospace
          autoCapitalize="none"
          autoCorrect={false}
        />
      ) : null}
    </View>
  );
}

/** 多选生效日 chips（daily.weekdays；空=永不触发，列表行描述会显示为无日）。
 *  V 批：minHeight 32 + hitSlop 6 = 44pt 触控；hover surface2（WIG，状态按项隔离）。 */
function WeekdayChips({ colors, selected, options, onToggle }: {
  colors: Colors;
  selected: readonly number[];
  options: readonly { value: number; label: string }[];
  onToggle(day: number): void;
}) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {options.map((option) => (
        <WeekdayChip key={option.value} colors={colors} option={option} active={selected.includes(option.value)} onToggle={onToggle} />
      ))}
    </View>
  );
}

function WeekdayChip({ colors, option, active, onToggle }: {
  colors: Colors;
  option: { value: number; label: string };
  active: boolean;
  onToggle(day: number): void;
}) {
  const { hovered, hoverProps } = useHover();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={() => onToggle(option.value)}
      {...hoverProps}
      style={{
        width: 36,
        minHeight: 32,
        justifyContent: "center",
        alignItems: "center",
        paddingVertical: 4,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: active ? colors.accent : colors.border,
        backgroundColor: active || hovered ? colors.surface2 : "transparent",
      }}
    >
      <Text style={{ fontSize: 13, color: active ? colors.foreground : colors.foregroundMuted }}>{option.label}</Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------- list row

function RoutineRow({ colors, routine, disabled, onEdit, onToggle, onRemove, onRun }: {
  colors: Colors;
  routine: Routine;
  /** flag-first/写入中门控：off 时菜单条目禁用（不出现可点但无响应的项）。 */
  disabled?: boolean;
  onEdit(routine: Routine): void;
  onToggle(routine: Routine): void;
  onRemove(routine: Routine): void;
  onRun?(routine: Routine): void;
}) {
  const menu = useMenu();
  return (
    <PressableRow colors={colors} onPress={() => onEdit(routine)} accessibilityLabel={fmt(t("routine.a11y.edit"), { name: routine.name })}>
      {() => (
        <>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text numberOfLines={1} style={{ fontSize: ui(14), fontWeight: "500", color: routine.enabled ? colors.foreground : colors.foregroundMuted }}>{routine.name}</Text>
              <StatusBadge colors={colors} label={routine.enabled ? t("bots.routine.on") : t("bots.routine.off")} variant={routine.enabled ? "success" : "muted"} />
            </View>
            <Text numberOfLines={1} style={{ fontSize: ui(12), color: colors.foregroundMuted }}>
              {cadenceText(routine.schedule)}
            </Text>
          </View>
          <KebabButton
            colors={colors}
            label={t("routine.a11y.menu")}
            onOpen={(anchor) =>
              menu.open({
                anchor,
                title: t("routine.a11y.menu"),
                closeLabel: t("editors.menuClose"),
                entries: [
                  ...(onRun ? [{ label: t("runs.trigger.action"), disabled: disabled === true, onSelect: () => onRun(routine) }] : []),
                  { label: t("editors.edit"), icon: "Pencil", disabled: disabled === true, onSelect: () => onEdit(routine) },
                  {
                    label: routine.enabled ? t("bots.routine.off") : t("bots.routine.on"),
                    icon: routine.enabled ? "ToggleLeft" : "ToggleRight",
                    disabled: disabled === true,
                    onSelect: () => onToggle(routine),
                  },
                  { label: t("editors.delete"), icon: "Trash2", destructive: true, disabled: disabled === true, onSelect: () => onRemove(routine) },
                ],
              })
            }
          />
        </>
      )}
    </PressableRow>
  );
}
