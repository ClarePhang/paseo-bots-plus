/** F13 MCP 共享库测试：配置校验 + 工具快照 + 评审指纹（变更重审）。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addMcp, listMcp, mcpFingerprint, reviewMcp, setMcpEnabled } from "../server/library-mcp.ts";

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
