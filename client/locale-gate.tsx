/** 语言边界：挂在每个宿主 surface 根组件，语言变化时以 key 重挂载子树（绕过 memo 与本地缓存标签残留）。 */
import { Fragment, useSyncExternalStore, type ReactNode } from "react";
import { useSettings } from "@getpaseo/plugin/client";
import { botsPlusUiSettings } from "./sidebar-settings.ts";
import type { Locale } from "../shared/locales.ts";
import { getActiveLocaleSnapshot, subscribeLocale, syncPreference } from "./locale-store.ts";

export function useLocale(): Locale {
  return useSyncExternalStore(subscribeLocale, getActiveLocaleSnapshot, getActiveLocaleSnapshot);
}

export function LocaleGate({ children }: { children: ReactNode }) {
  const settings = useSettings(botsPlusUiSettings);
  useLocale();
  const preference = settings.status === "ready" ? settings.values.language : "auto";
  const locale = syncPreference(preference);
  return <Fragment key={locale}>{children}</Fragment>;
}
