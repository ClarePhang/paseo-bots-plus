/**
 * Teams 编辑器纯逻辑（F24 编辑卡；沿 search-picker-logic/form-logic 惯例——
 * 无 react-native/SDK 依赖，node:test 直接锚定）。
 * - 校验：id 格式（server teams-schema 同一正则的 client 预检）、name/logo/instructions 上限、
 *   roster 铁律（成员 1–20、lead ∈ memberIds）——服务端 fail-closed，这里先行拦截 fail-fast。
 * - 构造：草稿 → teams.create / teams.update 的 team 写面（空串归一化为 null，
 *   沿 T1 教训：update 面无 default，字段必须显式给出，不能靠 default 回填）。
 * 文案走 shared/locales t()（缺键 fail-visible 返回键名）。
 */
import { t } from "../../shared/locales.ts";
import { TEAM_ID_PATTERN } from "../../shared/teams-schema.ts";

/** team 写面（teams.create 的 teamInput / teams.update 的 teamPatchInput 全字段形态）。 */
export interface TeamWriteFields {
  id: string;
  name: string;
  logo: string | null;
  leadId: string;
  memberIds: string[];
  instructions: string | null;
}

/** 表单草稿（视图态）：logo/instructions 空串表示 null，保存时归一化。 */
export interface TeamDraft {
  /** 新建时可填；编辑既有 team 时锁定（id 即路径/展示键，服务端不改 id）。 */
  id: string;
  name: string;
  logo: string;
  leadId: string;
  memberIds: string[];
  instructions: string;
}

/** server teams-schema 的 id 正则（路径段安全字符）：字母或数字开头，仅字母数字与 . _ -，≤128。 */
/** id 校验：必填 + 格式（新建面用；编辑面 id 锁定不进校验）。 */
export function teamIdError(id: string): string | null {
  const trimmed = id.trim();
  if (trimmed.length === 0) return t("teams.id.required");
  if (!TEAM_ID_PATTERN.test(trimmed)) return t("teams.id.invalid");
  return null;
}

/**
 * 表单校验：返回首个错误文案（null=可存）。skipId=true（编辑既有 team）时跳过 id 校验。
 * 校验序：id → name → roster（成员数 → lead∈成员）→ logo/instructions 上限。
 */
export function teamFormError(draft: TeamDraft, opts?: { skipId?: boolean }): string | null {
  if (opts?.skipId !== true) {
    const idError = teamIdError(draft.id);
    if (idError !== null) return idError;
  }
  const name = draft.name.trim();
  if (name.length === 0) return t("teams.name.required");
  if (name.length > 80) return t("teams.name.max");
  if (draft.memberIds.length < 1) return t("teams.members.required");
  if (draft.memberIds.length > 20) return t("teams.members.max");
  if (!draft.memberIds.includes(draft.leadId)) return t("teams.lead.notMember");
  if (draft.logo.trim().length > 64) return t("teams.logo.max");
  if (draft.instructions.length > 8192) return t("teams.instructions.max");
  return null;
}

/** 既有 team → 草稿（编辑播种；logo/instructions 的 null 显示为空串）。 */
export function toTeamDraft(team: {
  id: string;
  name: string;
  logo: string | null;
  leadId: string;
  memberIds: readonly string[];
  instructions: string | null;
}): TeamDraft {
  return { id: team.id, name: team.name, logo: team.logo ?? "", leadId: team.leadId, memberIds: [...team.memberIds], instructions: team.instructions ?? "" };
}

/** 新建草稿种子。 */
export function blankTeamDraft(): TeamDraft {
  return { id: "", name: "", logo: "", leadId: "", memberIds: [], instructions: "" };
}

/** 草稿 → team 写面：id/name trim；空 logo/instructions 归一化为 null；memberIds 拷贝防共享引用。 */
export function buildTeamWriteFields(draft: TeamDraft): TeamWriteFields {
  const name = draft.name.trim();
  const logo = draft.logo.trim();
  const instructions = draft.instructions.trim();
  return {
    id: draft.id.trim(),
    name,
    logo: logo.length > 0 ? logo : null,
    leadId: draft.leadId,
    memberIds: [...draft.memberIds],
    instructions: instructions.length > 0 ? instructions : null,
  };
}
