import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { botSchema, type Bot, type BotInput } from "../shared/bot-schema.ts";
import { CONTRACT_VERSION, DEFAULT_SENSITIVE_PATTERNS, paseoImTargetsV1 } from "../shared/bots-contract.ts";
import { buildBotTargets, PaseoImBridge } from "../server/bridges/paseo-im.ts";
import { ObservatoryBridge } from "../server/bridges/observatory.ts";

function tmp() {
  return fs.mkdtemp(path.join(os.tmpdir(), "bp-bridge-"));
}

function bot(over: Partial<BotInput>): Bot {
  return botSchema.parse({
    id: "bot_1",
    name: "B",
    provider: "omp",
    createdAt: "2026-11-11T00:00:00.000Z",
    updatedAt: "2026-11-11T00:00:00.000Z",
    ...over,
  });
}

test("targets：per-bot F20/F23 生效；archived/无主聊天/F20 off 剔除", () => {
  const entries = [
    { bot: bot({ primaryChatId: "c1" }), f20: true, f23: true },
    { bot: bot({ id: "bot_2", primaryChatId: "c2" }), f20: true, f23: false },
    { bot: bot({ id: "bot_3", primaryChatId: "c3" }), f20: false, f23: true },
    { bot: bot({ id: "bot_4", primaryChatId: null }), f20: true, f23: true },
    { bot: bot({ id: "bot_5", primaryChatId: "c5", archived: true }), f20: true, f23: true },
  ];
  const targets = buildBotTargets(entries);
  assert.equal(targets.length, 2);
  assert.deepEqual(targets[0], { id: "bots-plus:bot_1", agentId: "c1", sensitiveCheck: true, patterns: DEFAULT_SENSITIVE_PATTERNS });
  assert.deepEqual(targets[1], { id: "bots-plus:bot_2", agentId: "c2", sensitiveCheck: false, patterns: [] });
});

test("targets 写入：契约 schema 往返且无 tmp 残留", async () => {
  const dir = await tmp();
  const file = path.join(dir, "paseo-im-targets.json");
  const bridge = new PaseoImBridge(file);
  await bridge.writeFromBots([{ bot: bot({ primaryChatId: "c1" }), f20: true, f23: true }]);
  const parsed = paseoImTargetsV1.parse(JSON.parse(await fs.readFile(file, "utf8")));
  assert.equal(parsed.version, CONTRACT_VERSION);
  assert.equal(parsed.targets.length, 1);
  const listing = await fs.readdir(dir);
  assert.ok(listing.every((f) => !f.startsWith(".tmp-")), `残留 tmp: ${listing.join(",")}`);
});

test("observatory：好文件→数据；更新→新数据", async () => {
  const dir = await tmp();
  const file = path.join(dir, "observatory-export.json");
  const bridge = new ObservatoryBridge(file);
  const doc = {
    version: CONTRACT_VERSION,
    generatedAt: "2026-11-11T00:00:00.000Z",
    stopReasons: [{ agentId: "a1", kind: "quota", reason: "额度耗尽", ts: "2026-11-11T00:00:00.000Z" }],
    attention: [],
  };
  await fs.writeFile(file, JSON.stringify(doc));
  assert.equal((await bridge.stopReasons()).length, 1);

  const later: typeof doc = { ...doc, stopReasons: [...doc.stopReasons, { agentId: "a2", kind: "stuck", reason: "打转", ts: "2026-11-11T00:01:00.000Z" }] };
  await fs.writeFile(file, JSON.stringify(later));
  // 强制 mtime 前移，规避同毫秒写入 mtime 相同导致缓存不失效
  await fs.utimes(file, new Date(Date.now() + 1000), new Date(Date.now() + 1000));
  assert.equal((await bridge.stopReasons()).length, 2);
});

test("observatory 容错：坏 JSON 首读退空；好后坏→保留旧缓存", async () => {
  const dir = await tmp();
  const file = path.join(dir, "observatory-export.json");
  const bridge = new ObservatoryBridge(file);
  await fs.writeFile(file, "{broken");
  assert.deepEqual(await bridge.stopReasons(), []);

  const good = { version: CONTRACT_VERSION, generatedAt: "t", stopReasons: [{ agentId: "a", kind: "k", reason: "r", ts: "t" }], attention: [] };
  await fs.writeFile(file, JSON.stringify(good));
  assert.equal((await bridge.stopReasons()).length, 1);

  await fs.writeFile(file, "{broken again");
  await fs.utimes(file, new Date(Date.now() + 1000), new Date(Date.now() + 1000));
  assert.equal((await bridge.stopReasons()).length, 1, "坏文件应保留旧缓存");
});

test("observatory 容错：version 不符→退空；文件缺失→空不抛", async () => {
  const dir = await tmp();
  const file = path.join(dir, "observatory-export.json");
  const bridge = new ObservatoryBridge(file);
  assert.deepEqual(await bridge.stopReasons(), []);

  await fs.writeFile(file, JSON.stringify({ version: "bots-contract/v2", generatedAt: "t", stopReasons: [], attention: [] }));
  assert.deepEqual(await bridge.attention(), []);
});
