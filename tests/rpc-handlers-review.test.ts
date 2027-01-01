/** M17 缺口补测：routines.retry / routines.status / compat.import-upstream / doctor.run / webhook.rotate-secret 直接 handler 测试。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { registerRoutinesRpc } from "../server/rpc/routines.ts";
import { registerSystemRpc } from "../server/rpc/system.ts";
import { appendAudit } from "../server/audit.ts";
import { createBot, getBot } from "../server/registry.ts";
import { collectDoctor, doctorFlagsPath } from "../server/doctor.ts";
import { summarizeDoctor } from "../client/doctor-model.ts";
import {
  compatImportUpstreamRpc,
  doctorRunRpc,
  routinesRetryRpc,
  routinesStatusRpc,
  webhookRotateSecretRpc,
} from "../shared/contracts.ts";
import type { RpcHandlerDeps } from "../server/rpc/context.ts";

type Handler = (input: never, context: never) => Promise<never>;

function captureServer() {
  const handlers = new Map<string, Handler>();
  const server = {
    handle(contract: { name: string }, fn: Handler) {
      handlers.set(contract.name, fn);
    },
  };
  return { handlers, server: server as never };
}

async function tmpRoot(prefix: string) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function readAudit(auditDir: string) {
  const days = await fs.readdir(auditDir).catch(() => [] as string[]);
  const out: Array<{ action: string; phase?: string; actor: string; payload: Record<string, unknown> }> = [];
  for (const day of days) {
    const raw = await fs.readFile(path.join(auditDir, day, `${day}.jsonl`), "utf8");
    for (const line of raw.split("\n")) if (line.trim()) out.push(JSON.parse(line));
  }
  return out;
}

function makeDeps(root: string, over: Record<string, unknown> = {}): RpcHandlerDeps {
  const auditDir = path.join(root, "audit");
  const base = {
    registryDir: path.join(root, "registry"),
    dataRoot: root,
    auditDir,
    usageDir: path.join(root, "usage"),
    runsDir: path.join(root, "runs"),
    libraryDir: path.join(root, "library"),
    hostFlagsFile: path.join(root, "flags.json"),
    historyDir: path.join(root, "history"),
    hostFlags: async () => ({}),
    auditMutation: async (action: string, payload: Record<string, unknown>, fn: () => Promise<unknown>) => {
      await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action, phase: "intent", payload });
      try {
        const r = await fn();
        await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action, phase: "result", payload: { ...payload, ok: true } });
        return r;
      } catch (error) {
        await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action, phase: "result", payload: { ...payload, ok: false, error: String(error).slice(0, 200) } });
        throw error;
      }
    },
    usageWrite: async () => {},
    syncImTargetsSafe: () => {},
    bridgeHealth: async () => ({ "paseo-im(F20)": "未启用" }),
    routineInventoryOf: async () => [],
    scheduler: {
      states: async () => [],
      retryInterrupted: async () => ({ ok: false, reason: "not-stubbed" }),
      triggerManual: async () => ({ ok: true, triggered: true, reason: null }),
    },
  };
  return { ...base, ...over } as unknown as RpcHandlerDeps;
}

async function seedBot(registryDir: string, id: string, flags: Record<string, boolean> = {}) {
  return createBot(registryDir, { id, name: id, provider: "omp", flags } as never);
}

function runRecord(botId: string, routineId: string, state: string) {
  return {
    botId,
    routineId,
    runId: `${botId}-${routineId}`,
    state,
    startedAt: "2027-01-02T00:00:00.000Z",
    endedAt: null,
    stopReason: null,
    bridgeStopReason: null,
    consecutiveFailures: 0,
    writeOccurred: false,
  };
}

test("routines.retry：F19 off fail-closed 不调用 scheduler；F19 on interrupted 调用 scheduler 且先审计；非 interrupted 透传 reason", async (t) => {
  const root = await tmpRoot("bp-rr-");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const calls: string[] = [];
  const deps = makeDeps(root, {
    scheduler: {
      states: async () => [],
      retryInterrupted: async (botId: string, routineId: string) => {
        calls.push(`${botId}/${routineId}`);
        return { ok: true, reason: null };
      },
    },
  });
  await seedBot(deps.registryDir, "b-off", { F19: false });
  await seedBot(deps.registryDir, "b-on", { F19: true });
  const { handlers, server } = captureServer();
  registerRoutinesRpc(server, deps);
  const retry = handlers.get(routinesRetryRpc.name)!;

  await assert.rejects(
    retry(routinesRetryRpc.input.parse({ botId: "b-off", routineId: "r1" }) as never, {} as never),
    /E_F19_OFF|F19 未启用/,
  );
  assert.equal(calls.length, 0, "F19 off 时不得调用 retryInterrupted");

  const okOut = await retry(routinesRetryRpc.input.parse({ botId: "b-on", routineId: "r1" }) as never, {} as never);
  assert.deepEqual(okOut, { ok: true, reason: null });
  assert.deepEqual(calls, ["b-on/r1"]);
  let rows = (await readAudit(deps.auditDir)).filter((r) => r.action === "routines.retry");
  assert.equal(rows.length, 2);
  assert.equal(rows[0]!.phase, "intent");
  assert.equal(rows[1]!.phase, "result");
  assert.equal(rows[1]!.payload.ok, true);

  // 非 interrupted：scheduler 返回 ok:false + reason 时原样透传
  const deps2 = makeDeps(path.join(root, "second"), {
    scheduler: { states: async () => [], retryInterrupted: async () => ({ ok: false, reason: "not-interrupted" }) },
  });
  const h2 = captureServer();
  registerRoutinesRpc(h2.server, deps2);
  await seedBot(deps2.registryDir, "b-on", { F19: true });
  const out2 = await h2.handlers.get(routinesRetryRpc.name)!(routinesRetryRpc.input.parse({ botId: "b-on", routineId: "r1" }) as never, {} as never);
  assert.deepEqual(out2, { ok: false, reason: "not-interrupted" });
  rows = (await readAudit(deps2.auditDir)).filter((r) => r.action === "routines.retry");
  assert.equal(rows.length, 2);
  assert.equal(rows[1]!.payload.ok, true, "fn 正常返回（业务 ok:false）时 auditMutation 记 RPC result ok:true，业务值由 handler 返回值承载");
});

test("routines.status：botId 过滤 + routineInventoryOf 剔除已删 stale routine", async (t) => {
  const root = await tmpRoot("bp-rs-");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const deps = makeDeps(root, {
    scheduler: {
      states: async () => [
        runRecord("b1", "r1", "running"),
        runRecord("b1", "stale", "done"),
        runRecord("b2", "r2", "interrupted"),
      ],
    },
    routineInventoryOf: async () => [
      { botId: "b1", routineId: "r1", enabled: true },
      { botId: "b2", routineId: "r2", enabled: true },
    ],
  });
  await seedBot(deps.registryDir, "b1");
  await seedBot(deps.registryDir, "b2");
  const { handlers, server } = captureServer();
  registerRoutinesRpc(server, deps);
  const status = handlers.get(routinesStatusRpc.name)!;

  const all = (await status(routinesStatusRpc.input.parse({}) as never, {} as never)) as { routines: Array<{ botId: string; routineId: string }> };
  assert.deepEqual(all.routines.map((r) => `${r.botId}/${r.routineId}`).sort(), ["b1/r1", "b2/r2"], "stale routine 应被过滤");

  const onlyB1 = (await status(routinesStatusRpc.input.parse({ botId: "b1" }) as never, {} as never)) as { routines: Array<{ botId: string }> };
  assert.deepEqual(onlyB1.routines.map((r) => r.botId), ["b1"]);
});

function upstreamJson(modeId: string | null, name = "Imported") {
  return JSON.stringify({
    format: "paseo-bots",
    version: 2,
    bot: { name, provider: "omp", modeId, routines: [], playbooks: [] },
    skills: [],
    mcpServers: [],
    files: {},
  });
}

test("compat.import-upstream：F10 开 clamp 危险 modeId 并写 clamp.rejected 审计；F10 关保留；非法 JSON 拒绝且不建 bot", async (t) => {
  const root = await tmpRoot("bp-ci-");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const hostFlagsBox = { value: {} as Record<string, boolean> };
  const deps = makeDeps(root, { hostFlags: async () => hostFlagsBox.value });
  const { handlers, server } = captureServer();
  registerSystemRpc(server, deps);
  const importFn = handlers.get(compatImportUpstreamRpc.name)!;

  // 非法 JSON
  await assert.rejects(importFn(compatImportUpstreamRpc.input.parse({ json: "{not-json" }) as never, {} as never));

  // F10 默认开：omp full 是 LOOSE mode → 被归一化为 null 并落 clamp.rejected
  const out1 = (await importFn(compatImportUpstreamRpc.input.parse({ json: upstreamJson("full") }) as never, {} as never)) as { botId: string };
  const row1 = await getBot(deps.registryDir, out1.botId, {});
  assert.ok(row1, "导入后 bot 落盘");
  assert.equal(row1!.bot.modeId, null, "F10 开时危险 modeId 被 clamp 为 null");
  const auditRows = await readAudit(deps.auditDir);
  assert.ok(auditRows.some((r) => r.action === "clamp.rejected"), "clamp.rejected 审计存在");
  assert.ok(auditRows.some((r) => r.action === "compat.import" && r.phase === "intent"));
  assert.ok(auditRows.some((r) => r.action === "compat.import" && r.phase === "result" && r.payload.ok === true));

  // F10 关：保留 modeId
  hostFlagsBox.value = { F10: false };
  const out2 = (await importFn(compatImportUpstreamRpc.input.parse({ json: upstreamJson("full", "Second") }) as never, {} as never)) as { botId: string };
  const row2 = await getBot(deps.registryDir, out2.botId, {});
  assert.equal(row2!.bot.modeId, "full", "F10 关时保留上游 modeId");
});

test("doctor.ts 与 doctor.run handler：默认无 unmet/审计健康；损坏行报断链；EISDIR 读取错误报不健康不误报 null", async (t) => {
  const root = await tmpRoot("bp-doc-");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const auditDir = path.join(root, "audit");

  const healthy = await collectDoctor({ auditDir, botFlags: {}, hostFlags: {} });
  assert.equal(healthy.bridgeHealth.audit, undefined);
  assert.ok(healthy.flags.every((f) => f.requiresUnmet.length === 0), "出厂默认 flag requiresUnmet 全空");
  assert.equal(
    summarizeDoctor({ flags: healthy.flags, circuitStates: {}, bridgeHealth: healthy.bridgeHealth }).hasIssues,
    false,
    "默认 collectDoctor 不应触发 hasIssues",
  );
  assert.equal(doctorFlagsPath(path.join(root, "flags")), path.join(root, "flags", "flags.json"));

  // 链损坏
  await appendAudit(auditDir, { ts: "2027-01-02T00:00:00.000Z", actor: "u", action: "a", payload: { i: 1 } });
  await appendAudit(auditDir, { ts: "2027-01-02T00:00:01.000Z", actor: "u", action: "b", payload: { i: 2 } });
  const dayFile = path.join(auditDir, "20270102", "20270102.jsonl");
  const lines = (await fs.readFile(dayFile, "utf8")).trim().split("\n");
  lines[1] = lines[1]!.replace('"b"', '"tampered"');
  await fs.writeFile(dayFile, lines.join("\n") + "\n");
  const broken = await collectDoctor({ auditDir, botFlags: {}, hostFlags: {} });
  assert.match(broken.bridgeHealth.audit ?? "", /第 2 行损坏/);

  // EISDIR：jsonl 路径变成目录，即使 root 运行 readFile 也必抛 EISDIR
  const auditDir2 = path.join(root, "audit-eisdir");
  await fs.mkdir(path.join(auditDir2, "20270102", "20270102.jsonl"), { recursive: true });
  const ioFail = await collectDoctor({ auditDir: auditDir2, botFlags: {}, hostFlags: {} });
  assert.equal(typeof ioFail.bridgeHealth.audit, "string");
  assert.ok(ioFail.bridgeHealth.audit!.length > 0, "I/O 读取失败必须反映到 bridgeHealth.audit（非健康空值）");
  assert.equal(
    summarizeDoctor({ flags: ioFail.flags, circuitStates: {}, bridgeHealth: ioFail.bridgeHealth }).hasIssues,
    true,
  );

  // doctor.run handler 端到端
  const deps = makeDeps(path.join(root, "svc"), { auditDir });
  const { handlers, server } = captureServer();
  registerSystemRpc(server, deps);
  const report = (await handlers.get(doctorRunRpc.name)!(doctorRunRpc.input.parse({}) as never, {} as never)) as {
    bridgeHealth: Record<string, string>;
    flags: Array<{ id: string; requiresUnmet: string[] }>;
  };
  assert.ok(report.bridgeHealth.audit?.length);
  assert.ok(report.flags.every((f) => f.requiresUnmet.length === 0));
});

test("webhook.rotate-secret：返回新 secret 给调用方，审计行绝不包含 secret；不存在 hook 报错且审计 ok:false", async (t) => {
  const root = await tmpRoot("bp-wrot-");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const SECRET = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6";
  const deps = makeDeps(root, {
    rotateWebhookSecret: async (botId: string, routineId: string) => {
      if (botId !== "b1" || routineId !== "hook-r") return null;
      return { hookId: "0123456789abcdef", secret: SECRET, rotatedAt: "2027-01-02T00:00:00.000Z" };
    },
  });
  const { handlers, server } = captureServer();
  registerRoutinesRpc(server, deps);
  const rotate = handlers.get(webhookRotateSecretRpc.name)!;

  const out: unknown = await rotate(webhookRotateSecretRpc.input.parse({ botId: "b1", routineId: "hook-r" }) as never, {} as never);
  const parsedOut = webhookRotateSecretRpc.output.parse(out);
  assert.deepEqual(parsedOut, out);
  assert.equal(parsedOut.secret, SECRET, "调用方必须拿到一次性明文新 secret");

  const rawAudit = (await fs.readFile(path.join(deps.auditDir, (await fs.readdir(deps.auditDir))[0]!, `${(await fs.readdir(deps.auditDir))[0]!}.jsonl`), "utf8"));
  assert.ok(!rawAudit.includes(SECRET), "审计文件绝不能含 secret 明文");
  assert.ok(rawAudit.includes("webhook.rotate-secret"));
  assert.ok(rawAudit.includes("hook-r") && rawAudit.includes("b1"), "审计记录目标 botId/routineId 元数据");

  await assert.rejects(
    rotate(webhookRotateSecretRpc.input.parse({ botId: "b1", routineId: "missing" }) as never, {} as never),
    /webhook hook 不存在或未启用/,
  );
  const rows = await readAudit(deps.auditDir);
  const failRow = rows.find((r) => r.action === "webhook.rotate-secret" && r.phase === "result" && r.payload.ok === false);
  assert.ok(failRow, "失败轮换有 ok:false result 审计行");
  assert.ok(!JSON.stringify(rows).includes(SECRET));
});
