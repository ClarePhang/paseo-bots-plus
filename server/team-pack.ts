/** F31 团队包单文件导入（requires F12）：一个 JSON 包 = team + bots[]。
 * 安全语义（flags.md F31「导入面（默认全关+剥密钥）」）：
 *  - 全量预校验后一次性创建（任一 id 冲突/roster 非法即整体拒绝，不产生半成品）；
 *  - 每个 bot 强制：非锁定 flag 显式 false 覆盖（防 flags={} 继承 host/默认开启）、routines 全 paused、
 *    channels={}（剥渠道密钥）、workspace/chat 运行态清空、archived/pinned 复位；
 *    锁定项 F11（审计先于动作，铁律 5 不可关闭）保持默认/host 继承为开启；
 *  - memberIds 必须与包内 bots 集合一致（自包含；lead ∈ memberIds）。
 * 格式：{ "format": "bots-plus-team-pack", "version": 1, "team": {...}, "bots": [...] } */
import { z } from "zod";
import { botSchemaWithIronLaws, SAFE_ID, type Bot } from "../shared/bot-schema.ts";
import { FLAGS } from "../shared/flags.ts";

/** F11 审计锁死（server/rpc/flags.ts E_F11_FORCE_OFF、design.md §flag off）：不可显式置 false。 */
const LOCKED_FLAG_IDS: Record<string, true> = { F11: true };

const IMPORT_DEFAULT_FLAGS: Record<string, boolean> = Object.fromEntries(
  FLAGS.filter((f) => LOCKED_FLAG_IDS[f.id] !== true).map((f) => [f.id, false]),
);

export const teamPackSchema = z
  .object({
    format: z.literal("bots-plus-team-pack"),
    version: z.literal(1),
    team: z
      .object({
        id: z.string().regex(SAFE_ID),
        name: z.string().min(1).max(80),
        logo: z.string().max(64).nullable().default(null),
        leadId: z.string().regex(SAFE_ID),
        memberIds: z.array(z.string().regex(SAFE_ID)).min(1).max(20),
        instructions: z.string().max(8192).nullable().default(null),
      })
      .strict(),
    bots: z.array(z.unknown()).min(1).max(20),
  })
  .strict();

export interface ParsedTeamPack {
  team: { id: string; name: string; logo: string | null; leadId: string; memberIds: string[]; instructions: string | null };
  bots: Bot[];
}

/** 解析 + 规范化：botSchemaWithIronLaws 校验后统一剥运行态/密钥，并校验包自包含。 */
export function parseTeamPack(json: string, now: string): ParsedTeamPack {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error("团队包不是合法 JSON");
  }
  const pack = teamPackSchema.parse(raw);
  const memberSet = new Set(pack.team.memberIds);
  if (memberSet.size !== pack.team.memberIds.length) throw new Error("团队包 memberIds 有重复");
  if (!memberSet.has(pack.team.leadId)) throw new Error("团队包 leadId 不在 memberIds 内");
  const bots = pack.bots.map((entry) => {
    const bot = botSchemaWithIronLaws.parse(entry);
    if (!memberSet.has(bot.id)) throw new Error(`bot ${bot.id} 不在 memberIds 内`);
    return {
      ...bot,
      schemaVersion: 1,
      revision: 0,
      // 导入面一律收紧：非锁定 flag 显式 false（非空 {} 继承）+ 全部 routines paused + 渠道/工具授权/应用/目录清空
      flags: { ...IMPORT_DEFAULT_FLAGS },
      channels: {},
      routines: bot.routines.map((r) => ({ ...r, enabled: false })),
      alwaysAllow: [],
      appRules: {},
      mcpServerIds: [],
      skillIds: [],
      apps: [],
      contactBots: "ask",
      cwd: null,
      workspaceId: null,
      primaryChatId: null,
      routineChatId: null,
      archived: false,
      pinned: false,
      createdAt: now,
      updatedAt: now,
    } satisfies Bot;
  });
  if (bots.length !== memberSet.size) throw new Error("团队包 bots 数量与 memberIds 不一致");
  return { team: pack.team, bots };
}
