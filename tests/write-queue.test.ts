import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { botSchema, type Bot } from "../shared/bot-schema.ts";
import { botsGetRpc, botsUpdateRpc } from "../shared/contracts.ts";
import { createWriteQueue, isRevisionConflict } from "../client/editors/write-queue.ts";

/**
 * R 批 LV-4 锚：no-op 提交（patch 应用后与 current 深等）不发 bots.update、不占一次
 * 提交（服务端不加审计/快照行、不推 revision），直接 resolve current。对照锚：真实变更
 * 照发（expectedRevision=当刻 revision）、乐观锁重试与 no-op 互不干扰。
 */

let clock = 0;
function bot(overrides: Partial<Bot> = {}): Bot {
  clock += 1;
  return botSchema.parse({
    id: "b1",
    name: "bot",
    provider: "omp",
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    ...overrides,
  });
}

interface FakeHandlers {
  get(input: { id: string }): { bot: Bot };
  update?(input: { bot: Record<string, unknown>; expectedRevision: number }): { bot: Bot };
}

function fakeClient(handlers: FakeHandlers): { client: Pick<PluginClientContext, "rpc">; calls: { get: number; update: number } } {
  const calls = { get: 0, update: 0 };
  const rpc = (async (contract: unknown, input: unknown) => {
    if (contract === botsGetRpc) {
      calls.get += 1;
      return handlers.get(input as { id: string });
    }
    if (contract === botsUpdateRpc) {
      calls.update += 1;
      if (!handlers.update) throw new Error("unexpected bots.update");
      return handlers.update(input as { bot: Record<string, unknown>; expectedRevision: number });
    }
    throw new Error("unexpected rpc");
  }) as unknown as Pick<PluginClientContext, "rpc">["rpc"];
  return { client: { rpc } as Pick<PluginClientContext, "rpc">, calls };
}

describe("write queue no-op commit", () => {
  it("skips bots.update when the patch leaves the bot unchanged, resolving current", async () => {
    const current = bot({ revision: 3, title: "same" });
    const { client, calls } = fakeClient({ get: () => ({ bot: current }) });
    const queue = createWriteQueue(client);
    const resolved = await queue.commit("b1", (b) => ({ id: b.id, title: b.title }));
    assert.strictEqual(resolved, current);
    assert.strictEqual(calls.get, 1);
    assert.strictEqual(calls.update, 0);
    assert.strictEqual(current.revision, 3);
  });

  it("treats a patch over null defaults as a no-op too", async () => {
    const current = bot({ revision: 1, model: null, modeId: null });
    const { client, calls } = fakeClient({ get: () => ({ bot: current }) });
    const queue = createWriteQueue(client);
    const resolved = await queue.commit("b1", () => ({ id: current.id, model: null, modeId: null }));
    assert.strictEqual(resolved, current);
    assert.strictEqual(calls.update, 0);
  });

  it("sends a real change with the revision it read", async () => {
    const current = bot({ revision: 3, title: "old" });
    const updated = bot({ revision: 4, title: "new" });
    const { client, calls } = fakeClient({
      get: () => ({ bot: current }),
      update: (input) => {
        assert.strictEqual(input.expectedRevision, 3);
        assert.strictEqual(input.bot.title, "new");
        return { bot: updated };
      },
    });
    const queue = createWriteQueue(client);
    const resolved = await queue.commit("b1", () => ({ id: current.id, title: "new" }));
    assert.strictEqual(resolved, updated);
    assert.strictEqual(calls.get, 1);
    assert.strictEqual(calls.update, 1);
  });

  it("retries revision conflicts as before; a no-op after re-read still skips the update", async () => {
    const stale = bot({ revision: 3, title: "old" });
    const fresh = bot({ revision: 4, title: "old" });
    const updated = bot({ revision: 5, title: "new" });
    let updateAttempts = 0;
    const { client, calls } = fakeClient({
      get: () => ({ bot: updateAttempts === 0 ? stale : fresh }),
      update: (input) => {
        updateAttempts += 1;
        if (updateAttempts === 1) throw new Error("bots.update 乐观锁冲突：bot=b1 expected=3 actual=4");
        assert.strictEqual(input.expectedRevision, 4);
        return { bot: updated };
      },
    });
    const queue = createWriteQueue(client, { backoffMs: 1 });
    const resolved = await queue.commit("b1", (b) => ({ id: b.id, title: "new" }));
    assert.strictEqual(resolved, updated);
    assert.strictEqual(calls.get, 2);
    assert.strictEqual(calls.update, 2);

    // 同值提交撞上并发写入：重读后 patch 已是现状 → 直接落定，不再第三发。
    const seenUpdates = calls.update;
    const resolved2 = await queue.commit("b1", (b) => ({ id: b.id, title: b.title }));
    assert.strictEqual(resolved2, fresh);
    assert.strictEqual(calls.update, seenUpdates);
    assert.strictEqual(calls.get, 3);
  });
});

 it("isRevisionConflict：teams.update 报错文案命中（F24-UI 指纹锚）", () => {
    assert.equal(isRevisionConflict(new Error("Request failed: teams.update 乐观锁冲突：team=alpha expected=1 actual=2")), true);
    assert.equal(isRevisionConflict(new Error("teams roster 校验失败（team=alpha）：memberIds 不存在或已归档：bot-9")), false);
    assert.equal(isRevisionConflict(new Error("team 已归档，拒绝修改：alpha")), false);
    // P3-10：expected=\d+ 子句移除——无乐观锁关键词的错误不再误判为冲突（避免无谓重读重写）
    assert.equal(isRevisionConflict(new Error("参数校验失败：revision expected=3 actual=5")), false);
  });
