import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { archiveBot, createBot, getBot, updateBot, RevisionConflictError } from "../server/registry.ts";
import { exportUpstream, importUpstream } from "../server/compat.ts";

function tmp() {
  return fs.mkdtemp(path.join(os.tmpdir(), "bp-reg-"));
}

const fixturePath = path.join(new URL(".", import.meta.url).pathname, "fixtures", "upstream-bot.json");

test("compat：v2 包 import → Bot 映射（schedule kind 转换/铁律写入校验）", async () => {
  const json = await fs.readFile(fixturePath, "utf8");
  const bot = importUpstream(json);
  assert.equal(bot.schemaVersion, 1);
  assert.equal(bot.revision, 0);
  assert.equal(bot.primaryChatId, null);
  assert.equal(bot.providerOptions && Object.keys(bot.providerOptions).length, 0);
  // 上游 kind union → bots+ 单键 union；上游导出 routines paused（enabled:false）保真
  assert.deepEqual(bot.routines[0]!.schedule, { daily: { time: "09:00", weekdays: [1, 2, 3, 4, 5] } });
  assert.deepEqual(bot.routines[1]!.schedule, { cron: { expr: "0 9 * * 1" } });
  assert.equal(bot.routines[0]!.enabled, false);
  assert.equal(bot.routines[1]!.enabled, false);
  assert.equal(bot.soul, "fixture soul");
});

test("compat：export → v2 包（routines paused 交付 + 信封字段 + 单次编码对象）", async () => {
  const json = await fs.readFile(fixturePath, "utf8");
  const bot = importUpstream(json);
  const back = exportUpstream(bot);
  const parsed = back as { format: string; version: number; bot: { routines: Array<{ enabled: boolean; schedule: { kind: string; expression?: string; time?: string } }> }; skills: unknown[]; mcpServers: unknown[]; files: Record<string, string> };
  assert.equal(parsed.format, "paseo-bots");
  assert.equal(parsed.version, 2);
  assert.deepEqual(parsed.skills, []);
  assert.deepEqual(parsed.mcpServers, []);
  assert.deepEqual(parsed.files, {});
  // 导出 routines paused（enabled:false，与上游导出语义一致）
  assert.ok(parsed.bot.routines.every((r) => r.enabled === false));
  const daily = parsed.bot.routines[0]!;
  assert.equal(daily.schedule.kind, "daily");
  assert.equal(daily.schedule.time, "09:00");
  const cron = parsed.bot.routines[1]!;
  assert.equal(cron.schedule.kind, "cron");
  assert.equal(cron.schedule.expression, "0 9 * * 1");
  // 二次导入稳定（paused 导入 → paused 导出）
  const bot2 = importUpstream(JSON.stringify(back));
  assert.equal(bot2.routines.every((r) => r.enabled === false), true);
});

test("compat RPC 级：{json} 单次编码往返（advisor ⑨.1 回归——exportUpstream 返回对象）", () => {
  const bot = importUpstream(JSON.stringify({ format: "paseo-bots", version: 2, bot: { name: "R", soul: "", provider: "omp", routines: [], playbooks: [] }, skills: [], mcpServers: [], files: {} }));
  const rpcOut = { json: JSON.stringify(exportUpstream(bot), null, 2) };
  assert.equal(typeof rpcOut.json, "string");
  const once = JSON.parse(rpcOut.json);
  assert.equal(typeof once, "object", "单次解析即对象（双重编码时会是 string）");
  assert.equal(once.format, "paseo-bots");
  assert.equal(once.version, 2);
  const again = importUpstream(rpcOut.json);
  assert.equal(again.name, "R");
});

test("compat：上游 interval<15min 导入被铁律 2 拒绝（明确错误，不静默放宽）", async () => {
  const v2 = {
    format: "paseo-bots", version: 2,
    bot: { name: "Fast", title: "", description: "", soul: "", provider: "omp", model: null, modeId: null, thinkingOptionId: null,
      routines: [{ id: "r1", name: "fast", prompt: "p", enabled: true, schedule: { kind: "interval", minutes: 5 }, resultsChatId: null, createdAt: "2026-11-01T00:00:00.000Z" }],
      playbooks: [] },
    skills: [], mcpServers: [], files: {},
  };
  assert.throws(() => importUpstream(JSON.stringify(v2)), /铁律 2 下限 15min/);
});

test("registry：create→get→update（revision+1）→冲突→archive", async () => {
  const dir = await tmp();
  const base = {
    id: "bot_a",
    name: "A",
    provider: "openai",
    soul: "",
    routines: [],
    playbooks: [],
  };
  const created = await createBot(dir, {
    ...base,
    avatar: { seed: "a", palette: null, shape: "rounded", imageUrl: null },
    voice: { name: null, readReplies: false },
    createdAt: "2026-11-11T00:00:00.000Z",
    updatedAt: "2026-11-11T00:00:00.000Z",
  } as never);
  assert.equal(created.revision, 0);

  const updated = await updateBot(dir, { id: "bot_a", soul: "改过的 soul" }, 0);
  assert.equal(updated.revision, 1);
  assert.equal(updated.soul, "改过的 soul");

  await assert.rejects(updateBot(dir, { id: "bot_a", soul: "再改" }, 0), RevisionConflictError);

  const fetched = await getBot(dir, "bot_a", {});
  assert.equal(fetched?.bot.revision, 1);
  assert.equal(fetched?.flags.find((f) => f.id === "F01")?.effective, true);

  assert.equal(await archiveBot(dir, "bot_a"), true);
  const archived = await getBot(dir, "bot_a", {});
  assert.equal(archived?.bot.archived, true);
});
