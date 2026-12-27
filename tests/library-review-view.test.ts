/** 批 B 库评审闭环：listSkillsDetailed / mcpReviewCurrent 状态真实性 + wire 输出 schema 校验。 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { addSkill, enableSkill, listSkillsDetailed, materializeSkills, reviewSkill } from "../server/library.ts";
import { addMcp, listMcp, mcpReviewCurrent, reviewMcp, setMcpEnabled } from "../server/library-mcp.ts";
import { libraryMcpListRpc, librarySkillsListRpc } from "../shared/contracts.ts";

function tmp() {
  return fs.mkdtemp(path.join(os.tmpdir(), "bp-review-"));
}

test("技能 reviewCurrent：评审后 true；启用后改盘 → enabled 仍 true 但 reviewCurrent=false 且 materialize 不注入新内容", async () => {
  const dir = await tmp();
  await addSkill(dir, { id: "my-skill", title: "T", description: "d", body: "v1 body" });
  let list = await listSkillsDetailed(dir);
  assert.equal(list[0].reviewCurrent, false);
  assert.ok(list[0].body.includes("v1 body"), "评审前可读到正文供查看");

  await reviewSkill(dir, "my-skill");
  list = await listSkillsDetailed(dir);
  assert.equal(list[0].reviewCurrent, true);
  await enableSkill(dir, "my-skill");

  // 外部篡改库文件：启用标记不变，但实际复验不通过
  const skillFile = path.join(dir, "skills", "my-skill", "SKILL.md");
  await fs.writeFile(skillFile, "tampered content");
  list = await listSkillsDetailed(dir);
  assert.equal(list[0].enabled, true);
  assert.equal(list[0].reviewCurrent, false, "内容漂移必须反映为 reviewCurrent=false");
  assert.ok(list[0].body.includes("tampered"), "UI 正文预览展示的是当前磁盘真实内容");

  const ws = path.join(dir, "ws");
  await materializeSkills(dir, ws);
  const wsCopy = await fs.readFile(path.join(ws, ".claude", "skills", "my-skill", "SKILL.md"), "utf8").catch(() => "");
  assert.ok(!wsCopy.includes("tampered"), "未评审的新内容绝不进 bot workspace");

  // 安全门不放宽：reviewSkill 仍拒篡改登记（提示需重新导入）——UI 把原因如实弹给用户
  await assert.rejects(() => reviewSkill(dir, "my-skill"), /需重新导入/);

  // wire schema 接受 listSkillsDetailed 返回（含 body 与 reviewCurrent）
  const parsed = librarySkillsListRpc.output.parse({ skills: list });
  assert.equal(parsed.skills[0].reviewCurrent, false);
  assert.equal(parsed.skills[0].body.includes("tampered"), true);
  await fs.rm(dir, { recursive: true, force: true });
});

test("MCP reviewCurrent：漂移后 false 但可直接重审恢复（与 skill 防篡改路径不同，闭环通）", async () => {
  const dir = await tmp();
  await addMcp(dir, { id: "mcp-a", title: "A", transport: "stdio", command: "npx pkg", pin: "1.0.0" });
  const row = (await listMcp(dir))[0];
  assert.equal(mcpReviewCurrent(row), false);

  await reviewMcp(dir, "mcp-a");
  await setMcpEnabled(dir, "mcp-a", true);
  // 配置无变化时 reviewCurrent=true
  const okRow = (await listMcp(dir))[0];
  assert.equal(mcpReviewCurrent(okRow), true);

  // 文件被手改：enabled=true 但 reviewCurrent=false（buildLibraryMcpServers 也会跳过 review-stale）
  const f = path.join(dir, "mcp", "mcp-a.json");
  const raw = JSON.parse(await fs.readFile(f, "utf8"));
  raw.pin = "2.0.0";
  await fs.writeFile(f, JSON.stringify(raw));
  const staleRow = (await listMcp(dir))[0];
  assert.equal(staleRow.enabled, true);
  assert.equal(mcpReviewCurrent(staleRow), false);

  // 直接重审恢复（无需先停用）：reviewCurrent=true
  await reviewMcp(dir, "mcp-a");
  const restored = (await listMcp(dir))[0];
  assert.equal(mcpReviewCurrent(restored), true);
  assert.equal(restored.enabled, true, "重审后保持启用，无需停用再启用");

  // wire schema 接受
  const wire = libraryMcpListRpc.output.parse({ servers: restored ? [{ ...restored, reviewCurrent: mcpReviewCurrent(restored), secretConfigured: { env: [], headers: [] } }] : [] });
  assert.equal(wire.servers[0].reviewCurrent, true);
  await fs.rm(dir, { recursive: true, force: true });
});

test("listSkillsDetailed 对越界 bodyPath 不读外部文件、返回空 body 且 reviewCurrent=false", async () => {
  const dir = await tmp();
  await addSkill(dir, { id: "safe-id", title: "T", body: "b" });
  const idxPath = path.join(dir, "library.json");
  const idx = JSON.parse(await fs.readFile(idxPath, "utf8"));
  idx[0].bodyPath = "../outside.md";
  await fs.writeFile(idxPath, JSON.stringify(idx));
  await fs.writeFile(path.join(dir, "outside.md"), "SECRET");
  const list = await listSkillsDetailed(dir);
  assert.equal(list[0].body, "");
  assert.equal(list[0].reviewCurrent, false);
  await fs.rm(dir, { recursive: true, force: true });
});
