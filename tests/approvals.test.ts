import assert from "node:assert/strict";
import fsSync from "node:fs";
import { test } from "node:test";
import os from "node:os";
import path from "node:path";
import { tailLines } from "../server/audit.ts";
import type { ProposalInput } from "../shared/ports.ts";

// approvals/<botId>/<cardId>.json 落 dataRoot（随 PASEO_HOME）——先换隔离 HOME 再动态 import。
process.env.PASEO_HOME = fsSync.mkdtempSync(path.join(os.tmpdir(), "bots-plus-approvals-"));
const { ApprovalService } = await import("../server/approvals.ts");
const { dataRoot } = await import("../server/paths.ts");

let seq = 0;
const input = (kind: ProposalInput["kind"] = "memory-write"): ProposalInput => {
  seq += 1;
  return { botId: `bot_w3_${seq}`, kind, title: `提案 ${seq}`, body: "正文" };
};

const newService = (timelineAppend?: ConstructorParameters<typeof ApprovalService>[0]["timelineAppend"]) => {
  const auditDir = fsSync.mkdtempSync(path.join(os.tmpdir(), "bots-plus-audit-"));
  return { svc: new ApprovalService({ auditDir, timelineAppend }), auditDir };
};

async function auditRows(auditDir: string): Promise<Array<{ actor?: string; action?: string; payload?: { cardId?: string; approve?: boolean; botId?: string } }>> {
  const lines = await tailLines(auditDir, 50);
  return lines.map((l) => JSON.parse(l));
}

const readCard = (botId: string, cardId: string) =>
  JSON.parse(fsSync.readFileSync(path.join(dataRoot, "approvals", botId, `${cardId}.json`), "utf8"));

test("propose：卡落控制面 pending，cardId=card-<ts36>，timelineAppend 缺省跳过", async () => {
  const { svc } = newService();
  const input1 = input();
  const card = await svc.propose(input1);
  assert.match(card.cardId, /^card-[0-9a-z]+$/);
  assert.ok(!Number.isNaN(Date.parse(card.createdAt)));
  const file = path.join(dataRoot, "approvals", input1.botId, `${card.cardId}.json`);
  assert.ok(fsSync.existsSync(file), "卡文件应在 approvals/<botId>/ 下");
  const stored = readCard(input1.botId, card.cardId);
  assert.equal(stored.status, "pending");
  assert.deepEqual(stored.input, input1);
  const pend = await svc.pending();
  assert.ok(pend.some((c) => c.cardId === card.cardId));
});

test("propose：提供 timelineAppend 时回传 botId/cardId/title/body", async () => {
  const captured: Array<{ botId: string; cardId: string; title: string; body: string }> = [];
  const { svc } = newService(async (row) => {
    captured.push(row);
  });
  const input1 = input("flag-promotion");
  const card = await svc.propose(input1);
  assert.deepEqual(captured, [{ botId: input1.botId, cardId: card.cardId, title: input1.title, body: input1.body }]);
});

test("propose：审计行存在 actor=approvals action=propose", async () => {
  const { svc, auditDir } = newService();
  const input1 = input();
  const card = await svc.propose(input1);
  const rows = await auditRows(auditDir);
  const row = rows.find((r) => r.actor === "approvals" && r.action === "propose");
  assert.ok(row, "应存在 propose 审计行");
  assert.equal(row.payload?.cardId, card.cardId);
  assert.equal(row.payload?.botId, input1.botId);
});

test("decide approve：applied=true，卡置 approved，审计 decide 行存在", async () => {
  const { svc, auditDir } = newService();
  const input1 = input();
  const card = await svc.propose(input1);
  const result = await svc.decide(card.cardId, true, "同意");
  assert.deepEqual(result, { applied: true, status: "applied" });
  const stored = readCard(input1.botId, card.cardId);
  assert.equal(stored.status, "approved");
  assert.ok(typeof stored.decidedAt === "string");
  assert.equal(stored.note, "同意");
  const rows = await auditRows(auditDir);
  const row = rows.find((r) => r.actor === "approvals" && r.action === "decide");
  assert.ok(row, "应存在 decide 审计行");
  assert.equal(row.payload?.cardId, card.cardId);
  assert.equal(row.payload?.approve, true);
});

test("decide reject：applied=false、status=rejected，卡置 rejected", async () => {
  const { svc } = newService();
  const input1 = input();
  const card = await svc.propose(input1);
  assert.deepEqual(await svc.decide(card.cardId, false), { applied: false, status: "rejected" });
  const stored = readCard(input1.botId, card.cardId);
  assert.equal(stored.status, "rejected");
});

test("decide 未知卡：not-found（不再抛错炸 RPC 面）", async () => {
  const { svc } = newService();
  assert.deepEqual(await svc.decide("card-missing", true), { applied: false, status: "not-found" });
});

test("重复 decide 幂等：already-decided、状态不变、不追加审计", async () => {
  const { svc, auditDir } = newService();
  const input1 = input();
  const card = await svc.propose(input1);
  await svc.decide(card.cardId, true);
  const decideCount = () =>
    auditRows(auditDir).then((rows) => rows.filter((r) => r.action === "decide").length);
  assert.equal(await decideCount(), 1);
  assert.deepEqual(await svc.decide(card.cardId, false), { applied: false, status: "already-decided" });
  assert.equal(readCard(input1.botId, card.cardId).status, "approved");
  assert.equal(await decideCount(), 1, "重复 decide 不应追加审计行");
});

test("pending()：跨 bot 列出全部 pending，已决卡不在列", async () => {
  const { svc } = newService();
  const a = await svc.propose(input());
  const b = await svc.propose(input("fix-script"));
  await svc.decide(a.cardId, true);
  const pend = await svc.pending();
  assert.equal(pend.find((c) => c.cardId === a.cardId), undefined);
  const found = pend.find((c) => c.cardId === b.cardId);
  assert.ok(found, "pending 卡应列出");
  assert.equal(found?.status, "pending");
  assert.equal(found?.input.kind, "fix-script");
  assert.equal(found?.input.body, "正文", "pending 卡必须携带 body（审批依据，C⑦ 复核）");
});

test("同毫秒连续 propose 不撞 cardId", async () => {
  const { svc } = newService();
  const first = await svc.propose(input());
  const second = await svc.propose(input());
  assert.notEqual(first.cardId, second.cardId);
});

test("propose：botId 即路径段——穿越形态被拒且零审计零落盘（advisor 11-11 低危·防御纵深）", async () => {
  const { svc, auditDir } = newService();
  for (const bad of ["../../evil", "a/b"]) {
    await assert.rejects(
      () => svc.propose({ botId: bad, kind: "custom", title: "t", body: "b" }),
      /非法 botId/,
      `propose 拒绝 ${bad}`,
    );
  }
  // 守卫在审计先于动作链之前：拒绝路径不产审计行、不建卡目录
  const rows = await auditRows(auditDir);
  assert.equal(rows.filter((r) => r.action === "propose").length, 0);
  const approvalsRoot = path.join(dataRoot, "approvals");
  const dirs = fsSync.existsSync(approvalsRoot) ? fsSync.readdirSync(approvalsRoot) : [];
  assert.equal(dirs.some((d) => d.includes("/") || d.includes("..")), false, "approvals/ 下无穿越目录");
});
