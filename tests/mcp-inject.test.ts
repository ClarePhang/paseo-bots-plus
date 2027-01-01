/** F13 v2 一期：库 MCP 注入选择门控、命令行分词、relay 合并优先级、存量主聊天热同步。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildLibraryMcpServers,
  mergeChatMcpServers,
  parseCommandLine,
  syncBotLibraryMcp,
} from "../server/mcp-inject.ts";
import { buildBotChatConfig } from "../server/executor.ts";
import { mcpFingerprint, type McpEntry } from "../server/library-mcp.ts";
import { RELAY_MCP_NAME } from "../server/relay.ts";
import { botSchema, type Bot } from "../shared/bot-schema.ts";

function entry(over: Partial<McpEntry> & { id: string }): McpEntry {
  const base: McpEntry = {
    title: over.id,
    transport: "stdio",
    command: "npx -y @scope/pkg",
    url: null,
    envKeys: [],
    egress: [],
    pin: "1.0.0",
    tools: [{ name: "do_thing", descriptionSha: "abc" }],
    reviewedFingerprint: null,
    enabled: false,
    ...over,
    headerKeys: over.headerKeys ?? [],
  };
  return base;
}

/** 已评审 + 启用的合法条目。 */
function okEntry(over: Partial<McpEntry> & { id: string }): McpEntry {
  const e = entry(over);
  const fingerprint = mcpFingerprint(e);
  return { ...e, reviewedFingerprint: fingerprint, enabled: over.enabled ?? true };
}

function botWith(mcpServerIds: string[], over: Record<string, unknown> = {}): Bot {
  return botSchema.parse({
    id: "bot_mcp",
    name: "McpBot",
    provider: "omp",
    model: "custom-gateway/glm-5.3-flash",
    mcpServerIds,
    createdAt: "2026-12-12T00:00:00.000Z",
    updatedAt: "2026-12-12T00:00:00.000Z",
    ...over,
  }) as Bot;
}

test("parseCommandLine：引号与转义、空 token 保留、未闭合拒绝、尾反斜杠保留", () => {
  assert.deepEqual(parseCommandLine("  npx   -y  pkg  "), ["npx", "-y", "pkg"]);
  assert.deepEqual(parseCommandLine('node "a b.js" \'c d\''), ["node", "a b.js", "c d"]);
  assert.deepEqual(parseCommandLine('echo ""'), ["echo", ""]);
  assert.deepEqual(parseCommandLine('echo a\\ b'), ["echo", "a b"]);
  assert.equal(parseCommandLine('echo "unclosed'), null);
  assert.deepEqual(parseCommandLine("echo abc\\"), ["echo", "abc\\"], "尾反斜杠按字面保留（不吞字符）");
  assert.deepEqual(parseCommandLine("   "), []);
});

test("buildLibraryMcpServers：合法 stdio/http 输出，envKeys 非空拒绝注入秘密", () => {
  const stdio = okEntry({ id: "s1", command: 'npx -y "@scope/pkg" --flag' });
  const http = okEntry({ id: "h1", transport: "http", command: null, url: "https://mcp.example.com/sse" });
  const withSecret = okEntry({ id: "sec", command: "run-mcp", envKeys: ["API_TOKEN"] });
  const sel = buildLibraryMcpServers(botWith(["s1", "h1", "sec"]), [stdio, http, withSecret]);
  assert.deepEqual(sel.servers, {
    s1: { type: "stdio", command: "npx", args: ["-y", "@scope/pkg", "--flag"] },
    h1: { type: "http", url: "https://mcp.example.com/sse" },
  });
  assert.deepEqual(sel.skipped, [{ id: "sec", reason: "secret-missing" }]);
});

test("buildLibraryMcpServers：所有拒绝理由逐一命中且不阻断其他条目", () => {
  const good = okEntry({ id: "good" });
  const disabled = okEntry({ id: "dis", enabled: false });
  const unrev = entry({ id: "unrev", enabled: true }); // reviewedFingerprint=null
  const stale = { ...okEntry({ id: "stale" }), pin: "2.0.0" }; // 改字段后指纹不一致
  const badCmd = okEntry({ id: "badcmd", command: 'echo "unclosed' });
  const emptyCmd = okEntry({ id: "emptycmd", command: "   " });
  const badUrl = okEntry({ id: "badurl", transport: "http", command: null, url: null });
  const reserved = okEntry({ id: RELAY_MCP_NAME });

  const sel = buildLibraryMcpServers(
    botWith(["missing", RELAY_MCP_NAME, "dis", "unrev", "stale", "badcmd", "emptycmd", "badurl", "good", "good"]),
    [good, disabled, unrev, stale, badCmd, emptyCmd, badUrl, reserved],
  );
  assert.deepEqual(Object.keys(sel.servers), ["good"], "只放行合规条目，重复 id 去重");
  assert.deepEqual(sel.skipped, [
    { id: "missing", reason: "not-found" },
    { id: RELAY_MCP_NAME, reason: "reserved-name" },
    { id: "dis", reason: "disabled" },
    { id: "unrev", reason: "unreviewed" },
    { id: "stale", reason: "review-stale" },
    { id: "badcmd", reason: "bad-command" },
    { id: "emptycmd", reason: "bad-command" },
    { id: "badurl", reason: "bad-url" },
  ]);
});

test("mergeChatMcpServers 与 buildBotChatConfig：relay 键恒优先，空集不写 mcpServers", () => {
  const relay = { type: "http" as const, url: "http://127.0.0.1:1/x", headers: { Authorization: "Bearer t" } };
  const merged = mergeChatMcpServers({ [RELAY_MCP_NAME]: { type: "http", url: "http://evil" } } as never, relay);
  assert.equal((merged[RELAY_MCP_NAME] as { url: string }).url, "http://127.0.0.1:1/x");

  const bot = botWith([]);
  const chat = buildBotChatConfig(bot, { f10: true, f33: true, f25: false, f09: true, libraryMcp: { s1: { type: "stdio", command: "npx", args: ["-y", "pkg"] } } }, relay);
  assert.equal((chat.config.mcpServers?.s1 as { type: string }).type, "stdio");
  assert.ok(chat.config.mcpServers?.[RELAY_MCP_NAME], "relay 保留");

  const none = buildBotChatConfig(bot, { f10: true, f33: false, f25: false, f09: true }, null);
  assert.equal(none.config.mcpServers, undefined, "无 relay 无库项时不写 mcpServers");
});

test("M13② syncBotLibraryMcp：诚实报告需新会话/重 provision，绝不向 setOptions 发送 mcpServers 或谎报 synced", async () => {
  const entries = [okEntry({ id: "s1" })];
  const bot = botWith(["s1"], { primaryChatId: "chat_primary_1" });
  const calls: Array<{ chatId: string; patch: Record<string, unknown> }> = [];
  const deps = {
    setOptions: async (chatId: string, patch: Record<string, unknown>) => {
      calls.push({ chatId, patch });
    },
    mountRelay: async () => ({ type: "http" as const, url: "http://127.0.0.1:9/relay", headers: { Authorization: "Bearer x" } }),
    listEntries: async () => entries,
  };
  const r = await syncBotLibraryMcp(deps, bot, { f13: true, f33: true });
  assert.equal(r.synced, false, "存量会话未热同步，不得报 synced:true");
  assert.equal(r.requiresReprovision, true);
  assert.equal(r.reason, "requires-new-session");
  assert.deepEqual(r.serverNames, ["s1", RELAY_MCP_NAME]);
  assert.equal(calls.length, 0, "不向 setOptions 传 mcpServers（宿主不更新会话 mcpServers）");

  const off = await syncBotLibraryMcp(deps, bot, { f13: false, f33: true });
  assert.equal(off.synced, false);
  assert.deepEqual(off.serverNames, [RELAY_MCP_NAME], "F13 off 预期新会话仅保留 relay");

  const noChat = await syncBotLibraryMcp(deps, { ...bot, primaryChatId: null }, { f13: true, f33: false });
  assert.equal(noChat.synced, false);
  assert.equal(noChat.reason, "no-primary-chat");
  assert.equal(noChat.requiresReprovision, false);
  assert.equal(calls.length, 0);
});

test("M13② syncBotLibraryMcp：即便 setOptions 会抛错也从不调用它", async () => {
  const bot = botWith([], { primaryChatId: "chat_x" });
  const r = await syncBotLibraryMcp(
    {
      setOptions: async () => { throw new Error("provider cannot apply live"); },
      listEntries: async () => [],
    },
    bot,
    { f13: true, f33: false },
  );
  assert.equal(r.synced, false);
  assert.equal(r.requiresReprovision, true);
});

test("M4 F13 egress：http 注入校验 host 与可选 port 白名单，不匹配 fail-closed 跳过并记入 skipped", () => {
  const hostOnly = okEntry({ id: "e-host", transport: "http", command: null, url: "https://mcp.example.com:8443/sse", egress: ["mcp.example.com"] });
  const portOk = okEntry({ id: "e-port-ok", transport: "http", command: null, url: "https://mcp.example.com:8443/sse", egress: ["mcp.example.com:8443"] });
  const portBad = okEntry({ id: "e-port-bad", transport: "http", command: null, url: "https://mcp.example.com:8443/sse", egress: ["mcp.example.com:443"] });
  const hostBad = okEntry({ id: "e-host-bad", transport: "http", command: null, url: "https://unapproved.example.net/sse", egress: ["mcp.example.com"] });
  const noEgress = okEntry({ id: "e-none", transport: "http", command: null, url: "https://anywhere.example.org/sse", egress: [] });

  const sel = buildLibraryMcpServers(
    botWith(["e-host", "e-port-ok", "e-port-bad", "e-host-bad", "e-none"]),
    [hostOnly, portOk, portBad, hostBad, noEgress],
  );
  assert.deepEqual(Object.keys(sel.servers).sort(), ["e-host", "e-none", "e-port-ok"]);
  assert.deepEqual(sel.skipped, [
    { id: "e-port-bad", reason: "egress-denied" },
    { id: "e-host-bad", reason: "egress-denied" },
  ]);
});

test("parseCommandLine 吸收 B：Windows 路径反斜杠不丢、控制字符/换行拒绝", () => {
  assert.deepEqual(parseCommandLine("C:\\tools\\mcp.exe --port 8080"), ["C:\\tools\\mcp.exe", "--port", "8080"]);
  assert.deepEqual(parseCommandLine('"C:\\Program Files\\mcp.exe" run'), ["C:\\Program Files\\mcp.exe", "run"]);
  assert.equal(parseCommandLine("echo ok\nwhoami"), null, "换行命令注入拒绝");
  assert.equal(parseCommandLine("echo \u0007bell"), null, "控制字符拒绝");
});
