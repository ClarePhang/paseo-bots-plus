// client/editors/common.tsx
/**
 * 编辑器族共用小件（02-design §3.9 ② 级清单的公共层）：
 * - EditorBaseProps：{bot, onCommit, colors} 由调用方接 write-queue；onError 旁路接 toast。
 * - useBotForm：草稿播种 + bot 切换重播种（轮询刷新不打断输入；InputField 非受控，
 *   formKey 重挂以复位显示）。
 * - useCommitRun：统一跑 onCommit——busy 守卫（ref 防双击）、错误就地显示 + onError 旁路。
 * - fmt：{var} 插值（shared/locales 值不支持插值，调用侧替换）。
 * - ChipSelect / StringListField / CommitError / EditorFooter：编辑器内复用的受控小件。
 * 禁 DOM：RN 原语 + theme.colors；文案一律 shared/locales t()。
 */
import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Pressable, Text, View } from "react-native";
import { Icon, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { Button, Alert, RowText, SheetFooter } from "../controls/index.ts";
import { confirmBridgeMissing, confirmDialog, errorText, useHover, type Colors } from "../controls/native.ts";
import { t } from "../../shared/locales.ts";
import type { Bot } from "../../shared/bot-schema.ts";
import { fmt } from "./form-logic.ts";
import type { BotCommit, BotPatch } from "./write-queue.ts";

export interface EditorBaseProps {
  bot: Bot;
  /** 提交入口——调用方接 write-queue.commit（mutate 收当刻最新 bot）。 */
  onCommit: BotCommit;
  colors: Colors;
  /** 错误旁路（U4 接 toast）；未传时错误仅就地显示。 */
  onError?: (message: string) => void;
  /** 外部整体禁用（U 批：flag-first 门控——如 F29/F01/F03/F05 关闭；归档中的 bot 同用此口）；
   * 写入进行中由 useCommitRun 内部叠加，run() 对 disabled 早退（Save 绕不过）。 */
  disabled?: boolean;
}

/**
 * 编辑器草稿：以 pick(bot) 播种；仅 bot.id 变化（切换编辑对象）时重播种并 bump formKey
 * （InputField 非受控，key 重挂复位显示）——轮询刷新同 id 不打断输入。
 * reset()：回到 pick(bot) 并重挂（取消编辑）。
 */
export function useBotForm<T>(bot: Bot, pick: (bot: Bot) => T): {
  draft: T;
  setDraft: Dispatch<SetStateAction<T>>;
  reset: () => void;
  /** 只重挂非受控输入（InputField defaultValue 复位），不动草稿——重摇/清除等程序化回填用。 */
  remount: () => void;
  formKey: number;
  /** 草稿与 bot 播种值是否有差异（JSON 比较）——P1-1：切换/关闭前防静默丢稿（调用方接 confirmDialog）。 */
  isDirty: boolean;
} {
  const [draft, setDraft] = useState<T>(() => pick(bot));
  const [boundId, setBoundId] = useState(bot.id);
  const [formKey, setFormKey] = useState(0);
  const seed = pick(bot);
  // JSON 比较：草稿字段均来自 pick 的可序列化投影（bot 字段）——比对开销与表单字段数成正比，可忽略。
  const isDirty = JSON.stringify(draft) !== JSON.stringify(seed);
  if (boundId !== bot.id) {
    setBoundId(bot.id);
    setDraft(seed);
    setFormKey((k) => k + 1);
  }
  function reset() {
    setDraft(pick(bot));
    setFormKey((k) => k + 1);
  }
  function remount() {
    setFormKey((k) => k + 1);
  }
  return { draft, setDraft, reset, remount, formKey, isDirty };
}

/**
 * 统一提交运行器：busy（ref 防同时双击）、错误就地存态 + onError 旁路；成功返回 true。
 * U 批（F29 门控修正）：disabled=true 时 run() 直接早退返回 false（不提交、不置 busy）——
 * flag-first 门控的兜底：输入件 disabled 只挡交互，Save/菜单路径必须在此处再拦一道。
 */
export function useCommitRun(onCommit: BotCommit, onError?: (message: string) => void, disabled = false): {
  run: (mutate: (current: Bot) => BotPatch) => Promise<boolean>;
  busy: boolean;
  error: string | null;
  clearError: () => void;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  async function run(mutate: (current: Bot) => BotPatch): Promise<boolean> {
    if (disabled) return false;
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await onCommit(mutate);
      return true;
    } catch (e) {
      const message = errorText(e);
      setError(message);
      onError?.(message);
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return { run, busy, error, clearError: () => setError(null) };
}

// ---------------------------------------------------------------- chip select

/** 单选 chip 行（形状/色板/计划类型/下拉桩选项共用）：选中描边 accent + surface2。
 *  V 批：minHeight 32 + hitSlop 6 = 44pt 触控；未选中项 hover surface2（WIG）。
 *  hover 状态在单项组件内（map 层共享会让整行同亮）。 */
export function ChipSelect<T extends string | number | null>({ colors, value, options, onChange, disabled }: {
  colors: Colors;
  value: T;
  options: readonly { value: T; label: string; disabled?: boolean }[];
  onChange(value: T): void;
  disabled?: boolean;
}) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {options.map((option) => (
        <ChipSelectItem
          key={String(option.value)}
          colors={colors}
          option={option}
          selected={option.value === value}
          itemDisabled={disabled === true || option.disabled === true}
          onPress={() => onChange(option.value)}
        />
      ))}
    </View>
  );
}

function ChipSelectItem<T extends string | number | null>({ colors, option, selected, itemDisabled, onPress }: {
  colors: Colors;
  option: { value: T; label: string };
  selected: boolean;
  itemDisabled: boolean;
  onPress(): void;
}) {
  const { hovered, hoverProps } = useHover();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled: itemDisabled }}
      disabled={itemDisabled}
      onPress={onPress}
      {...hoverProps}
      style={{
        minHeight: 32,
        justifyContent: "center",
        paddingVertical: 4,
        paddingHorizontal: 12,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: selected ? colors.accent : colors.border,
        backgroundColor: selected || hovered ? colors.surface2 : "transparent",
        opacity: itemDisabled ? 0.45 : 1,
      }}
    >
      <Text style={{ fontSize: 13, color: selected ? colors.foreground : colors.foregroundMuted, textDecorationLine: itemDisabled && !selected ? "line-through" : "none" }}>{option.label}</Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------- string list

/**
 * 字符串列表编辑器（alwaysAllow/mcpServerIds/apps 共用）：条目行 + X 移除（即时提交），
 * 添加输入（splitCommas 时按中英文逗号拆分）+ 添加按钮。错误条由调用方展示。
 */
export function StringListField({ colors, label, hint, gateNote, entries, splitCommas = false, addPlaceholder, disabled, onAdd, onRemove }: {
  colors: Colors;
  label: string;
  hint?: string | null;
  /** 字段自身的 flag 门控/未实现提示（琥珀色紧随本字段 label，不漂浮到上一个字段下方）。 */
  gateNote?: string | null;
  entries: readonly string[];
  splitCommas?: boolean;
  addPlaceholder?: string;
  disabled?: boolean;
  onAdd(entries: string[]): void;
  onRemove(entry: string): void;
}) {
  const [text, setText] = useState("");
  function submit() {
    const parts = (splitCommas ? text.split(/[,，]/) : [text]).map((part) => part.trim()).filter((part) => part.length > 0);
    if (parts.length === 0) return;
    onAdd(parts);
    setText("");
  }
  return (
    <View style={{ paddingVertical: 16, paddingHorizontal: 16, gap: 12 }}>
      <RowText colors={colors} label={label} hint={hint} />
      {gateNote ? <Text accessibilityRole="text" style={{ fontSize: 12, color: colors.statusWarning, lineHeight: 18 }}>{gateNote}</Text> : null}
      {entries.length > 0 ? (
        <View style={{ gap: 4 }}>
          {entries.map((entry) => (
            <View key={entry} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text numberOfLines={1} ellipsizeMode="middle" style={{ flex: 1, minWidth: 0, fontSize: 13, color: colors.foreground }}>
                {entry}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={fmt(t("editors.removeA11y"), { value: entry })}
                disabled={disabled}
                hitSlop={11}
                onPress={() => onRemove(entry)}
                style={{ padding: 4 }}
              >
                <Icon name="X" size={14} color={colors.foregroundMuted} />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <TextInput
          accessibilityLabel={label}
          value={text}
          onChangeText={setText}
          onSubmitEditing={submit}
          placeholder={addPlaceholder}
          placeholderTextColor={colors.foregroundMuted}
          editable={!disabled}
          autoCapitalize="none"
          autoCorrect={false}
          style={{ flex: 1, minWidth: 0, height: 32, paddingHorizontal: 12, borderRadius: 6, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface2, color: colors.foreground, fontSize: 13 }}
        />
        <Button colors={colors} label={t("editors.add")} onPress={submit} variant="outline" disabled={disabled || text.trim().length === 0} />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- footer bits

/** 就地错误条（commit 失败/表单校验共用外观）。 */
export function CommitError({ colors, error }: { colors: Colors; error: string | null }) {
  if (error === null) return null;
  return <Alert colors={colors} variant="error" description={error} />;
}

/** 卡底保存/取消：等宽双钮（SheetFooter），busy 时 spinner。disabled=外部门控（flag-first：
 * flag 关闭时 Save 一并禁用——U 批修正，输入件 disabled 之外 Save 也要看得见地禁用）。 */
export function EditorFooter({ colors, busy, saveDisabled, disabled, isDirty, onCancel, onSave }: {
  colors: Colors;
  busy: boolean;
  saveDisabled?: boolean;
  disabled?: boolean;
  /** P1-1：草稿有差异时取消走 confirmDialog 防静默丢稿（调用方从 useBotForm 传）。 */
  isDirty?: boolean;
  onCancel(): void;
  onSave(): void;
}) {
  const toast = useToast();
  async function handleCancel() {
    // P1-1：双轨 confirmDialog（原生 Alert/桌面 Electron 桥；web 缺桥=false 不丢稿——保守方向）。
    if (isDirty) {
      const discard = await confirmDialog({
        title: t("editors.dirty.title"),
        message: t("editors.dirty.body"),
        confirmLabel: t("editors.dirty.discard"),
        cancelLabel: t("editors.dirty.keep"),
        destructive: true,
      });
      if (!discard) {
        // P3-3：web 缺桥时 false 不是用户的选择（无桥问不了）——明示草稿保留，取消不再无解释静默。
        if (confirmBridgeMissing()) toast.show(t("editors.dirty.noBridge"), { variant: "warning" });
        return;
      }
    }
    onCancel();
  }
  return (
    <SheetFooter>
      <Button colors={colors} label={t("editors.cancel")} onPress={handleCancel} variant="ghost" disabled={busy} style={{ flex: 1 }} />
      <Button colors={colors} label={t("editors.save")} onPress={onSave} variant="default" loading={busy} disabled={busy || saveDisabled === true || disabled === true} style={{ flex: 1 }} />
    </SheetFooter>
  );
}
