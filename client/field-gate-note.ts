/** 字段级 flag 门控提示文案（零 React/RN 依赖，可单测）。 */
import { t } from "../shared/locales.ts";

export function fieldGateNote(flagId: string, enabled: boolean): string | null {
  if (!enabled) return t("access.field.off").replace(/\{flag\}/g, flagId);
  return null;
}
