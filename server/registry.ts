/** registry：bot 配置记录的 CRUD（控制面 registry/<botId>.json；原子写+revision 乐观锁）。 */
import fs from "node:fs/promises";
import path from "node:path";
import { botSchema, type Bot } from "../shared/bot-schema.ts";
import { computeFlags, type FlagState } from "./flag-engine.ts";
import { nowIso } from "./time.ts";
import { readJson, writeJsonAtomic } from "./storage.ts";

export class RevisionConflictError extends Error {
  readonly botId: string;
  readonly expected: number;
  readonly actual: number;

  constructor(botId: string, expected: number, actual: number) {
    super(`bots.update 乐观锁冲突：bot=${botId} expected=${expected} actual=${actual}`);
    this.botId = botId;
    this.expected = expected;
    this.actual = actual;
  }
}

function botFile(registryDir: string, id: string) {
  return path.join(registryDir, `${id}.json`);
}

async function readBot(registryDir: string, id: string): Promise<Bot | null> {
  const raw = await readJson<unknown>(botFile(registryDir, id));
  return raw === null ? null : botSchema.parse(raw);
}

async function writeBot(registryDir: string, bot: Bot) {
  await writeJsonAtomic(botFile(registryDir, bot.id), bot);
  return bot;
}

export async function listBots(registryDir: string, hostFlags: Record<string, boolean>): Promise<Array<{ bot: Bot; flags: FlagState[] }>> {
  let files: string[] = [];
  try {
    files = (await fs.readdir(registryDir)).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const out: Array<{ bot: Bot; flags: FlagState[] }> = [];
  for (const file of files) {
    const bot = await readBot(registryDir, path.basename(file, ".json"));
    if (bot) out.push({ bot, flags: computeFlags(bot.flags, hostFlags) });
  }
  out.sort((a, b) => (a.bot.pinned === b.bot.pinned ? a.bot.name.localeCompare(b.bot.name) : a.bot.pinned ? -1 : 1));
  return out;
}

export async function getBot(registryDir: string, id: string, hostFlags: Record<string, boolean>): Promise<{ bot: Bot; flags: FlagState[] } | null> {
  const bot = await readBot(registryDir, id);
  return bot ? { bot, flags: computeFlags(bot.flags, hostFlags) } : null;
}

export async function createBot(registryDir: string, input: Omit<Bot, "revision" | "createdAt" | "updatedAt">): Promise<Bot> {
  const existing = await readBot(registryDir, input.id);
  if (existing) throw new Error(`bot 已存在：${input.id}`);
  const ts = nowIso();
  const bot = botSchema.parse({ ...input, revision: 0, createdAt: ts, updatedAt: ts });
  return writeBot(registryDir, bot);
}

export async function updateBot(
  registryDir: string,
  patch: Partial<Bot> & { id: string },
  expectedRevision: number,
): Promise<Bot> {
  const current = await readBot(registryDir, patch.id);
  if (!current) throw new Error(`bot 不存在：${patch.id}`);
  if (current.revision !== expectedRevision) {
    throw new RevisionConflictError(patch.id, expectedRevision, current.revision);
  }
  const merged = botSchema.parse({ ...current, ...patch, id: patch.id, revision: current.revision + 1, updatedAt: nowIso() });
  return writeBot(registryDir, merged);
}

export async function archiveBot(registryDir: string, id: string): Promise<boolean> {
  const current = await readBot(registryDir, id);
  if (!current) return false;
  await writeBot(registryDir, { ...current, archived: true, pinned: false, updatedAt: nowIso() });
  return true;
}

/** 原始读写（compat 用：保留上游未归档字段的投影边界由 compat 处理）。 */
export async function readRawBot(registryDir: string, id: string) {
  return readJson<unknown>(botFile(registryDir, id));
}

export async function writeRawBot(registryDir: string, bot: Bot) {
  return writeBot(registryDir, bot);
}
