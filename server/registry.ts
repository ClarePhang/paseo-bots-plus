/** registry：bot 配置记录的 CRUD（控制面 registry/<botId>.json；原子写+revision 乐观锁）。 */
import fs from "node:fs/promises";
import path from "node:path";
import { botSchema, botSchemaWithIronLaws, type Bot } from "../shared/bot-schema.ts";
import { computeFlags, type FlagState } from "./flag-engine.ts";
import { nowIso } from "./time.ts";
import { readJson, withFileLock, writeJsonAtomic } from "./storage.ts";
import { assertSafeId } from "./paths.ts";
import { bizError } from "../shared/biz-error.ts";

export class RevisionConflictError extends Error {
  readonly botId: string;
  readonly expected: number;
  readonly actual: number;

  constructor(botId: string, expected: number, actual: number) {
    super(bizError("E_BOT_REVISION_CONFLICT", `bots.update 乐观锁冲突：bot=${botId} expected=${expected} actual=${actual}`, { id: botId, expected: String(expected), actual: String(actual) }).message);
    this.botId = botId;
    this.expected = expected;
    this.actual = actual;
  }
}

function botFile(registryDir: string, id: string) {
  return path.join(registryDir, `${id}.json`);
}

async function readBot(registryDir: string, id: string): Promise<Bot | null> {
  const status = await readBotStatus(registryDir, id);
  if (status.kind !== "ok") return null;
  return status.bot;
}

type BotFileStatus = { kind: "ok"; bot: Bot } | { kind: "missing" } | { kind: "corrupt" };

/** 三态读取（B·复核 3.3）：corrupt ≠ missing——create/update/archive 对 corrupt 拒绝覆盖（防数据损失/forward-compat 覆写）。 */
async function readBotStatus(registryDir: string, id: string): Promise<BotFileStatus> {
  let raw: unknown;
  try {
    raw = await readJson<unknown>(botFile(registryDir, id));
  } catch (error) {
    // L8：坏 JSON 只跳过该 bot（warn 节流交由调用方），不得炸掉 listBots/调度链；ENOENT 由 readJson 返回 null。
    console.warn(`[registry] bot 文件损坏已跳过：${id}：${String(error).slice(0, 160)}`);
    return { kind: "corrupt" };
  }
  if (raw === null) return { kind: "missing" };
  const parsed = botSchema.safeParse(raw);
  if (!parsed.success) {
    console.warn(`[registry] bot 文件不合规已跳过：${id}：${parsed.error.message.slice(0, 160)}`);
    return { kind: "corrupt" };
  }
  return { kind: "ok", bot: parsed.data };
}

async function writeBot(registryDir: string, bot: Bot) {
  // M7：bot 记录含 channels（渠道路由/凭据类字段）——0600 落盘（同 relay/webhook 口径）
  await writeJsonAtomic(botFile(registryDir, bot.id), bot, 0o600);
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
  assertSafeId(id, "bot id");
  const bot = await readBot(registryDir, id);
  return bot ? { bot, flags: computeFlags(bot.flags, hostFlags) } : null;
}

export async function createBot(registryDir: string, input: Omit<Bot, "revision" | "createdAt" | "updatedAt">): Promise<Bot> {
  assertSafeId(input.id, "bot id");
  return withFileLock(botFile(registryDir, input.id), async () => {
    const status = await readBotStatus(registryDir, input.id);
    if (status.kind === "corrupt") {
      throw new Error(`registry 文件存在但不可解析（${input.id}.json）——请先修复/备份后再创建，拒绝静默覆盖`);
    }
    if (status.kind === "ok") throw bizError("E_BOT_EXISTS", `bot 已存在：${input.id}`, { id: input.id });
    const ts = nowIso();
    const bot = botSchemaWithIronLaws.parse({ ...input, revision: 0, createdAt: ts, updatedAt: ts });
    return writeBot(registryDir, bot);
  });
}

export async function updateBot(
  registryDir: string,
  patch: Partial<Bot> & { id: string },
  expectedRevision: number,
): Promise<Bot> {
  assertSafeId(patch.id, "bot id");
  // C1 窄 patch：仅合并显式非 undefined 键（Zod default 或调用方 undefined 字段不得清空既有配置）。
  const narrow = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<Bot>;
  return withFileLock(botFile(registryDir, patch.id), async () => {
    const status = await readBotStatus(registryDir, patch.id);
    if (status.kind === "corrupt") {
      throw new Error(`registry 文件损坏（${patch.id}.json），拒绝更新——请先修复`);
    }
    const current = status.kind === "ok" ? status.bot : null;
    if (!current) throw bizError("E_BOT_NOT_FOUND", `bot 不存在：${patch.id}`, { id: patch.id });
    if (current.revision !== expectedRevision) {
      throw new RevisionConflictError(patch.id, expectedRevision, current.revision);
    }
    if (current.archived) throw bizError("E_BOT_ARCHIVED_UPDATE", `bot 已归档，拒绝更新：${patch.id}`, { id: patch.id }); // M5：归档后不可再改
    // createdAt 建档后不可变（advisor 低危：patch spread 可覆盖——服务端字段在 merge 后强制回写）
    const merged = botSchemaWithIronLaws.parse({ ...current, ...narrow, id: patch.id, revision: current.revision + 1, createdAt: current.createdAt, updatedAt: nowIso() });
    return writeBot(registryDir, merged);
  });
}

/** flags.set bot 级写路径：与 updateBot 同一把 per-file 锁内重读合并单个 flag（M9 并发切换不同 flag 不互覆）。 */
export async function setBotFlagOverride(registryDir: string, botId: string, flagId: string, value: boolean | null): Promise<Bot> {
  assertSafeId(botId, "bot id");
  return withFileLock(botFile(registryDir, botId), async () => {
    const status = await readBotStatus(registryDir, botId);
    if (status.kind === "corrupt") {
      throw new Error(`registry 文件损坏（${botId}.json），拒绝更新——请先修复`);
    }
    const current = status.kind === "ok" ? status.bot : null;
    if (!current) throw bizError("E_BOT_NOT_FOUND", `bot 不存在：${botId}`, { id: botId });
    if (current.archived) throw bizError("E_BOT_ARCHIVED_UPDATE", `bot 已归档，拒绝更新：${botId}`, { id: botId });
    const flags = { ...current.flags };
    if (value === null) delete flags[flagId];
    else flags[flagId] = value;
    const merged = botSchemaWithIronLaws.parse({ ...current, flags, revision: current.revision + 1, updatedAt: nowIso() });
    return writeBot(registryDir, merged);
  });
}

/** 仅用于导入失败回滚：删除刚创建、尚未对外暴露的 bot 文件（不做归档语义）。 */
export async function deleteBotForRollback(registryDir: string, id: string): Promise<void> {
  assertSafeId(id, "bot id");
  await withFileLock(botFile(registryDir, id), () => fs.rm(botFile(registryDir, id), { force: true }));
}

/** 归档（archived=true）或恢复归档（archived=false）：幂等（目标态已成立时不再写盘），状态变化递增 revision（M5 乐观锁）。 */
export async function archiveBot(registryDir: string, id: string, archived = true): Promise<boolean> {
  assertSafeId(id, "bot id");
  return withFileLock(botFile(registryDir, id), async () => {
    const current = await readBot(registryDir, id);
    if (!current) return false;
    if (current.archived === archived) return true;
    await writeBot(registryDir, { ...current, archived, pinned: archived ? false : current.pinned, revision: current.revision + 1, updatedAt: nowIso() });
    return true;
  });
}

/** 原始读写（compat 用：保留上游未归档字段的投影边界由 compat 处理）。 */
export async function readRawBot(registryDir: string, id: string) {
  assertSafeId(id, "bot id");
  return readJson<unknown>(botFile(registryDir, id));
}

/** compat 原始口（advisor 11-18）：整 Bot 直写——**绕过 createdAt 不可变契约**（updateBot 的强制回写
 *  在此不生效）。当前无调用者（compat v2 预留）；启用时须自行保证 createdAt/审计纪律。 */
export async function writeRawBot(registryDir: string, bot: Bot) {
  assertSafeId(bot.id, "bot id");
  return writeBot(registryDir, bot);
}
