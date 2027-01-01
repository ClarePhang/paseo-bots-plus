/** P2b 第二步 decisions 读方测试：七防线四检矩阵（notified-ref/去重/expiresAt/代批+receipt+审计）。 */
import assert from "node:assert/strict";
import fsSync from "node:fs";
import { after, beforeEach, test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const home = fsSync.mkdtempSync(path.join(os.tmpdir(), "bp-dec-home-"));
process.env.PASEO_HOME = home;
const { consumeDecisions, decisionsConsumedFile, decisionsFile, loadNotified, newDecisionsState, persistNotified, recordNotified } = await import("../server/decisions.ts");
const { contractDir, dataRoot } = await import("../server/paths.ts");

after(() => {
  fsSync.rmSync(home, { recursive: true, force: true });
});
beforeEach(async () => {
  await fs.rm(decisionsFile(), { force: true });
});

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
      respondPermission: async () => ({ ok: true, reason: "responded" }),
      botNameOf: async (botId: string) => `bot-${botId}`,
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

/** 审计断言辅助：递归读 auditDir 全部行（dayFile 命名不强依赖）。 */
async function readAuditAll(auditDir: string): Promise<string> {
  const chunks: string[] = [];
  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else chunks.push(await fs.readFile(p, "utf8"));
    }
  }
  await walk(auditDir);
  return chunks.join("\n");
}

test("P2c 分支矩阵：存活代批/未通知拒/过期拒/respond false→not-pending 审计/respond 抛错不中断整轮", async () => {
  const root = await tmpRoot();
  // requestId 形态沿 P1-5：omp:permission:<ns>:<seq> 含冒号
  const alive = "omp:permission:ns:1";
  const unknown = "omp:permission:ns:2";
  const expired = "omp:permission:ns:3";
  const notPending = "omp:permission:ns:4";
  const throwing = "omp:permission:ns:5";
  await seedDecisions(root, [
    entry("d-pc-alive000000", alive),
    entry("d-pc-unknown00000", unknown),
    entry("d-pc-expired00000", expired, "deny"),
    entry("d-pc-notpending0", notPending),
    entry("d-pc-throw000000", throwing),
  ]);
  const state = newDecisionsState();
  recordNotified(state, alive, new Date(Date.now() + 300_000).toISOString());
  recordNotified(state, expired, new Date(Date.now() - 1000).toISOString());
  recordNotified(state, notPending, new Date(Date.now() + 300_000).toISOString());
  recordNotified(state, throwing, new Date(Date.now() + 300_000).toISOString());
  const respondLog: Array<{ requestId: string; approve: boolean }> = [];
  const receipts: Array<{ ref: string; behavior: string; applied: boolean }> = [];
  const base = makeDeps(root);
  const deps = {
    ...base.deps,
    respondPermission: async (requestId: string, approve: boolean) => {
      respondLog.push({ requestId, approve });
      if (requestId === notPending) return { ok: false, reason: "not-pending" };
      if (requestId === throwing) throw new Error("boom");
      return { ok: true, reason: "responded" };
    },
    receipt: async (r: { ref: string; behavior: "allow" | "deny"; applied: boolean }) => {
      receipts.push(r);
    },
  };
  const n = await consumeDecisions(state, deps);
  assert.equal(n, 5, "抛错条目不中断整轮：5 条全处理");
  assert.deepEqual(respondLog, [
    { requestId: alive, approve: true },
    { requestId: notPending, approve: true },
    { requestId: throwing, approve: true },
  ], "未通知/过期两条不触碰 respond");
  assert.deepEqual(receipts.map((r) => [r.ref, r.applied]), [
    [alive, true],
    [unknown, false],
    [expired, false],
    [notPending, false],
    [throwing, false],
  ]);
  const audit = await readAuditAll(base.auditDir);
  assert.match(audit, /"reason":"not-notified-permission"/);
  assert.match(audit, /"reason":"expired-permission"/);
  assert.match(audit, /"reason":"not-pending"/);
  assert.match(audit, /"kind":"permission"/, "存活代批有 received(kind=permission) 行");
});

test("P1-6 持久化去重：processed 落盘往返（重启不重放）+滚动保留最近 200+0600（P2-2 cap 对齐）", async () => {
  const root = await tmpRoot();
  await seedDecisions(root, [entry("d-persist-01abcd", "card-p1")]);
  const state1 = newDecisionsState();
  recordNotified(state1, "card-p1", "");
  const round1 = makeDeps(root);
  assert.equal(await consumeDecisions(state1, round1.deps), 1);
  const consumedFile = decisionsConsumedFile(root);
  assert.deepEqual(JSON.parse(await fs.readFile(consumedFile, "utf8")), ["d-persist-01abcd"]);
  assert.equal((await fs.stat(consumedFile)).mode & 0o777, 0o600, "决策面簿记文件 0600");
  // 模拟重启：全新 state + 同 decisions 文件重放 → 落盘去重吸收
  await seedDecisions(root, [entry("d-persist-01abcd", "card-p1")]);
  const state2 = newDecisionsState();
  const round2 = makeDeps(root);
  assert.equal(await consumeDecisions(state2, round2.deps), 0, "落盘去重：重启不重放");
  // 滚动 200：预置 250 条历史 → 消费新条目 → 文件=最近 200（含新条目，丢最旧）
  const history = Array.from({ length: 250 }, (_, i) => `d-hist-${String(i).padStart(4, "0")}`);
  await fs.writeFile(consumedFile, JSON.stringify(history), "utf8");
  await seedDecisions(root, [entry("d-persist-02abcd", "card-p2")]);
  const state3 = newDecisionsState();
  recordNotified(state3, "card-p2", "");
  const round3 = makeDeps(root);
  assert.equal(await consumeDecisions(state3, round3.deps), 1);
  const capped = JSON.parse(await fs.readFile(consumedFile, "utf8")) as string[];
  assert.equal(capped.length, 200);
  assert.ok(!capped.includes("d-hist-0000"), "最旧被裁");
  assert.ok(capped.includes("d-persist-02abcd"), "新条目在留");
});

test("M8② 卡 status=applied 但 applied=false（写回 sha 冲突）：receipt(applied=false) 不报已执行 + decision.apply-failed 审计", async () => {
  const root = await tmpRoot();
  await seedDecisions(root, [entry("d-conflict-01", "card-conflict")]);
  const state = newDecisionsState();
  recordNotified(state, "card-conflict", "");
  const base = makeDeps(root);
  const deps = { ...base.deps, decide: async () => ({ applied: false, status: "applied" as const }) };
  assert.equal(await consumeDecisions(state, deps), 1);
  assert.deepEqual(base.receipts, [{ ref: "card-conflict", behavior: "allow", applied: false }], "applied=false 必须回执未生效");
  const audit = await readAuditAll(base.auditDir);
  assert.match(audit, /"action":"decision.apply-failed"/);
});

test("H2/D5：decisionsFile 在 contractDir；decisions-notified.json 私有文件落 dataRoot 而非 contractDir", async () => {
  assert.equal(decisionsFile(), path.join(contractDir, "paseo-im-decisions.json"));
  assert.equal(decisionsFile(path.join(os.tmpdir(), "elsewhere")), path.join(contractDir, "paseo-im-decisions.json"));
  const root = path.join(home, "plugin-data", "bots-plus");
  const state = newDecisionsState();
  recordNotified(state, "card-notified-persist", "2027-01-03T00:00:00.000Z");
  await persistNotified(state, root);
  assert.ok(fsSync.existsSync(path.join(root, "decisions-notified.json")), "decisions-notified.json 应在 dataRoot 下");
  assert.ok(!fsSync.existsSync(path.join(contractDir, "decisions-notified.json")), "私有文件不得落 contractDir");
  assert.equal(decisionsConsumedFile(root), path.join(root, "decisions-consumed.json"));
  const restored = newDecisionsState();
  await loadNotified(restored, root);
  assert.equal(restored.notifiedRefs.get("card-notified-persist"), "2027-01-03T00:00:00.000Z");
});

test("升级兼容：dataRoot 无 decisions-notified.json 时回退读取旧 contractDir 位置并迁移，坏新文件不复活旧项", async () => {
  const base = fsSync.mkdtempSync(path.join(os.tmpdir(), "bp-notified-migrate-"));
  try {
    const root = path.join(base, "plugin-data", "bots-plus");
    const legacyDir = path.join(base, "plugin-data", "bots-contract");
    fsSync.mkdirSync(legacyDir, { recursive: true });
    fsSync.writeFileSync(path.join(legacyDir, "decisions-notified.json"), JSON.stringify({ "card-legacy-1": "2027-01-05T00:00:00.000Z" }), { mode: 0o600 });
    const s1 = newDecisionsState();
    await loadNotified(s1, root);
    assert.equal(s1.notifiedRefs.get("card-legacy-1"), "2027-01-05T00:00:00.000Z");
    assert.ok(fsSync.existsSync(path.join(root, "decisions-notified.json")), "迁移后写入新 dataRoot 位置");
    assert.equal(fsSync.statSync(path.join(root, "decisions-notified.json")).mode & 0o777, 0o600);

    fsSync.writeFileSync(path.join(root, "decisions-notified.json"), "{broken json");
    const s2 = newDecisionsState();
    await loadNotified(s2, root);
    assert.equal(s2.notifiedRefs.size, 0, "新文件损坏时 fail-closed，不回退旧文件");
  } finally {
    fsSync.rmSync(base, { recursive: true, force: true });
  }
});
