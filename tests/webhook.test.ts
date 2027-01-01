import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  WebhookServer,
  hookIdOf,
  signatureFor,
  type HookSecretRecord,
  type SecretsStore,
  type WebhookScheduler,
  type WebhookEvent,
} from "../server/webhook.ts";

const SECRET = "unit-test-secret";

function hookRecord(botId = "bot-1", routineId = "r1"): HookSecretRecord {
  return { hookId: hookIdOf(botId, routineId), botId, routineId, secret: SECRET, createdAt: "2026-11-11T00:00:00.000Z" };
}

/** 内存版 secrets（测试假注入：不落盘、不做真实随机）。 */
function memorySecrets(records: HookSecretRecord[]): SecretsStore {
  const byId = new Map(records.map((r) => [r.hookId, r]));
  return {
    get: async (hookId) => byId.get(hookId) ?? null,
    ensure: async (botId, routineId) => {
      const hookId = hookIdOf(botId, routineId);
      const existing = byId.get(hookId);
      if (existing) return { record: existing, created: false };
      const record: HookSecretRecord = { hookId, botId, routineId, secret: SECRET, createdAt: "2026-11-11T00:00:00.000Z" };
      byId.set(hookId, record);
      return { record, created: true };
    },
    rotate: async (hookId) => byId.get(hookId) ?? null,
    all: async () => [...byId.values()],
  };
}

/** 调度器 spy：记录 runNow 调用（含 event 透传）；impl 控制返回值（默认可触发）。 */
function spyScheduler(impl: (botId: string, routineId: string, event?: WebhookEvent) => Promise<{ ok: boolean; triggered: boolean; reason?: "agent-busy" }> = async () => ({ ok: true, triggered: true })): {
  scheduler: WebhookScheduler;
  calls: { botId: string; routineId: string; event?: WebhookEvent }[];
} {
  const calls: { botId: string; routineId: string; event?: WebhookEvent }[] = [];
  return {
    calls,
    scheduler: {
      runNow: async (botId, routineId, event) => {
        calls.push({ botId, routineId, event });
        return impl(botId, routineId, event);
      },
    },
  };
}

function signedHeaders(body: string): Record<string, string> {
  return { "content-type": "text/plain", "x-bots-signature": signatureFor(SECRET, body) };
}

const postHook = (port: number, hookId: string, body: string, headers: Record<string, string>): Promise<Response> =>
  fetch(`http://127.0.0.1:${port}/hooks/${hookId}`, { method: "POST", headers, body });

/** 随机高位端口起服 → 跑断言 → 收尾关连接。 */
async function withServer(scheduler: WebhookScheduler, secrets: SecretsStore, fn: (port: number) => Promise<void>): Promise<void> {
  const server = new WebhookServer({ scheduler, secrets });
  await server.start();
  try {
    await fn(server.port);
  } finally {
    await server.close();
  }
}

test("GET /health → {ok:true}", async () => {
  await withServer(spyScheduler().scheduler, memorySecrets([]), async (port) => {
    const res = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
  });
});

test("未知 hook → 404", async () => {
  await withServer(spyScheduler().scheduler, memorySecrets([]), async (port) => {
    const res = await postHook(port, hookIdOf("ghost", "none"), "x", signedHeaders("x"));
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { ok: false, error: "unknown-hook" });
  });
});

test("签名正确 → 200 并触发调度器（spy 记录 botId/routineId/event）", async () => {
  const rec = hookRecord("bot-1", "r1");
  const { scheduler, calls } = spyScheduler();
  await withServer(scheduler, memorySecrets([rec]), async (port) => {
    const res = await postHook(port, rec.hookId, "hello", signedHeaders("hello"));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, triggered: true });
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.botId, "bot-1");
  assert.equal(calls[0]!.routineId, "r1");
  // C⑩ 低危收尾：HMAC 验证后的 body 以 event 透传（UNTRUSTED 标注块在 scheduler.runPrompt 组合）
  assert.equal(calls[0]!.event?.body, "hello");
  assert.equal(calls[0]!.event?.contentType, "text/plain");
  assert.ok(!Number.isNaN(Date.parse(calls[0]!.event?.receivedAt ?? "x")));
});

test("空 body POST → runNow 不带 event（prompt 原样，无标注块噪声）", async () => {
  const rec = hookRecord("bot-1", "r1");
  const { scheduler, calls } = spyScheduler();
  await withServer(scheduler, memorySecrets([rec]), async (port) => {
    const res = await postHook(port, rec.hookId, "", signedHeaders(""));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, triggered: true });
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.event, undefined);
});

test("agent-busy 跳过 → 200 但 triggered=false + reason（扫尾 S3：接收≠触发）", async () => {
  const rec = hookRecord();
  const { scheduler, calls } = spyScheduler(async () => ({ ok: true, triggered: false, reason: "agent-busy" }));
  await withServer(scheduler, memorySecrets([rec]), async (port) => {
    const res = await postHook(port, rec.hookId, "hello", signedHeaders("hello"));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, triggered: false, reason: "agent-busy" });
  });
  assert.equal(calls.length, 1);
});

test("签名错误 → 401，且不触发调度器", async () => {
  const rec = hookRecord();
  const { scheduler, calls } = spyScheduler();
  await withServer(scheduler, memorySecrets([rec]), async (port) => {
    const res = await postHook(port, rec.hookId, "hello", { "x-bots-signature": "deadbeef" });
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { ok: false, error: "bad-signature" });
  });
  assert.equal(calls.length, 0);
});

test("限流：同 hook 第 11 次 → 429（前 10 次 200）", async () => {
  const rec = hookRecord();
  const { scheduler, calls } = spyScheduler();
  await withServer(scheduler, memorySecrets([rec]), async (port) => {
    for (let i = 1; i <= 10; i++) {
      const body = `m${i}`;
      const res = await postHook(port, rec.hookId, body, signedHeaders(body));
      assert.equal(res.status, 200, `第 ${i} 次应放行`);
    }
    const eleventh = await postHook(port, rec.hookId, "m11", signedHeaders("m11"));
    assert.equal(eleventh.status, 429);
    assert.deepEqual(await eleventh.json(), { ok: false, error: "rate-limited" });
  });
  assert.equal(calls.length, 10);
});

test("并发：未完成 3 个时第 4 个 → 429；放行后前 3 个 200", async () => {
  const rec = hookRecord();
  const gate = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  let inFlight = 0;
  const scheduler: WebhookScheduler = {
    runNow: async () => {
      inFlight++;
      if (inFlight === 3) started.resolve();
      try {
        await gate.promise;
        return { ok: true, triggered: true };
      } finally {
        inFlight--;
      }
    },
  };
  await withServer(scheduler, memorySecrets([rec]), async (port) => {
    const first3 = [1, 2, 3].map((n) => postHook(port, rec.hookId, `c${n}`, signedHeaders(`c${n}`)));
    await started.promise;
    const fourth = await postHook(port, rec.hookId, "c4", signedHeaders("c4"));
    assert.equal(fourth.status, 429);
    assert.deepEqual(await fourth.json(), { ok: false, error: "concurrency-limited" });
    gate.resolve();
    for (const res of await Promise.all(first3)) {
      assert.equal(res.status, 200);
    }
  });
});

test("body 超 256KB → 413，且不触发调度器", async () => {
  const rec = hookRecord();
  const { scheduler, calls } = spyScheduler();
  await withServer(scheduler, memorySecrets([rec]), async (port) => {
    const body = "x".repeat(256 * 1024 + 1);
    const res = await postHook(port, rec.hookId, body, signedHeaders(body));
    assert.equal(res.status, 413);
    assert.deepEqual(await res.json(), { ok: false, error: "body-too-large" });
  });
  assert.equal(calls.length, 0);
});

test("文本超 48k → 413（字节在限内、签名有效）", async () => {
  const rec = hookRecord();
  const { scheduler, calls } = spyScheduler();
  await withServer(scheduler, memorySecrets([rec]), async (port) => {
    const body = "y".repeat(48_001);
    const res = await postHook(port, rec.hookId, body, signedHeaders(body));
    assert.equal(res.status, 413);
    assert.deepEqual(await res.json(), { ok: false, error: "text-too-large" });
  });
  assert.equal(calls.length, 0);
});

test("调度器拒绝触发（未启用/持租约）→ 409", async () => {
  const rec = hookRecord();
  const { scheduler, calls } = spyScheduler(async () => ({ ok: false, triggered: false }));
  await withServer(scheduler, memorySecrets([rec]), async (port) => {
    const res = await postHook(port, rec.hookId, "hello", signedHeaders("hello"));
    assert.equal(res.status, 409);
    assert.deepEqual(await res.json(), { ok: false, error: "not-runnable" });
  });
  assert.equal(calls.length, 1);
});

test("M4 fileSecretsStore：secret 文件写时 0600（无全局可读窗口）", async () => {
  const { fileSecretsStore } = await import("../server/webhook.ts");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bp-hooks-"));
  const store = fileSecretsStore(dir);
  const { record } = await store.ensure("bot-1", "r1");
  const stat = await fs.stat(path.join(dir, "hooks", `${record.hookId}.json`));
  assert.equal(stat.mode & 0o777, 0o600);
});

test("L4 bot 级 F21 门：签名通过后 bot 关 → 403 不触发 runNow；坏签名 → 401 且不查 flag；bot 开 → 200", async () => {
  const rec = hookRecord("bot-f21", "r1");
  const spy = spyScheduler();
  let botOn = false;
  const gateCalls: string[] = [];
  const server = new WebhookServer({
    scheduler: spy.scheduler,
    secrets: memorySecrets([rec]),
    isBotEnabled: async (botId) => {
      gateCalls.push(botId);
      return botOn;
    },
  });
  await server.start();
  try {
    // 未认证探测（坏签名）→ 401，且根本不调用 isBotEnabled（不泄露 flag 状态）
    const badSig = await postHook(server.port, rec.hookId, "payload", { "x-bots-signature": "deadbeef" });
    assert.equal(badSig.status, 401);
    assert.equal(gateCalls.length, 0, "签名失败时不得查询 bot flag");

    // 有效签名 + bot F21 off → 403
    const offRes = await postHook(server.port, rec.hookId, "payload", signedHeaders("payload"));
    assert.equal(offRes.status, 403);
    assert.deepEqual(await offRes.json(), { ok: false, error: "f21-disabled-for-bot" });
    assert.deepEqual(gateCalls, [rec.botId]);
    assert.equal(spy.calls.length, 0, "bot F21 off 时 runNow 不得被调用");

    // bot F21 on → 200 + runNow
    botOn = true;
    const onRes = await postHook(server.port, rec.hookId, "payload", signedHeaders("payload"));
    assert.equal(onRes.status, 200);
    assert.equal(spy.calls.length, 1);
  } finally {
    await server.close();
  }
});
