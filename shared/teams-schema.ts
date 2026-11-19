/** F24 团队 schema（02-design §3.1：teams.json 控制面单文件；字段沿上游 TeamFile：logo/leadId/memberIds/instructions）。
 *  铁律：roster 校验失败即拒（memberIds 必须指向存在且未归档的 bot；leadId ∈ memberIds）；id 即路径/展示键。 */
import { z } from "zod";
import { SAFE_ID } from "./bot-schema.ts";

/** team id 即路径/展示键：与 bot SAFE_ID 同口径同源（P3-1 单源收敛，无语义差异；别名 re-export
 *  供 client 编辑预检与 server 运行时共用）。 */
export const TEAM_ID_PATTERN = SAFE_ID;

export const teamSchema = z
  .object({
    id: z.string().regex(TEAM_ID_PATTERN, "team id 只允许安全字符（路径段）"),
    name: z.string().min(1).max(80),
    /** 图标：UI 可渲染的短标识（emoji/图标名），≤64；不存远程 URL（红线⑥数据面）。 */
    logo: z.string().max(64).nullable().default(null),
    leadId: z.string(),
    memberIds: z.array(z.string()).min(1).max(20),
    instructions: z.string().max(8192).nullable().default(null),
    revision: z.number().int().min(1),
    createdAt: z.string(),
    updatedAt: z.string(),
    archivedAt: z.string().nullable(),
  })
  .strict();

export type Team = z.output<typeof teamSchema>;

/** teams.json 文件形状（控制面单文件；schemaVersion 独立字面量——沿 02 §3.5 双文件契约惯例）。 */
export const teamsFileSchema = z
  .object({ schemaVersion: z.literal(1), teams: z.array(teamSchema) })
  .strict();

export type TeamsFile = z.output<typeof teamsFileSchema>;

export const EMPTY_TEAMS_FILE: TeamsFile = { schemaVersion: 1, teams: [] };
