/** 2027-01-02 全量审查恢复/审计回归：M8 审批/dream 断点续跑与幂等写回、M13① undoLast 白名单与快照同步、M18/M17 RPC auditMutation 顺序。 */
import assert from "node:assert/strict";
import fsSync from "node:fs";
import { after, test } from "node:test";
import { setImmediate as setImmediateP } from "node:timers/promises";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { appendAudit } from "../server/audit.ts";
import type { RpcHandlerDeps } from "../server/rpc/context.ts";
import { approvalsDecideRpc, approvalsProposeRpc, dreamApplyRpc, memoryUndoRpc } from "../shared/contracts.ts";

// approvals.ts / paths.ts 在模块加载期固化 dataRoot（cardsRoot），故先隔离 PASEO_HOME 再动态导入相关模块（测试隔离边界）。
const home = fsSync.mkdtempSync(path.join(os.tmpdir(), "bp-rfx-rec-home-"));
process.env.PASEO_HOME = home;
const { ApprovalService, approvalCardFile } = await import("../server/approvals.ts");
const { decideAndApplyApproval } = await import("../server/approval-coordinator.ts");
const { dataRoot } = await import("../server/paths.ts");
const { ensureMemory, listJournalSummaries, memoryIndexFile, memoryPaths, memorySha256, readMemoryFile, syncDiskMemoryJournal, undoLast, writeMemoryFile } = await import("../server/memory.ts");
const { createBot } = await import("../server/registry.ts");
const { registerApprovalsRpc } = await import("../server/rpc/approvals.ts");
const { registerDreamRpc } = await import("../server/rpc/dream.ts");
const { registerMemoryRpc } = await import("../server/rpc/memory.ts");
const { writeJsonAtomic } = await import("../server/storage.ts");

after(() => {
  fsSync.rmSync(home, { recursive: true, force: true });
});

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

async function readAuditRows(auditDir: string): Promise<Array<Record<string, unknown> & { action: string; phase?: string; payload?: Record<string, unknown> }>> {
  const rows: Array<Record<string, unknown> & { action: string; phase?: string; payload?: Record<string, unknown> }> = [];
  for (const day of (await fs.readdir(auditDir).catch(() => [] as string[])).sort()) {
    for (const file of (await fs.readdir(path.join(auditDir, day)).catch(() => [] as string[])).sort()) {
      const raw = await fs.readFile(path.join(auditDir, day, file), "utf8").catch(() => "");
      for (const line of raw.split("\n")) {
        if (line.trim()) rows.push(JSON.parse(line));
      }
    }
  }
  return rows;
}

function realAuditMutation(auditDir: string, hooks?: { onIntent?: () => Promise<void>; onResult?: () => void }) {
  return async <T>(action: string, payload: Record<string, unknown>, fn: () => Promise<T>): Promise<T> => {
    await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action, phase: "intent", payload });
    await hooks?.onIntent?.();
    try {
      const result = await fn();
      hooks?.onResult?.();
      await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action, phase: "result", payload: { ...payload, ok: true } });
      return result;
    } catch (error) {
      await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action, phase: "result", payload: { ...payload, ok: false } });
      throw error;
    }
  };
}

function captureHandlers(register: (server: PluginServerContext, deps: RpcHandlerDeps) => void, deps: RpcHandlerDeps): Map<string, (input: never) => Promise<unknown>> {
  const map = new Map<string, (input: never) => Promise<unknown>>();
  const server = {
    handle(def: { name: string }, fn: (input: never) => Promise<unknown>) {
      map.set(def.name, fn);
    },
  } as unknown as PluginServerContext;
  register(server, deps);
  return map;
}

test("M8① 写回失败可经 decide(approve:true) 重试；approved 后崩溃缺 applyState 也入重试列表；applied 卡幂等不重放", async () => {
  const auditDir = path.join(home, "m8-audit");
  const approvals = new ApprovalService({ auditDir });
  let calls = 0;
  let failNext = true;
  const applyMemory = async () => {
    calls++;
    await setImmediateP(); // 让出事件循环窗口供并发竞争者进入，不用真实计时器
    if (failNext) return { applied: false, reason: "conflict" };
    return { applied: true, reason: "applied" };
  };
  const deps = { approvals, applyMemory };
  const c1 = await approvals.propose({ botId: "botm8a", kind: "memory-write", title: "t", body: "b" });
  const first = await decideAndApplyApproval(deps, { cardId: c1.cardId, approve: true });
  assert.equal(first.applyState, "failed");
  assert.equal(calls, 1);
  assert.equal((await approvals.pendingWithRetryableApplies()).length, 1);

  failNext = false;
  const retry = await decideAndApplyApproval(deps, { cardId: c1.cardId, approve: true });
  assert.equal(retry.status, "applied");
  assert.equal(retry.applyState, "applied");
  assert.equal(calls, 2);
  await decideAndApplyApproval(deps, { cardId: c1.cardId, approve: true });
  assert.equal(calls, 2, "已 applied 卡幂等：绝不二次 applyMemory");

  // 崩溃断点：status 已落 approved，但 applyState 尚未写入（undefined）→ 进重试列表；并发重试只写回一次
  const c2 = await approvals.propose({ botId: "botm8a", kind: "memory-write", title: "t2", body: "b2" });
  await approvals.decide(c2.cardId, true);
  const file = approvalCardFile("botm8a", c2.cardId);
  const rawCard = JSON.parse(await fs.readFile(file, "utf8")) as Record<string, unknown>;
  delete rawCard.applyState;
  delete rawCard.applyError;
  await writeJsonAtomic(file, rawCard);
  const retryList = await approvals.pendingWithRetryableApplies();
  assert.ok(retryList.some((c) => c.cardId === c2.cardId), "applyState 缺失的 approved 卡必须进 pendingWithRetryableApplies");

  const beforeC2 = calls;
  const [rA, rB] = await Promise.all([
    decideAndApplyApproval(deps, { cardId: c2.cardId, approve: true }),
    decideAndApplyApproval(deps, { cardId: c2.cardId, approve: true }),
  ]);
  assert.equal(rA.applyState, "applied");
  assert.equal(rB.applyState, "applied");
  assert.equal(calls - beforeC2, 1, "withFileLock 下并发重试同卡只执行一次写回");
});

test("M8③+rpc dream.apply：索引已写 prune 抛错 → 卡落 applyState:failed 且 auditMutation result ok:false；修好后断点续跑成功且幂等", async () => {
  const botId = "botdream9";
  const auditDir = path.join(home, "dream-rpc-audit");
  const registryDir = path.join(home, "dream-registry");
  await createBot(registryDir, { id: botId, name: "D", provider: "omp", model: "m", createdAt: "2027-01-02T00:00:00Z", updatedAt: "2027-01-02T00:00:00Z" } as never);
  const approvals = new ApprovalService({ auditDir });
  const mp = memoryPaths(botId, dataRoot);
  await ensureMemory(mp);
  const orig = await fs.readFile(memoryIndexFile(mp), "utf8");
  const nextLines = ["# MEMORY", "- resumed dream line"];
  const card = await approvals.propose({
    botId,
    kind: "memory-write",
    title: "dream",
    body: "b",
    data: { run: { shasumBefore: sha256(orig), nextIndexLines: nextLines, pruneSuggestions: ["stale.md"] } },
  });
  await approvals.decide(card.cardId, true);
  // 使 pruneArchive 在 index 写完后真实抛错：refsFile 是坏 JSON（readJson 对非 ENOENT 抛 SyntaxError）
  await fs.writeFile(mp.refsFile, "{broken-json", "utf8");

  const deps = {
    hostFlags: async () => ({ F26: true }),
    registryDir,
    dataRoot,
    runsDir: path.join(home, "dream-runs"),
    auditDir,
    approvals,
    auditMutation: realAuditMutation(auditDir),
    usageWrite: async () => {},
  } as unknown as RpcHandlerDeps;
  const applyRpc = captureHandlers(registerDreamRpc, deps).get(dreamApplyRpc.name)!;

  await assert.rejects(() => applyRpc({ botId, cardId: card.cardId } as never), SyntaxError);
  let stored = JSON.parse(await fs.readFile(approvalCardFile(botId, card.cardId), "utf8")) as { applyState?: string; applyError?: string };
  assert.equal(stored.applyState, "failed", "applyDream 抛异常必须落 applyState:failed 供重试");
  assert.ok(stored.applyError);
  assert.ok((await fs.readFile(memoryIndexFile(mp), "utf8")).includes("resumed dream line"), "索引在 prune 前已写入");
  const dreamRows1 = (await readAuditRows(auditDir)).filter((r) => r.action === "dream.apply");
  assert.deepEqual(dreamRows1.map((r) => [r.phase, r.payload?.ok]), [["intent", undefined], ["result", false]], "dream.apply intent→result(ok:false) 双行");
  assert.ok(!JSON.stringify(dreamRows1).includes("resumed dream line"), "审计 payload 不含记忆全文");

  await writeJsonAtomic(mp.refsFile, {});
  const journalBefore = (await fs.readFile(mp.journalFile, "utf8")).split("\n").filter((l) => l.includes("MEMORY.md 重建")).length;
  const ok = (await applyRpc({ botId, cardId: card.cardId } as never)) as { applied: boolean; reason: string };
  assert.deepEqual(ok, { applied: true, reason: "applied", archived: [] });
  const journalAfter = (await fs.readFile(mp.journalFile, "utf8")).split("\n").filter((l) => l.includes("MEMORY.md 重建")).length;
  assert.equal(journalAfter, journalBefore, "索引已是目标内容时不重复 CAS 写回/记 journal");
  stored = JSON.parse(await fs.readFile(approvalCardFile(botId, card.cardId), "utf8")) as { applyState?: string };
  assert.equal(stored.applyState, "applied");

  const applyResultCount = async () => (await readAuditRows(auditDir)).filter((r) => r.action === "apply.result").length;
  const nBefore = await applyResultCount();
  const okAgain = (await applyRpc({ botId, cardId: card.cardId } as never)) as { applied: boolean };
  assert.equal(okAgain.applied, true);
  assert.equal(await applyResultCount(), nBefore, "已 applied 卡幂等短路");
});

test("M18 approvals.propose/decide RPC：auditMutation intent 在内部状态迁移审计前、result 在最后，且不记正文", async () => {
  const auditDir = path.join(home, "appr-rpc-audit");
  const approvals = new ApprovalService({ auditDir });
  const order: string[] = [];
  const auditMutation = async <T>(action: string, payload: Record<string, unknown>, fn: () => Promise<T>): Promise<T> => {
    order.push(`${action}:intent`);
    await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action, phase: "intent", payload });
    const r = await fn();
    order.push(`${action}:result`);
    await appendAudit(auditDir, { ts: new Date().toISOString(), actor: "user", action, phase: "result", payload: { ...payload, ok: true } });
    return r;
  };
  const deps = {
    approvals,
    f08On: async () => true,
    auditMutation,
    applyMemoryForCard: async () => { order.push("applyMemory"); return { applied: true, reason: "applied" }; },
    usageWrite: async () => { order.push("usageWrite"); },
  } as unknown as RpcHandlerDeps;
  const handlers = captureHandlers(registerApprovalsRpc, deps);
  const proposed = (await handlers.get(approvalsProposeRpc.name)!({ botId: "botappr1", kind: "memory-write", title: "T", body: "CONFIDENTIAL_BODY_MARKER" } as never)) as { cardId: string };
  assert.ok(proposed.cardId);
  const r = (await handlers.get(approvalsDecideRpc.name)!({ cardId: proposed.cardId, approve: true } as never)) as { status: string; applyState: string };
  assert.equal(r.applyState, "applied");
  assert.deepEqual(order, [
    "approvals.propose:intent",
    "approvals.propose:result",
    "approvals.decide:intent",
    "applyMemory",
    "usageWrite",
    "approvals.decide:result",
  ], "子步骤（写回与 usage）在父 result 审计前完成");

  const rows = (await readAuditRows(auditDir)).filter((x) => x.action === "approvals.propose" || x.action === "approvals.decide" || x.action === "decide" || x.action === "apply.result");
  const seq = rows.map((x) => `${x.action}${x.phase ? `:${x.phase}` : "(internal)"}`);
  const dIdx = seq.indexOf("approvals.decide:intent");
  assert.ok(dIdx >= 0);
  assert.deepEqual(seq.slice(dIdx), ["approvals.decide:intent", "decide(internal)", "apply.result(internal)", "approvals.decide:result"], "内部细粒度审计行保留在 intent 与 result 之间");
  assert.ok(!JSON.stringify(rows).includes("CONFIDENTIAL_BODY_MARKER"), "RPC 审计 payload 不含提案正文");
});

test("M17 memory.undo 直接 handler 测试：intent 先于磁盘写 + 双行审计 + F04 off 拒且不审计", async () => {
  const botId = "botmemundo1";
  const registryDir = path.join(home, "mem-registry");
  const auditDir = path.join(home, "mem-audit");
  await createBot(registryDir, { id: botId, name: "M", provider: "omp", model: "m", createdAt: "2027-01-02T00:00:00Z", updatedAt: "2027-01-02T00:00:00Z" } as never);
  const mp = memoryPaths(botId, dataRoot);
  await ensureMemory(mp);
  await writeMemoryFile(mp, "MEMORY.md", "memory v1\n");
  await writeMemoryFile(mp, "MEMORY.md", "memory v2\n");

  let f04 = true;
  let diskAtIntent = "";
  let diskAtResult = "";
  const auditMutation = realAuditMutation(auditDir, {
    onIntent: async () => { diskAtIntent = await fs.readFile(memoryIndexFile(mp), "utf8"); },
    onResult: () => { diskAtResult = fsSync.readFileSync(memoryIndexFile(mp), "utf8"); },
  });
  const deps = { hostFlags: async () => (f04 ? {} : { F04: false }), registryDir, dataRoot, auditDir, auditMutation } as unknown as RpcHandlerDeps;
  const undoRpc = captureHandlers(registerMemoryRpc, deps).get(memoryUndoRpc.name)!;

  const r = (await undoRpc({ botId, n: 1 } as never)) as { ok: boolean };
  assert.equal(r.ok, true);
  assert.equal(diskAtIntent, "memory v2\n", "intent 审计写入时磁盘尚未回滚");
  assert.equal(diskAtResult, "memory v1\n", "result 审计写入时磁盘已回滚");
  const rows = (await readAuditRows(auditDir)).filter((x) => x.action === "memory.undo");
  assert.deepEqual(rows.map((x) => [x.phase, x.payload?.ok]), [["intent", undefined], ["result", true]]);

  assert.equal(await syncDiskMemoryJournal(mp, "chat"), 0, "undo 后快照已同步，不误记 bot 会话改盘");

  const summaries = await listJournalSummaries(mp, 10);
  const target = summaries.find((s) => s.name === "MEMORY.md")!;
  const r2 = (await undoRpc({ botId, entryId: target.id } as never)) as { ok: boolean };
  assert.equal(r2.ok, true);
  const rows2 = (await readAuditRows(auditDir)).filter((x) => x.action === "memory.undo");
  assert.equal(rows2.length, 4, "两次 undo 各一组 intent/result 双行");

  f04 = false;
  await assert.rejects(() => undoRpc({ botId, n: 1 } as never), /E_F04_OFF|F04/);
  assert.equal((await readAuditRows(auditDir)).filter((x) => x.action === "memory.undo").length, 4, "F04 off 门拒绝在审计前，无新增审计");
});

test("M13① undoLast：按白名单 name 重解析（伪造 entry.file 指向外部文件无效）+ 同步快照基线", async () => {
  const botId = "botundo13";
  const mp = memoryPaths(botId, dataRoot);
  await ensureMemory(mp);
  await syncDiskMemoryJournal(mp, "chat"); // 建立含 MEMORY.md 的全量快照基线（生产 turn.before 同路径）
  const outside = path.join(home, "outside-victim.txt");
  await fs.writeFile(outside, "ORIGINAL_OUTSIDE", "utf8");

  await writeMemoryFile(mp, "topics/t1.md", "topic before");
  await writeMemoryFile(mp, "topics/t1.md", "topic after");
  const raw = (await fs.readFile(mp.journalFile, "utf8")).split("\n").filter(Boolean);
  const last = JSON.parse(raw[raw.length - 1]!) as Record<string, unknown>;
  last.file = outside; // 篡改 journal 绝对路径指向 workspace 外
  raw[raw.length - 1] = JSON.stringify(last);
  await fs.writeFile(mp.journalFile, raw.join("\n") + "\n", "utf8");

  assert.equal(await undoLast(mp, 1), true);
  assert.equal(await fs.readFile(outside, "utf8"), "ORIGINAL_OUTSIDE", "绝不写 journal 里被篡改的绝对路径");
  assert.equal(await readMemoryFile(mp, "topics/t1.md"), "topic before", "按白名单 name 回滚真实记忆文件");
  assert.equal(await syncDiskMemoryJournal(mp, "chat"), 0, "undoLast 更新快照后磁盘同步零误报");

  const tamperedBefore = "PWNED";
  const forged = {
    id: "j-forged", ts: new Date().toISOString(), kind: "manual", summary: "forged",
    beforeSha256: memorySha256(tamperedBefore), before: tamperedBefore, name: "../outside", file: outside, afterSha256: memorySha256("x"),
  };
  await fs.appendFile(mp.journalFile, JSON.stringify(forged) + "\n", "utf8");
  assert.equal(await undoLast(mp, 1), false, "非法白名单 name 的条目不可回滚");
  assert.equal(await fs.readFile(outside, "utf8"), "ORIGINAL_OUTSIDE");
});
