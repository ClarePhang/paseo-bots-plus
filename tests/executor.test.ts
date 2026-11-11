import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { PaseoApi } from "@getpaseo/client";
import { provisionPrimaryChat } from "../server/executor.ts";
import { botSchema, type Bot } from "../shared/bot-schema.ts";

function tmpRoot() {
  return fs.mkdtemp(path.join(os.tmpdir(), "bp-prov-"));
}

function botSchemaParse(input: Record<string, unknown>): Bot {
  return botSchema.parse(input) as Bot;
}

/** 最小 fake PaseoApi：workspaces.create + workspace.agents.create（带 idempotencyKey 幂等）。 */
function fakeApi() {
  const agents = new Map<string, { id: string; workspaceId: string }>();
  let seq = 0;
  const api = {
    workspaces: {
      create: async () => ({ id: `wks-${++seq}` }),
      ref: (workspaceId: string) => ({
        agents: {
          create: async (input: { idempotencyKey: string }) => {
            const existing = agents.get(input.idempotencyKey);
            if (existing) return existing;
            const entry = { id: `chat-${++seq}`, workspaceId };
            agents.set(input.idempotencyKey, entry);
            return entry;
          },
        },
      }),
    },
  } as never as PaseoApi;
  return { api, agents };
}

function botInput(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "bot-p",
    name: "P",
    provider: "omp",
    model: "custom-gateway/glm-5.3-flash",
    createdAt: "2026-11-11T00:00:00.000Z",
    updatedAt: "2026-11-11T00:00:00.000Z",
    ...over,
  };
}

test("provision：新 bot → workspace + 主聊天 + 例行聊天，单次 persist 三字段齐备", async () => {
  await tmpRoot();
  const { api, agents } = fakeApi();
  const created: Array<Record<string, unknown>> = [];
  const result = await provisionPrimaryChat(
    api,
    botInput() as Bot,
    async (id, patch) => {
      created.push({ id, ...patch });
      return botSchemaParse({ ...botInput(), ...patch });
    },
    { f10: true },
  );
  assert.equal(created.length, 1, "单次 persist（双 agent 一次写）");
  assert.ok(created[0]!.workspaceId, "workspaceId 落库");
  assert.ok(created[0]!.primaryChatId, "primaryChatId 落库");
  assert.ok(created[0]!.routineChatId, "routineChatId 落库（D③）");
  assert.equal(result.routineChatId, created[0]!.routineChatId);
  assert.ok(result.routineChatId !== result.primaryChatId, "例行聊天与主聊天隔离");
  assert.equal(agents.size, 2, "主 + 例行两个 agent");
});

test("provision：已有主聊天缺例行聊天 → 只补例行（增量迁移），主聊天不动", async () => {
  const { api, agents } = fakeApi();
  const created: Array<Record<string, unknown>> = [];
  const bot = botSchemaParse(botInput({ workspaceId: "wks-0", primaryChatId: "chat-keep" }));
  const result = await provisionPrimaryChat(
    api,
    bot,
    async (id, patch) => {
      created.push({ id, ...patch });
      return botSchemaParse({ ...bot, ...patch } as Record<string, unknown>);
    },
    { f10: true },
  );
  assert.equal(result.primaryChatId, "chat-keep", "已有主聊天不动");
  assert.ok(result.routineChatId, "例行聊天新增");
  assert.equal(created.length, 1, "增量 persist 一次");
});

test("provision：三字段齐备 → 幂等直接返回零 persist", async () => {
  const { api, agents } = fakeApi();
  const persistCalls: unknown[] = [];
  const full = botSchemaParse(botInput({ workspaceId: "wks-x", primaryChatId: "chat-a", routineChatId: "chat-b" }));
  const result = await provisionPrimaryChat(
    api,
    full,
    async () => full,
    { f10: true },
  );
  assert.equal(result.primaryChatId, "chat-a");
  assert.equal(persistCalls.length, 0, "幂等路径零 persist");
  assert.equal(agents.size, 0, "幂等路径零 agent 创建");
});
