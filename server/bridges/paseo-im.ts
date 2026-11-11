/** bots+ → paseo-im targets 注册表写入（bots-contract/v1；原子写；paseo-im 侧 loader 热载）。 */
import fs from "node:fs/promises";
import path from "node:path";
import { paseoImTargetsV1, CONTRACT_VERSION, DEFAULT_SENSITIVE_PATTERNS, type PaseoImTargetsV1 } from "../../shared/bots-contract.ts";
import type { Bot } from "../../shared/bot-schema.ts";

export interface BotTargetEntry {
  bot: Bot;
  /** 该 bot 生效的 F20（false → 不进注册表，路由收回）。 */
  f20: boolean;
  /** 该 bot 生效的 F23（true → sensitiveCheck + 默认规则集）。 */
  f23: boolean;
}

export function buildBotTargets(entries: BotTargetEntry[]): PaseoImTargetsV1["targets"] {
  return entries.flatMap((e) =>
    !e.bot.archived && e.f20 && e.bot.primaryChatId
      ? [{
          id: `bots-plus:${e.bot.id}`,
          agentId: e.bot.primaryChatId,
          sensitiveCheck: e.f23,
          patterns: e.f23 ? DEFAULT_SENSITIVE_PATTERNS : [],
        }]
      : [],
  );
}

export class PaseoImBridge {
  private readonly file: string;

  constructor(file: string) {
    this.file = file;
  }

  /** 全量写入 targets 注册表（原子写；写前 parse 契约 fail-fast——未来 builder 多字段即刻暴露，而非读方静默拒收）。 */
  async writeTargets(targets: PaseoImTargetsV1["targets"]) {
    const doc = paseoImTargetsV1.parse({ version: CONTRACT_VERSION, targets });
    const dir = path.dirname(this.file);
    await fs.mkdir(dir, { recursive: true });
    const tmp = path.join(dir, `.tmp-${process.pid}-${Date.now()}`);
    await fs.writeFile(tmp, JSON.stringify(doc, null, 2), "utf8");
    await fs.rename(tmp, this.file);
  }

  async writeFromBots(entries: BotTargetEntry[]) {
    await this.writeTargets(buildBotTargets(entries));
  }
}
