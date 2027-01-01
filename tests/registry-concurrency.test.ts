/** C1 窄 patch 合并与 M9 registry/flags 并发串行化测试（全部使用 os.tmpdir() 临时目录）。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { archiveBot, createBot, getBot, RevisionConflictError, updateBot } from "../server/registry.ts";
import { registerBotsRpc } from "../server/rpc/bots.ts";
import { registerFlagsRpc } from "../server/rpc/flags.ts";
import { appendAudit } from "../server/audit.ts";
import {
  botsCreateRpc,
  botsSendRpc,
  botsUpdateRpc,
  flagsSetRpc,
} from "../shared/contracts.ts";
import type { Bot } from "../shared/bot-schema.ts";
import type { RpcHandlerDeps } from "../server/rpc/context.ts";

function tmpRoot(prefix = "bp-reg-conc-") {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

function seedInput(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    name: `Bot ${id}`,
    provider: "omp",
    soul: "",
    routines: [],
    playbooks: [],
    avatar: { seed: "seed-1", palette: 2, shape: "square", imageUrl: null },
    voice: { name: "voice-x", readReplies: true },
    ...over,
  } as never;
}

type Handler = (input: never, context: never) => Promise<unknown>;

function fakeServer() {
  const handlers = new Map<string, Handler>();
  return {
    handlers,
    server: {
      handle(contract: { name: string }, fn: Handler) {
        handlers.set(contract.name, fn);
      },
    } as never,
  };
}

function makeDeps(root: string, over: Partial<RpcHandlerDeps> = {}): RpcHandlerDeps {
  const auditDir = path.join(root, "audit");
  const base = {
    registryDir: path.join(root, "registry"),
    dataRoot: root,
    auditDir,
    usageDir: path.join(root, "usage"),
    runsDir: path.join(root, "runs"),
    libraryDir: path.join(root, "library"),
    historyDir: path.join(root, "history"),
    hostFlagsFile: path.join(root, "flags", "flags.json"),
    hostFlags: async () => ({}),
    auditMutation: async (action: string, payload: Record<string, unknown>, fn: () => Promise<unknown>) => {
      await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action, phase: "intent", payload });
      try {
        const result = await fn();
        await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action, phase: "result", payload: { ...payload, ok: true } });
        return result;
      } catch (error) {
        await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action, phase: "result", payload: { ...payload, ok: false, error: String(error).slice(0, 200) } });
        throw error;
      }
    },
    usageWrite: async () => {},
    auditClampRejected: async (p: { botId: string; key: string; valueKind: string; provider: string }) => {
      throw new Error(`clamp rejected ${p.key}`);
    },
    provisionForBot: async (botId: string) => {
      const row = await getBot(path.join(root, "registry"), botId, {});
      if (!row) throw new Error(`bot 不存在：${botId}`);
      return { bot: row.bot, workspaceId: "ws-1", primaryChatId: "chat-1", routineChatId: null };
    },
    syncImTargetsSafe: () => {},
    syncLibraryMcpSafe: async () => {},
    cleanupF12InactiveSkillsSafe: async () => {},
    bridgeHealth: async () => ({}),
    routineInventoryOf: async () => [],
  };
  return { ...base, ...over } as unknown as RpcHandlerDeps;
}

async function readAuditRows(auditDir: string) {
  const days = await fs.readdir(auditDir).catch(() => [] as string[]);
  const rows: Array<{ action: string; phase?: string; payload: Record<string, unknown> }> = [];
  for (const day of days) {
    const raw = await fs.readFile(path.join(auditDir, day, `${day}.jsonl`), "utf8");
    for (const line of raw.split("\n")) {
      if (line.trim()) rows.push(JSON.parse(line));
    }
  }
  return rows;
}

test("C1：bots.update 窄 patch 经 schema.parse + RPC handler 后保留全部未改字段（模型/routines/flags/channels 等）", async (t) => {
  const root = await tmpRoot();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const deps = makeDeps(root);
  const created = await createBot(
    deps.registryDir,
    seedInput("b1", {
      model: "model-custom-1",
      providerOptions: { smolModel: "fast-model" },
      mcpServerIds: ["mcp-a", "mcp-b"],
      alwaysAllow: ["Read"],
      pinned: true,
      flags: { F20: true, F10: true },
      channels: { tg: { token: "ref-1" } },
      routines: [{ id: "r1", name: "daily", prompt: "p", enabled: true, schedule: { daily: { time: "09:00", weekdays: [1, 2] } } }],
    }),
  );
  const { server, handlers } = fakeServer();
  registerBotsRpc(server, deps);

  const input = botsUpdateRpc.input.parse({ bot: { id: "b1", name: "Renamed" }, expectedRevision: created.revision });
  const out = (await handlers.get(botsUpdateRpc.name)!(input as never, { paseo: {} } as never)) as { bot: Bot };
  assert.equal(out.bot.name, "Renamed");
  assert.equal(out.bot.revision, created.revision + 1);
  assert.equal(out.bot.createdAt, created.createdAt, "createdAt 不被覆盖");
  assert.equal(out.bot.model, "model-custom-1");
  assert.deepEqual(out.bot.providerOptions, { smolModel: "fast-model" });
  assert.deepEqual(out.bot.mcpServerIds, ["mcp-a", "mcp-b"]);
  assert.deepEqual(out.bot.alwaysAllow, ["Read"]);
  assert.equal(out.bot.pinned, true);
  assert.deepEqual(out.bot.flags, { F20: true, F10: true });
  assert.deepEqual(out.bot.channels, { tg: { token: "ref-1" } });
  assert.equal(out.bot.routines.length, 1);
  assert.equal(out.bot.routines[0]!.id, "r1");
  assert.deepEqual(out.bot.avatar, created.avatar);
  assert.deepEqual(out.bot.voice, { name: "voice-x", readReplies: true });

  // 直接调用 updateBot 显式传 undefined 键同样不覆盖原值
  const again = await updateBot(deps.registryDir, { id: "b1", model: undefined, title: "T" }, out.bot.revision);
  assert.equal(again.model, "model-custom-1");
  assert.equal(again.title, "T");

  // 铁律仍生效（违规 cron 拒绝）且归档 bot 拒绝更新
  await assert.rejects(
    updateBot(deps.registryDir, { id: "b1", routines: [{ id: "bad", name: "bad", prompt: "p", enabled: true, schedule: { cron: { expr: "*/5 * * * *" } } }] } as never, again.revision),
    /15min/,
  );
  assert.equal(await archiveBot(deps.registryDir, "b1", true), true);
  const arch = await getBot(deps.registryDir, "b1", {});
  await assert.rejects(updateBot(deps.registryDir, { id: "b1", name: "x" }, arch!.bot.revision), /已归档/);
});

test("C1：bots.create 窄输入默认值仍工作", async (t) => {
  const root = await tmpRoot();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const deps = makeDeps(root);
  const { server, handlers } = fakeServer();
  registerBotsRpc(server, deps);
  const input = botsCreateRpc.input.parse({ bot: { id: "b2", name: "Narrow", provider: "omp" } });
  const out = (await handlers.get(botsCreateRpc.name)!(input as never, { paseo: {} } as never)) as { bot: Bot };
  assert.equal(out.bot.id, "b2");
  assert.equal(out.bot.model, null);
  assert.deepEqual(out.bot.flags, {});
  assert.deepEqual(out.bot.routines, []);
  assert.equal(out.bot.pinned, false);
});

test("M9：50 个并发 updateBot(expectedRevision=0) 恰好 1 成功、49 乐观锁冲突、最终 revision=1、无 tmp 残留", async (t) => {
  const root = await tmpRoot();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const registryDir = path.join(root, "registry");
  await createBot(registryDir, seedInput("b1"));
  const settled = await Promise.allSettled(
    Array.from({ length: 50 }, (_, i) => updateBot(registryDir, { id: "b1", name: `n${i}` }, 0)),
  );
  const ok = settled.filter((s) => s.status === "fulfilled");
  const failed = settled.filter((s): s is PromiseRejectedResult => s.status === "rejected");
  assert.equal(ok.length, 1, `成功数应为 1，实际 ${ok.length}`);
  assert.equal(failed.length, 49);
  for (const f of failed) {
    assert.ok(f.reason instanceof RevisionConflictError || String(f.reason).includes("乐观锁冲突"), `非乐观锁冲突错误：${String(f.reason)}`);
  }
  const final = await getBot(registryDir, "b1", {});
  assert.equal(final!.bot.revision, 1);
  const files = await fs.readdir(registryDir);
  assert.deepEqual(files, ["b1.json"], "不应残留 tmp 文件或产生损坏文件");
});

test("M9：并发 createBot 同 id 仅 1 个成功", async (t) => {
  const root = await tmpRoot();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const registryDir = path.join(root, "registry");
  const settled = await Promise.allSettled(Array.from({ length: 10 }, () => createBot(registryDir, seedInput("dup"))));
  assert.equal(settled.filter((s) => s.status === "fulfilled").length, 1);
  for (const s of settled) {
    if (s.status === "rejected") assert.match(String(s.reason), /已存在|E_BOT_EXISTS/);
  }
});

test("M9/M18：flags.set bot 并发切换不同 flag 不互覆；F12 子步骤清理在父 result 审计前完成", async (t) => {
  const root = await tmpRoot();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const deps = makeDeps(root, {
    cleanupF12InactiveSkillsSafe: async (scope, botId) => {
      await appendAudit(deps.auditDir, { ts: new Date().toISOString(), actor: "skills", action: "skills.f12-cleanup", payload: { scope, botId } });
    },
  });
  await createBot(deps.registryDir, seedInput("b1"));
  const { server, handlers } = fakeServer();
  registerFlagsRpc(server, deps);
  const flagIds = ["F20", "F21", "F23", "F24", "F25", "F26", "F31", "F33", "F34", "F12"];
  await Promise.all(
    flagIds.map((id) =>
      handlers.get(flagsSetRpc.name)!(flagsSetRpc.input.parse({ scope: "bot", botId: "b1", id, value: true }) as never, {} as never),
    ),
  );
  const row = await getBot(deps.registryDir, "b1", {});
  for (const id of flagIds) assert.equal(row!.bot.flags[id], true, `${id} 不应被并发覆盖丢失`);
  const rows = await readAuditRows(deps.auditDir);
  const intentIdx = rows.findIndex((r) => r.action === "flags.set" && r.payload.id === "F12" && r.phase === "intent");
  const cleanupIdx = rows.findIndex((r) => r.action === "skills.f12-cleanup");
  const resultIdx = rows.findIndex((r) => r.action === "flags.set" && r.payload.id === "F12" && r.phase === "result" && r.payload.ok === true);
  assert.ok(intentIdx >= 0 && cleanupIdx > intentIdx && resultIdx > cleanupIdx, `审计顺序错误：intent=${intentIdx} cleanup=${cleanupIdx} result=${resultIdx}`);
});

test("M18：bots.send 无 text 也有 intent+result 双行审计且先于 provision；有 text 审计不含 prompt 原文", async (t) => {
  const root = await tmpRoot();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const order: string[] = [];
  const deps = makeDeps(root, {
    auditMutation: async (action, payload, fn) => {
      order.push(`audit:${action}:start`);
      const out = await fn();
      order.push(`audit:${action}:done`);
      return out;
    },
    provisionForBot: async () => {
      order.push("provision");
      return { bot: null, workspaceId: "ws-1", primaryChatId: "chat-1", routineChatId: null } as never;
    },
  });
  const { server, handlers } = fakeServer();
  registerBotsRpc(server, deps);
  const send = handlers.get(botsSendRpc.name)!;
  const initOnly = await send(botsSendRpc.input.parse({ botId: "b1" }) as never, { paseo: {} } as never);
  assert.deepEqual(initOnly, { workspaceId: "ws-1", primaryChatId: "chat-1" });
  assert.deepEqual(order, ["audit:bots.send:start", "provision", "audit:bots.send:done"], "intent 审计必须先于 provisionForBot");

  // 验证真实 appendAudit 路径下 prompt 文本不落审计
  const deps2 = makeDeps(root, {
    provisionForBot: async () => ({ bot: null, workspaceId: "ws-2", primaryChatId: "chat-2", routineChatId: null }) as never,
  });
  const fake = fakeServer();
  registerBotsRpc(fake.server, deps2);
  const secretPrompt = "SUPER_SECRET_PROMPT_BODY_12345";
  const paseo = { agents: { ref: () => ({ send: async () => {} }) } };
  await fake.handlers.get(botsSendRpc.name)!(botsSendRpc.input.parse({ botId: "b1", text: secretPrompt }) as never, { paseo } as never);
  const raw = JSON.stringify(await readAuditRows(deps2.auditDir));
  assert.ok(!raw.includes(secretPrompt), "审计行绝不能包含 prompt 原文");
  const sendRows = (await readAuditRows(deps2.auditDir)).filter((r) => r.action === "bots.send");
  assert.equal(sendRows.length, 2, "带 text 的一次 bots.send 产生 intent+result 两行");
  assert.equal(sendRows[0]!.phase, "intent");
  assert.equal(sendRows[1]!.phase, "result");
});
