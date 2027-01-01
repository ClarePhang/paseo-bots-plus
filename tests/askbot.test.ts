/** F25 ask_bot 单测：delegated 归属 Map / 分类表 / clamp ② / OMP question 反解 / ask_bot+check_chat+续聊语义 / no-op。 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { PaseoApi } from "@getpaseo/client";
import {
  ASKED_BY_LABEL,
  ASK_WAIT_MS,
  DelegatedChats,
  REPLY_MAX,
  askPrompt,
  botTools,
  createDelegationPort,
  permissionAllowResponse,
  resolveDelegatedOwner,
  type DelegationBotRow,
  type DelegationPort,
  type LabeledAgent,
} from "../server/askbot.ts";
import { BOT_LABEL } from "../server/executor.ts";
import { answerMcp, type RelayTool } from "../server/relay.ts";
import { BOT_TOOL_CLASSES, derivePreapproved, decision, ompBridgeName, resolveOmpQuestionTool, resolvePermission } from "../server/policy-gate.ts";
import { Scheduler } from "../server/scheduler.ts";
import { botSchema, type Bot } from "../shared/bot-schema.ts";

// ── fixtures ──

let seq = 0;
function botInput(over: Record<string, unknown> = {}): Bot {
  seq += 1;
  return botSchema.parse({
    id: `bot_${seq}`,
    name: `Bot${seq}`,
    provider: "omp",
    model: "custom-gateway/glm-5.3-flash",
    createdAt: "2026-11-12T00:00:00.000Z",
    updatedAt: "2026-11-12T00:00:00.000Z",
    ...over,
  }) as Bot;
}

function row(bot: Bot, flags: Record<string, boolean> = { F33: true, F25: true, F10: true }): DelegationBotRow {
  return { bot, flags: Object.entries(flags).map(([id, effective]) => ({ id, effective })) };
}

interface FakeAgent {
  id: string;
  title: string | null;
  status: string;
  pendingPermissions: unknown[];
  lastError: string | null;
  labels: Record<string, string>;
  reply?: string;
}

/** 最小 fake PaseoApi：agents.ref（refresh/send/waitForFinish/timeline）+ workspaces.ref().agents.create。 */
function fakeApi(agents: Map<string, FakeAgent>, created: Array<Record<string, unknown>> = [], calls: string[] = []): PaseoApi {
  const ref = (id: string) => ({
    refresh: async () => {
      calls.push(`refresh:${id}`);
      const agent = agents.get(id);
      return agent ? { agent, project: null } : null;
    },
    send: async (text: string) => {
      calls.push(`send:${id}:${text}`);
    },
    waitForFinish: async () => {
      calls.push(`wait:${id}`);
      return { sessionId: "s", finalText: "", timeline: [] } as never;
    },
    timeline: {
      refetch: async () => ({
        entries: [{ item: { type: "user_message", text: "hi" } }, { item: { type: "assistant_message", text: agents.get(id)?.reply ?? "done" } }],
      }),
    },
  });
  return {
    agents: { ref },
    workspaces: {
      ref: (workspaceId: string) => ({
        agents: {
          create: async (input: { agentId?: string; config: unknown; labels?: Record<string, string>; title?: string }) => {
            calls.push(`create:${String(input.labels?.[ASKED_BY_LABEL] ?? "")}`);
            const agent: FakeAgent & { reply?: string } = {
              id: input.agentId ?? `chat_${++seq}`,
              title: input.title ?? null,
              status: "idle",
              pendingPermissions: [],
              lastError: null,
              labels: input.labels ?? {},
            };
            agents.set(agent.id, agent);
            created.push(input as Record<string, unknown>);
            return agent;
          },
        },
      }),
    },
  } as never as PaseoApi;
}

interface PortHarness {
  port: DelegationPort;
  agents: Map<string, FakeAgent>;
  created: Array<Record<string, unknown>>;
  calls: string[];
  audits: Array<{ action: string; payload: Record<string, unknown> }>;
  usage: string[];
  rows: DelegationBotRow[];
}

/** 组装被测端口：rows 即 registry 视图，mountTools 返回固定 http 配置。 */
function harness(rows: DelegationBotRow[], extraDeps: Record<string, unknown> = {}): PortHarness {
  const agents = new Map<string, FakeAgent>();
  const created: Array<Record<string, unknown>> = [];
  const calls: string[] = [];
  const audits: Array<{ action: string; payload: Record<string, unknown> }> = [];
  const usage: string[] = [];
  const delegated = new DelegatedChats();
  const byId = new Map(rows.map((r) => [r.bot.id, r]));
  const port = createDelegationPort({
    api: async () => fakeApi(agents, created, calls),
    getRow: async (botId) => byId.get(botId) ?? null,
    listRows: async () => rows,
    audit: async (action, payload) => {
      calls.push(`audit:${action}`);
      audits.push({ action, payload });
    },
    usage: async (entry) => {
      usage.push(String(entry.value));
    },
    delegated,
    mountTools: async () => ({ type: "http", url: "http://127.0.0.1:1/bots/b/b", headers: { Authorization: "Bearer t" } }),
    ...extraDeps,
  });
  return { port, agents, created, calls, audits, usage, rows };
}

// ── delegated 归属 Map（P0-1）──

test("delegated Map：rebuild 按 asked-by+bot 双 label 登记；仅 asked-by 不定归属", () => {
  const delegated = new DelegatedChats();
  const rebuilt = delegated.rebuild([
    { id: "a1", labels: { [ASKED_BY_LABEL]: "bot_1", [BOT_LABEL]: "bot_2" } },
    { id: "a2", labels: { [ASKED_BY_LABEL]: "bot_1" } },
    { id: "a3", labels: { [BOT_LABEL]: "bot_2" } },
  ]);
  assert.equal(rebuilt, 1);
  assert.equal(delegated.lookup("a1"), "bot_2");
  assert.equal(delegated.lookup("a2"), undefined);
  assert.equal(delegated.lookup("a3"), undefined);
});

test("delegated Map：resolve 未命中 refresh 回填并登记；负结果缓存（第二次不发 RPC）", async () => {
  const delegated = new DelegatedChats();
  let refreshCalls = 0;
  const refresh = async (id: string): Promise<LabeledAgent | null> => {
    refreshCalls += 1;
    return id === "dl_1" ? { id, labels: { [ASKED_BY_LABEL]: "bot_1", [BOT_LABEL]: "bot_2" } } : { id, labels: {} };
  };
  assert.equal(await delegated.resolve("dl_1", refresh), "bot_2");
  assert.equal(await delegated.resolve("dl_1", refresh), "bot_2");
  assert.equal(refreshCalls, 1, "命中后不再 refresh");
  assert.equal(await delegated.resolve("unknown", refresh), undefined);
  assert.equal(await delegated.resolve("unknown", refresh), undefined);
  assert.equal(refreshCalls, 2, "负结果缓存：未知 agent 只 refresh 一次");
});

test("resolveDelegatedOwner：Map 命中/refresh 回填/未注册返回 null（hook 归属查找扩展）", async () => {
  const delegated = new DelegatedChats();
  const target = botInput({});
  const rows = [row(target)];
  const owner = await resolveDelegatedOwner("dl_x", delegated, async () => ({ id: "dl_x", labels: { [ASKED_BY_LABEL]: "bot_ask", [BOT_LABEL]: target.id } }), async (id) => rows.find((r) => r.bot.id === id) ?? null);
  assert.equal(owner?.id, target.id, "refresh 回填 → 归属 target");
  assert.equal(await resolveDelegatedOwner("dl_x", delegated, async () => null, async () => null), null, "回填失败（负缓存）→ null 落宿主 UI");
});

// ── 显式分类表 + clamp ② ──

test("分类表：bots-plus/check_chat=read（启发式会判 write）、ask_bot=sensitive；其他 server 走前缀启发式", () => {
  const bot = botInput({});
  assert.equal(BOT_TOOL_CLASSES["bots-plus/check_chat"], "read");
  assert.deepEqual(decision(bot, "bots-plus", "check_chat", true), { cls: "read", respond: "ask" });
  assert.deepEqual(decision(bot, "bots-plus", "ask_bot", true), { cls: "sensitive", respond: "ask" });
  // 前缀启发式对照：非 bots-plus server 的 check_* 仍是 write
  assert.deepEqual(decision(bot, "other", "check_thing", false).cls, "write");
  // 策略文件显式规则仍先匹配
  assert.deepEqual(decision(bot, "bots-plus", "ask_bot", false).respond, "ask");
});

test("clamp ② derivePreapproved：F09 派生 ∪ f25-quiet；F33 off 全空；contactBots 门 ask_bot；畸形条目拒收", () => {
  const always = ["bots-plus/ask_bot", "other/tool", "malformed", "a/b/c"];
  assert.deepEqual(derivePreapproved({ alwaysAllow: always, contactBots: "allow", f33: false, f25: true, f09: true }, ["bots-plus"]), { grants: [], f25Quiet: false });
  const full = derivePreapproved({ alwaysAllow: always, contactBots: "allow", f33: true, f25: true, f09: true }, ["bots-plus"]);
  assert.deepEqual(full.grants.map((g) => `${g.server}/${g.tool}`).sort(), ["bots-plus/ask_bot", "bots-plus/check_chat", "bots-plus/list_bots"], '"a/b/c" 等畸形条目被严格 regex 丢弃');
  assert.equal(full.f25Quiet, true);
  // F25 off → check_chat/ask_bot 都不进（三态门）；F09 派生的 ask_bot 不受 contactBots 门限（显式意图）
  const f25off = derivePreapproved({ alwaysAllow: [], contactBots: "allow", f33: true, f25: false, f09: true }, ["bots-plus"]);
  assert.deepEqual(f25off.grants.map((g) => g.tool), ["list_bots"]);
  assert.equal(f25off.f25Quiet, false);
  const off = derivePreapproved({ alwaysAllow: [], contactBots: "off", f33: true, f25: true, f09: true }, ["bots-plus"]);
  assert.deepEqual(off.grants.map((g) => g.tool).sort(), ["check_chat", "list_bots"]);
  assert.equal(off.f25Quiet, false);
  // 非 注入 server 的 grant 被滤掉；注入集为空 → 无 grants 无 f25-quiet（P2.8）
  const filtered = derivePreapproved({ alwaysAllow: ["other/tool"], contactBots: "ask", f33: true, f25: true, f09: true }, ["bots-plus"]);
  assert.ok(filtered.grants.every((g) => g.server === "bots-plus"));
  assert.deepEqual(derivePreapproved({ alwaysAllow: ["bots-plus/ask_bot"], contactBots: "allow", f33: true, f25: true, f09: true }, []), { grants: [], f25Quiet: false });
});

// ── OMP question 反解 + answers 应答 ──

test("ompBridgeName/resolveOmpQuestionTool：name 门+title 首行精确等值命中；嵌桥名/多行正文不误判（P1-2）", () => {
  const name = ompBridgeName("bots-plus", "ask_bot");
  // daemon clean 保留 [A-Za-z0-9_-]（含连字符）："bots-plus" 原样进名
  assert.match(name, /^mcp_bots-plus__ask_bot_[0-9a-f]{12}$/);
  assert.deepEqual(resolveOmpQuestionTool({ name: "OMP select", title: `Allow tool: ${name}` }), { server: "bots-plus", tool: "ask_bot" });
  // 多行 title：首行等值仍命中（daemon 首行形态）
  assert.deepEqual(resolveOmpQuestionTool({ name: "omp.select", title: `Allow tool: ${name}\nCommand: whatever` }), { server: "bots-plus", tool: "ask_bot" });
  // 反例（P1-2）：桥名出现在正文/非首行形态 → 不命中
  assert.equal(resolveOmpQuestionTool({ name: "OMP select", title: `approve this\nAllow tool: ${name}` }), null, "非首行形态不命中");
  assert.equal(resolveOmpQuestionTool({ name: "OMP select", title: `正在调用 ${name} 工具处理请求` }), null, "文本内嵌桥名不命中");
  // name 门：非 OMP select 的 question 一律不反解
  assert.equal(resolveOmpQuestionTool({ name: "Other provider", title: `Allow tool: ${name}` }), null);
  assert.equal(resolveOmpQuestionTool({ name: "OMP select", title: "Allow tool: bash" }), null);
  assert.equal(resolveOmpQuestionTool({ name: "OMP select", title: "" }), null);
});

test("resolvePermission：OMP question 反解 → ask_bot sensitive 必审；read 工具白名单命中 → autoAllow", () => {
  const bot = botInput({ alwaysAllow: ["bots-plus/check_chat"] });
  const title = `Allow tool: ${ompBridgeName("bots-plus", "ask_bot")}`;
  const ask = resolvePermission({ id: "r1", kind: "question", name: "OMP select", title, metadata: { answerHeader: "Response" } }, bot, true);
  assert.equal(ask.toolResolved, true);
  assert.equal(ask.cls, "sensitive");
  assert.equal(ask.respond, "ask");
  assert.equal(ask.autoAllow, false, "ask_bot 不做 hook 自动应答（f25-quiet 走 toolPolicy）");
  const check = resolvePermission({ id: "r2", kind: "question", name: "OMP select", title: `Allow tool: ${ompBridgeName("bots-plus", "check_chat")}`, metadata: {} }, bot, true);
  assert.equal(check.autoAllow, true, "F09 白名单命中 + read → 自动应答");
  assert.equal(check.questionKind, "question");
  // 无 name 门字段的 question（外来 provider）→ 不反解、fail-closed 落宿主
  const foreign = resolvePermission({ id: "r4", kind: "question", title: `Allow tool: ${ompBridgeName("bots-plus", "check_chat")}`, metadata: {} }, bot, true);
  assert.equal(foreign.toolResolved, false);
  // f10 关 → 一律 ask（既有 clamp 语义）
  const f10off = resolvePermission({ id: "r3", kind: "question", name: "OMP select", title: `Allow tool: ${ompBridgeName("bots-plus", "check_chat")}`, metadata: {} }, bot, false);
  assert.equal(f10off.autoAllow, false);
});

test("permissionAllowResponse：question 补 answers[header]=Approve（裸 allow 会 cancelled）；无 Approve 选项→null 落人工（P2.6）", () => {
  const q = permissionAllowResponse({ kind: "question", input: { questions: [{ header: "Response", options: ["Approve", "Deny"] }] }, metadata: { answerHeader: "Response" } });
  assert.deepEqual(q, { behavior: "allow", updatedInput: { answers: { Response: "Approve" } } });
  const custom = permissionAllowResponse({ kind: "question", input: { questions: [{ header: "Confirm", options: [{ label: "Approve" }] }] }, metadata: {} });
  assert.deepEqual(custom?.updatedInput?.answers, { Confirm: "Approve" }, "header 从 metadata/请求面取，options 对象形态兼容");
  // P2.6 保守门：options 不含 Approve / options 缺失 → null（不自动应答，落人工）
  assert.equal(permissionAllowResponse({ kind: "question", input: { questions: [{ header: "Response", options: ["Yes", "No"] }] }, metadata: {} }), null);
  assert.equal(permissionAllowResponse({ kind: "question", input: { questions: [{ header: "Response" }] }, metadata: {} }), null);
  const tool = permissionAllowResponse({ kind: "tool" });
  assert.deepEqual(tool, { behavior: "allow" });
});

// ── ask_bot 真实语义 ──

test("mayAsk 防循环：caller chat 是 delegated（asked-by label）→ 拒绝；contactBots=off → 拒绝", async () => {
  const asker = botInput({ contactBots: "allow" });
  const target = botInput({ workspaceId: "wks_b" });
  const h = harness([row(asker), row(target)]);
  h.agents.set("caller_chat", { id: "caller_chat", title: null, status: "idle", pendingPermissions: [], lastError: null, labels: { [ASKED_BY_LABEL]: "bot_other" } });
  await assert.rejects(
    h.port.askBot({ bot: target.id, message: "hi" }, { botId: asker.id, agentId: "caller_chat" }),
    /Bots answering another bot don't ask further\./,
  );
  const off = botInput({ contactBots: "off" });
  const h2 = harness([row(off), row(target)]);
  await assert.rejects(
    h2.port.askBot({ bot: target.id, message: "hi" }, { botId: off.id, agentId: "own_chat" }),
    /contacting other bots turned off/,
  );
});

test("ask_bot wait=false：target workspace 建 delegated chat（labels/title/同源 config+mcpServers），审计先于动作，Map 登记", async () => {
  const asker = botInput({ contactBots: "allow" });
  const target = botInput({ workspaceId: "wks_b" });
  const h = harness([row(asker), row(target)]);
  const answer = await h.port.askBot({ bot: target.name, message: "help me", wait: false }, { botId: asker.id, agentId: "own_chat" });
  assert.match(answer, /^Asked Bot\d+ in chat /);
  const create = h.created[0] as { labels?: Record<string, string>; title?: string; config?: { mcpServers?: Record<string, unknown>; provider?: string } };
  assert.equal(create.labels?.[ASKED_BY_LABEL], asker.id);
  assert.equal(create.labels?.[BOT_LABEL], target.id);
  assert.equal(create.labels?.["bots-plus.role"], "delegated");
  assert.equal(create.title, `${asker.name} → ${target.name}`, "title 不含消息片段（红线⑥）");
  assert.ok(create.config?.mcpServers && "bots-plus" in create.config.mcpServers, "同源投影注入 bots-plus server");
  assert.equal(h.audits[0]?.action, "askbot.start", "审计先于动作");
  assert.ok(h.calls.indexOf("audit:askbot.start") < h.calls.findIndex((c) => c.startsWith("create:")));
  assert.ok(h.usage.includes("askbot_requested"));
});

test("ask_bot：target 不存在 → error 带可用名单（id 精确/name 大小写不敏感次选）", async () => {
  const asker = botInput({ contactBots: "allow" });
  const helper = botInput({ workspaceId: "wks_h" });
  const h = harness([row(asker), row(helper)]);
  await assert.rejects(h.port.askBot({ bot: "nope", message: "x", wait: false }, { botId: asker.id, agentId: "own" }), new RegExp(`Ask one of: ${helper.name}`));
  const byName = await h.port.askBot({ bot: helper.name.toUpperCase(), message: "x", wait: false }, { botId: asker.id, agentId: "own" });
  assert.match(byName, /^Asked /);
});

test("ask_bot wait=true：50s 上限等待 → describeChat idle 回答；create 带 peer framing prompt（P0-1 真断言）", async () => {
  const asker = botInput({ contactBots: "allow" });
  const target = botInput({ workspaceId: "wks_b" });
  const h = harness([row(asker), row(target)]);
  const answer = await h.port.askBot({ bot: target.id, message: "what's up", wait: true }, { botId: asker.id, agentId: "own" });
  assert.match(answer, new RegExp(`${target.name} answered \\(chat .+\\):\\n\\ndone`));
  assert.ok(h.calls.some((c) => c.startsWith("wait:")), "waitForFinish(50s) 被调用");
  assert.ok(h.usage.includes("askbot_answered"));
  const create = h.created[0] as { prompt?: string };
  assert.equal(
    create.prompt,
    askPrompt(asker.name, "what's up"),
    "create.prompt=askPrompt peer framing（SDK 映射 initialPrompt，P0-1）",
  );
  assert.match(create.prompt ?? "", /^\[Message from .+ another bot on this Paseo, not from your user\./);
});

test("续聊：本人 asked-by + idle → send 追加同一 chat；running → 提示 check_chat；别人的 chat → 拒绝", async () => {
  const asker = botInput({ contactBots: "allow" });
  const target = botInput({ workspaceId: "wks_b" });
  const h = harness([row(asker), row(target)]);
  // 建一个 delegated chat（wait=false 拿 id）
  await h.port.askBot({ bot: target.id, message: "go", wait: false }, { botId: asker.id, agentId: "own" });
  const chatId = (h.created[0] as { agentId?: string }).agentId!;
  const resumed = await h.port.askBot({ bot: target.id, message: "and then?", chat_id: chatId }, { botId: asker.id, agentId: "own" });
  assert.match(resumed, /answered \(chat/);
  const sent = h.calls.find((c) => c.startsWith(`send:${chatId}:`));
  assert.match(sent ?? "", /\[Message from /, "续聊每轮重申 peer framing（P2.8）");
  // busy：running 态 → 拒绝续聊并提示 check_chat
  const busy = h.agents.get(chatId)!;
  busy.status = "running";
  await assert.rejects(h.port.askBot({ bot: target.id, message: "again", chat_id: chatId }, { botId: asker.id, agentId: "own" }), /still working — use check_chat/);
  // 别人的 chat：asked-by 不匹配
  busy.status = "idle";
  busy.labels[ASKED_BY_LABEL] = "bot_elsewhere";
  await assert.rejects(h.port.askBot({ bot: target.id, message: "again", chat_id: chatId }, { botId: asker.id, agentId: "own" }), /only continue chats you started/);
});

test("check_chat：非本人 chat 拒绝；REPLY_MAX 截断标注；wait 默认不等待", async () => {
  const asker = botInput({ contactBots: "allow" });
  const target = botInput({ workspaceId: "wks_b" });
  const h = harness([row(asker), row(target)]);
  h.agents.set("c1", { id: "c1", title: "T", status: "idle", pendingPermissions: [], lastError: null, labels: { [BOT_LABEL]: target.id, [ASKED_BY_LABEL]: asker.id }, reply: "x".repeat(REPLY_MAX + 10) });
  h.agents.set("c2", { id: "c2", title: "T", status: "idle", pendingPermissions: [], lastError: null, labels: { [BOT_LABEL]: "bot_stranger" } });
  const answer = await h.port.checkChat({ chat_id: "c1" }, { botId: asker.id, agentId: "own" });
  assert.match(answer, /\[cut at 8000 characters\]/);
  await assert.rejects(h.port.checkChat({ chat_id: "c2" }, { botId: asker.id, agentId: "own" }), /You can only check your own chats/);
  await assert.rejects(h.port.checkChat({ chat_id: "missing" }, { botId: asker.id, agentId: "own" }), /There's no chat with that id\./);
});

test("ask_bot 频控：20 次/小时 → RateLimitError + askbot.rate-limited 审计", async () => {
  const asker = botInput({ contactBots: "allow" });
  const target = botInput({ workspaceId: "wks_b" });
  const h = harness([row(asker), row(target)]);
  for (let i = 0; i < 20; i += 1) {
    await h.port.askBot({ bot: target.id, message: "m", wait: false }, { botId: asker.id, agentId: "own" });
  }
  await assert.rejects(h.port.askBot({ bot: target.id, message: "m", wait: false }, { botId: asker.id, agentId: "own" }), /at most 20 asks/);
  const limited = h.audits.find((a) => a.action === "askbot.rate-limited");
  assert.equal(limited?.payload.kind, "hourly");
});

test("失败 ask 不耗并发额度（P1-1 定向回归：assert 后 try/finally release）", async () => {
  const asker = botInput({ contactBots: "allow" });
  const target = botInput({ workspaceId: "wks_b" });
  const agents = new Map<string, FakeAgent>();
  const audits: Array<{ action: string; payload: Record<string, unknown> }> = [];
  let failMounts = true;
  const delegated = new DelegatedChats();
  const rows = [row(asker), row(target)];
  const byId = new Map(rows.map((r) => [r.bot.id, r]));
  const port = createDelegationPort({
    api: async () => fakeApi(agents),
    getRow: async (botId) => byId.get(botId) ?? null,
    listRows: async () => rows,
    audit: async (action, payload) => {
      audits.push({ action, payload });
    },
    usage: async () => {},
    delegated,
    mountTools: async () => {
      if (failMounts) throw new Error("relay down");
      return { type: "http", url: "http://127.0.0.1:1/bots/b/b", headers: {} };
    },
  });
  // 修复前：3 次失败即永久占满额度（第 4 次报 concurrency）；修复后：失败即释放，全部报 relay down
  for (let i = 0; i < 5; i += 1) {
    await assert.rejects(port.askBot({ bot: target.id, message: "m" }, { botId: asker.id, agentId: "own" }), /relay down/);
  }
  failMounts = false;
  const answer = await port.askBot({ bot: target.id, message: "m", wait: false }, { botId: asker.id, agentId: "own" });
  assert.match(answer, /^Asked /, "失败不泄漏额度：后续真实 ask 可用");
});

test("ask_bot：asker F25/F33 关 → fail-closed 拒绝（工具面之外二道门）", async () => {
  const asker = botInput({ contactBots: "allow" });
  const target = botInput({ workspaceId: "wks_b" });
  const h = harness([row(asker, { F33: true, F25: false, F10: true }), row(target)]);
  await assert.rejects(h.port.askBot({ bot: target.id, message: "m" }, { botId: asker.id, agentId: "own" }), /not enabled for this bot/);
});

// ── relay 三态门（可见性过滤）──

test("answerMcp visibleTools：tools/list 过滤；隐藏工具 tools/call 按未知拒绝", async () => {
  const tools: RelayTool[] = botTools({
    askBot: async () => "",
    checkChat: async () => "",
  });
  const caller = { botId: "b", agentId: "a", listBots: async () => [] };
  const listed = await answerMcp({ jsonrpc: "2.0", id: 1, method: "tools/list" }, tools, caller, new Set(["list_bots"]));
  const names = (listed as { result: { tools: Array<{ name: string }> } }).result.tools.map((t) => t.name);
  assert.deepEqual(names, ["list_bots"]);
  const hidden = await answerMcp({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "ask_bot", arguments: { bot: "x", message: "y" } } }, tools, caller, new Set(["list_bots"]));
  assert.match((hidden as { error: { message: string } }).error.message, /Unknown tool/);
  const visible = await answerMcp({ jsonrpc: "2.0", id: 3, method: "tools/list" }, tools, caller, null);
  assert.equal((visible as { result: { tools: unknown[] } }).result.tools.length, 3);
});

// ── no-op 语义（P0-1 注记）+ 常量 ──

test("interruptPendingByQuestion 对无 pending 的 agent（如 delegated chat）no-op 返回 false", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "askbot-sched-"));
  const scheduler = new Scheduler({
    runsDir: dir,
    auditDir: dir,
    usageDir: dir,
    journalDir: dir,
    proposals: { createProposal: async () => ({}) as never },
    enabledRoutines: async () => [],
    stopReasons: async () => [],
    routineInventory: async () => [],
    usageCollector: () => {},
    execute: async () => ({ writeOccurred: false }),
    isRunning: async () => false,
    now: () => new Date(),
  });
  assert.equal(await scheduler.interruptPendingByQuestion("dl_unknown", "req_1"), false, "delegated chat 无例行 pending → 无害");
});

test("常量：ASK_WAIT_MS=50s / REPLY_MAX=8000 / ASKED_BY_LABEL（锚点对齐）", () => {
  assert.equal(ASK_WAIT_MS, 50_000);
  assert.equal(REPLY_MAX, 8_000);
  assert.equal(ASKED_BY_LABEL, "bots-plus.asked-by");
});

test("P3-7：resume 路径频控命中 → askbot.rate-limited 审计行（同新建路径形态）", async () => {
  const asker = botInput({ contactBots: "allow" });
  const target = botInput({ workspaceId: "wks_b" });
  const h = harness([row(asker), row(target)]);
  // 新建 chat（消耗第 1 个频控名额）→ 19 次续聊到满 20 → 第 20 次续聊命中
  await h.port.askBot({ bot: target.id, message: "go", wait: false }, { botId: asker.id, agentId: "own" });
  const chatId = (h.created[0] as { agentId?: string }).agentId!;
  for (let i = 0; i < 19; i += 1) {
    await h.port.askBot({ bot: target.id, message: "m", chat_id: chatId, wait: false }, { botId: asker.id, agentId: "own" });
  }
  await assert.rejects(
    h.port.askBot({ bot: target.id, message: "again", chat_id: chatId, wait: false }, { botId: asker.id, agentId: "own" }),
    /at most 20 asks/,
  );
  const limited = h.audits.find((a) => a.action === "askbot.rate-limited");
  assert.ok(limited, "resume 路径频控命中必须落审计行");
  assert.equal(limited?.payload.kind, "hourly");
  assert.equal(limited?.payload.asker, asker.id);
  assert.equal(limited?.payload.botId, target.id);
});

test("F09 kill-switch：off 时不派生 alwaysAllow（f25-quiet 的 list_bots 不受影响）", () => {
  const always = ["other/run"];
  const on = derivePreapproved({ alwaysAllow: always, contactBots: "allow", f33: true, f25: false, f09: true }, ["bots-plus", "other"]);
  assert.ok(on.grants.some((g) => g.server === "other" && g.tool === "run"));
  const off = derivePreapproved({ alwaysAllow: always, contactBots: "allow", f33: true, f25: false, f09: false }, ["bots-plus", "other"]);
  assert.ok(!off.grants.some((g) => g.server === "other"), "F09 off 不得派生白名单预批");
  assert.ok(off.grants.some((g) => g.server === "bots-plus" && g.tool === "list_bots"), "f25-quiet 来源不受 F09 影响");
});

test("F13 v2：delegated chat 注入库 MCP 且保留 relay；target F13 关时不注入也不取库", async () => {
  const asker = botInput({});
  const target = botInput({ mcpServerIds: ["mcp_a"], workspaceId: "ws_mcp_target" });
  let fetchCount = 0;
  const h = harness(
    [row(asker), row(target, { F33: true, F25: true, F10: true, F13: true })],
    {
      libraryServers: async (botId: string) => {
        fetchCount += 1;
        assert.equal(botId, target.id);
        return { mcp_a: { type: "stdio", command: "npx", args: ["-y", "pkg"] } };
      },
    },
  );
  await h.port.askBot({ bot: target.id, message: "hi", wait: false }, { botId: asker.id, agentId: "asker_chat" });
  assert.equal(fetchCount, 1);
  const config = h.created[0].config as { mcpServers: Record<string, { type: string }> };
  assert.equal(config.mcpServers.mcp_a.type, "stdio");
  assert.ok(config.mcpServers["bots-plus"], "F33 relay 仍注入");

  const off = harness(
    [row(asker), row(target, { F33: true, F25: true, F10: true, F13: false })],
    { libraryServers: async () => { throw new Error("must not fetch when F13 off"); } },
  );
  await off.port.askBot({ bot: target.id, message: "hi", wait: false }, { botId: asker.id, agentId: "asker_chat" });
  const offConfig = off.created[0].config as { mcpServers: Record<string, unknown> };
  assert.deepEqual(Object.keys(offConfig.mcpServers), ["bots-plus"], "F13 off 只注入 relay，不取库");
});

test("L2 DelegatedChats 有界与重建隔离：rebuild 清空旧映射/负缓存；byAgent/misses 容量有界", async () => {
  const dc = new DelegatedChats();
  dc.register("stale-agent", "bot_old");
  await dc.resolve("miss-old", async () => ({ id: "miss-old", labels: {} }));
  dc.rebuild([{ id: "fresh-agent", labels: { [ASKED_BY_LABEL]: "bot_ask", [BOT_LABEL]: "bot_new" } }]);
  assert.equal(dc.lookup("stale-agent"), undefined, "rebuild 清空未在新清单中的旧映射");
  assert.equal(dc.lookup("fresh-agent"), "bot_new");
  // 负缓存也被 rebuild 清空：再次 resolve miss-old 会重新发起 refresh（命中回填）
  let refreshed = 0;
  assert.equal(await dc.resolve("miss-old", async (id) => { refreshed++; return { id, labels: { [ASKED_BY_LABEL]: "bot_ask", [BOT_LABEL]: "bot_x" } }; }), "bot_x");
  assert.equal(refreshed, 1, "rebuild 清 misses：旧的负结果缓存不再阻挡 refresh");

  // byAgent 超容量淘汰最旧，Map 尺寸有界
  const d2 = new DelegatedChats();
  for (let i = 0; i < 2150; i++) d2.register(`a-${i}`, "bot_b");
  const internal2 = d2 as unknown as { byAgent: Map<string, unknown> }; // 测试观测私有 Map 尺寸
  const byAgentSize = internal2.byAgent.size;
  assert.ok(byAgentSize <= 2000, `byAgent 容量有界 ≤2000（实际 ${byAgentSize}）`);
  assert.equal(d2.lookup("a-2149"), "bot_b", "最新登记保留");

  // misses 超容量淘汰最旧，Set/Map 尺寸有界
  const d3 = new DelegatedChats();
  for (let i = 0; i < 2100; i++) {
    await d3.resolve(`m-${i}`, async (id) => ({ id, labels: {} }));
  }
  const missesSize: number = (d3 as unknown as { misses: Map<string, number> }).misses.size;
  assert.ok(missesSize <= 2000, `misses 容量有界 ≤2000（实际 ${missesSize}）`);
});
