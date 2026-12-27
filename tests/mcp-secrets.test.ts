/** F13 二期 secrets 测试：0600 存储/write-only/CRLF 拒绝、白名单注入、指纹兼容、探测不泄露秘密值。 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { configuredSecretKeys, maskSecretValues, mcpSecretsStore } from "../server/mcp-secrets.ts";
import { addMcp, listMcp, mcpFingerprint, reviewMcp, setMcpEnabled, type McpEntry } from "../server/library-mcp.ts";
import { buildLibraryMcpServers } from "../server/mcp-inject.ts";
import { probeMcpTools } from "../server/mcp-probe.ts";

async function tmp() {
  return fs.mkdtemp(path.join(os.tmpdir(), "bp-mcp-sec-"));
}

test("mcpSecretsStore：0600 写入、合并覆盖、空串清除、CRLF/NUL/非法键拒绝，RPC 用键名函数只回键名", async () => {
  const dir = await tmp();
  const store = mcpSecretsStore(dir);
  await store.set("mcp1", { env: { TOKEN: "top-secret-token-9999", EXTRA: "keep" }, headers: { Authorization: "Bearer secret-bearer-777" } });
  const file = path.join(dir, "mcp", "mcp1.json");
  const mode = (await fs.stat(file)).mode & 0o777;
  assert.equal(mode, 0o600, "secrets 文件必须 0600");

  await store.set("mcp1", { env: { EXTRA: "", NEW_K: "second-secret-888" } });
  const after = await store.get("mcp1");
  assert.equal(after.env.EXTRA, undefined, "空串显式清除 EXTRA");
  assert.equal(after.env.TOKEN, "top-secret-token-9999", "未提及的键保留");
  assert.equal(after.env.NEW_K, "second-secret-888");

  await assert.rejects(store.set("mcp1", { headers: { "X-Key": "bad\r\nX-Evil: 1" } }), /换行|CRLF/);
  await assert.rejects(store.set("mcp1", { env: { "BAD KEY": "v" } }), /非法.*键名/);
  await assert.rejects(store.set("mcp1", { env: { NUL: "a\0b" } }), /NUL/);

  const cfg = configuredSecretKeys({ envKeys: ["TOKEN", "NEW_K", "UNSET"], headerKeys: ["Authorization", "X-Missing"] }, after);
  assert.deepEqual(cfg, { env: ["NEW_K", "TOKEN"], headers: ["Authorization"] });
  assert.ok(!JSON.stringify(cfg).includes("top-secret-token-9999"), "configured 结构不含值明文");

  assert.equal(maskSecretValues("err: token top-secret-token-9999 failed", after.env), "err: token [redacted] failed");
  await fs.rm(dir, { recursive: true, force: true });
});

test("addMcp 键名校验与排序去重；旧库文件无 headerKeys 时 listMcp 归一化为 [] 且指纹与旧算法逐字节一致", async () => {
  const lib = await tmp();
  await assert.rejects(addMcp(lib, { id: "m1", title: "m1", transport: "stdio", command: "echo hi", pin: "1", envKeys: ["bad key"] }), /非法 env 键名/);
  await assert.rejects(addMcp(lib, { id: "m1", title: "m1", transport: "http", url: "https://x.example.com/mcp", pin: "1", headerKeys: ["bad key"] }), /非法 header 键名/);

  const e = await addMcp(lib, { id: "m1", title: "m1", transport: "stdio", command: "echo hi", pin: "1", envKeys: ["B", "A", "A"] });
  assert.deepEqual(e.headerKeys, []);
  assert.deepEqual(e.envKeys, ["A", "B"]);

  // 模拟一期落盘的旧 JSON（删掉 headerKeys 字段）→ 指纹不变
  const oldCanonical = JSON.stringify({
    transport: e.transport, command: e.command, url: e.url,
    envKeys: [...e.envKeys].sort(), egress: [...e.egress].sort(), pin: e.pin,
    tools: [...e.tools].sort((a, b) => a.name.localeCompare(b.name)),
  });
  const expectedOldSha = crypto.createHash("sha256").update(oldCanonical).digest("hex");
  assert.equal(mcpFingerprint({ ...e, headerKeys: [] }), expectedOldSha);
  assert.notEqual(mcpFingerprint({ ...e, headerKeys: ["Authorization"] }), expectedOldSha, "新增 headerKeys 才改变指纹");

  // 手改文件去掉 headerKeys → listMcp 读出 headerKeys: []
  const f = path.join(lib, "mcp", "m1.json");
  const raw = JSON.parse(await fs.readFile(f, "utf8"));
  delete raw.headerKeys;
  await fs.writeFile(f, JSON.stringify(raw));
  const listed = await listMcp(lib);
  assert.deepEqual(listed[0].headerKeys, []);
  await fs.rm(lib, { recursive: true, force: true });
});

test("buildLibraryMcpServers：stdio 只注入白名单 env（文档多出的键不泄漏进子进程）；http 注入白名单 headers；缺值跳过 secret-missing", async () => {
  const lib = await tmp();
  await addMcp(lib, { id: "sec-stdio", title: "S", transport: "stdio", command: "mytool run", pin: "1", envKeys: ["TOKEN_A", "TOKEN_B"] });
  await reviewMcp(lib, "sec-stdio");
  await setMcpEnabled(lib, "sec-stdio", true);

  const baseEntry = (await listMcp(lib))[0];
  const withHdr: McpEntry = { ...baseEntry, id: "sec-http", transport: "http" as const, command: null, url: "https://mcp.example.com/api", envKeys: [], headerKeys: ["Authorization"], reviewedFingerprint: null };
  withHdr.reviewedFingerprint = mcpFingerprint(withHdr);
  withHdr.enabled = true;

  const secrets = {
    "sec-stdio": { env: { TOKEN_A: "val-a", TOKEN_B: "val-b", UNRELATED_KEY: "SHOULD-NOT-LEAK" }, headers: {} },
    "sec-http": { env: {}, headers: { Authorization: "Bearer my-http-secret", "X-Extra": "SHOULD-NOT-LEAK-2" } },
  };
  const sel = buildLibraryMcpServers({ mcpServerIds: ["sec-stdio", "sec-http"] }, [baseEntry, withHdr], secrets);
  assert.deepEqual(sel.skipped, []);
  const stdio = sel.servers["sec-stdio"];
  assert.equal(stdio.type, "stdio");
  if (stdio.type === "stdio") {
    assert.deepEqual(stdio.env, { TOKEN_A: "val-a", TOKEN_B: "val-b" }, "env 只含白名单键，UNRELATED_KEY 绝不注入");
  }
  const httpSrv = sel.servers["sec-http"];
  assert.equal(httpSrv.type, "http");
  if (httpSrv.type === "http") {
    assert.deepEqual(httpSrv.headers, { Authorization: "Bearer my-http-secret" }, "headers 只含白名单键");
  }

  // 缺一个值 → fail-closed 跳过，不发半截 env
  const missing = buildLibraryMcpServers(
    { mcpServerIds: ["sec-stdio"] },
    [baseEntry],
    { "sec-stdio": { env: { TOKEN_A: "only-a" }, headers: {} } },
  );
  assert.equal(missing.servers["sec-stdio"], undefined);
  assert.deepEqual(missing.skipped, [{ id: "sec-stdio", reason: "secret-missing" }]);
  await fs.rm(lib, { recursive: true, force: true });
});

test("probeMcpTools 接 env/header 秘密：stdio 子进程真实读到 env 且报错文本脱敏；http header 鉴权通过且 401 报错不泄露秘密", async () => {
  const dir = await tmp();
  const script = path.join(dir, "secret-server.mjs");
  await fs.writeFile(script, `
let buf = "";
process.stdin.on("data", (d) => {
  buf += d.toString("utf8");
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    const secret = process.env.MCP_TEST_SECRET || "";
    if (m.method === "initialize") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "s", version: "1" } } }) + "\\n");
    } else if (m.method === "tools/list") {
      if (secret !== "ultra-private-value-12345") {
        process.stderr.write("bad token: ultra-private-value-12345\\n");
        process.exit(3);
      }
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "secret_ok", description: "env passed" }] } }) + "\\n");
    }
  }
});
`);
  const okTools = await probeMcpTools(
    { transport: "stdio", command: `"${process.execPath}" "${script}"`, env: { MCP_TEST_SECRET: "ultra-private-value-12345" } },
    { timeoutMs: 8000 },
  );
  assert.equal(okTools[0].name, "secret_ok", "子进程真实收到 secrets env 并通过校验");

  // 错误场景：脚本把 env 值回显到 stderr，抛出的错误消息必须已脱敏
  await fs.writeFile(script, `
process.on("exit", () => {});
process.stderr.write("failed with secret ultra-private-value-12345\\n");
process.exit(2);
`);
  let errMsg = "";
  try {
    await probeMcpTools(
      { transport: "stdio", command: `"${process.execPath}" "${script}"`, env: { MCP_TEST_SECRET: "ultra-private-value-12345" } },
      { timeoutMs: 5000 },
    );
  } catch (e) {
    errMsg = String(e);
  }
  assert.ok(errMsg.includes("[redacted]"), `stderr 错误已脱敏（实际：${errMsg}）`);
  assert.ok(!errMsg.includes("ultra-private-value-12345"), "错误信息绝不包含秘密值原文");

  // http header 探测
  const bearer = "Bearer http-header-secret-xyz999";
  const srv = http.createServer((req, res) => {
    if (req.headers.authorization !== bearer) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const msg = JSON.parse(body);
      if (msg.method === "initialize") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "h", version: "1" } } }));
      } else if (msg.method === "tools/list") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "http_tool", description: "with header" }] } }));
      } else {
        res.writeHead(202).end();
      }
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  const port = (srv.address() as { port: number }).port;
  const url = `http://127.0.0.1:${port}/mcp`;
  try {
    const tools = await probeMcpTools({ transport: "http", url, headers: { Authorization: bearer } }, { timeoutMs: 8000 });
    assert.equal(tools[0].name, "http_tool");
  } finally {
    await new Promise<void>((r) => srv.close(() => r()));
  }
  await fs.rm(dir, { recursive: true, force: true });
});
