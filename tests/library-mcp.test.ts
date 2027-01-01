/** F13 MCP 共享库测试：配置校验 + 工具快照 + 评审指纹（变更重审）。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addMcp, assertHttpMcpUrl, listMcp, mcpFingerprint, mcpReviewCurrent, mcpUrlMatchesEgress, reviewMcp, setMcpEnabled, setMcpToolsSnapshot } from "../server/library-mcp.ts";

function tmp() {
  return fs.mkdtemp(path.join(os.tmpdir(), "bp-mcp-"));
}

const sha = (s: string) => s.repeat(64).slice(0, 64);

test("评审门：add 默认 pending → enable 抛错 → review → enable 成功 → disable", async () => {
  const dir = await tmp();
  const entry = await addMcp(dir, {
    id: "files",
    title: "文件服务",
    transport: "stdio",
    command: "npx -y @modelcontextprotocol/server-filesystem /tmp",
    envKeys: ["HOME"],
    egress: [],
    pin: "1.2.3",
    tools: [{ name: "read_file", descriptionSha: sha("a") }],
  });
  assert.equal(entry.enabled, false);
  assert.equal(entry.reviewedFingerprint, null);
  assert.equal(entry.command?.includes("server-filesystem"), true);
  assert.equal(entry.url, null);

  await assert.rejects(() => setMcpEnabled(dir, "files", true), /未评审/);
  const { reviewedFingerprint } = await reviewMcp(dir, "files");
  assert.equal(reviewedFingerprint, mcpFingerprint(entry));
  await setMcpEnabled(dir, "files", true);
  assert.equal((await listMcp(dir))[0]?.enabled, true);
  await setMcpEnabled(dir, "files", false);
  assert.equal((await listMcp(dir))[0]?.enabled, false);
});

test("变更重审：pin 或工具快照变化后 enable 拒绝，重审后恢复", async () => {
  const dir = await tmp();
  await addMcp(dir, {
    id: "srv",
    title: "srv",
    transport: "http",
    url: "https://mcp.example.com/mcp",
    pin: "v1",
    tools: [{ name: "search", descriptionSha: sha("b") }],
  });
  await reviewMcp(dir, "srv");
  await setMcpEnabled(dir, "srv", true);

  // 模拟导入方更新了 pin（版本漂移）——需重新评审
  const file = path.join(dir, "mcp", "srv.json");
  const entry = JSON.parse(await fs.readFile(file, "utf8")) as Record<string, unknown>;
  await fs.writeFile(file, JSON.stringify({ ...entry, pin: "v2" }), "utf8");
  await assert.rejects(() => setMcpEnabled(dir, "srv", true), /不一致（变更需重审）/);
  await reviewMcp(dir, "srv");
  await setMcpEnabled(dir, "srv", true);
});

test("URL 校验：无主机 https:// 与 egress 带 scheme 均拒绝", async () => {
  const dir = await tmp();
  await assert.rejects(() => addMcp(dir, { id: "bad1", title: "b", transport: "http", url: "https://", pin: "1" }), /缺少主机名|url 非法/);
  await assert.rejects(
    () => addMcp(dir, { id: "bad2", title: "b", transport: "http", url: "https://ok.example/x", egress: ["https://evil.example"], pin: "1" }),
    /egress 白名单项非法/,
  );
});

test("配置校验：stdio 需 command；http 仅 https 或 localhost；重复 id 拒绝", async () => {
  const dir = await tmp();
  await assert.rejects(() => addMcp(dir, { id: "a", title: "a", transport: "stdio", pin: "1" }), /需要 command/);
  await assert.rejects(() => addMcp(dir, { id: "b", title: "b", transport: "http", url: "http://evil.example/x", pin: "1" }), /仅允许 https/);
  await assert.rejects(() => addMcp(dir, { id: "c", title: "c", transport: "http", url: "http://127.0.0.1:8080/mcp", pin: "1" }).then(async () => {
    await addMcp(dir, { id: "c", title: "c", transport: "stdio", command: "x", pin: "1" });
  }), /已存在/);
  const local = await addMcp(dir, { id: "d", title: "d", transport: "http", url: "http://127.0.0.1:8080/mcp", pin: "1" });
  assert.equal(local.url, "http://127.0.0.1:8080/mcp");
});

test("envKeys/egress 去重排序；空列表可读", async () => {
  const dir = await tmp();
  const entry = await addMcp(dir, {
    id: "e",
    title: "e",
    transport: "stdio",
    command: "x",
    envKeys: ["B", "A", "A"],
    egress: ["z.example", "a.example"],
    pin: "1",
  });
  assert.deepEqual(entry.envKeys, ["A", "B"]);
  assert.deepEqual(entry.egress, ["a.example", "z.example"]);
  assert.deepEqual(await listMcp(dir), [entry]);
});

test("M1：http MCP URL 拒绝 userinfo（username/password）落库", async () => {
  const dir = await tmp();
  await assert.rejects(
    () => addMcp(dir, { id: "u1", title: "u", transport: "http", url: "https://user:{{PASSWORD_6wbctwbr}}@mcp.example.com/mcp", pin: "1" }),
    /用户凭据|userinfo/,
  );
  await assert.rejects(
    () => addMcp(dir, { id: "u2", title: "u", transport: "http", url: "https://user@mcp.example.com/mcp", pin: "1" }),
    /用户凭据|userinfo/,
  );
  assert.throws(() => assertHttpMcpUrl("https://u:p@mcp.example.com/"), /用户凭据/);
  assert.doesNotThrow(() => assertHttpMcpUrl("https://mcp.example.com/"));
  assert.deepEqual(await listMcp(dir), [], "拒绝的 userinfo 条目未落盘");
});

test("M4：mcpUrlMatchesEgress host 与 host:port 匹配语义", () => {
  assert.equal(mcpUrlMatchesEgress("https://mcp.example.com/a", []), true);
  assert.equal(mcpUrlMatchesEgress("https://mcp.example.com:8443/a", ["mcp.example.com"]), true);
  assert.equal(mcpUrlMatchesEgress("https://mcp.example.com/a", ["mcp.example.com:443"]), true, "默认 https 端口 443 归一");
  assert.equal(mcpUrlMatchesEgress("https://mcp.example.com:8443/a", ["mcp.example.com:443"]), false);
  assert.equal(mcpUrlMatchesEgress("https://other.example.com/a", ["mcp.example.com"]), false);
});

test("M10：并发 reviewMcp + setMcpEnabled + setMcpToolsSnapshot 零 reject、字段不丢且指纹一致", async () => {
  const dir = await tmp();
  await addMcp(dir, { id: "conc", title: "c", transport: "stdio", command: "node srv.js", pin: "1", tools: [{ name: "t1", descriptionSha: "a".repeat(64) }] });
  await reviewMcp(dir, "conc");

  // 20 组并发 enable+review（共 40 个并发 RMW）
  await Promise.all(
    Array.from({ length: 20 }, () => Promise.all([setMcpEnabled(dir, "conc", true), reviewMcp(dir, "conc")])),
  );
  let entry = (await listMcp(dir)).find((e) => e.id === "conc")!;
  assert.equal(entry.enabled, true);
  assert.equal(entry.reviewedFingerprint, mcpFingerprint(entry));
  assert.equal(mcpReviewCurrent(entry), true);
  assert.equal(entry.command, "node srv.js");

  // 并发 addMcp 同 id：create-if-absent 原子化——恰好 1 个成功，其余 reject「已存在」
  const results = await Promise.allSettled(
    Array.from({ length: 8 }, () => addMcp(dir, { id: "race-add", title: "r", transport: "stdio", command: "x", pin: "1" })),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  for (const r of results) {
    if (r.status === "rejected") assert.match(String(r.reason?.message ?? r.reason), /已存在/);
  }

  // 并发快照更新与 review 交错：不丢 enabled 字段，文件 JSON 完整可读
  await Promise.all([
    setMcpToolsSnapshot(dir, "conc", [{ name: "t2", descriptionSha: "b".repeat(64) }]),
    reviewMcp(dir, "conc"),
    setMcpToolsSnapshot(dir, "conc", [{ name: "t3", descriptionSha: "c".repeat(64) }]),
  ]);
  entry = (await listMcp(dir)).find((e) => e.id === "conc")!;
  assert.equal(entry.enabled, true);
  assert.equal(entry.tools.length, 1);
  assert.ok(["t2", "t3"].includes(entry.tools[0]!.name));
});
