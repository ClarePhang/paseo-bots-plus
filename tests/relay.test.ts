/** F33 spike relay 单测：token 校验（含下划线 ID）/ 路由 / MCP 面 / list_bots 响应 / 状态生命周期 / 413（假 registry 注入，真 HTTP over 127.0.0.1）。 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  Relay,
  RELAY_MCP_NAME,
  chatToken,
  type RelayBotEntry,
  type RelayDeps,
} from "../server/relay.ts";

// P1：现网 registry 含下划线 ID（bot_p0_probe/bot_window_probe）——fixture 主用下划线风格。
const CALLER = "bot_1";
const AGENT = "agent_1";

function botEntry(overrides: Partial<RelayBotEntry> & { id: string; name: string }): RelayBotEntry {
  return {
    title: "",
    description: "",
    provider: "omp",
    model: null,
    archived: false,
    team: null,
    ...overrides,
  };
}

function fakeDeps(entries: RelayBotEntry[], statePath: string): RelayDeps {
  return { statePath, listBots: async () => entries };
}

async function tmpStatePath(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "relay-test-"));
  return path.join(dir, "relay.json");
}

/** 随机端口起 relay → 跑断言 → 收尾（P2.6⑥：close 真正 await）。 */
async function withRelay(deps: RelayDeps, fn: (relay: Relay, port: number, secret: string) => Promise<void>): Promise<void> {
  const relay = new Relay(deps);
  const port = await relay.start();
  try {
    const state = JSON.parse(await fs.readFile(deps.statePath, "utf8")) as { port: number; secret: string };
    await fn(relay, port, state.secret);
  } finally {
    await relay.close();
  }
}

const post = (port: number, botId: string, agentId: string, body: string, headers: Record<string, string> = {}): Promise<Response> =>
  fetch(`http://127.0.0.1:${port}/bots/${botId}/${agentId}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });

const authHeaders = (secret: string, botId: string, agentId: string): Record<string, string> => ({
  authorization: `Bearer ${chatToken(secret, botId, agentId)}`,
});

/** 绕过客户端 URL 规范化，发原始路径（../ 穿越样本用；fetch 会把 .. 规范化掉）。 */
const rawRequest = (port: number, requestPath: string, headers: Record<string, string>): Promise<{ status: number }> =>
  new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: requestPath, method: "POST", headers: { "content-type": "application/json", ...headers } }, (res) => {
      res.resume();
      res.on("end", () => resolve({ status: res.statusCode ?? 0 }));
    });
    req.on("error", reject);
    req.end("{}");
  });

/** tools/call 快捷请求并返回 JSON-RPC 响应体。 */
async function callTool(port: number, secret: string, botId: string, agentId: string, name: string, args: unknown = {}): Promise<Record<string, unknown>> {
  const res = await post(port, botId, agentId, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }), authHeaders(secret, botId, agentId));
  return (await res.json()) as Record<string, unknown>;
}

const registry = (): RelayBotEntry[] => [
  botEntry({ id: CALLER, name: "Caller", description: "the asking bot" }),
  botEntry({ id: "bot_2", name: "Helper", description: "does helper things", provider: "claude", model: "x" }),
  botEntry({ id: "bot_3", name: "Gone", archived: true }),
];

test("start：实测绑定 127.0.0.1 + 随机端口 + 状态持久化（port+secret）+ 0600", async () => {
  const statePath = await tmpStatePath();
  await withRelay(fakeDeps(registry(), statePath), async (relay, port, secret) => {
    assert.equal(relay.boundAddress, "127.0.0.1");
    assert.ok(port > 0);
    assert.match(secret, /^[0-9a-f]{64}$/);
    const stat = await fs.stat(statePath);
    assert.equal(stat.mode & 0o777, 0o600);
  });
});

test("start：重启复用持久化端口与 secret（不重签发）+ 权限仍 0600", async () => {
  const statePath = await tmpStatePath();
  let firstPort = 0;
  let firstSecret = "";
  await withRelay(fakeDeps(registry(), statePath), async (_relay, port, secret) => {
    firstPort = port;
    firstSecret = secret;
  });
  const relay = new Relay(fakeDeps(registry(), statePath));
  const port = await relay.start();
  try {
    assert.equal(port, firstPort);
    const state = JSON.parse(await fs.readFile(statePath, "utf8")) as { secret: string };
    assert.equal(state.secret, firstSecret);
    const stat = await fs.stat(statePath);
    assert.equal(stat.mode & 0o777, 0o600);
  } finally {
    await relay.close();
  }
});

test("状态文件损坏（start 时）→ 重签发 secret（旧 token 全失效），服务照常起", async () => {
  const statePath = await tmpStatePath();
  await fs.writeFile(statePath, "{broken", "utf8");
  await withRelay(fakeDeps(registry(), statePath), async (_relay, _port, secret) => {
    assert.match(secret, /^[0-9a-f]{64}$/);
  });
});

test("存量 0644 → loadState 纠正为 0600（P2.1b）", async () => {
  const statePath = await tmpStatePath();
  await withRelay(fakeDeps(registry(), statePath), async (_relay, _port, _secret) => {
    await fs.chmod(statePath, 0o644);
    assert.equal((await fs.stat(statePath)).mode & 0o777, 0o644);
    // 触发一次请求路径的 ensurePerms（verifyState 内）
    const secretNow = (JSON.parse(await fs.readFile(statePath, "utf8")) as { secret: string }).secret;
    await post(_port, CALLER, AGENT, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }), authHeaders(secretNow, CALLER, AGENT));
    assert.equal((await fs.stat(statePath)).mode & 0o777, 0o600);
  });
});

test("token 校验：缺失/错误 → 401；正确 → 200；同 bot 不同 agent token 不串（P2.6⑤）", async () => {
  const statePath = await tmpStatePath();
  await withRelay(fakeDeps(registry(), statePath), async (_relay, port, secret) => {
    const noAuth = await post(port, CALLER, AGENT, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }));
    assert.equal(noAuth.status, 401);
    const badAuth = await post(port, CALLER, AGENT, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }), { authorization: `Bearer ${"0".repeat(64)}` });
    assert.equal(badAuth.status, 401);
    // botId 与 token 主体不符 → 401
    const crossBot = await post(port, "bot_2", AGENT, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }), authHeaders(secret, CALLER, AGENT));
    assert.equal(crossBot.status, 401);
    // agentId 与 token 主体不符 → 401（同 bot 换 chat 不能复用 token）
    const crossAgent = await post(port, CALLER, "agent_2", JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }), authHeaders(secret, CALLER, AGENT));
    assert.equal(crossAgent.status, 401);
    const ok = await post(port, CALLER, AGENT, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }), authHeaders(secret, CALLER, AGENT));
    assert.equal(ok.status, 200);
  });
});

test("路径 ID 失配（大写/点号/原始 ../ 穿越）→ 401 不泄露原因", async () => {
  const statePath = await tmpStatePath();
  await withRelay(fakeDeps(registry(), statePath), async (_relay, port, secret) => {
    // fetch 会把 `..` 规范化掉（到不了服务端）——原始路径用 rawRequest 验证穿越拒绝：
    // `/bots/bot_1/..` 命中路由但第二段不合法 → 401；更深穿越（多段）不匹配路由 → 404。
    const traversal = await rawRequest(port, `/bots/${CALLER}/..`, authHeaders(secret, CALLER, AGENT));
    assert.equal(traversal.status, 401);
    const deepTraversal = await rawRequest(port, `/bots/${CALLER}/../${AGENT}`, authHeaders(secret, CALLER, AGENT));
    assert.equal(deepTraversal.status, 404);
    const upper = await fetch(`http://127.0.0.1:${port}/bots/BOT_1/${AGENT}`, { method: "POST", headers: authHeaders(secret, "BOT_1", AGENT), body: "{}" });
    assert.equal(upper.status, 401);
    const dot = await post(port, "bot.1", AGENT, "{}", authHeaders(secret, "bot.1", AGENT));
    assert.equal(dot.status, 401);
  });
});

test("路由：未知路径 404 / GET 405 / DELETE 204 / 无 id 通知 202 / id:null 请求 202 / 坏 JSON 400 / 带 id 通知 -32600", async () => {
  const statePath = await tmpStatePath();
  await withRelay(fakeDeps(registry(), statePath), async (_relay, port, secret) => {
    const notFound = await fetch(`http://127.0.0.1:${port}/nope`, { method: "POST", headers: authHeaders(secret, CALLER, AGENT), body: "{}" });
    assert.equal(notFound.status, 404);
    const getState = await fetch(`http://127.0.0.1:${port}/bots/${CALLER}/${AGENT}`, { headers: authHeaders(secret, CALLER, AGENT) });
    assert.equal(getState.status, 405);
    const del = await fetch(`http://127.0.0.1:${port}/bots/${CALLER}/${AGENT}`, { method: "DELETE", headers: authHeaders(secret, CALLER, AGENT) });
    assert.equal(del.status, 204);
    // 通知（无 id）：202 无响应体
    const notify = await post(port, CALLER, AGENT, JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }), authHeaders(secret, CALLER, AGENT));
    assert.equal(notify.status, 202);
    assert.equal(await notify.text(), "");
    // id:null：无可应答目标（MCP 禁 null id）→ 通知面 202，不回 JSON-RPC 错误
    const nullId = await post(port, CALLER, AGENT, JSON.stringify({ jsonrpc: "2.0", id: null, method: "ping" }), authHeaders(secret, CALLER, AGENT));
    assert.equal(nullId.status, 202);
    // 带 id 的 notifications/*：协议违例 → -32600
    const badNotify = await post(port, CALLER, AGENT, JSON.stringify({ jsonrpc: "2.0", id: 7, method: "notifications/initialized" }), authHeaders(secret, CALLER, AGENT));
    assert.equal(badNotify.status, 200);
    assert.equal(((await badNotify.json()) as { error: { code: number } }).error.code, -32600);
    // 坏 JSON：400 -32700
    const bad = await post(port, CALLER, AGENT, "{nope", authHeaders(secret, CALLER, AGENT));
    assert.equal(bad.status, 400);
    assert.equal(((await bad.json()) as { error: { code: number } }).error.code, -32700);
  });
});

test("body 超限（1MB）→ 413 且客户端可收到（P2.3/P2.6②）", async () => {
  const statePath = await tmpStatePath();
  await withRelay(fakeDeps(registry(), statePath), async (_relay, port, secret) => {
    const big = "x".repeat(1024 * 1024 + 1);
    const res = await post(port, CALLER, AGENT, big, authHeaders(secret, CALLER, AGENT));
    assert.equal(res.status, 413);
    assert.match(await res.text(), /payload too large/);
  });
});

test("MCP 面：initialize 版本协商（支持版回显/未知版降级）；未知 method -32601；未知 tool -32602", async () => {
  const statePath = await tmpStatePath();
  await withRelay(fakeDeps(registry(), statePath), async (_relay, port, secret) => {
    const init = await post(port, CALLER, AGENT, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }), authHeaders(secret, CALLER, AGENT));
    const initBody = (await init.json()) as { result: { protocolVersion: string; serverInfo: { name: string } } };
    assert.equal(initBody.result.protocolVersion, "2025-06-18");
    assert.equal(initBody.result.serverInfo.name, "paseo-bots-plus");
    // 未知版本 → 降级到服务端支持版（不回显假装支持）
    const oldVersion = await post(port, CALLER, AGENT, JSON.stringify({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2024-11-05" } }), authHeaders(secret, CALLER, AGENT));
    assert.equal(((await oldVersion.json()) as { result: { protocolVersion: string } }).result.protocolVersion, "2025-06-18");
    const badMethod = await post(port, CALLER, AGENT, JSON.stringify({ jsonrpc: "2.0", id: 3, method: "bogus/method" }), authHeaders(secret, CALLER, AGENT));
    assert.equal(((await badMethod.json()) as { error: { code: number } }).error.code, -32601);
    const badTool = await callTool(port, secret, CALLER, AGENT, "no_such_tool");
    assert.equal((badTool.error as { code: number }).code, -32602);
  });
});

test("tools/list：三个工具名（list_bots/ask_bot/check_chat）+ inputSchema", async () => {
  const statePath = await tmpStatePath();
  await withRelay(fakeDeps(registry(), statePath), async (_relay, port, secret) => {
    const res = await post(port, CALLER, AGENT, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }), authHeaders(secret, CALLER, AGENT));
    const body = (await res.json()) as { result: { tools: Array<{ name: string; inputSchema: Record<string, unknown> }> } };
    assert.deepEqual(body.result.tools.map((t) => t.name), ["list_bots", "ask_bot", "check_chat"]);
    const askSchema = body.result.tools.find((t) => t.name === "ask_bot")!.inputSchema as { properties?: Record<string, unknown> };
    assert.ok(askSchema.properties && "bot" in askSchema.properties && "message" in askSchema.properties);
  });
});

test("list_bots：返回 registry 清单（排除调用方与 archived），字段=id/name/title/description/provider/model/team（F24）", async () => {
  const statePath = await tmpStatePath();
  await withRelay(fakeDeps(registry(), statePath), async (_relay, port, secret) => {
    const body = await callTool(port, secret, CALLER, AGENT, "list_bots");
    const result = body.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
    assert.equal(result.isError, undefined);
    const listed = JSON.parse(result.content[0]!.text) as Array<Record<string, unknown>>;
    assert.deepEqual(listed.map((b) => b.id), ["bot_2"]);
    assert.equal(listed[0]!.name, "Helper");
    assert.equal(listed[0]!.provider, "claude");
    // F24 team 视图：默认装配无 teams.json → team=null（team 非空值场景=tests/teams.test.ts teamOfBot 锚）。
    assert.deepEqual(Object.keys(listed[0]!).sort(), ["description", "id", "model", "name", "provider", "team", "title"]);
    assert.equal(listed[0]!.team, null);
  });
});

test("caller bot 不存在 / archived → 403 -32001", async () => {
  const statePath = await tmpStatePath();
  await withRelay(fakeDeps(registry(), statePath), async (_relay, port, secret) => {
    const missing = await post(port, "bot_9", AGENT, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }), authHeaders(secret, "bot_9", AGENT));
    assert.equal(missing.status, 403);
    assert.equal(((await missing.json()) as { error: { code: number } }).error.code, -32001);
    const archived = await post(port, "bot_3", AGENT, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }), authHeaders(secret, "bot_3", AGENT));
    assert.equal(archived.status, 403);
  });
});

test("运行期 state 损坏/删除 → fail-closed 401（不重签发，P2.6③）", async () => {
  const statePath = await tmpStatePath();
  await withRelay(fakeDeps(registry(), statePath), async (_relay, port, secret) => {
    // 基线：正常 200
    const before = await post(port, CALLER, AGENT, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }), authHeaders(secret, CALLER, AGENT));
    assert.equal(before.status, 200);
    // 损坏 → 401
    await fs.writeFile(statePath, "{corrupted", "utf8");
    const corrupt = await post(port, CALLER, AGENT, JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }), authHeaders(secret, CALLER, AGENT));
    assert.equal(corrupt.status, 401);
    // 删除 → 401
    await fs.rm(statePath);
    const gone = await post(port, CALLER, AGENT, JSON.stringify({ jsonrpc: "2.0", id: 3, method: "ping" }), authHeaders(secret, CALLER, AGENT));
    assert.equal(gone.status, 401);
    // 恢复原文件 → 200（不重签发：secret 未变）
    await fs.writeFile(statePath, JSON.stringify({ port, secret }), "utf8");
    await fs.chmod(statePath, 0o600);
    const restored = await post(port, CALLER, AGENT, JSON.stringify({ jsonrpc: "2.0", id: 4, method: "ping" }), authHeaders(secret, CALLER, AGENT));
    assert.equal(restored.status, 200);
    // secret 漂移（合法 JSON 但 secret 不同）→ 401（advisor-2 P2-3 锚：verifyState 比对 cache.secret）
    await fs.writeFile(statePath, JSON.stringify({ port, secret: "drifted-secret" }), "utf8");
    await fs.chmod(statePath, 0o600);
    const drifted = await post(port, CALLER, AGENT, JSON.stringify({ jsonrpc: "2.0", id: 5, method: "ping" }), authHeaders(secret, CALLER, AGENT));
    assert.equal(drifted.status, 401);
  });
});

test("ask_bot / check_chat：not-implemented-in-spike 占位（isError=true）", async () => {
  const statePath = await tmpStatePath();
  await withRelay(fakeDeps(registry(), statePath), async (_relay, port, secret) => {
    const ask = await callTool(port, secret, CALLER, AGENT, "ask_bot", { bot: "Helper", message: "help me" });
    const askResult = ask.result as { content: Array<{ text: string }>; isError: boolean };
    assert.equal(askResult.isError, true);
    assert.match(askResult.content[0]!.text, /not-implemented-in-spike/);
    const check = await callTool(port, secret, CALLER, AGENT, "check_chat", { chat_id: "chat_1" });
    const checkResult = check.result as { content: Array<{ text: string }>; isError: boolean };
    assert.equal(checkResult.isError, true);
    assert.match(checkResult.content[0]!.text, /not-implemented-in-spike/);
  });
});

test("ask_bot 参数校验：缺 message → isError 提示字段", async () => {
  const statePath = await tmpStatePath();
  await withRelay(fakeDeps(registry(), statePath), async (_relay, port, secret) => {
    const res = await callTool(port, secret, CALLER, AGENT, "ask_bot", { bot: "Helper" });
    const result = res.result as { content: Array<{ text: string }>; isError: boolean };
    assert.equal(result.isError, true);
    assert.match(result.content[0]!.text, /message/);
  });
});

test("常量：注入名 bots-plus（§3.4 v1.2 注记）", () => {
  assert.equal(RELAY_MCP_NAME, "bots-plus");
});

test("mountTools：返回 http 配置（url 指向 /bots/<botId>/<agentId>，Bearer 每 chat token）；非法 id 抛错", async () => {
  const statePath = await tmpStatePath();
  const relay = new Relay(fakeDeps(registry(), statePath));
  const config = await relay.mountTools(CALLER, AGENT);
  await relay.close();
  assert.equal(config.type, "http");
  assert.match(config.url, new RegExp(`/bots/${CALLER}/${AGENT}$`));
  const secret = (JSON.parse(await fs.readFile(statePath, "utf8")) as { secret: string }).secret;
  assert.match(config.headers.Authorization ?? "", new RegExp(`^Bearer ${chatToken(secret, CALLER, AGENT)}$`));
  await assert.rejects(relay.mountTools("BOT_1", AGENT), /非法 id/);
  await assert.rejects(relay.mountTools(CALLER, "../x"), /非法 id/);
});

test("P3-5：listen(0) 也失败 → memo 化 listening 清空，恢复后 start 可重试成功", async () => {
  const statePath = await tmpStatePath();
  const relay = new Relay(fakeDeps(registry(), statePath));
  const realCreateServer = http.createServer;
  let attempts = 0;
  const errorListeners: Array<(error: Error) => void> = [];
  // 假 server：listen 同步报 EACCES（结构无关，仅喂 relay.start 的 listen/reject 流程——显式命名转换）
  const fakeServer = {
    once(_event: string, listener: (error: Error) => void) { errorListeners.push(listener); },
    off() {},
    listen() {
      attempts += 1;
      const error = Object.assign(new Error("listen EACCES 127.0.0.1"), { code: "EACCES" });
      for (const listener of errorListeners) listener(error);
    },
    closeIdleConnections() {},
    close(callback?: () => void) { callback?.(); },
  };
  const stubCreateServer = () => fakeServer as unknown as http.Server;
  const httpModule = http as unknown as { createServer: typeof http.createServer };
  httpModule.createServer = stubCreateServer;
  try {
    await assert.rejects(() => relay.start(), /EACCES/);
    assert.equal(attempts, 2, "首 listen 失败 → 回退 listen(0) 再试一次，两次全败");
    httpModule.createServer = realCreateServer;
    const port = await relay.start();
    assert.ok(port > 0, "listening 已清空：重试语义保留（否则永久卡死 rejection）");
  } finally {
    httpModule.createServer = realCreateServer;
    await relay.close();
  }
});

test("M12③ close()：长任务活跃请求不永久卡住 close()，2s 宽限后销毁全部 socket 有界返回", async (t) => {
  const net = (await import("node:net")).default;
  const statePath = await tmpStatePath();
  const { promise: started, resolve: onStarted } = Promise.withResolvers<void>();
  const hangingTool = {
    name: "hang_forever",
    description: "test hanging tool",
    input: { safeParse: () => ({ success: true, data: {} }) },
    run: () => {
      onStarted();
      return new Promise<string>(() => {});
    },
  } as never;
  const relay = new Relay(fakeDeps([botEntry({ id: "bot_1", name: "b1" })], statePath), [hangingTool]);
  const port = await relay.start();
  const secret = (JSON.parse(await fs.readFile(statePath, "utf8")) as { secret: string }).secret;
  const token = chatToken(secret, "bot_1", "agent_1");

  const rpcBody = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "hang_forever", arguments: {} } });
  const hanging = net.createConnection({ host: "127.0.0.1", port });
  t.after(() => hanging.destroy());
  const { promise: connected, resolve: onConnect } = Promise.withResolvers<void>();
  hanging.once("connect", () => onConnect());
  await connected;
  const { promise: closed, resolve: onClosed } = Promise.withResolvers<void>();
  hanging.once("close", () => onClosed());
  hanging.write(
    `POST /bots/bot_1/agent_1 HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer ${token}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(rpcBody)}\r\n\r\n${rpcBody}`,
  );
  await started; // 真实信号：工具已进入执行且响应未写出 → 连接非空闲，close() 必须等 2s 宽限后销毁 socket
  // 真实 socket + 真实宽限 timer 行为（假 timer 无法驱动 http.Server 连接关闭语义）：
  const t0 = Date.now();
  await relay.close();
  const elapsed = Date.now() - t0;
  assert.ok(elapsed >= 1800 && elapsed < 4500, `close 应在 2s 宽限期后销毁挂起连接，实际 ${elapsed}ms`);
  await closed;
  assert.equal(relay.port, null);
});
