/** F24 teams 控制面 CRUD（teams.json 单文件；原子写+revision 乐观锁；roster 校验 fail-closed）。
 *  沿 registry.ts 惯例：RevisionConflict 同构、archived 拒改、nowIso 时间戳。
 *  roster 校验（本文件导出纯函数）：memberIds 必须指向 registry 中存在且未归档的 bot；leadId ∈ memberIds。 */
import path from "node:path";
import type { Bot } from "../shared/bot-schema.ts";
import { EMPTY_TEAMS_FILE, teamsFileSchema, type Team, type TeamsFile } from "../shared/teams-schema.ts";
import { assertSafeId } from "./paths.ts";
import { readJson, writeJsonAtomic } from "./storage.ts";
import { nowIso } from "./time.ts";

export class TeamRevisionConflictError extends Error {
  readonly teamId: string;
  readonly expected: number;
  readonly actual: number;

  constructor(teamId: string, expected: number, actual: number) {
    super(`teams.update 乐观锁冲突：team=${teamId} expected=${expected} actual=${actual}`);
    this.teamId = teamId;
    this.expected = expected;
    this.actual = actual;
  }
}

export class TeamRosterError extends Error {
  readonly teamId: string;
  readonly missing: string[];
  readonly leadNotMember: boolean;

  constructor(teamId: string, missing: string[], leadNotMember: boolean) {
    const parts: string[] = [];
    if (missing.length) parts.push(`memberIds 不存在或已归档：${missing.join(", ")}`);
    if (leadNotMember) parts.push("leadId 不在 memberIds 中");
    super(`teams roster 校验失败（team=${teamId}）：${parts.join("；")}`);
    this.teamId = teamId;
    this.missing = missing;
    this.leadNotMember = leadNotMember;
  }
}

export function teamsFile(dataRoot: string) {
  return path.join(dataRoot, "teams.json");
}

/** 防御纵深：team id、leadId、memberIds 全部过 SAFE_ID（paths.ts 单源）后才允许拼 registry/<id>.json 路径。 */
function assertRosterIdsSafe(teamId: string, team: { leadId?: unknown; memberIds?: unknown }): void {
  assertSafeId(teamId, "team id");
  if (team.leadId !== undefined) {
    if (typeof team.leadId !== "string") throw new Error("非法 leadId（路径段消毒拒绝）");
    assertSafeId(team.leadId, "leadId");
  }
  if (team.memberIds !== undefined) {
    if (!Array.isArray(team.memberIds)) throw new Error("非法 memberIds（路径段消毒拒绝）");
    for (const m of team.memberIds) {
      if (typeof m !== "string") throw new Error("非法 memberId（路径段消毒拒绝）");
      assertSafeId(m, "memberId");
    }
  }
}

/** T2：teams.json 单文件 read-modify-write 的 per-dataRoot 串行队列——
 * 乐观锁（revision）只在串行调用下成立，并行 create 曾实测丢整条 team。
 * 链上存「已吞错」的尾巴（错误只传给当次调用方），防 unhandled rejection 逃逸。 */
const writeChains = new Map<string, Promise<unknown>>();
function serialized<T>(dataRoot: string, op: () => Promise<T>): Promise<T> {
  const prev = writeChains.get(dataRoot) ?? Promise.resolve();
  const next = prev.then(() => op(), () => op());
  const stored = next.then(() => undefined, () => undefined);
  writeChains.set(dataRoot, stored);
  void stored.finally(() => {
    if (writeChains.get(dataRoot) === stored) writeChains.delete(dataRoot);
  });
  return next;
}

export async function readTeams(dataRoot: string): Promise<TeamsFile> {
  const parsed = await readJson<unknown>(teamsFile(dataRoot));
  if (parsed === null) return EMPTY_TEAMS_FILE;
  return teamsFileSchema.parse(parsed);
}

function findTeam(file: TeamsFile, id: string): Team | undefined {
  return file.teams.find((t) => t.id === id);
}

/** roster 纯校验：给 bots 清单（registry 投影）核对 memberIds/leadId。 */
export function validateRoster(teamId: string, team: { leadId: string; memberIds: string[] }, bots: readonly Pick<Bot, "id" | "archived">[]): void {
  assertRosterIdsSafe(teamId, team);
  const alive = new Set(bots.filter((b) => !b.archived).map((b) => b.id));
  const missing = team.memberIds.filter((m) => !alive.has(m));
  const leadNotMember = !team.memberIds.includes(team.leadId);
  if (missing.length || leadNotMember) throw new TeamRosterError(teamId, missing, leadNotMember);
}

async function assertRosterAgainstRegistry(dataRoot: string, teamId: string, team: { leadId: string; memberIds: string[] }): Promise<void> {
  assertRosterIdsSafe(teamId, team);
  const registryDir = path.join(dataRoot, "registry");
  const ids = new Set<string>([...team.memberIds, team.leadId]);
  const bots: Pick<Bot, "id" | "archived">[] = [];
  for (const id of ids) {
    const bot = await readJson<Bot>(path.join(registryDir, `${id}.json`));
    if (bot) bots.push({ id: bot.id, archived: bot.archived });
  }
  validateRoster(teamId, team, bots);
}

export async function createTeam(dataRoot: string, input: Omit<Team, "revision" | "createdAt" | "updatedAt" | "archivedAt">): Promise<Team> {
  assertRosterIdsSafe(input.id, input);
  return serialized(dataRoot, async () => {
    const file = await readTeams(dataRoot);
    if (findTeam(file, input.id)) throw new Error(`team 已存在：${input.id}`);
    await assertRosterAgainstRegistry(dataRoot, input.id, input);
    assertMemberUniqueness(file, input.id, input.memberIds);
    const now = nowIso();
    const team: Team = { ...input, revision: 1, createdAt: now, updatedAt: now, archivedAt: null };
    await writeJsonAtomic(teamsFile(dataRoot), { schemaVersion: 1, teams: [...file.teams, team] });
    return team;
  });
}

export async function updateTeam(dataRoot: string, patch: Partial<Omit<Team, "id" | "revision" | "createdAt" | "updatedAt" | "archivedAt">> & { id: string }, expectedRevision: number): Promise<Team> {
  assertRosterIdsSafe(patch.id, patch);
  return serialized(dataRoot, async () => {
    const file = await readTeams(dataRoot);
    const current = findTeam(file, patch.id);
    if (!current) throw new Error(`team 不存在：${patch.id}`);
    if (current.revision !== expectedRevision) throw new TeamRevisionConflictError(patch.id, expectedRevision, current.revision);
    if (current.archivedAt !== null) throw new Error(`team 已归档，拒绝修改：${patch.id}`);
    const next: Team = { ...current, ...patch, id: current.id, revision: current.revision + 1, updatedAt: nowIso() };
    await assertRosterAgainstRegistry(dataRoot, next.id, next);
    assertMemberUniqueness(file, next.id, next.memberIds);
    await writeJsonAtomic(teamsFile(dataRoot), { schemaVersion: 1, teams: file.teams.map((t) => (t.id === next.id ? next : t)) });
    return next;
  });
}

/** 归档（archived=true，幂等 false）或恢复归档（archived=false，幂等 false；恢复前重校成员名册与跨团队唯一占位）。 */
export async function archiveTeam(dataRoot: string, id: string, archived = true): Promise<boolean> {
  assertSafeId(id, "team id");
  return serialized(dataRoot, async () => {
    const file = await readTeams(dataRoot);
    const current = findTeam(file, id);
    if (!current) return false;
    if (archived) {
      if (current.archivedAt !== null) return false;
      const next: Team = { ...current, archivedAt: nowIso(), revision: current.revision + 1, updatedAt: nowIso() };
      await writeJsonAtomic(teamsFile(dataRoot), { schemaVersion: 1, teams: file.teams.map((t) => (t.id === id ? next : t)) });
      return true;
    }
    if (current.archivedAt === null) return false;
    await assertRosterAgainstRegistry(dataRoot, id, current);
    assertMemberUniqueness(file, id, current.memberIds);
    const next: Team = { ...current, archivedAt: null, revision: current.revision + 1, updatedAt: nowIso() };
    await writeJsonAtomic(teamsFile(dataRoot), { schemaVersion: 1, teams: file.teams.map((t) => (t.id === id ? next : t)) });
    return true;
  });
}

/** T6 拍板：bot.team 单值语义（RelayBotEntry.team/office groupByBot 都按单 team 投影）→
 * 写层强制未归档 team 间成员不重叠；已归档 team 的成员不占位。 */
function assertMemberUniqueness(file: TeamsFile, selfId: string, memberIds: readonly string[]): void {
  const taken = new Map<string, string>();
  for (const t of file.teams) {
    if (t.id === selfId || t.archivedAt !== null) continue;
    for (const m of t.memberIds) taken.set(m, t.id);
  }
  const overlap = memberIds.filter((m) => taken.has(m));
  if (overlap.length) throw new Error(`bots 已属其它未归档 team：${overlap.map((m) => `${m}→${taken.get(m)}`).join(", ")}`);
}

/** T7：只读投影路径的容错读（teams 是附加数据、registry 才是权威）——损坏/非法 → EMPTY+warn（节流：同文件 5min 一次，防 5s 轮询刷屏）；写路径保持严格（readTeams）。 */
let lastTeamsWarnAt = 0;
export async function readTeamsSafe(dataRoot: string): Promise<TeamsFile> {
  try {
    return await readTeams(dataRoot);
  } catch (error) {
    const now = Date.now();
    if (now - lastTeamsWarnAt > 5 * 60_000) {
      lastTeamsWarnAt = now;
      console.warn(`[teams] teams.json unreadable, projecting empty: ${error instanceof Error ? error.name : "unknown"}`);
    }
    return EMPTY_TEAMS_FILE;
  }
}

/** botId → team 投影（list_bots team 视图/office team room 共用）：未归档 team 才参与映射。 */
export function teamOfBot(file: TeamsFile, botId: string): Team | null {
  return file.teams.find((t) => t.archivedAt === null && t.memberIds.includes(botId)) ?? null;
}
