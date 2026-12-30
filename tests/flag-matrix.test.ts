/** ③ Flag 默认审查配套门禁：L1 矩阵/闭包/文档同源 + L2 服务级 kill-switch（Webhook 端口释放、IM targets 收回）。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { FLAGS, UNIMPLEMENTED_FLAGS, effectiveFlags } from "../shared/flags.ts";
import { computeFlags } from "../server/flag-engine.ts";
import { WebhookServer, hookIdOf, type SecretsStore, type WebhookScheduler } from "../server/webhook.ts";
import { PaseoImBridge, buildBotTargets } from "../server/bridges/paseo-im.ts";
import { botSchema, type Bot } from "../shared/bot-schema.ts";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const ALL_ON = Object.fromEntries(FLAGS.map((f) => [f.id, true]));
const ALL_OFF = Object.fromEntries(FLAGS.map((f) => [f.id, false]));

// ── L1：默认基线与矩阵一致性 ──

test("L1 默认基线锁定：core16+guard3 默认开（19），channel4+smart11 默认关（15）", () => {
  const byRing = (r: string) => FLAGS.filter((f) => f.ring === r);
  assert.deepEqual(byRing("core").map((f) => f.id), FLAGS.slice(0, 16).map((f) => f.id));
  assert.equal(byRing("core").every((f) => f.default === "on"), true);
  assert.equal(byRing("guard").every((f) => f.default === "on"), true);
  assert.equal(byRing("channel").length, 4);
  assert.equal(byRing("smart").length, 11);
  assert.equal(byRing("channel").every((f) => f.default === "off"), true);
  assert.equal(byRing("smart").every((f) => f.default === "off"), true);
});

test("L1 文档矩阵同源：flags.md 的默认列与 requires 列 == shared/flags.ts", async () => {
  const md = await fs.readFile(path.join(REPO, "docs", "flags.md"), "utf8");
  const rowById = new Map<string, string[]>();
  for (const line of md.split("\n")) {
    const m = /^\| (F\d{2}) \|/.exec(line);
    if (m) rowById.set(m[1], line.split("|").slice(1, -1).map((c) => c.trim()));
  }
  for (const f of FLAGS) {
    const cols = rowById.get(f.id);
    assert.ok(cols, `flags.md 缺 ${f.id} 行`);
    // 列：ID|特性|环|默认|理由|关闭后行为|机制来源|requires|指标
    const defaultCol = cols![3];
    assert.equal(defaultCol.startsWith("**ON**") ? "on" : "off", f.default, `${f.id} 默认列与代码不一致`);
    const reqCol = cols![7].replace(/\*\*/g, "");
    const docReqs = reqCol.match(/F\d{2}/g) ?? []; // 允许 `—（外部依赖说明）` 备注写法
    assert.deepEqual([...docReqs].sort(), [...f.requires].sort(), `${f.id} requires 列与代码不一致`);
  }
});

test("L1 UNIMPLEMENTED_FLAGS 全部默认关且已被文档显式标注（防未实现项被改默认开误导用户）", async () => {
  assert.deepEqual([...UNIMPLEMENTED_FLAGS].sort(), ["F22", "F27", "F28", "F29", "F30", "F32"]);
  const md = await fs.readFile(path.join(REPO, "docs", "flags.md"), "utf8");
  const note = md.split("\n").find((l) => l.includes("尚无运行时实现"));
  assert.ok(note, "flags.md 缺未实现标注段");
  for (const id of UNIMPLEMENTED_FLAGS) {
    const def = FLAGS.find((f) => f.id === id)!;
    assert.equal(def.default, "off", `${id} 未实现却默认开`);
    assert.ok(note!.includes(id) || (id === "F32" && note!.includes("F22/F27/F28/F30/F32")), `${id} 未在标注段点名`);
  }
});

// ── L1：effective 闭包与全开/单开组合 ──

test("L1 全开组合：requires 全部满足，34 项 effective 全 true、无 unmet", () => {
  const states = computeFlags({}, ALL_ON);
  for (const s of states) {
    assert.equal(s.effective, true, `${s.id} 全开后未生效`);
    assert.deepEqual(s.requiresUnmet, []);
  }
});

test("L1 依赖不级联：仅开子项不自动拉起依赖（fail-closed）", () => {
  const states = computeFlags({}, { ...ALL_OFF, F25: true, F24: true });
  const get = (id: string) => states.find((s) => s.id === id)!;
  assert.equal(get("F25").effective, false); // F25 现直接 requires F33（off）→ F25 unmet 与 F24 无关
  assert.equal(get("F24").effective, false);
  assert.deepEqual(get("F25").requiresUnmet, ["F33"]);
  assert.equal(get("F33").effective, false, "未显式开的 F33 保持关");
});

test("L1 闭包不变量：默认/全关/全开/34 个单开组合均满足 effective ⟺ requested ∧ requires 全生效", () => {
  const cases: Array<Record<string, boolean>> = [{}, ALL_ON, ALL_OFF];
  for (const f of FLAGS) cases.push({ ...ALL_OFF, [f.id]: true });
  for (const input of cases) {
    const { effective, unmet } = effectiveFlags(input, FLAGS);
    for (const f of FLAGS) {
      const requested = input[f.id] ?? f.default === "on";
      const depsOk = f.requires.every((r) => effective[r]);
      assert.equal(effective[f.id], requested && depsOk, `组合下 ${f.id} 闭包不符`);
      if (!depsOk && requested) assert.ok(unmet[f.id]?.length, `${f.id} 依赖未满足却未记 unmet`);
    }
  }
});

test("L1 源码锚：flags.set 保留 F11=false 拒绝与 auditMutation 包裹（审计先于写）", async () => {
  const src = await fs.readFile(path.join(REPO, "index.server.ts"), "utf8");
  assert.ok(src.includes('if (id === "F11" && value === false)'), "F11=false 硬拒绝锚丢失");
  assert.ok(src.includes('await auditMutation("flags.set"'), "flags.set 未走 auditMutation");
});

// ── L2：服务级 kill-switch（真实端口与文件效果） ──

test("L2 Webhook kill-switch：开启 HTTP 可达 → 关闭后 HTTP 不可达（非裸 TCP，避 WSL 假 SYN-ACK）→ 可再开启", async () => {
  const secrets: SecretsStore = {
    get: async () => null,
    ensure: async () => { throw new Error("not used"); },
    rotate: async () => null,
    all: async () => [],
  };
  const scheduler: WebhookScheduler = { runNow: async () => ({ ok: false, triggered: false }) };
  const srv = new WebhookServer({ scheduler, secrets, port: 0 });
  await srv.start();
  const port = srv.port;
  assert.equal(await httpHealthy(port), true, "F21 on 时 /health 返回 200");
  await srv.close();
  assert.equal(await httpHealthy(port), false, "F21 off 后 /health 不可达");
  await srv.start();
  assert.equal(await httpHealthy(srv.port), true, "F21 再次开启可复起");
  await srv.close();
});

/** WSL 下关闭端口裸 TCP connect 仍可能瞬时成功（随后 RST），必须跑完 HTTP 响应才算服务存活。 */
async function httpHealthy(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/health", timeout: 2000 }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode === 200));
    });
    req.on("timeout", () => { req.destroy(); resolve(false); });
    req.on("error", () => resolve(false));
  });
}

test("L2 F33 relay kill-switch 支撑：relay.close 释放 HTTP 端口且可再次 mountTools 复起", async () => {
  const { Relay } = await import("../server/relay.ts");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "relay-kill-"));
  const relay = new Relay(
    { statePath: path.join(dir, "relay.json"), listBots: async () => [], visibleTools: async () => new Set() },
    [],
  );
  const cfg1 = await relay.mountTools("bot_1", "chat_1");
  assert.ok(cfg1.url);
  const u1 = new URL(cfg1.url);
  assert.equal(await httpUrlOk(`http://127.0.0.1:${u1.port}/bots/bot_1/chat_1`), true, "relay 监听期 HTTP 有响应");
  await relay.close();
  assert.equal(await httpUrlOk(`http://127.0.0.1:${u1.port}/bots/bot_1/chat_1`), false, "relay.close 后端口 HTTP 不可达");
  const cfg2 = await relay.mountTools("bot_1", "chat_1");
  assert.ok(cfg2.url, "relay 关闭后可重新拉起");
  await relay.close();
  await fs.rm(dir, { recursive: true, force: true });
});

async function httpUrlOk(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 2000 }, (res) => { res.resume(); res.on("end", () => resolve(true)); });
    req.on("timeout", () => { req.destroy(); resolve(false); });
    req.on("error", () => resolve(false));
  });
}

test("L2 F20/F23 kill-switch：F20 off 重写后收回 stale IM targets；F23 门控 sensitiveCheck", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "im-kill-"));
  const file = path.join(dir, "targets.json");
  const bridge = new PaseoImBridge(file);
  const bot = botSchema.parse({
    id: "bot_k", name: "K", provider: "omp", model: "p/m", primaryChatId: "chat_k",
    createdAt: "2026-12-27T00:00:00.000Z", updatedAt: "2026-12-27T00:00:00.000Z",
  }) as Bot;

  await bridge.writeFromBots([{ bot, f20: true, f23: false }]);
  let doc = JSON.parse(await fs.readFile(file, "utf8"));
  assert.equal(doc.targets.length, 1);
  assert.equal(doc.targets[0].sensitiveCheck, false);

  await bridge.writeFromBots([{ bot, f20: true, f23: true }]);
  doc = JSON.parse(await fs.readFile(file, "utf8"));
  assert.equal(doc.targets[0].sensitiveCheck, true);

  await bridge.writeFromBots([{ bot, f20: false, f23: true }]);
  doc = JSON.parse(await fs.readFile(file, "utf8"));
  assert.deepEqual(doc.targets, [], "F20 off 后目标表清空");
  assert.equal(buildBotTargets([{ bot, f20: false, f23: true }]).length, 0);
  await fs.rm(dir, { recursive: true, force: true });
});
