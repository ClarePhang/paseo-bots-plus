/** P2b outbox 写层测试：seq 单调/有界修剪（200 条+7 天）/0600 权限/allowlist 白名单/title 截断/失败频控/坏文件容错。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { botsPlusOutboxV1, OUTBOX_MAX_ENTRIES } from "../shared/bots-contract.ts";
import { _appendEntry, _prune, _readOutboxAt, _resetFailureDedupeForTest, notifyApproval, notifyPermission, notifyRoutineFailure, outboxFile, readOutboxSafe } from "../server/outbox.ts";

function tmpRoot() {
  // 生产 dataRoot=$PASEO_HOME/plugin-data/bots-plus（outboxFile 取 ".." 进 plugin-data/bots-contract/）——
  // 测试目录须保同构深度，否则 ".." 会让各测试共享 /tmp/bots-contract 同一文件。
  return fs.mkdtemp(path.join(os.tmpdir(), "bp-outbox-")).then((d) => path.join(d, "plugin-data", "bots-plus"));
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
  // 干净文件上直写契约可解析
  const dir2 = await tmpRoot();
  await _appendEntry(outboxFile(dir2), { kind: "routine-failure", botId: "b", botName: "B", ref: null, title: "t", agentId: null, routineId: "r", failures: 2, expiresAt: null, ts: new Date().toISOString() });
  const doc = botsPlusOutboxV1.parse(await fs.readFile(outboxFile(dir2), "utf8").then(JSON.parse));
  assert.equal(doc.seq, 1);
});

test("notifyPermission（P2c）：0600+ref=requestId+5min TTL+同 requestId 频控一次", async () => {
  const dir = await tmpRoot();
  const input = { botId: "b1", botName: "B", agentId: "agent-9", requestId: "15d008f3f8062b84", tool: "write_file", server: "omp", cls: "write", expiresAt: new Date(Date.now() + 300_000).toISOString() };
  await notifyPermission(dir, input);
  await notifyPermission(dir, { ...input }); // 频控：同 requestId 不重发
  const doc = await _readOutboxAt(outboxFile(dir));
  assert.equal(doc.entries.length, 1, "同 requestId 只发一次");
  const e = doc.entries[0]!;
  assert.equal(e.kind, "permission-notify");
  assert.equal(e.ref, input.requestId);
  assert.equal(e.agentId, "agent-9");
  assert.equal(e.title, "Allow tool: write_file");
  const stat = await fs.stat(outboxFile(dir));
  assert.equal(stat.mode & 0o777, 0o600);
});
