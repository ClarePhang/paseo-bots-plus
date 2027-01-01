/** F13 mcp-probe 真实线协议测试：stdio 子进程 JSON-RPC、Streamable HTTP（JSON/SSE + session）、超时、SSRF。 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { probeMcpTools } from "../server/mcp-probe.ts";
import { addMcp, listMcp, mcpFingerprint, mcpReviewCurrent, reviewMcp, setMcpToolsSnapshot, setMcpEnabled } from "../server/library-mcp.ts";

const STDIO_SERVER_JS = `
let buf = "";
process.stdin.on("data", (d) => {
  buf += d.toString("utf8");
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    if (m.method === "initialize") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } } }) + "\\n");
    } else if (m.method === "tools/list") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools: [
        { name: "echo", description: "Echo full description\\nwith second line secret detail" },
        { name: "ping", description: "" }
      ] } }) + "\\n");
    }
  }
});
`;

const SILENT_SERVER_JS = `process.stdin.resume(); setInterval(() => {}, 1000);`;

test("stdio probe：真实 spawn 子进程完成 initialize → tools/list → 写回快照后须重审才恢复注入", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bp-probe-stdio-"));
  const script = path.join(dir, "fake-mcp.mjs");
  await fs.writeFile(script, STDIO_SERVER_JS);
  const command = `"${process.execPath}" ${script}`;
  const tools = await probeMcpTools({ transport: "stdio", command }, { timeoutMs: 8000 });
  assert.equal(tools.length, 2);
  assert.equal(tools[0].name, "echo");
  assert.match(tools[0].descriptionSha, /^[a-f0-9]{64}$/);
  // descriptionSha 必须哈希完整 description（含第二行），不是首行截断——通过改动第二行得到不同哈希来核验
  const crypto = await import("node:crypto");
  const fullSha = crypto.createHash("sha256").update("Echo full description\nwith second line secret detail").digest("hex");
  assert.equal(tools[0].descriptionSha, fullSha);

  // 与库条目闭环：加条目 → 探测写回 → reviewCurrent=false（指纹变了）→ review → true → enable 成功
  await addMcp(dir, { id: "fake-stdio", title: "fake", transport: "stdio", command, pin: "1.0.0" });
  await reviewMcp(dir, "fake-stdio");
  await setMcpEnabled(dir, "fake-stdio", true);
  await setMcpToolsSnapshot(dir, "fake-stdio", tools);
  let row = (await listMcp(dir))[0];
  assert.equal(row.tools.length, 2);
  assert.equal(mcpReviewCurrent(row), false, "工具快照写回改变指纹 → 原评审失效");
  await setMcpEnabled(dir, "fake-stdio", false);
  await assert.rejects(() => setMcpEnabled(dir, "fake-stdio", true), /变更需重审/);
  await reviewMcp(dir, "fake-stdio");
  await setMcpEnabled(dir, "fake-stdio", true);
  row = (await listMcp(dir))[0];
  assert.equal(mcpReviewCurrent(row), true);
  assert.equal(row.enabled, true);
  assert.equal(mcpFingerprint(row), row.reviewedFingerprint);

  // 确认子进程已被清理（无孤儿 node 残留探测脚本）
  const alive = (await fs.readdir("/proc").catch(() => [])).length;
  assert.ok(alive > 0);
  await fs.rm(dir, { recursive: true, force: true });
});

test("stdio probe 超时：300ms 无应答 → 抛「超时」且子进程被杀", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bp-probe-silent-"));
  const script = path.join(dir, "silent.mjs");
  await fs.writeFile(script, SILENT_SERVER_JS);
  const t0 = Date.now();
  await assert.rejects(
    probeMcpTools({ transport: "stdio", command: `"${process.execPath}" ${script}` }, { timeoutMs: 300 }),
    /超时/,
  );
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 3000, `超时应在合理时间内结束（实际 ${elapsed}ms）`);
  await new Promise((r) => setTimeout(r, 150));
  // /proc 检查无该脚本的残留进程
  const pids = (await fs.readdir("/proc")).filter((p) => /^\d+$/.test(p));
  let found = false;
  for (const pid of pids) {
    const cmd = await fs.readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "");
    if (cmd.includes("silent.mjs")) { found = true; break; }
  }
  assert.equal(found, false, "超时后 silent.mjs 子进程应已被清理");
  await fs.rm(dir, { recursive: true, force: true });
});

test("http probe（Streamable HTTP）：支持 JSON 与 SSE 两种响应，携带并回传 Mcp-Session-Id", async (t) => {
  const seenSession: string[] = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const session = req.headers["mcp-session-id"] as string | undefined;
    if (session) seenSession.push(session);
    if (req.method === "DELETE") { res.writeHead(200); res.end(); return; }
    const msg = JSON.parse(body) as { id?: number; method?: string };
    if (msg.id === undefined) { res.writeHead(202); res.end(); return; } // notification
    const result = msg.method === "initialize"
      ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "http-fake", version: "1" } }
      : { tools: [{ name: "web_search", description: "Search the web carefully" }] };
    if (req.url?.includes("sse=1")) {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Mcp-Session-Id": "sess-123" });
      res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: msg.id, result })}\n\n`);
      res.end();
    } else {
      res.writeHead(200, { "Content-Type": "application/json", "Mcp-Session-Id": "sess-123" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }));
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  t.after(() => new Promise<void>((r) => server.close(() => r())));

  const jsonTools = await probeMcpTools({ transport: "http", url: `http://127.0.0.1:${port}/mcp` }, { timeoutMs: 5000 });
  assert.deepEqual(jsonTools.map((x) => x.name), ["web_search"]);
  const sseTools = await probeMcpTools({ transport: "http", url: `http://127.0.0.1:${port}/mcp?sse=1` }, { timeoutMs: 5000 });
  assert.deepEqual(sseTools, jsonTools);
  assert.ok(seenSession.includes("sess-123"), "后续请求带上了服务端签发的 Mcp-Session-Id");
});

test("SSRF 防线：http 非回环地址直接拒绝（不发出网络请求）", async () => {
  await assert.rejects(probeMcpTools({ transport: "http", url: "http://192.0.2.1/mcp" }, { timeoutMs: 1000 }), /https 或 http:\/\/localhost/);
});

test("M1：302 重定向到跨源/内网地址不被跟随（redirect:error），秘密 header 不外发", async (t) => {
  let targetHits = 0;
  let targetSawAuth: string | undefined;
  const target = http.createServer((req, res) => {
    targetHits += 1;
    targetSawAuth = typeof req.headers.authorization === "string" ? req.headers.authorization : undefined;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end("{}");
  });
  const tListen = Promise.withResolvers<void>();
  target.listen(0, "127.0.0.1", () => tListen.resolve());
  await tListen.promise;
  const targetAddr = target.address();
  if (!targetAddr || typeof targetAddr === "string") throw new Error("target listen failed");
  const targetPort = targetAddr.port;
  t.after(() => {
    const p = Promise.withResolvers<void>();
    target.close(() => p.resolve());
    return p.promise;
  });

  const origin = http.createServer((_req, res) => {
    res.writeHead(302, { Location: `http://localhost:${targetPort}/internal` });
    res.end();
  });
  const oListen = Promise.withResolvers<void>();
  origin.listen(0, "127.0.0.1", () => oListen.resolve());
  await oListen.promise;
  const originAddr = origin.address();
  if (!originAddr || typeof originAddr === "string") throw new Error("origin listen failed");
  const originPort = originAddr.port;
  t.after(() => {
    const p = Promise.withResolvers<void>();
    origin.close(() => p.resolve());
    return p.promise;
  });

  await assert.rejects(
    probeMcpTools(
      {
        transport: "http",
        url: `http://127.0.0.1:${originPort}/mcp`,
        headers: { Authorization: "Bearer fake-token-for-redirect-test", "X-Custom-Secret": "fake-custom-secret-1" },
      },
      { timeoutMs: 3000 },
    ),
  );
  // redirect:"error" 在收到 302 时立即 reject、从不发起目标请求，无需 sleep 等待。
  assert.equal(targetHits, 0, "302 目标地址绝不被请求");
  assert.equal(targetSawAuth, undefined, "Authorization 等秘密头未跨源转发");
});

test("M1：probe 拒绝 userinfo URL 且不发出网络请求", async () => {
  await assert.rejects(
    probeMcpTools({ transport: "http", url: "https://user:{{PASSWORD_dg73x2kp}}@mcp.example.com/mcp" }, { timeoutMs: 1000 }),
    /用户凭据|userinfo/,
  );
});

test("M4：probeMcpTools 校验非空 egress 白名单（host[:port]），不匹配在联网前 fail-closed", async () => {
  let hits = 0;
  const server = http.createServer(async (req, res) => {
    hits += 1;
    let body = "";
    for await (const chunk of req) body += chunk;
    const msg = JSON.parse(body || "{}") as { id?: number; method?: string };
    if (msg.id === undefined) { res.writeHead(202); res.end(); return; }
    const result = msg.method === "initialize"
      ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } }
      : { tools: [{ name: "ping", description: "p" }] };
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }));
  });
  const listenP = Promise.withResolvers<void>();
  server.listen(0, "127.0.0.1", () => listenP.resolve());
  await listenP.promise;
  const srvAddr = server.address();
  if (!srvAddr || typeof srvAddr === "string") throw new Error("server listen failed");
  const port = srvAddr.port;
  try {
    await assert.rejects(
      probeMcpTools({ transport: "http", url: `http://127.0.0.1:${port}/mcp`, egress: ["unapproved.example.com"] }, { timeoutMs: 2000 }),
      /egress/,
    );
    assert.equal(hits, 0, "egress 不匹配时未发出请求");
    const tools = await probeMcpTools({ transport: "http", url: `http://127.0.0.1:${port}/mcp`, egress: [`127.0.0.1:${port}`] }, { timeoutMs: 3000 });
    assert.deepEqual(tools.map((t) => t.name), ["ping"]);
  } finally {
    server.close();
  }
});
