/** bots+ → paseo-im targets 注册表写入（bots-contract/v1；原子写；paseo-im 侧 loader 热载）。 */
import fs from "node:fs/promises";
import path from "node:path";
import { paseoImTargetsV1, CONTRACT_VERSION, DEFAULT_SENSITIVE_PATTERNS, type PaseoImTargetsV1 } from "../../shared/bots-contract.ts";
import type { Bot } from "../../shared/bot-schema.ts";

export interface BotTargetInput {
  botId: string;
  primaryChatId: string;
  /** F23 开启 → sensitiveCheck=true + 默认规则集。 */
  f23On: boolean;
}

export function buildBotTargets(bots: Bot[], opts: { f23On: boolean }): PaseoImTargetsV1["targets"] {
  return bots
    .filter((b) => !b.archived && b.primaryChatId)
    .map((b) => ({
      id: `bots-plus:${b.id}`,
      agentId: b.primaryChatId as string,
      sensitiveCheck: opts.f23On,
      patterns: opts.f23On ? DEFAULT_SENSITIVE_PATTERNS : [],
    }));
}

export class PaseoImBridge {
  private readonly file: string;

  constructor(file: string) {
    this.file = file;
  }

  /** 全量写入 targets 注册表（原子写；paseo-im loader 热载）。 */
  async writeTargets(targets: PaseoImTargetsV1["targets"]) {
    const doc: PaseoImTargetsV1 = { version: CONTRACT_VERSION, targets };
    const dir = path.dirname(this.file);
    await fs.mkdir(dir, { recursive: true });
    const tmp = path.join(dir, `.tmp-${Date.now()}`);
    await fs.writeFile(tmp, JSON.stringify(doc, null, 2), "utf8");
    await fs.rename(tmp, this.file);
  }

  async writeFromBots(bots: Bot[], opts: { f23On: boolean }) {
    await this.writeTargets(buildBotTargets(bots, opts));
  }
}
