/** History 快照测试：update 捕获、60s 合并、20 条上限、多 bot 隔离、provision 路径不捕获（结构断言）。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { captureBotSnapshot, HISTORY_MAX_PER_BOT, HISTORY_MERGE_WINDOW_MS } from "../server/history.ts";
import { botSchema, type Bot } from "../shared/bot-schema.ts";

function bot(over: Partial<Bot> = {}): Bot {
  return botSchema.parse({
    id: "bot-1",
    name: "样例",
    provider: "anthropic",
    createdAt: "2026-11-11T00:00:00.000Z",
    updatedAt: "2026-11-11T00:00:00.000Z",
    ...over,
  });
}

function tmpRoot() {
  return fs.mkdtemp(path.join(os.tmpdir(), "bp-history-"));
}

async function readSnapshot(file: string) {
  return JSON.parse(await fs.readFile(file, "utf8")) as { savedAt: string; bot: Bot };
}

test("captureBotSnapshot：update 捕获写 0001.json，内容={savedAt, bot}，savedAt 来自注入时钟", async (t) => {
  const dir = await tmpRoot();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, "history");
  const now = Date.parse("2026-11-11T08:00:00.000Z");

  await captureBotSnapshot(root, bot({ name: "v1" }), now);

  const botDir = path.join(root, "bot-1");
  assert.deepEqual(await fs.readdir(botDir), ["0001.json"]);
  const snap = await readSnapshot(path.join(botDir, "0001.json"));
  assert.equal(snap.savedAt, "2026-11-11T08:00:00.000Z");
  assert.equal(snap.bot.name, "v1");
});

test("60s 合并：距最新 <60s 只刷新 savedAt 不覆写内容（burst 基线不可丢）；恰好 60s 不合并（严格 <）", async (t) => {
  const dir = await tmpRoot();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, "history");
  const T0 = Date.parse("2026-11-11T08:00:00.000Z");

  await captureBotSnapshot(root, bot({ name: "v1" }), T0);
  await captureBotSnapshot(root, bot({ name: "v2" }), T0 + 30_000);
  assert.deepEqual(await fs.readdir(path.join(root, "bot-1")), ["0001.json"]);
  const merged = await readSnapshot(path.join(root, "bot-1", "0001.json"));
  // U 批修正：内容保持基线 v1（更新前状态），savedAt 刷新——覆写会让恢复点丢失 v0。
  assert.equal(merged.bot.name, "v1");
  assert.equal(merged.savedAt, new Date(T0 + 30_000).toISOString());

  // 边界：恰好距最新 60s（最新 savedAt=T0+30s → T0+90s）不合并（严格 <）→ 追加
  await captureBotSnapshot(root, bot({ name: "v3" }), T0 + 30_000 + HISTORY_MERGE_WINDOW_MS);
  assert.deepEqual(await fs.readdir(path.join(root, "bot-1")).then((f) => f.sort()), ["0001.json", "0002.json"]);

  // 新最新=0002（savedAt T0+90s），再 <60s 仍合并到 0002；0001 保持 v1 基线不动
  await captureBotSnapshot(root, bot({ name: "v4" }), T0 + 90_000 + 30_000);
  const files = (await fs.readdir(path.join(root, "bot-1"))).sort();
  assert.deepEqual(files, ["0001.json", "0002.json"]);
  assert.equal((await readSnapshot(path.join(root, "bot-1", "0001.json"))).bot.name, "v1");
  const newest = await readSnapshot(path.join(root, "bot-1", "0002.json"));
  assert.equal(newest.bot.name, "v3");
  assert.equal(newest.savedAt, new Date(T0 + 90_000 + 30_000).toISOString());
});

test("最新快照坏 JSON：视为无最新（跳过合并、追加新 seq），不抛错", async (t) => {
  const dir = await tmpRoot();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, "history");
  const T0 = Date.parse("2026-11-11T08:00:00.000Z");

  await captureBotSnapshot(root, bot({ name: "v1" }), T0);
  await fs.writeFile(path.join(root, "bot-1", "0001.json"), "{not-json", "utf8");
  await assert.doesNotReject(captureBotSnapshot(root, bot({ name: "v2" }), T0 + 1000));
  assert.deepEqual((await fs.readdir(path.join(root, "bot-1"))).sort(), ["0001.json", "0002.json"]);
  const appended = await readSnapshot(path.join(root, "bot-1", "0002.json"));
  assert.equal(appended.bot.name, "v2");
  assert.equal(appended.savedAt, new Date(T0 + 1000).toISOString());
});

test(`每 bot 保留 ${HISTORY_MAX_PER_BOT} 条：超限裁剪最旧 seq`, async (t) => {
  const dir = await tmpRoot();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, "history");
  const T0 = Date.parse("2026-11-11T08:00:00.000Z");

  for (let i = 1; i <= 25; i++) {
    await captureBotSnapshot(root, bot({ name: `v${i}` }), T0 + i * (HISTORY_MERGE_WINDOW_MS + 1000));
  }

  const files = (await fs.readdir(path.join(root, "bot-1"))).sort();
  assert.equal(files.length, HISTORY_MAX_PER_BOT);
  assert.equal(files[0], "0006.json");
  assert.equal(files.at(-1), "0025.json");
  assert.equal((await readSnapshot(path.join(root, "bot-1", "0025.json"))).bot.name, "v25");
});

test("多 bot 隔离：各自子目录独立计数与合并", async (t) => {
  const dir = await tmpRoot();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, "history");
  const T0 = Date.parse("2026-11-11T08:00:00.000Z");

  await captureBotSnapshot(root, bot({ id: "bot-1", name: "a1" }), T0);
  await captureBotSnapshot(root, bot({ id: "bot-2", name: "b1" }), T0);
  await captureBotSnapshot(root, bot({ id: "bot-1", name: "a2" }), T0 + 1000);

  assert.deepEqual((await fs.readdir(path.join(root, "bot-1"))).sort(), ["0001.json"]);
  assert.deepEqual(await fs.readdir(path.join(root, "bot-2")), ["0001.json"]);
  // 合并不覆写内容：bot-1 第二次 capture 在窗口内 → 只刷新 savedAt，内容保持基线 a1。
  assert.equal((await readSnapshot(path.join(root, "bot-1", "0001.json"))).bot.name, "a1");
  assert.equal((await readSnapshot(path.join(root, "bot-2", "0001.json"))).bot.name, "b1");
});

test("provision 路径不捕获：capture 接线点唯一且仅在 botsUpdateRpc handler 内、updateBot 成功之后（best-effort try/catch）", async () => {
  const serverSrc = await fs.readFile(fileURLToPath(new URL("../server/rpc/bots.ts", import.meta.url)), "utf8");
  const indexSrc = await fs.readFile(fileURLToPath(new URL("../index.server.ts", import.meta.url)), "utf8");
  assert.equal(indexSrc.match(/captureBotSnapshot/g)?.length ?? 0, 0, "A1 拆分后 index.server.ts 不再含 capture 接线点");

  const refs = serverSrc.match(/captureBotSnapshot/g)?.length ?? 0;
  assert.equal(refs, 2, "server/rpc/bots.ts 仅 import + 一处调用");

  const handlerAt = serverSrc.indexOf("server.handle(botsUpdateRpc");
  const captureAt = serverSrc.indexOf("await captureBotSnapshot(");
  const updateAt = serverSrc.indexOf("updateBot(registryDir, patch", handlerAt);
  assert.ok(handlerAt >= 0, "botsUpdateRpc handler 存在");
  assert.ok(captureAt > handlerAt, "capture 在 handler 内");
  assert.ok(updateAt > handlerAt, "updateBot 在 handler 内");
  // U 批修正：updateBot 成功之后才捕获——失败的更新不留快照（advisor P0：失败也落盘=垃圾版本）。
  assert.ok(captureAt > updateAt, "capture 在该 handler 的 updateBot（auditMutation 成功返回）之后");
  // best-effort：capture 整段包 try/catch（快照故障不阻断编辑），失败走 console.warn。
  const tail = serverSrc.slice(captureAt - 80, captureAt + 400);
  assert.match(tail, /try \{[\s\S]*?await captureBotSnapshot\([\s\S]*?\} catch[\s\S]*?console\.warn/, "capture 须包 try/catch + console.warn（best-effort）");

  for (const f of ["../server/registry.ts", "../server/executor.ts", "../server/compat.ts"]) {
    const moduleSrc = await fs.readFile(fileURLToPath(new URL(f, import.meta.url)), "utf8");
    assert.ok(!moduleSrc.includes("captureBotSnapshot"), `${f} 不得引用 capture（provision/compat 直调 updateBot 不计快照）`);
  }
});
