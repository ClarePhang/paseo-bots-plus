import assert from "node:assert/strict";
import fsSync from "node:fs";
import os from "node:os";
import { test } from "node:test";
import path from "node:path";
import { botSchema } from "../shared/bot-schema.ts";
import {
  classifyTool,
  classifyWithSensitive,
  decision,
  loadPolicyFile,
  whitelisted,
  type PolicyFile,
} from "../server/policy-gate.ts";

const bot = (alwaysAllow: string[] = [], id = "bot_t") =>
  botSchema.parse({
    id,
    name: "t",
    provider: "custom-gateway",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    alwaysAllow,
});

const EMPTY: PolicyFile = { rules: [] };

test("classifyTool 读写启发式保留：get/list/search 前缀=read，其余=write", () => {
  assert.equal(classifyTool("getList"), "read");
  assert.equal(classifyTool("searchFiles"), "read");
  assert.equal(classifyTool("fetchUrl"), "read");
  assert.equal(classifyTool("sendMsg"), "write");
  assert.equal(classifyTool("exec"), "write");
});

test("whitelisted：server/tool 精确与裸 tool 双匹配", () => {
  const b = bot(["fetch/get", "exec"]);
  assert.equal(whitelisted(b, "fetch", "get"), true);
  assert.equal(whitelisted(b, undefined, "exec"), true);
  assert.equal(whitelisted(b, "fetch", "post"), false);
  assert.equal(whitelisted(b, "other", "get"), false);
  assert.equal(whitelisted(b, "fetch", undefined), false);
});

test("无匹配退化：read=allow、write=ask（启发式接管）", () => {
  assert.deepEqual(classifyWithSensitive("getList", EMPTY), { cls: "read", respond: "allow" });
  assert.deepEqual(classifyWithSensitive("sendMsg", EMPTY), { cls: "write", respond: "ask" });
});

test("三级命中：read/write 按规则 respond，sensitive 强制 ask 并标注", () => {
  const policy: PolicyFile = {
    rules: [
      { tool: "fetch/get", cls: "read", respond: "allow" },
      { tool: "fs/write", cls: "write", respond: "ask" },
      // 规则即便声明 allow，sensitive 命中仍强制询问（02 §3.4 v1.1）
      { tool: "pay/charge", cls: "sensitive", respond: "allow" },
    ],
  };
  assert.deepEqual(classifyWithSensitive("fetch/get", policy), { cls: "read", respond: "allow" });
  assert.deepEqual(classifyWithSensitive("fs/write", policy), { cls: "write", respond: "ask" });
  assert.deepEqual(classifyWithSensitive("pay/charge", policy), { cls: "sensitive", respond: "ask" });
});

test("首条匹配规则生效", () => {
  const policy: PolicyFile = {
    rules: [
      { tool: "exec/run", cls: "read", respond: "allow" },
      { tool: "exec/run", cls: "sensitive", respond: "ask" },
    ],
  };
  assert.deepEqual(classifyWithSensitive("exec/run", policy), { cls: "read", respond: "allow" });
});

test("paramPattern 简易通配 *：跨段匹配，字面其余字符", () => {
  const policy: PolicyFile = {
    rules: [
      { tool: "fetch", paramPattern: "fetch/*", cls: "write", respond: "ask" },
      { tool: "im", paramPattern: "im/send-*", cls: "sensitive", respond: "ask" },
    ],
  };
  assert.deepEqual(classifyWithSensitive("fetch/anything", policy), { cls: "write", respond: "ask" });
  assert.deepEqual(classifyWithSensitive("fetch/a/b", policy), { cls: "write", respond: "ask" });
  assert.deepEqual(classifyWithSensitive("im/send-msg", policy), { cls: "sensitive", respond: "ask" });
  assert.equal(classifyWithSensitive("getList", policy).respond, "allow"); // 未命中 → 启发式 read=allow
});

test("botId 隔离：限定 bot 的规则只对该 bot 生效", () => {
  const policy: PolicyFile = {
    rules: [{ tool: "exec/run", botId: "bot_a", cls: "sensitive", respond: "ask" }],
  };
  assert.deepEqual(classifyWithSensitive("exec/run", policy, "bot_a"), { cls: "sensitive", respond: "ask" });
  // bot_b 不命中 → 启发式退化 write/ask
  assert.deepEqual(classifyWithSensitive("exec/run", policy, "bot_b"), { cls: "write", respond: "ask" });
  // botId 未知不命中限定规则（fail-closed）
  assert.deepEqual(classifyWithSensitive("exec/run", policy), { cls: "write", respond: "ask" });
});

test("autoDenySensitive=true（默认关）：sensitive 命中改 deny-annotate", () => {
  const policy: PolicyFile = {
    rules: [{ tool: "pay/charge", cls: "sensitive", respond: "ask" }],
    autoDenySensitive: true,
  };
  assert.deepEqual(classifyWithSensitive("pay/charge", policy), { cls: "sensitive", respond: "deny-annotate" });
});

test("compat decision 行为等价（v1.3 语义）", () => {
  const b = bot(["fetch/get", "exec"]);
  assert.deepEqual(decision(b, "fetch", "get", true), { cls: "read", respond: "allow" });
  assert.deepEqual(decision(b, undefined, "exec", true), { cls: "write", respond: "ask" }); // write 不自动放行
  assert.deepEqual(decision(b, "fetch", "post", true), { cls: "write", respond: "ask" });
  assert.deepEqual(decision(bot(), "fetch", "get", true), { cls: "read", respond: "ask" }); // 未白名单
  assert.deepEqual(decision(b, "other", "get", true), { cls: "read", respond: "ask" }); // server 不匹配
});

test("f10=false 不自动 allow：白名单 read 也走 ask", () => {
  const b = bot(["fetch/get"]);
  assert.deepEqual(decision(b, "fetch", "get", false), { cls: "read", respond: "ask" });
  assert.deepEqual(decision(b, "fetch", "post", false), { cls: "write", respond: "ask" });
});

test("loadPolicyFile：合法文件解析通过", async () => {
  const dir = fsSync.mkdtempSync(path.join(os.tmpdir(), "policy-gate-test-"));
  const file = `${dir}/policy.json`;
  fsSync.writeFileSync(
    file,
    JSON.stringify({ rules: [{ tool: "im", paramPattern: "im/send-*", botId: "bot_a", cls: "write", respond: "ask" }], autoDenySensitive: false }),
  );
  const policy = await loadPolicyFile(file);
  assert.equal(policy.rules.length, 1);
  assert.equal(policy.rules[0]?.paramPattern, "im/send-*");
  assert.equal(policy.rules[0]?.botId, "bot_a");
  assert.equal(policy.autoDenySensitive, false);
});

test("loadPolicyFile：缺文件/坏规则/多余字段一律 fail-closed 抛错", async () => {
  const dir = fsSync.mkdtempSync(path.join(os.tmpdir(), "policy-gate-test-"));
  await assert.rejects(loadPolicyFile(`${dir}/missing.json`), /策略文件不存在/);
  const bad = `${dir}/bad.json`;
  fsSync.writeFileSync(bad, JSON.stringify({ rules: [{ tool: "x", cls: "bogus", respond: "ask" }] }));
  await assert.rejects(loadPolicyFile(bad), /策略文件校验失败/);
  const extra = `${dir}/extra.json`;
  fsSync.writeFileSync(extra, JSON.stringify({ rules: [], unknownKey: true }));
  await assert.rejects(loadPolicyFile(extra), /策略文件校验失败/);
});
