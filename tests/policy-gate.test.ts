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
  assertModeIdSafe,
  assertProviderOptionsSafe,
  projectProviderOptions,
  resolvePermission,
  safeModeId,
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

test("safeModeId：provider-aware 替换（advisor 4.1——省略字段会落 OMP 默认 full）", () => {
  // omp：安全档保留；null/未知/危险 → 替换为 ask（绝不 undefined）
  assert.equal(safeModeId("omp", "ask", true), "ask");
  assert.equal(safeModeId("omp", "write", true), "write");
  assert.equal(safeModeId("omp", null, true), "ask", "null 不得落 OMP 默认 full");
  assert.equal(safeModeId("omp", "full", true), "ask", "危险档替换");
  assert.equal(safeModeId("omp", "mystery", true), "ask", "未知档替换");
  // claude / codebuddy-code：default 兜底
  assert.equal(safeModeId("claude", "bypassPermissions", true), "default");
  assert.equal(safeModeId("codebuddy-code", "acceptEdits", true), "default", "acceptEdits 自动批准写=危险档");
  // dsh-acp
  assert.equal(safeModeId("dsh-acp", "danger-full-access", true), "read-only");
  // F10 关闭：原样保留
  assert.equal(safeModeId("omp", "full", false), "full");
  assert.equal(safeModeId("omp", null, false), undefined);
  // 未知 provider：undefined（调用方 fail-closed 拒绝 provision）
  assert.equal(safeModeId("unknown-p", "ask", true), undefined);
});

test("assertModeIdSafe：显式危险档配置边界拒绝", () => {
  assert.doesNotThrow(() => assertModeIdSafe("omp", "ask", true));
  assert.doesNotThrow(() => assertModeIdSafe("omp", null, true), "null 由 provision 层替换兜底");
  assert.throws(() => assertModeIdSafe("omp", "full", true), /clamp 规则①/);
  assert.throws(() => assertModeIdSafe("unknown-p", "ask", true), /fail-closed/);
  assert.doesNotThrow(() => assertModeIdSafe("omp", "full", false));
});

test("assertProviderOptionsSafe：Codex 真实词表（advisor 4.3，返回 strippedKeys）", () => {
  assert.deepEqual(assertProviderOptionsSafe("codex", { approval_policy: "untrusted" }, true).strippedKeys, []);
  assert.deepEqual(assertProviderOptionsSafe("codex", { approval_policy: "on-request" }, true).strippedKeys, []);
  assert.deepEqual(assertProviderOptionsSafe("codex", { approval_policy: "never" }, true).strippedKeys, ["approval_policy"]);
  assert.deepEqual(assertProviderOptionsSafe("codex", { approval_policy: "always" }, true).strippedKeys, ["approval_policy"], "非 Codex 词表值拒绝");
  assert.deepEqual(assertProviderOptionsSafe("codex", {}, true).strippedKeys, []);
  // 非 Codex provider：approval_policy 键即拒绝（fail-closed）
  assert.deepEqual(assertProviderOptionsSafe("omp", { approval_policy: "always" }, true).strippedKeys, ["approval_policy"]);
  assert.deepEqual(assertProviderOptionsSafe("omp", { sessionDir: "/tmp" }, true).strippedKeys, []);
  assert.deepEqual(assertProviderOptionsSafe("codex", { approval_policy: "never" }, false).strippedKeys, [], "F10 关闭放行");
});

test("resolvePermission：tool 判定/server 缺失 fail-closed/非 tool 不分类（advisor L1）", () => {
  const bot = botSchema.parse({
    id: "b1", name: "B", provider: "omp", createdAt: "2026-11-11T00:00:00.000Z", updatedAt: "2026-11-11T00:00:00.000Z",
    alwaysAllow: ["fetch/get"],
  });
  // server 已知 + server 限定白名单命中 → 自动放行
  const hit = resolvePermission({ id: "req-1", kind: "tool", name: "get", metadata: { server: "fetch" } }, bot, true);
  assert.equal(hit.isToolCall, true);
  assert.equal(hit.tool, "get");
  assert.equal(hit.serverName, "fetch");
  assert.equal(hit.autoAllow, true);
  assert.equal(hit.respond, "allow");
  // server 未知 → server/tool 形态白名单不命中 → ask（fail-closed，不裸名兜底）
  const miss = resolvePermission({ id: "req-2", kind: "tool", name: "get", metadata: {} }, bot, true);
  assert.equal(miss.serverName, undefined);
  assert.equal(miss.autoAllow, false);
  assert.equal(miss.respond, "ask");
  // 前缀启发式 read 但白名单未命中 → ask（裸名永不自动放行，堵 get_and_delete）
  const bare = resolvePermission({ id: "req-3", kind: "tool", name: "get_and_delete", metadata: { server: "fs" } }, bot, true);
  assert.equal(bare.autoAllow, false);
  // 非 tool kind：不分类（cls n/a）、不自动放行
  const plan = resolvePermission({ id: "req-4", kind: "plan", name: "plan-thing" }, bot, true);
  assert.equal(plan.isToolCall, false);
  assert.equal(plan.cls, "n/a");
  assert.equal(plan.respond, "n/a");
  assert.equal(plan.autoAllow, false);
  // F10 关闭：白名单语义由 f10=false 的 decision 决定（全 ask）
  const f10off = resolvePermission({ id: "req-5", kind: "tool", name: "get", metadata: { server: "fetch" } }, bot, false);
  assert.equal(f10off.autoAllow, false);
});

test("resolvePermission：P2c v3 原生工具 question 反解（lv7 实验 823ca2ab 形态）", () => {
  const b = botSchema.parse({
    id: "b2", name: "B", provider: "omp", createdAt: "2026-11-17T00:00:00.000Z", updatedAt: "2026-11-17T00:00:00.000Z",
    alwaysAllow: ["write"],
  });
  // 真实形态（823ca2ab 挂起载荷）：name=OMP select + title 首行 Allow tool: write → 进通知面
  const native = resolvePermission(
    { id: "q1", kind: "question", name: "OMP select", title: "Allow tool: write\nPath: lv-write-test4.txt\nContent:\nP2C-V3-R2" },
    b, true,
  );
  assert.equal(native.toolResolved, true);
  assert.equal(native.tool, "write");
  assert.equal(native.serverName, undefined);
  assert.equal(native.cls, "write");
  assert.equal(native.respond, "ask");
  assert.equal(native.autoAllow, false, "native 永不自动应答（裸 alwaysAllow 也不放行）");
  // edit/bash 同面；read 类原生工具不收（cls=read 不过通知面，fail-closed 落宿主）
  const edit = resolvePermission({ id: "q2", kind: "question", name: "omp.select", title: "Allow tool: edit" }, b, true);
  assert.equal(edit.tool, "edit");
  assert.equal(edit.cls, "write");
  const deny = resolvePermission({ id: "q3", kind: "question", name: "OMP select", title: "Allow tool: read" }, b, true);
  assert.equal(deny.toolResolved, false, "read 类原生工具不在 allowlist → n/a 落宿主 UI");
  // name 门：非 OMP select question 不反解（防其他 question 误入通知面）
  const otherQ = resolvePermission({ id: "q4", kind: "question", name: "other", title: "Allow tool: write" }, b, true);
  assert.equal(otherQ.toolResolved, false);
  // title 首行精确等值：尾随文本/多词不命中（regex 锚定，禁前缀宽松匹配）
  const suffix = resolvePermission({ id: "q5", kind: "question", name: "OMP select", title: "Allow tool: write now" }, b, true);
  assert.equal(suffix.toolResolved, false);
  // MCP bridge question 既有路径不回归（ask_bot sensitive）
  const mcp = resolvePermission(
    { id: "q6", kind: "question", name: "OMP select", title: `Allow tool: mcp_bots-plus__ask_bot_c3cc02794f7d` },
    b, true,
  );
  assert.equal(mcp.toolResolved, true);
  assert.equal(mcp.tool, "ask_bot");
  assert.equal(mcp.serverName, "bots-plus");
  assert.equal(mcp.cls, "sensitive");
});

test("projectProviderOptions：provider-aware 白名单投影（D 批④）", () => {
  // omp 合法键保留
  const ompOk = projectProviderOptions("omp", { sessionDir: "/s", rpcTimeoutMs: 5 }, true);
  assert.deepEqual(ompOk.config, { sessionDir: "/s", rpcTimeoutMs: 5 });
  assert.deepEqual(ompOk.stripped, []);
  // omp approval_policy 剥离（词表外键）
  const ompBad = projectProviderOptions("omp", { sessionDir: "/s", approval_policy: "never" }, true);
  assert.equal(ompBad.config.approval_policy, undefined);
  assert.deepEqual(ompBad.stripped, ["approval_policy"]);
  // codex never F10 on 剥离 / F10 off 保留
  const codexOn = projectProviderOptions("codex", { approval_policy: "never" }, true);
  assert.deepEqual(codexOn.stripped, ["approval_policy"]);
  const codexOff = projectProviderOptions("codex", { approval_policy: "never" }, false);
  assert.deepEqual(codexOff.config, { approval_policy: "never" });
  // codex 危险沙箱剥离
  const sandbox = projectProviderOptions("codex", { sandbox_mode: "danger-full-access" }, true);
  assert.deepEqual(sandbox.stripped, ["sandbox_mode"]);
  // claude 词表未验证 → F10 on 全剥离
  const claude = projectProviderOptions("claude", { foo: 1, bar: 2 }, true);
  assert.deepEqual(claude.config, {});
  assert.deepEqual(claude.stripped.sort(), ["bar", "foo"]);
  // F10 off → 原样放行
  const off = projectProviderOptions("claude", { foo: 1 }, false);
  assert.deepEqual(off.config, { foo: 1 });
  assert.deepEqual(projectProviderOptions("omp", null, true).stripped, []);
});

test("H1：safeModeId / assertModeIdSafe 对 Codex never、granular 在 F10 下拒绝或兜底", () => {
  for (const m of ["never", "granular"]) {
    assert.equal(safeModeId("codex", m, true), "untrusted");
    assert.equal(safeModeId("codex", m, false), m);
    assert.throws(() => assertModeIdSafe("codex", m, true), /clamp 规则①/);
    assert.doesNotThrow(() => assertModeIdSafe("codex", m, false));
  }
  assert.doesNotThrow(() => assertModeIdSafe("codex", "untrusted", true));
  assert.doesNotThrow(() => assertModeIdSafe("codex", "on-request", true));
});

test("M4：paramPattern 匹配序列化参数（非工具名），显式 rule.respond 与 autoDenySensitive 生效", () => {
  const policy: PolicyFile = {
    rules: [
      { tool: "fs/read_file", paramPattern: "*secret*", cls: "sensitive", respond: "ask" },
      { tool: "fs/read_file", cls: "read", respond: "allow" },
      { tool: "net/post", cls: "write", respond: "allow" },
      { tool: "exec/bash", cls: "write", respond: "deny-annotate" },
    ],
  };
  // 工具名不含 secret，参数含 secret → paramPattern 命中敏感规则（不再误配工具名）
  assert.deepEqual(
    classifyWithSensitive("read_file", policy, "b1", "fs", JSON.stringify({ path: "/tmp/secret.txt" })),
    { cls: "sensitive", respond: "ask" },
  );
  assert.deepEqual(
    classifyWithSensitive("read_file", policy, "b1", "fs", JSON.stringify({ path: "/tmp/readme.md" })),
    { cls: "read", respond: "allow" },
  );
  // paramsText 未提供时保持 legacy 工具名匹配语义
  assert.deepEqual(classifyWithSensitive("exec/bash", policy).respond, "deny-annotate");

  // decision 携带 paramsText 透传，且 write 即便规则 respond=allow 也绝不 auto-allow
  const b = bot(["fs/read_file", "net/post", "exec/bash"]);
  assert.deepEqual(decision(b, "fs", "read_file", true, policy, '{"path":"/tmp/readme.md"}'), { cls: "read", respond: "allow" });
  assert.deepEqual(decision(b, "fs", "read_file", true, policy, '{"path":"/tmp/secret.txt"}'), { cls: "sensitive", respond: "ask" });
  assert.deepEqual(decision(b, "net", "post", true, policy, "{}"), { cls: "write", respond: "ask" });
  assert.deepEqual(decision(b, "exec", "bash", true, policy, "{}"), { cls: "write", respond: "deny-annotate" });
  // 策略 read 规则 respond=ask 覆盖白名单自动放行
  const forceAsk: PolicyFile = { rules: [{ tool: "fs/read_file", cls: "read", respond: "ask" }] };
  assert.deepEqual(decision(b, "fs", "read_file", true, forceAsk), { cls: "read", respond: "ask" });
  // autoDenySensitive 对 sensitive 返回 deny-annotate
  const denyPol: PolicyFile = { rules: [{ tool: "pay/charge", cls: "sensitive", respond: "ask" }], autoDenySensitive: true };
  assert.deepEqual(decision(b, "pay", "charge", true, denyPol), { cls: "sensitive", respond: "deny-annotate" });
});

test("M4：resolvePermission 使用 request.input 序列化参数与 policy；deny-annotate 时 autoAllow 恒 false 且不外泄 params", () => {
  const b = bot(["fs/read_file", "pay/charge", "write"], "bot_m4");
  const policy: PolicyFile = {
    rules: [
      { tool: "fs/read_file", paramPattern: "*/etc/passwd*", cls: "sensitive", respond: "deny-annotate" },
      { tool: "pay/charge", cls: "sensitive", respond: "ask" },
      { tool: "write", cls: "write", respond: "deny-annotate" },
    ],
    autoDenySensitive: true,
  };
  const denied = resolvePermission(
    { id: "p1", kind: "tool", name: "read_file", input: { path: "/etc/passwd" }, metadata: { server: "fs" } },
    b, true, policy,
  );
  assert.equal(denied.respond, "deny-annotate");
  assert.equal(denied.autoAllow, false);
  assert.ok(!JSON.stringify(denied).includes("/etc/passwd"), "resolution 不携带原始参数文本");

  // 正常参数白名单 read → autoAllow
  const okRead = resolvePermission(
    { id: "p2", kind: "tool", name: "read_file", input: { path: "/tmp/a.txt" }, metadata: { server: "fs" } },
    b, true, policy,
  );
  assert.equal(okRead.autoAllow, true);
  assert.equal(okRead.respond, "allow");

  // pay/charge 白名单但 cls=sensitive + autoDenySensitive → deny-annotate（永不 autoAllow sensitive）
  const pay = resolvePermission(
    { id: "p3", kind: "tool", name: "charge", input: { amount: 1 }, metadata: { server: "pay" } },
    b, true, policy,
  );
  assert.equal(pay.respond, "deny-annotate");
  assert.equal(pay.autoAllow, false);

  // 原生 OMP question：默认 ask/autoAllow=false，策略 deny-annotate 命中时返回 deny-annotate 仍 autoAllow=false
  const nativeAsk = resolvePermission(
    { id: "q-n1", kind: "question", name: "OMP select", title: "Allow tool: write", input: { file: "a.txt" } },
    b, true, { rules: [] },
  );
  assert.equal(nativeAsk.respond, "ask");
  assert.equal(nativeAsk.autoAllow, false);
  const nativeDeny = resolvePermission(
    { id: "q-n2", kind: "question", name: "OMP select", title: "Allow tool: write", input: { file: "a.txt" } },
    b, true, policy,
  );
  assert.equal(nativeDeny.respond, "deny-annotate");
  assert.equal(nativeDeny.autoAllow, false);
});
