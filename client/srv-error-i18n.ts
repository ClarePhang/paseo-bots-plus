// client/srv-error-i18n.ts
/**
 * 精选服务端报错的展示层本地化（纯函数；在 errorText 统一出口调用）。
 * 显式字面量 t 调用键供 scripts/check-i18n.mjs 静态扫描命中。
 */
import { parseBizErrorTag } from "../shared/biz-error.ts";
import { getActiveLocale, t } from "../shared/locales.ts";

function templateFor(code: string): string | null {
  switch (code) {
    case "E_BOT_NOT_FOUND": return t("srvErr.E_BOT_NOT_FOUND");
    case "E_BOT_EXISTS": return t("srvErr.E_BOT_EXISTS");
    case "E_BOT_ARCHIVED_UPDATE": return t("srvErr.E_BOT_ARCHIVED_UPDATE");
    case "E_BOT_ARCHIVED_PROVISION": return t("srvErr.E_BOT_ARCHIVED_PROVISION");
    case "E_BOT_REVISION_CONFLICT": return t("srvErr.E_BOT_REVISION_CONFLICT");
    case "E_FLAG_UNKNOWN": return t("srvErr.E_FLAG_UNKNOWN");
    case "E_F11_FORCE_OFF": return t("srvErr.E_F11_FORCE_OFF");
    case "E_TEAM_NOT_FOUND": return t("srvErr.E_TEAM_NOT_FOUND");
    case "E_F24_OFF": return t("srvErr.E_F24_OFF");
    case "E_F31_OFF": return t("srvErr.E_F31_OFF");
    case "E_TEAM_EXISTS_ARCHIVED": return t("srvErr.E_TEAM_EXISTS_ARCHIVED");
    case "E_LIB_FLAG_OFF": return t("srvErr.E_LIB_FLAG_OFF");
    case "E_SKILL_EXISTS": return t("srvErr.E_SKILL_EXISTS");
    case "E_SKILL_NOT_FOUND": return t("srvErr.E_SKILL_NOT_FOUND");
    case "E_MCP_NOT_FOUND": return t("srvErr.E_MCP_NOT_FOUND");
    case "E_MCP_SECRET_INCOMPLETE": return t("srvErr.E_MCP_SECRET_INCOMPLETE");
    case "E_MCP_SECRET_KEY_DENIED": return t("srvErr.E_MCP_SECRET_KEY_DENIED");
    case "E_F04_OFF": return t("srvErr.E_F04_OFF");
    case "E_MEMORY_NAME_INVALID": return t("srvErr.E_MEMORY_NAME_INVALID");
    case "E_MEMORY_CAS_CONFLICT": return t("srvErr.E_MEMORY_CAS_CONFLICT");
    case "E_F19_OFF": return t("srvErr.E_F19_OFF");
    case "E_F34_OFF": return t("srvErr.E_F34_OFF");
    case "E_NIGHTMARE_NO_MODEL": return t("srvErr.E_NIGHTMARE_NO_MODEL");
    case "E_F26_OFF": return t("srvErr.E_F26_OFF");
    case "E_F08_OFF": return t("srvErr.E_F08_OFF");
    case "E_SKILL_SRC_URL": return t("srvErr.E_SKILL_SRC_URL");
    case "E_SKILL_SRC_WHITELIST": return t("srvErr.E_SKILL_SRC_WHITELIST");
    case "E_SKILL_SRC_HOST": return t("srvErr.E_SKILL_SRC_HOST");
    case "E_SKILL_SRC_PATH": return t("srvErr.E_SKILL_SRC_PATH");
    case "E_SKILL_FRONTMATTER": return t("srvErr.E_SKILL_FRONTMATTER");
    case "E_SKILL_NAME_INVALID": return t("srvErr.E_SKILL_NAME_INVALID");
    case "E_SKILL_BODY_EMPTY": return t("srvErr.E_SKILL_BODY_EMPTY");
    case "E_SKILL_BATCH_LIMIT": return t("srvErr.E_SKILL_BATCH_LIMIT");
    case "E_SKILL_RES_COUNT": return t("srvErr.E_SKILL_RES_COUNT");
    case "E_SKILL_RES_TOTAL_SIZE": return t("srvErr.E_SKILL_RES_TOTAL_SIZE");
    case "E_SKILL_SRC_MISSING_PATH": return t("srvErr.E_SKILL_SRC_MISSING_PATH");
    case "E_SKILL_SRC_OUTSIDE": return t("srvErr.E_SKILL_SRC_OUTSIDE");
    case "E_SKILL_NOT_IN_REPO": return t("srvErr.E_SKILL_NOT_IN_REPO");
    case "E_SKILL_IMPORT_FETCH": return t("srvErr.E_SKILL_IMPORT_FETCH");
    case "E_SKILL_SKIP_OUTSIDE": return t("srvErr.E_SKILL_SKIP_OUTSIDE");
    case "E_SKILL_SKIP_DUPLICATE": return t("srvErr.E_SKILL_SKIP_DUPLICATE");
    case "E_SKILL_SKIP_RESOURCE": return t("srvErr.E_SKILL_SKIP_RESOURCE");
    case "E_SKILL_SKIP_READ": return t("srvErr.E_SKILL_SKIP_READ");
    case "E_SKILL_SKIP_EXISTS": return t("srvErr.E_SKILL_SKIP_EXISTS");
    case "E_SKILL_SKIP_ITEM_FAILED": return t("srvErr.E_SKILL_SKIP_ITEM_FAILED");
    case "E_SKILL_SKIP_NOT_FOUND": return t("srvErr.E_SKILL_SKIP_NOT_FOUND");
    default: return null;
  }
}

/** 展示层翻译：zh 界面直接回原中文（剥标记）；en 界面查模板插值，未识别 fail-open 回原中文。 */
export function localizeServerError(text: string): string {
  const parsed = parseBizErrorTag(text);
  if (!parsed) return text;
  if (getActiveLocale() === "zh-CN") return parsed.zh;
  const template = templateFor(parsed.code);
  if (!template) return parsed.zh;
  return template.replace(/\{(\w+)\}/g, (_whole, key: string) => parsed.params[key] ?? "");
}
