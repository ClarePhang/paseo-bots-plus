// client/editors/search-picker.tsx
/**
 * SearchPicker（V 批，02-design §3.9.1 C+A）：开放增长集合的自适应选择器。
 * - ≤10 选项：原样回退 ChipSelect（thinking/mode 等小集合零行为变化）。
 * - >10：触发器行（当前值 chip + 「默认」 + 最近用 ≤3 + 「更多…」）→ Modal 搜索面板：
 *   搜索框 autofocus、FlatList 虚拟化 family 分组列表（当前置顶→默认→前缀→子串）、
 *   无匹配时「使用自定义 id」直填兜底（InputField 降级语义的面板内形态，长尾不堵死）。
 * - 匹配/排序/family 分组/去重纯函数在 search-picker-logic.ts（node:test 锚定）。
 * - 约定：value "" = 默认档（editors 族惯例）；options 不含 "" 时无默认行/默认 chip。
 * - 泛型面：文案全部经 texts 传入（i18n 归调用方，键约定 model.picker.*）；最近使用由
 *   调用方经 client/web.ts recall/remember 读存后传 recentIds（新→旧）。
 * 禁 DOM：RN 原语 + theme.colors；本组件不直接 t()。
 */
import { useEffect, useRef, useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { Icon, Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { useHover, type Colors } from "../controls/native.ts";
import { ChipSelect } from "./common.tsx";
import { fmt } from "./form-logic.ts";
import { buildPickerRows, type PickerOption, type PickerRow } from "./search-picker-logic.ts";

/** ≤10 选项平铺 chips（小集合扫视 O(n) 可接受）；>10 走触发器+搜索面板。 */
const CHIP_THRESHOLD = 10;
/** 触发器行最多露出的最近使用个数（02-design §3.9.1：最近用 2-3 个）。 */
const RECENT_SHOWN = 3;
/** 搜索面板列表高度上限（FlatList 虚拟化滚动；compact 底 sheet 内不顶满屏）。 */
const LIST_MAX_HEIGHT = 320;

export interface SearchPickerTexts {
  /** 触发器行「更多…」。 */
  more: string;
  /** Modal 标题。 */
  title: string;
  /** 搜索框占位（同时作其 a11y label）。 */
  search: string;
  /** 搜索框清除钮 a11y label。 */
  clear: string;
  /** 分组头 a11y label：fmt 模板，「{family}」占位（advisor-2 V 复核 P2-1：组件不直接 t()）。 */
  family: string;
  /** 无匹配兜底行文案：fmt 模板，「{query}」占位。 */
  custom: string;
}

export interface SearchPickerProps {
  colors: Colors;
  value: string;
  options: readonly PickerOption[];
  onChange(value: string): void;
  disabled?: boolean;
  texts: SearchPickerTexts;
  /** 最近用过（新→旧）的 id：过滤到现存选项后展示 ≤3 个（当前值与默认档除外）。 */
  recentIds?: readonly string[];
}

/** 触发器行 chip：外观与 ChipSelect 的 chip 一致（选中描边 accent + surface2）。
 *  V 批：minHeight 32 + hitSlop 6 = 44pt 触控；hover surface2（WIG）。 */
function PickerChip({ colors, label, selected, disabled, onPress }: {
  colors: Colors;
  label: string;
  selected: boolean;
  disabled?: boolean;
  onPress(): void;
}) {
  const { hovered, hoverProps } = useHover();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected, disabled: disabled === true }}
      disabled={disabled}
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
      }}
    >
      <Text numberOfLines={1} style={{ fontSize: 13, color: selected ? colors.foreground : colors.foregroundMuted }}>{label}</Text>
    </Pressable>
  );
}

/** 搜索面板列表行：header=分组头（**一键过滤锚点**——点按把 query 设为该 family，再点清除）；
 * default/option=可点行（option 带次行 note 与选中勾）。 */
function PickerRowItem({ colors, row, selected, highlighted, familyActive, familyLabel, onPick, onPickFamily }: {
  colors: Colors;
  row: PickerRow;
  selected: boolean;
  /** 键盘导航高亮（advisor-2 V 复核 P2-3：方向键移动+Enter 选中）。 */
  highlighted?: boolean;
  /** 该 family 过滤已激活（query===label）——a11y selected 语义分离于键盘高亮。 */
  familyActive?: boolean;
  /** header 的 a11y label（调用方 fmt 好的模板串——组件不直接 t()）。 */
  familyLabel?: string;
  onPick(value: string): void;
  onPickFamily(family: string): void;
}) {
  const { hovered, hoverProps } = useHover();
  if (row.kind === "header") {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected: familyActive }}
        accessibilityLabel={familyLabel ?? row.label}
        onPress={() => onPickFamily(row.label)}
        hitSlop={8}
        {...hoverProps}
        style={({ pressed }) => ({
          paddingVertical: 6,
          paddingHorizontal: 8,
          borderRadius: 6,
          backgroundColor: highlighted || pressed || hovered ? colors.surface2 : "transparent",
        })}
      >
        <Text numberOfLines={1} style={{ fontSize: 12, fontWeight: "600", color: highlighted ? colors.accent : colors.foregroundMuted }}>
          {highlighted ? "▸ " : ""}{row.label}
        </Text>
      </Pressable>
    );
  }
  const value = row.kind === "default" ? "" : row.value;
  const note = row.kind === "option" ? row.note : undefined;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={note !== undefined ? `${row.label}，${note}` : row.label}
      onPress={() => onPick(value)}
      hitSlop={4}
      {...hoverProps}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingVertical: 8,
        paddingHorizontal: 8,
        borderRadius: 8,
        backgroundColor: highlighted || pressed || hovered ? colors.surface2 : "transparent",
      })}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={1} style={{ fontSize: 14, color: colors.foreground }}>{row.label}</Text>
        {note !== undefined ? (
          <Text numberOfLines={1} style={{ fontSize: 12, color: colors.foregroundMuted }}>{note}</Text>
        ) : null}
      </View>
      {selected ? <Icon name="Check" size={14} color={colors.accent} /> : null}
    </Pressable>
  );
}

export function SearchPicker({ colors, value, options, onChange, disabled, texts, recentIds }: SearchPickerProps) {
  // 自定义 id 兜底行的 hover 面（WIG）；行/chip 级 hover 在各自组件内。
  const { hovered, hoverProps } = useHover();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(-1);
  const listRef = useRef<FlatList<PickerRow> | null>(null);
  // query 变化重置键盘高亮——**必须在条件 return 之前**（Rules of Hooks；advisor-2 V 复核 P1：
  // catalog 懒发现使选项数跨越阈值，条件分支两侧 hook 数不一致会崩）。
  useEffect(() => {
    setHighlight(-1);
  }, [query, open]);
  // 阈值语义（advisor-2 V 复核 P2-5）：按**非默认选项数**判定——「≤10 个模型」不含默认行。
  const plainCount = options.filter((option) => option.value !== "").length;
  if (plainCount <= CHIP_THRESHOLD) {
    return <ChipSelect colors={colors} value={value} options={options} onChange={onChange} disabled={disabled} />;
  }
  const defaultOption = options.find((option) => option.value === "");
  const currentOption = value === "" ? undefined : options.find((option) => option.value === value);
  const recents = (recentIds ?? [])
    .map((id) => options.find((option) => option.value === id) ?? null)
    .filter((option): option is PickerOption => option !== null && option.value !== "" && option.value !== value)
    .slice(0, RECENT_SHOWN);
  const rows = buildPickerRows(options, query, value);
  const noMatches = query.trim().length > 0 && rows.length === 0;
  function pick(next: string) {
    setOpen(false);
    onChange(next);
  }
  function pickFamily(family: string) {
    // 分组头=一键过滤锚点（§3.9.1）：再点同 family=清除过滤。
    setQuery((current) => (current.trim() === family ? "" : family));
  }
  function onKeyDown(nativeKey: string) {
    if (noMatches || rows.length === 0) return;
    if (nativeKey === "ArrowDown") {
      const nextH = Math.min(highlight + 1, rows.length - 1); // clamp：末行不再下移（advisor-2 V 复核 P2-4）
      setHighlight(nextH);
      listRef.current?.scrollToIndex({ index: nextH, animated: false, viewPosition: 0.5 });
    } else if (nativeKey === "ArrowUp") {
      const prevH = Math.max(highlight - 1, -1);
      setHighlight(prevH);
      if (prevH >= 0) listRef.current?.scrollToIndex({ index: prevH, animated: false, viewPosition: 0.5 });
    } else if (nativeKey === "Enter") {
      const row = rows[highlight];
      if (!row) return;
      if (row.kind === "header") pickFamily(row.label);
      else pick(row.kind === "default" ? "" : row.value);
    }
  }
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        {value !== "" ? (
          <PickerChip colors={colors} label={currentOption?.label ?? value} selected disabled={disabled} onPress={() => onChange(value)} />
        ) : null}
        {defaultOption !== undefined ? (
          <PickerChip colors={colors} label={defaultOption.label} selected={value === ""} disabled={disabled} onPress={() => onChange("")} />
        ) : null}
        {recents.map((option) => (
          <PickerChip key={option.value} colors={colors} label={option.label} selected={false} disabled={disabled} onPress={() => onChange(option.value)} />
        ))}
        <PickerChip
          colors={colors}
          label={texts.more}
          selected={false}
          disabled={disabled}
          onPress={() => {
            setQuery("");
            setOpen(true);
          }}
        />
      </View>
      {open ? (
        <Modal title={texts.title} open onOpenChange={(next) => { if (!next) setOpen(false); }}>
          <Modal.Content contentContainerStyle={{ padding: 8, gap: 8 }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                paddingVertical: 6,
                paddingHorizontal: 12,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface1,
              }}
            >
              <Icon name="Search" size={14} color={colors.foregroundMuted} />
              <TextInput
                accessibilityLabel={texts.search}
                autoFocus
                value={query}
                onChangeText={setQuery}
                onKeyPress={({ nativeEvent }) => onKeyDown(nativeEvent.key)}
                placeholder={texts.search}
                placeholderTextColor={colors.foregroundMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={{ flex: 1, minWidth: 0, padding: 0, height: 20, fontSize: 14, color: colors.foreground }}
              />
              {query.length > 0 ? (
                <Pressable accessibilityRole="button" accessibilityLabel={texts.clear} hitSlop={15} onPress={() => setQuery("")}>
                  <Icon name="X" size={14} color={colors.foregroundMuted} />
                </Pressable>
              ) : null}
            </View>
            {noMatches ? (
              <Pressable
                accessibilityRole="button"
                hitSlop={5}
                {...hoverProps}
                onPress={() => pick(query.trim())}
                style={({ pressed }) => ({ paddingVertical: 8, paddingHorizontal: 8, borderRadius: 8, backgroundColor: pressed || hovered ? colors.surface2 : "transparent" })}
              >
                <Text numberOfLines={1} style={{ fontSize: 13, color: colors.foreground }}>{fmt(texts.custom, { query: query.trim() })}</Text>
              </Pressable>
            ) : (
              <FlatList
                ref={listRef}
                data={rows}
                keyExtractor={(row) => row.key}
                onScrollToIndexFailed={({ index }) => listRef.current?.scrollToOffset({ offset: index * 44, animated: false })}
                renderItem={({ item }) => (
                  <PickerRowItem
                    colors={colors}
                    row={item}
                    selected={item.kind === "default" ? value === "" : item.kind === "option" && item.selected}
                    highlighted={rows[highlight] === item}
                    familyActive={item.kind === "header" && query.trim() === item.label}
                    familyLabel={fmt(texts.family, { family: item.label })}
                    onPick={pick}
                    onPickFamily={pickFamily}
                  />
                )}
                style={{ flexGrow: 0, maxHeight: LIST_MAX_HEIGHT }}
                keyboardShouldPersistTaps="handled"
              />
            )}
          </Modal.Content>
        </Modal>
      ) : null}
    </View>
  );
}
