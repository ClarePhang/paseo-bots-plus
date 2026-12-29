/** 字段级 flag 门控提示文案（零 React/RN 依赖，可单测；对 UNIMPLEMENTED_FLAGS 如实标注无运行时效果）。 */
import { UNIMPLEMENTED_FLAGS } from "../shared/flags.ts";
import { t } from "../shared/locales.ts";

export function fieldGateNote(flagId: string, enabled: boolean): string | null {
  const unimplemented = UNIMPLEMENTED_FLAGS.includes(flagId);
  if (!enabled) {
    const key = unimplemented ? "access.field.gateOffUnimplemented" : "access.field.off";
    return t(key).replace(/\{flag\}/g, flagId);
  }
  if (unimplemented) return t("access.field.unimplementedOnly").replace(/\{flag\}/g, flagId);
  return null;
}
