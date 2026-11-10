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

test("targets：F23 开→携带默认敏感模式；关→不带；archived/无主聊天剔除", () => {
  const bots = [
    bot({ primaryChatId: "c1" }),
    bot({ id: "bot_2", primaryChatId: null }),
    bot({ id: "bot_3", primaryChatId: "c3", archived: true }),
  ];
  const on = buildBotTargets(bots, { f23On: true });
  assert.equal(on.length, 1);
  assert.equal(on[0].id, "bots-plus:bot_1");
  assert.equal(on[0].agentId, "c1");
  assert.equal(on[0].sensitiveCheck, true);
  assert.deepEqual(on[0].patterns, DEFAULT_SENSITIVE_PATTERNS);

  const off = buildBotTargets([bots[0]], { f23On: false });
  assert.equal(off[0].sensitiveCheck, false);
  assert.deepEqual(off[0].patterns, []);
});

test("targets 写入：契约 schema 往返且无 tmp 残留", async () => {
  const dir = await tmp();
  const file = path.join(dir, "paseo-im-targets.json");
  const bridge = new PaseoImBridge(file);
  await bridge.writeFromBots([bot({ primaryChatId: "c1" })], { f23On: true });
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
