/**
 * i18n 骨架：flat key 字典 + t(key)。无 node 依赖（client 与 server 均可直接 import）。
 *
 * 字典数据在 shared/i18n/zh-CN.json（源语言）与 shared/i18n/en.json，两文件键集必须一致
 * （scripts/check-i18n.mjs 校验，`npm run check:i18n`）。
 *
 * 装配：client/register-locales.ts 对每个语言调用一次 registerLocale(locale, dict)，之后 t(key) 生效；
 * 未注册时 t 一律返回 key 本身（fail-visible，界面直接暴露缺失键）。
 * 值不支持插值：含 {name} 占位符的文案由调用侧 fmt(t(...), {...}) 替换。
 *
 * 当前语言：t() 默认读 activeLocale（初值 DEFAULT_LOCALE = zh-CN）。client 侧由 LocaleGate 把
 * 「跟随宿主（auto）/ 简体中文 / English」偏好与宿主 client.i18n.locale 合成后写入 setActiveLocale，
 * 并在语言变化时以 key 重挂载界面子树，保证渲染期与回调期 t() 都取到当前语言。
 */

/** flat 键字典：键为稳定字符串 id，值为文案；禁止嵌套。 */
export type LocaleDict = Record<string, string>;

/** 支持的语言；zh-CN 为源语言与缺键回落。 */
export const LOCALES = ["zh-CN", "en"] as const;
export type Locale = (typeof LOCALES)[number];

/** 用户在设置里选择的语言偏好：auto=跟随 Paseo 宿主语言，其余为固定覆盖。 */
export type LocalePreference = "auto" | Locale;
export const LOCALE_PREFERENCES: readonly LocalePreference[] = ["auto", "zh-CN", "en"];

export const DEFAULT_LOCALE: Locale = "zh-CN";

/** 语言本名（语言选择项固定用目标语言自身文字，不随当前界面语言翻译）。 */
export const LOCALE_NATIVE_NAMES: Readonly<Record<Locale, string>> = { "zh-CN": "简体中文", en: "English" };

const dicts: { [K in Locale]?: LocaleDict } = {};
let activeLocale: Locale = DEFAULT_LOCALE;

/** 注入一个语言的字典（重复注入整表覆盖）。 */
export function registerLocale(locale: Locale, dict: LocaleDict): void {
  dicts[locale] = dict;
}

/**
 * 解析有效语言：偏好非 auto 时直接采用；auto 时中文系宿主（zh-CN / zh / zh-Hans 等）→ zh-CN，
 * 其余非空宿主语言 → en（插件仅发布 zh-CN/en 双语，其余宿主语言与 paseo-bots 一致回落英文）；
 * 宿主语言未知（空/null）时回落 DEFAULT_LOCALE，保持纯 Node 测试默认中文行为。
 */
export function resolveLocale(hostLocale: string | null | undefined, preference: LocalePreference = "auto"): Locale {
  if (preference !== "auto" && (LOCALES as readonly string[]).includes(preference)) return preference;
  const raw = (hostLocale ?? "").trim().toLowerCase();
  if (!raw) return DEFAULT_LOCALE;
  return raw.startsWith("zh") ? "zh-CN" : "en";
}

/** 设置全局 activeLocale（供 LocaleGate / locale store 在渲染前同步写入）。 */
export function setActiveLocale(locale: Locale): void {
  activeLocale = locale;
}

export function getActiveLocale(): Locale {
  return activeLocale;
}

/** 取文案：未显式传 locale 时用 activeLocale；目标语言缺键回落默认语言（zh-CN），仍缺返回 key 本身。 */
export function t(key: string, locale: Locale = activeLocale): string {
  return dicts[locale]?.[key] ?? dicts[DEFAULT_LOCALE]?.[key] ?? key;
}

/** 绑定语言的便捷层：供组件按当前语言取词。 */
export function translator(locale: Locale): (key: string) => string {
  return (key) => t(key, locale);
}
