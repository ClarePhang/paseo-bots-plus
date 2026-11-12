/**
 * SearchPicker 的纯函数层（V 批，02-design §3.9.1）：匹配/排序/family 分组/catalog 去重。
 * 不碰 RN——node:test 直接锚定（tests/search-picker.test.ts）；组件层在 search-picker.tsx。
 * - 匹配：查询 token 化（空白拆分），AND 子串，大小写不敏感，label 与 value（model id）双字段。
 * - 排序：当前值置顶 → 默认档（value="" 或 isDefault）次之 → 前缀命中 → 子串命中；
 *   同档保持原序（stable 分桶）。
 * - 分组：family = id 首段（- _ . : / 空白分隔）小写，id 空白退 label 首词，都空返回 ""。
 * - 去重：同 id 跨 provider 合并——label 取首现、isDefault 求或、来源 provider 收集去重；
 *   多来源才标注（「 / 」连接作次行 note），单来源不标注。
 */

export interface PickerOption {
  value: string;
  label: string;
  /** 次行标注（如合并来源 provider 名）；缺省不渲染。 */
  note?: string;
  /** 目录默认模型：排序置顶（与 value="" 的「默认」档独立）。 */
  isDefault?: boolean;
}

/** dedupeModels 的输入：模型条目可携带来源 provider 展示名（跨 provider 合并时作次行标注）。 */
export interface PickerModelInput {
  id: string;
  label: string;
  isDefault?: boolean;
  provider?: string;
}

/** family 前缀：id 首段小写；id 空白退 label 首词；都空返回 ""（空 family 只可能来自空白 value）。 */
export function familyOf(value: string, label: string): string {
  const id = value.trim().toLowerCase();
  const head = id.length > 0 ? (id.split(/[-_.:\s/]+/, 1)[0] ?? "") : "";
  if (head.length > 0) return head;
  const word = label.trim().toLowerCase().split(/\s+/, 1)[0] ?? "";
  return word;
}

/** catalog 去重（同 id 跨 provider 合并，provider 次行标注）：首现顺序保留。 */
export function dedupeModels(models: readonly PickerModelInput[]): PickerOption[] {
  const merged = new Map<string, { label: string; isDefault: boolean; providers: string[] }>();
  for (const model of models) {
    const found = merged.get(model.id);
    if (found === undefined) {
      merged.set(model.id, { label: model.label, isDefault: model.isDefault === true, providers: model.provider === undefined ? [] : [model.provider] });
      continue;
    }
    found.isDefault = found.isDefault || model.isDefault === true;
    if (model.provider !== undefined && !found.providers.includes(model.provider)) found.providers.push(model.provider);
  }
  return [...merged.entries()].map(([value, found]) => ({
    value,
    label: found.label,
    ...(found.isDefault ? { isDefault: true } : {}),
    ...(found.providers.length > 1 ? { note: found.providers.join(" / ") } : {}),
  }));
}

/**
 * token 化 AND 子串匹配 + 排序：当前值置顶 → 默认档 → 前缀 → 子串；同档原序。
 * 无查询=全量（同样置顶规则，其余保持目录原序）。
 */
export function searchOptions(options: readonly PickerOption[], query: string, current: string): PickerOption[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter((token) => token.length > 0);
  const hits =
    tokens.length === 0
      ? [...options]
      : options.filter((option) => {
          const label = option.label.toLowerCase();
          const id = option.value.toLowerCase();
          return tokens.every((token) => label.includes(token) || id.includes(token));
        });
  const currentFirst: PickerOption[] = [];
  const defaultNext: PickerOption[] = [];
  const prefixThen: PickerOption[] = [];
  const substringRest: PickerOption[] = [];
  for (const option of hits) {
    if (option.value === current) currentFirst.push(option);
    else if (option.value === "" || option.isDefault === true) defaultNext.push(option);
    else if (tokens.length > 0 && tokens.some((token) => option.label.toLowerCase().startsWith(token) || option.value.toLowerCase().startsWith(token))) prefixThen.push(option);
    else substringRest.push(option);
  }
  return [...currentFirst, ...defaultNext, ...prefixThen, ...substringRest];
}

/** Modal 扁平列表的行：默认行（若有）置顶，随后 family 分组（组序=排序结果首现序），header 行内插。 */
export type PickerRow =
  | { kind: "default"; key: string; label: string }
  | { kind: "header"; key: string; label: string }
  | { kind: "option"; key: string; value: string; label: string; note?: string; selected: boolean };

export function buildPickerRows(options: readonly PickerOption[], query: string, current: string): PickerRow[] {
  const matches = searchOptions(options, query, current);
  const rows: PickerRow[] = [];
  const fallback = matches.find((option) => option.value === "");
  if (fallback !== undefined) rows.push({ kind: "default", key: "default", label: fallback.label });
  const groups = new Map<string, PickerOption[]>();
  for (const option of matches) {
    if (option.value === "") continue;
    const family = familyOf(option.value, option.label);
    const bucket = groups.get(family);
    if (bucket === undefined) groups.set(family, [option]);
    else bucket.push(option);
  }
  for (const [family, items] of groups) {
    rows.push({ kind: "header", key: `header:${family}`, label: family });
    for (const option of items) {
      rows.push({
        kind: "option",
        key: `option:${option.value}`,
        value: option.value,
        label: option.label,
        ...(option.note === undefined ? {} : { note: option.note }),
        selected: option.value === current,
      });
    }
  }
  return rows;
}
