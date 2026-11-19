/** F12/F14 技能共享库评审门测试（tmp libraryDir）。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  addSkill,
  disableSkill,
  enableSkill,
  learnCapture,
  listSkills,
  reviewSkill,
  sha256File,
  type SkillEntry,
} from "../server/library.ts";
import { readJson } from "../server/storage.ts";

function tmp() {
  return fs.mkdtemp(path.join(os.tmpdir(), "bp-lib-"));
}

test("评审门：add→list 默认关→enable 抛错→review→enable 成功→disable", async () => {
  const dir = await tmp();
  const body = "# 部署检查\n\n1. 跑测试\n2. 构建\n";
  const entry = await addSkill(dir, { id: "deploy-check", title: "部署检查", body });

  assert.equal(entry.enabled, false);
  assert.equal(entry.reviewedSha, null);
  assert.equal(entry.bodyPath, path.join("skills", "deploy-check", "skill.md"));
  assert.equal(await fs.readFile(path.join(dir, entry.bodyPath), "utf8"), body);
  assert.equal(entry.sha256, await sha256File(path.join(dir, entry.bodyPath)));
  const meta = await readJson<SkillEntry>(path.join(dir, "skills", "deploy-check", "meta.json"));
  assert.equal(meta?.enabled, false);
  const index = await readJson<SkillEntry[]>(path.join(dir, "library.json"));
  assert.deepEqual(
    index?.map((s) => [s.id, s.enabled]),
    [["deploy-check", false]],
  );

  assert.deepEqual(
    (await listSkills(dir)).map((s) => [s.id, s.enabled]),
    [["deploy-check", false]],
  );

  await assert.rejects(() => enableSkill(dir, "deploy-check"), /评审门/);

  const reviewed = await reviewSkill(dir, "deploy-check");
  assert.equal(reviewed.reviewedSha, entry.sha256);

  await enableSkill(dir, "deploy-check");
  assert.equal((await listSkills(dir)).find((s) => s.id === "deploy-check")?.enabled, true);

  await disableSkill(dir, "deploy-check");
  assert.equal((await listSkills(dir)).find((s) => s.id === "deploy-check")?.enabled, false);
});

test("评审门：篡改 skill.md 后 review/enable 抛错（sha 不符），恢复后可过", async () => {
  const dir = await tmp();
  const body = "原始正文";
  await addSkill(dir, { id: "greet", title: "问候", body });
  await reviewSkill(dir, "greet");

  await fs.writeFile(path.join(dir, "skills", "greet", "skill.md"), "篡改后的正文", "utf8");
  await assert.rejects(() => reviewSkill(dir, "greet"), /不一致/);
  await assert.rejects(() => enableSkill(dir, "greet"), /评审门/);

  await fs.writeFile(path.join(dir, "skills", "greet", "skill.md"), body, "utf8");
  await reviewSkill(dir, "greet");
  await enableSkill(dir, "greet");
  const found = (await listSkills(dir)).find((s) => s.id === "greet");
  assert.ok(found);
  assert.equal(found.enabled, true);
});

test("learnCapture：默认关 + learn/ 前缀 + 未评审不可启用", async () => {
  const dir = await tmp();
  const body = "1. 清理 dist\n2. 重跑测试\n";
  const entry = await learnCapture(dir, { botId: "bot-1", title: "发布后清理", body });

  assert.equal(entry.enabled, false);
  assert.equal(entry.reviewedSha, null);
  assert.ok(entry.title.startsWith("learn/"), entry.title);
  assert.ok(entry.id.startsWith("learn-"), entry.id);
  assert.equal(await fs.readFile(path.join(dir, entry.bodyPath), "utf8"), body);
  assert.deepEqual(
    (await listSkills(dir)).map((s) => [s.id, s.enabled]),
    [[entry.id, false]],
  );
  await assert.rejects(() => enableSkill(dir, entry.id), /评审门/);
});

test("重复 id 抛错；未知 id 抛错", async () => {
  const dir = await tmp();
  await addSkill(dir, { id: "dup", title: "第一份", body: "a" });
  await assert.rejects(() => addSkill(dir, { id: "dup", title: "第二份", body: "b" }), /已存在/);
  await assert.rejects(() => reviewSkill(dir, "ghost"), /不存在/);
  await assert.rejects(() => enableSkill(dir, "ghost"), /不存在/);
  await assert.rejects(() => disableSkill(dir, "ghost"), /不存在/);
  await assert.rejects(() => addSkill(dir, { id: "../evil", title: "穿越", body: "x" }), /非法技能 id/, "P3-1：SAFE_ID 单源守卫（shared/bot-schema.ts）");
});
