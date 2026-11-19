/**
 * i18n 骨架：flat key 字典 + t(key)。无 node 依赖（client 与 server 均可直接 import）。
 *
 * 字典数据在 shared/i18n/zh-CN.json（源语言，提取自 client/ 现有硬编码文案）与 shared/i18n/en.json，
 * 两文件键集必须一致（scripts/check-i18n.mjs 校验，`npm run check:i18n`）。
 *
 * 装配：应用入口对每个语言调用一次 registerLocale(locale, dict)，之后 t(key) 生效；
 * 未注册时 t 一律返回 key 本身（fail-visible，界面直接暴露缺失键）。
 * 值不支持插值：含 {name} 占位符的文案由调用侧自行替换。
 *
 * en 声明：en 为预留镜像（键集与 zh-CN 逐键对齐，check:i18n 门禁强制，键数随批演进）；v1 的 t() 恒 zh-CN（DEFAULT_LOCALE），
 * 无宿主语言探测——接宿主 locale 时需改 DEFAULT_LOCALE 与 LOCALES 注册序。
 */

/** flat 键字典：键为稳定字符串 id，值为文案；禁止嵌套。 */
export type LocaleDict = Record<string, string>;

/** 支持的语言；zh-CN 为源语言与回落。 */
export const LOCALES = ["zh-CN", "en"] as const;
export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "zh-CN";

const dicts: { [K in Locale]?: LocaleDict } = {};

/** 注入一个语言的字典（重复注入整表覆盖）。 */
export function registerLocale(locale: Locale, dict: LocaleDict): void {
  dicts[locale] = dict;
}

/** 取文案：指定语言缺键回落默认语言（zh-CN），仍缺返回 key 本身。 */
export function t(key: string, locale: Locale = DEFAULT_LOCALE): string {
  return dicts[locale]?.[key] ?? dicts[DEFAULT_LOCALE]?.[key] ?? key;
}

/** 绑定语言的便捷层：供组件按当前语言取词。 */
export function translator(locale: Locale): (key: string) => string {
  return (key) => t(key, locale);
}
