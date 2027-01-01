/** P2b outbox 写层测试：seq 单调/有界修剪（200 条+7 天）/0600 权限/allowlist 白名单/title 截断/失败频控/坏文件容错。 */
import assert from "node:assert/strict";
import fsSync from "node:fs";
import { after, beforeEach, test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { botsPlusOutboxV1, OUTBOX_CONTRACT_VERSION, OUTBOX_MAX_ENTRIES } from "../shared/bots-contract.ts";

// H2/D5：outboxFile 统一取 paths.contractDir（模块加载期读取 PASEO_HOME），必须先隔离 env 再加载模块，故动态导入。
const home = fsSync.mkdtempSync(path.join(os.tmpdir(), "bp-outbox-home-"));
process.env.PASEO_HOME = home;
const { _appendEntry, _prune, _readOutboxAt, _resetFailureDedupeForTest, _resetPermissionNotifiedForTest, notifyApproval, notifyDecisionReceipt, notifyPermission, notifyRoutineFailure, outboxFile, permissionRefOf, readOutboxSafe } = await import("../server/outbox.ts");
const { contractDir, dataRoot } = await import("../server/paths.ts");

after(() => {
  fsSync.rmSync(home, { recursive: true, force: true });
});
beforeEach(async () => {
  await fs.rm(outboxFile(), { force: true });
  _resetFailureDedupeForTest();
  _resetPermissionNotifiedForTest();
});

function tmpRoot() {
  return fs.mkdtemp(path.join(os.tmpdir(), "bp-outbox-data-"));
}

test("notifyApproval：落盘 0600+契约可解析+白名单字段（无 body/input 类键）", async () => {
  const dir = await tmpRoot();
  await notifyApproval(dir, { botId: "b1", botName: "Probe", cardId: "card-1", title: "审批：memory-write", expiresAt: "2026-11-14T00:00:00.000Z" });
  const file = outboxFile(dir);
  const stat = await fs.stat(file);
  assert.equal(stat.mode & 0o777, 0o600, "outbox 必须 0600");
  const doc = botsPlusOutboxV1.parse(await fs.readFile(file, "utf8").then(JSON.parse));
  assert.equal(doc.seq, 1);
  assert.equal(doc.entries[0]!.kind, "approval-notify");
  assert.equal(doc.entries[0]!.ref, "card-1");
  assert.deepEqual(Object.keys(doc.entries[0]!).sort(), ["agentId", "botId", "botName", "expiresAt", "failures", "kind", "ref", "routineId", "seq", "title", "ts"], "字段=白名单封闭集");
});

test("seq 单调递增；title 超长截断 120", async () => {
  const dir = await tmpRoot();
  await notifyApproval(dir, { botId: "b1", botName: "B", cardId: "c1", title: "t1", expiresAt: null });
  const long = "x".repeat(300);
  await notifyApproval(dir, { botId: "b1", botName: "B", cardId: "c2", title: long, expiresAt: null });
  const doc = await _readOutboxAt(outboxFile(dir));
  assert.deepEqual(doc.entries.map((e) => e.seq), [1, 2]);
  assert.equal(doc.entries[1]!.title.length, 120);
});

test("_prune：条数上限（seq 最旧先出）+7 天过期丢弃", () => {
  const now = Date.now();
  const mk = (seq: number, ageDays = 0) => ({
    seq, kind: "approval-notify" as const, botId: "b", botName: "B", ref: `c${seq}`, title: "t", agentId: null, routineId: null, failures: null, expiresAt: null,
    ts: new Date(now - ageDays * 86_400_000).toISOString(),
  });
  const many = Array.from({ length: OUTBOX_MAX_ENTRIES + 5 }, (_, i) => mk(i + 1));
  const pruned = _prune(many, now);
  assert.equal(pruned.length, OUTBOX_MAX_ENTRIES);
  assert.equal(pruned[0]!.seq, 6, "最旧 5 条被裁");
  const expired = _prune([mk(1, 8), mk(2, 3)], now);
  assert.deepEqual(expired.map((e) => e.seq), [2], "超 7 天丢弃");
});

test("notifyRoutineFailure：频控 1h（第二次 false 且不写）；_reset 后可再写", async () => {
  const dir = await tmpRoot();
  _resetFailureDedupeForTest();
  assert.equal(await notifyRoutineFailure(dir, { botId: "b1", botName: "B", routineId: "r1", failures: 3 }), true);
  assert.equal(await notifyRoutineFailure(dir, { botId: "b1", botName: "B", routineId: "r1", failures: 4 }), false, "1h 内去重");
  const doc = await _readOutboxAt(outboxFile(dir));
  assert.equal(doc.entries.length, 1);
  assert.equal(doc.entries[0]!.failures, 3);
  _resetFailureDedupeForTest();
  assert.equal(await notifyRoutineFailure(dir, { botId: "b1", botName: "B", routineId: "r1", failures: 5 }), true);
});

test("readOutboxSafe：缺文件→空；坏 JSON→null 不抛；写路径遇坏文件 fail-fast（调用方降级）", async () => {
  const dir = await tmpRoot();
  const empty = await readOutboxSafe(dir);
  assert.deepEqual(empty, { seq: 0, entries: [] });
  const file = outboxFile(dir);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, "{broken", "utf8");
  assert.equal(await readOutboxSafe(dir), null, "探针路径容错");
  // 写路径（_appendEntry）遇坏文件 fail-fast 抛出——通知面由调用方 catch 降级（approvals notifyOutbox .catch）。
  await assert.rejects(() => _appendEntry(file, { kind: "routine-failure", botId: "b", botName: "B", ref: null, title: "t", agentId: null, routineId: "r", failures: 2, expiresAt: null, ts: new Date().toISOString() }), SyntaxError);
  // 清理共享 contractDir 文件后直写契约可解析
  await fs.rm(file, { force: true });
  const dir2 = await tmpRoot();
  await _appendEntry(outboxFile(dir2), { kind: "routine-failure", botId: "b", botName: "B", ref: null, title: "t", agentId: null, routineId: "r", failures: 2, expiresAt: null, ts: new Date().toISOString() });
  const doc = botsPlusOutboxV1.parse(await fs.readFile(outboxFile(dir2), "utf8").then(JSON.parse));
  assert.equal(doc.seq, 1);
});

test("P1-1：旧 outbox 条目无 agentId 键 → 契约仍可解析（nullable 必在键=上轮生产回归根因，勿复发）", () => {
  const legacy = {
    version: OUTBOX_CONTRACT_VERSION,
    seq: 1,
    entries: [{
      seq: 1, kind: "approval-notify", botId: "b", botName: "B", ref: "card-1", title: "t",
      routineId: null, failures: null, expiresAt: null, ts: "2026-11-14T00:00:00.000Z",
    }],
  };
  const doc = botsPlusOutboxV1.parse(legacy);
  assert.equal(doc.entries[0]!.ref, "card-1");
  assert.equal(doc.entries[0]!.agentId, undefined, "缺键=undefined 而非解析失败");
});

test("notifyPermission（P2c）：0600+ref=requestId 含冒号+文本清洗+同 requestId 频控+expiresAt 透传", async () => {
  const dir = await tmpRoot();
  _resetPermissionNotifiedForTest();
  const expiresAt = new Date(Date.now() + 300_000).toISOString();
  const input = { botId: "b1", botName: "Lv Bot\n二号", agentId: "agent-9", requestId: "omp:permission:ns:3", tool: "write_file", expiresAt };
  assert.equal(await notifyPermission(dir, input), true);
  assert.equal(await notifyPermission(dir, { ...input }), false, "同 requestId 频控：不重发");
  assert.equal(await notifyPermission(dir, { ...input, requestId: "omp:permission:ns:4" }), true);
  const doc = await _readOutboxAt(outboxFile(dir));
  assert.equal(doc.entries.length, 2, "频控后仅新 requestId 落盘");
  const e = doc.entries[0]!;
  assert.equal(e.kind, "permission-notify");
  assert.equal(e.ref, "omp:permission:ns:3", "P1-5：requestId 含冒号完整入 ref");
  assert.equal(e.agentId, "agent-9");
  assert.equal(e.title, "Allow tool: write_file");
  assert.equal(e.botName, "Lv Bot二号", "P2-c：换行清洗");
  assert.equal(e.expiresAt, expiresAt, "5min TTL 由调用方传入透传");
  assert.equal((await fs.stat(outboxFile(dir))).mode & 0o777, 0o600);
});

test("P2-b：写失败不记频控（可重试）+ 频控集 >100 清最旧", async () => {
  const dir = await tmpRoot();
  _resetPermissionNotifiedForTest();
  const file = outboxFile(dir);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, "{broken", "utf8");
  const input = { botId: "b1", botName: "B", agentId: "a", requestId: "omp:permission:retry:1", tool: "t", expiresAt: new Date(Date.now() + 300_000).toISOString() };
  await assert.rejects(() => notifyPermission(dir, input), SyntaxError, "坏文件 fail-fast");
  await fs.rm(file);
  assert.equal(await notifyPermission(dir, input), true, "写失败未污染频控：重试成功落盘");
  for (let i = 0; i < 100; i++) {
    await notifyPermission(dir, { ...input, requestId: `omp:permission:fill:${i}` });
  }
  assert.equal(await notifyPermission(dir, input), true, "最旧频控条目淘汰后可重发");
  const doc = await _readOutboxAt(file);
  assert.equal(doc.entries.length, 102, "1+100+重发 1=102 条落盘");
});

test("C1：deny 回执文案「已拒绝」非「未生效」；allow 未 applied=未生效；allow applied=已执行", async () => {
  const dir = await tmpRoot();
  await notifyDecisionReceipt(dir, { botId: "b1", botName: "B", ref: "card-1", behavior: "deny", applied: false });
  await notifyDecisionReceipt(dir, { botId: "b1", botName: "B", ref: "card-1", behavior: "allow", applied: false });
  await notifyDecisionReceipt(dir, { botId: "b1", botName: "B", ref: "card-2", behavior: "allow", applied: true });
  const doc = await _readOutboxAt(outboxFile(dir));
  assert.equal(doc.entries[0]!.title, "拒绝 card-1（已拒绝）");
  assert.equal(doc.entries[1]!.title, "批准 card-1（未生效）");
  assert.equal(doc.entries[2]!.title, "批准 card-2（已执行）");
});

test("P3-9：approval-notify/decision-receipt/routine-failure 的 botName/title/ref 过 sanitizeNotifyText", async () => {
  const dir = await tmpRoot();
  _resetFailureDedupeForTest();
  await notifyApproval(dir, { botId: "b1", botName: "B\not\u0007x", cardId: "card-1", title: "审批：memory\r\nwrite\u001b[0m", expiresAt: "2026-11-14T00:00:00.000Z" });
  await notifyRoutineFailure(dir, { botId: "b1", botName: "B\tab", routineId: "r1", failures: 3 });
  await notifyDecisionReceipt(dir, { botId: "b1", botName: "B\u0000z", ref: "card-1\n尾随", behavior: "allow", applied: true });
  const doc = await _readOutboxAt(outboxFile(dir));
  const approval = doc.entries.find((e) => e.kind === "approval-notify")!;
  assert.equal(approval.botName, "Botx", "换行/控制字符剔除");
  assert.equal(approval.title, "审批：memorywrite[0m", "title 同口径清洗（ESC 剔除，[0m 字面保留）");
  const failure = doc.entries.find((e) => e.kind === "routine-failure")!;
  assert.equal(failure.botName, "Bab");
  const receipt = doc.entries.find((e) => e.kind === "decision-receipt")!;
  assert.equal(receipt.botName, "Bz");
  assert.equal(receipt.ref, "card-1尾随", "ref 先清洗再拼 title");
  assert.equal(receipt.title, "批准 card-1尾随（已执行）");
});

test("P3-3：{seq:0} 回退（缺文件）→ console.warn；坏文件探针 → 告警；写路径仍 fail-fast 不回退", async () => {
  const dir = await tmpRoot();
  const warns: unknown[][] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => { warns.push(args); };
  try {
    const empty = await readOutboxSafe(dir);
    assert.deepEqual(empty, { seq: 0, entries: [] }, "缺文件仍回退空 outbox（行为不变）");
    assert.equal(warns.length, 1, "缺文件回退 {seq:0} 必须告警（读方 watermark 会吞回退后条目）");
    assert.match(String(warns[0]?.[0]), /seq 从 0 重建/);
    const file = outboxFile(dir);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, "{broken", "utf8");
    assert.equal(await readOutboxSafe(dir), null, "坏文件探针仍 null（不抛）");
    assert.equal(warns.length, 2, "坏文件探针告警（不再静默）");
    await assert.rejects(
      () => _appendEntry(file, { kind: "routine-failure", botId: "b", botName: "B", ref: null, title: "t", agentId: null, routineId: "r", failures: 2, expiresAt: null, ts: new Date().toISOString() }),
      SyntaxError,
      "写路径保持 fail-fast（C 批契约：不静默回退 {seq:0} 覆写）",
    );
  } finally {
    console.warn = origWarn;
  }
});

test("H1 并发 appendEntry：串行化后无丢条目、seq 严格递增", async () => {
  const dir = await tmpRoot();
  const file = outboxFile(dir);
  await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      _appendEntry(file, { kind: "routine-failure", botId: "b", botName: "B", ref: null, title: `t${i}`, agentId: null, routineId: "r", failures: i, expiresAt: null, ts: new Date().toISOString() }),
    ),
  );
  const doc = await _readOutboxAt(file);
  assert.equal(doc.entries.length, 12, "12 个并发追加全部落盘");
  assert.deepEqual(doc.entries.map((e) => e.seq), Array.from({ length: 12 }, (_, i) => i + 1), "seq 严格 1..12");
  assert.equal(doc.seq, 12);
});

test("L4 失败频控按 bot/routine：不同 routine 不互相吞通知", async () => {
  const dir = await tmpRoot();
  _resetFailureDedupeForTest();
  assert.equal(await notifyRoutineFailure(dir, { botId: "b1", botName: "B", routineId: "r1", failures: 2 }), true);
  assert.equal(await notifyRoutineFailure(dir, { botId: "b1", botName: "B", routineId: "r2", failures: 2 }), true, "不同 routine 不被 1h 频控吞掉");
  assert.equal(await notifyRoutineFailure(dir, { botId: "b2", botName: "B", routineId: "r1", failures: 2 }), true, "不同 bot 同名 routine 不被吞");
  assert.equal(await notifyRoutineFailure(dir, { botId: "b1", botName: "B", routineId: "r1", failures: 3 }), false, "同键 1h 内去重");
});

test("H2/D5：outboxFile 落 contractDir（非 dataRoot/../bots-contract 硬拼）", () => {
  assert.equal(outboxFile(), path.join(contractDir, "bots-plus-outbox.json"));
  assert.equal(outboxFile(path.join(os.tmpdir(), "other-data")), path.join(contractDir, "bots-plus-outbox.json"));
  assert.equal(contractDir, path.join(path.dirname(dataRoot), "bots-contract"));
});

test("permissionRefOf：≤64 原样；>64 哈希摘要（perm_+40hex=44 位合法字符）", async () => {
  const short = "omp:permission:ns:42";
  assert.equal(permissionRefOf(short), short);
  const long = `omp:permission:${"x".repeat(120)}:1`;
  const ref = permissionRefOf(long);
  assert.equal(ref, permissionRefOf(long), "同 requestId 摘要稳定");
  assert.match(ref, /^perm_[0-9a-f]{40}$/);
  assert.notEqual(ref, permissionRefOf(`${long}2`));
  const dir = await tmpRoot();
  _resetPermissionNotifiedForTest();
  const results = await Promise.all(Array.from({ length: 10 }, () => notifyPermission(dir, {
    botId: "b1", botName: "B", agentId: "a1", requestId: long, tool: "write_file", expiresAt: new Date(Date.now() + 60_000).toISOString(),
  })));
  assert.equal(results.filter(Boolean).length, 1, "L1 并发查重+落盘原子：10 并发恰 1 次 true");
  const doc = await _readOutboxAt(outboxFile(dir));
  assert.equal(doc.entries.length, 1);
  assert.equal(doc.entries[0]!.ref, ref);
  assert.ok(ref.length <= 64);
});
