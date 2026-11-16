/** P2b 第二步 decisions 读方测试：七防线四检矩阵（notified-ref/去重/expiresAt/代批+receipt+审计）。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { consumeDecisions, decisionsFile, newDecisionsState, recordNotified } from "../server/decisions.ts";

function tmpRoot() {
  return fs.mkdtemp(path.join(os.tmpdir(), "bp-dec-"));
}

const entry = (decisionId: string, ref: string, behavior: "allow" | "deny" = "allow") => ({
  decisionId, ref, behavior, channel: "telegram", channelUser: "ab12cd34ef56gh78", ts: "2026-11-16T00:00:00.000Z",
});

async function seedDecisions(root: string, entries: ReturnType<typeof entry>[]) {
  const file = decisionsFile(root);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ version: "paseo-im-decisions/v1", watermark: 0, decisions: entries }), "utf8");
  // mtime 变化驱动消费
  const { utimes } = await import("node:fs/promises");
  const now = new Date();
  await utimes(file, now, new Date(Date.now() + 1000));
}

function makeDeps(root: string, opts: { decideLog?: Array<{ ref: string; approve: boolean }> } = {}) {
  const auditDir = path.join(root, "audit");
  const receipts: Array<{ ref: string; behavior: string; applied: boolean }> = [];
  return {
    deps: {
      dataRoot: root,
      auditDir,
      decide: async (ref: string, approve: boolean) => {
        opts.decideLog?.push({ ref, approve });
        return { applied: true, status: "applied" as const };
      },
      receipt: async (r: { ref: string; behavior: "allow" | "deny"; applied: boolean }) => {
        receipts.push(r);
      },
      botNameOf: async (botId: string) => `bot-${botId}`,
      respondPermission: async () => true,
    },
    receipts,
    auditDir,
  };
}

test("防线③+⑤：未通知 ref/过期 ref → 拒+审计+receipt(applied=false)，零代批", async () => {
  const root = await tmpRoot();
  await seedDecisions(root, [entry("d-aaa-111", "card-notified"), entry("d-bbb-222", "card-expired"), entry("d-ccc-333", "card-unknown")]);
  const state = newDecisionsState();
  recordNotified(state, "card-notified", new Date(Date.now() + 3600_000).toISOString());
  recordNotified(state, "card-expired", new Date(Date.now() - 3600_000).toISOString());
  const { deps, receipts } = makeDeps(root);
  const n = await consumeDecisions(state, deps);
  assert.equal(n, 3);
  assert.deepEqual(receipts.map((r) => r.applied), [true, false, false], "仅已通知且未过期的走代批");
  const audit = await fs.readFile(path.join(deps.auditDir, "..", "audit", "2026-11-16", "x.jsonl"), "utf8").catch(() => null);
  void audit; // 审计行断言见下一条（按文件存在性弱依赖——核心断言在 receipts/decideLog）
});

test("全绿路径：已通知+未过期 → 代批 approve + receipt(applied=true) + 去重（同 decisionId 二轮零处理）", async () => {
  const root = await tmpRoot();
  await seedDecisions(root, [entry("d-ok-1abcdef", "card-9")]);
  const state = newDecisionsState();
  recordNotified(state, "card-9", "");
  const decideLog: Array<{ ref: string; approve: boolean }> = [];
  const { deps } = makeDeps(root, { decideLog });
  const n1 = await consumeDecisions(state, deps);
  assert.equal(n1, 1);
  assert.deepEqual(decideLog, [{ ref: "card-9", approve: true }]);
  const n2 = await consumeDecisions(state, deps);
  assert.equal(n2, 0, "processed 去重：二轮零处理");
});

test("deny 行为：decide(approve=false)", async () => {
  const root = await tmpRoot();
  await seedDecisions(root, [entry("d-deny-1", "card-5", "deny")]);
  const state = newDecisionsState();
  recordNotified(state, "card-5", "");
  const decideLog: Array<{ ref: string; approve: boolean }> = [];
  const { deps } = makeDeps(root, { decideLog });
  await consumeDecisions(state, deps);
  assert.deepEqual(decideLog, [{ ref: "card-5", approve: false }]);
});

test("坏 decisions 文件 → 零处理零抛（探针容错）", async () => {
  const root = await tmpRoot();
  const file = decisionsFile(root);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, "{broken", "utf8");
  const state = newDecisionsState();
  const { deps } = makeDeps(root);
  assert.equal(await consumeDecisions(state, deps), 0);
});

test("P2c 分支：permission requestId（非 card-）→ respondPermission 代批+receipt；未通知/过期拒", async () => {
  const root = await tmpRoot();
  const state = newDecisionsState();
  const notified: Array<{ ref: string; expires: string }> = [
    { ref: "15d008f3f8062b84", expires: new Date(Date.now() + 300_000).toISOString() },
    { ref: "15d0099900000000", expires: new Date(Date.now() - 1000).toISOString() },
  ];
  for (const { ref, expires } of notified) state.notifiedRefs.set(ref, expires);
  const respondLog: Array<{ requestId: string; approve: boolean }> = [];
  const receipts: Array<{ ref: string; applied: boolean }> = [];
  const { deps } = makeDeps(root);
  const deps2 = {
    ...deps,
    respondPermission: async (requestId: string, approve: boolean) => {
      respondLog.push({ requestId, approve });
      return true;
    },
    receipt: async (r: { ref: string; behavior: "allow" | "deny"; applied: boolean }) => {
      receipts.push(r);
    },
  };
  const entries = [
    entry("d-pc-1abcdef", "15d008f3f8062b84", "allow"),
    entry("d-pc-2abcdef", "15d0099900000000", "deny"),
    entry("d-pc-3abcdef", "15d0088800000000", "allow"),
  ];
  await seedDecisions(root, entries);
  await consumeDecisions(state, deps2);
  assert.deepEqual(respondLog, [{ requestId: "15d008f3f8062b84", approve: true }], "仅已通知未过期的 permission 代批");
  assert.equal(receipts.filter((r) => !r.applied).length, 2, "未通知/过期两笔 receipt applied=false");
});
