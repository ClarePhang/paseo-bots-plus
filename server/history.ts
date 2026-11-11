/** History 快照（02-design §3.9 ③）：bots.update 前的全量 bot 快照落盘。
 * 语义（advisor 拍板；U 批修正）：每 bot 保留 20 条；60s 合并——距最新快照 <60s 的更新刷新最新
 * 的 savedAt 而不追加、也不覆写内容（同一步多字段编辑=一个版本，burst 基线不可丢）；快照含
 * {savedAt, bot}；恢复=走 bots.update（clamp+审计已有），不提供 restore RPC。只有 RPC 更新路径
 * 计快照：接线点在 index.server.ts 的 botsUpdateRpc handler 内（updateBot **成功之后**，
 * best-effort——失败的更新不留快照，快照故障不阻断编辑），executor provision / compat import
 * 直调 registry.updateBot 不经过它。
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { Bot } from "../shared/bot-schema.ts";
import { dataRoot } from "./paths.ts";
import { readJson, writeJsonAtomic } from "./storage.ts";

/** 每 bot 快照保留上限（advisor 拍板）。 */
export const HISTORY_MAX_PER_BOT = 20;
/** 合并窗口：距最新快照 <60s 的更新替换最新文件而非追加。 */
export const HISTORY_MERGE_WINDOW_MS = 60_000;

/** 命名选型：seq 递增（0001.json…，4 位补零）；合并时原位覆写最新 seq 文件，排序=文件名排序。 */
export const historyDir = path.join(dataRoot, "history");

export interface BotSnapshot {
  savedAt: string;
  bot: Bot;
}

const seqFile = (seq: number) => `${String(seq).padStart(4, "0")}.json`;

/** 列出该 bot 目录下全部快照 seq（升序）；目录不存在或文件名不合式则忽略。 */
async function listSeqs(dir: string): Promise<number[]> {
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return names
    .map((name) => (/^(\d+)\.json$/.exec(name)?.[1]))
    .filter((seq): seq is string => seq !== undefined)
    .map(Number)
    .sort((a, b) => a - b);
}

/** bots.update 成功后调用：捕获更新前 bot 全量快照。now=epoch ms，savedAt 由它派生（测试可注入时钟）。
 * U 批修正：
 * - 窗口合并不覆写内容——最新快照的内容是本段 burst 的基线（v0），覆写会让恢复点丢失基线。
 *   命中窗口时仅刷新 savedAt（「基线至今仍有效」，burst 持续则窗口顺延）；内容原样保留。
 * - 最新快照损坏（坏 JSON 等）视为无最新：跳过合并、追加新 seq，绝不抛错阻断 bot 编辑。 */
export async function captureBotSnapshot(historyRoot: string, bot: Bot, now: number): Promise<void> {
  const dir = path.join(historyRoot, bot.id);
  const seqs = await listSeqs(dir);
  const newest = seqs.at(-1);

  if (newest !== undefined) {
    const latest = await readJson<BotSnapshot>(path.join(dir, seqFile(newest))).catch(() => null);
    if (latest && now - Date.parse(latest.savedAt) < HISTORY_MERGE_WINDOW_MS) {
      await writeJsonAtomic(path.join(dir, seqFile(newest)), { savedAt: new Date(now).toISOString(), bot: latest.bot });
      return;
    }
  }

  const snapshot: BotSnapshot = { savedAt: new Date(now).toISOString(), bot };
  const next = (newest ?? 0) + 1;
  await writeJsonAtomic(path.join(dir, seqFile(next)), snapshot);
  // 超上限裁剪最旧（best-effort：并发裁剪竞态忽略）
  const excess = seqs.length + 1 - HISTORY_MAX_PER_BOT;
  for (const seq of seqs.slice(0, Math.max(0, excess))) {
    await fs.unlink(path.join(dir, seqFile(seq))).catch(() => {});
  }
}
