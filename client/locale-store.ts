/**
 * 客户端界面语言状态源（纯 TS，无 React/SDK 运行时依赖，便于 Node 单测）。
 *
 * hostLocale 来自宿主 PluginClientContext.i18n（运行时实例带 locale getter 与 subscribe）；
 * preference 来自设备级 botsPlusUiSettings.language；两者经 resolveLocale 合成 activeLocale 写回
 * shared/locales.ts，供 t() 在渲染与事件回调中同步读取。
 */
import { getActiveLocale, resolveLocale, setActiveLocale, type Locale, type LocalePreference } from "../shared/locales.ts";

export interface HostI18nLike {
  readonly locale: string;
  subscribe?: (listener: () => void) => () => void;
}

let hostLocale: string | null = null;
let preference: LocalePreference = "auto";
const listeners = new Set<() => void>();

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getActiveLocaleSnapshot(): Locale {
  return getActiveLocale();
}

export function getHostLocaleSnapshot(): string | null {
  return hostLocale;
}

function applyHostLocale(nextHost: string | null): void {
  hostLocale = nextHost;
  const next = resolveLocale(hostLocale, preference);
  const changed = next !== getActiveLocale();
  setActiveLocale(next);
  if (changed) for (const listener of [...listeners]) listener();
}

/** LocaleGate 渲染期同步偏好：只写模块 activeLocale（不通知订阅者，避免渲染期触发他组件 setState），返回本次有效语言作 key。 */
export function syncPreference(nextPreference: LocalePreference): Locale {
  preference = nextPreference;
  const next = resolveLocale(hostLocale, preference);
  setActiveLocale(next);
  return next;
}

/** 连接宿主 i18n：立即同步当前语言并订阅后续 languageChanged；返回解绑函数（宿主测试替身无 subscribe 时也能工作）。 */
export function connectHostI18n(i18n: HostI18nLike | null | undefined): () => void {
  applyHostLocale(i18n?.locale ?? null);
  if (!i18n || typeof i18n.subscribe !== "function") return () => {};
  const unsubscribe = i18n.subscribe(() => applyHostLocale(i18n.locale));
  return typeof unsubscribe === "function" ? unsubscribe : () => {};
}
