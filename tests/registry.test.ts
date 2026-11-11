import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createBot, listBots, updateBot } from "../server/registry.ts";
import { botSchemaWithIronLaws } from "../shared/bot-schema.ts";

function tmpRoot() {
  return fs.mkdtemp(path.join(os.tmpdir(), "bp-reg-"));
}

function botInput(over: Record<string, unknown> = {}) {
  return {
    id: "bot-1",
    name: "B",
    provider: "omp",
    model: "custom-gateway/glm-5.3-flash",
    createdAt: "2026-11-11T00:00:00.000Z",
    updatedAt: "2026-11-11T00:00:00.000Z",
    ...over,
  } as never;
}

test("铁律 2：routines ≤20、id 唯一、cron 间隔 ≥15min（create/update 双路径）", async () => {
  const dir = await tmpRoot();
  await assert.rejects(
    () => createBot(dir, botInput({ routines: Array.from({ length: 21 }, (_, i) => ({ id: `r${i}`, name: `r${i}`, prompt: "p", schedule: { daily: { time: "09:00", weekdays: [1] } } })) }) as never),
    /铁律 2|超过 20/,
  );
  await assert.rejects(
    () => createBot(dir, botInput({ routines: [
      { id: "dup", name: "a", prompt: "p", schedule: { daily: { time: "09:00", weekdays: [1] } } },
      { id: "dup", name: "b", prompt: "p", schedule: { daily: { time: "10:00", weekdays: [1] } } },
    ] }) as never),
    /routine id 重复/,
  );
  await assert.rejects(
    () => createBot(dir, botInput({ routines: [{ id: "fast", name: "每分钟", prompt: "p", schedule: { cron: { expr: "* * * * *" } } }] }) as never),
    /15min/,
  );
  const bot = await createBot(dir, botInput({ routines: [{ id: "ok", name: "合规", prompt: "p", schedule: { cron: { expr: "0 9 * * 1-5" } } }] }));
  await assert.rejects(
    () => updateBot(dir, { id: bot.id, routines: [{ id: "fast2", name: "每分钟", prompt: "p", schedule: { cron: { expr: "*/5 * * * *" } } }] } as never, bot.revision),
    /15min/,
  );
  assert.equal(botSchemaWithIronLaws.safeParse(bot).success, true);
});

test("L8：坏 JSON bot 文件被跳过且不影响其它 bot", async () => {
  const dir = await tmpRoot();
  await createBot(dir, botInput({ id: "good" }));
  await fs.writeFile(path.join(dir, "broken.json"), "{bad json");
  const rows = await listBots(dir, {});
  assert.equal(rows.length, 1);
  assert.equal(rows[0].bot.id, "good");
});

test("B·复核 3.3：corrupt 文件拒绝 create 覆盖（数据损失守卫）", async () => {
  const dir = await tmpRoot();
  await fs.writeFile(path.join(dir, "bot-x.json"), "{corrupt");
  await assert.rejects(
    () => createBot(dir, botInput({ id: "bot-x" }) as never),
    /不可解析.*拒绝静默覆盖|拒绝静默覆盖/,
  );
  // 文件保持原样（诊断线索不丢）
  const raw = await fs.readFile(path.join(dir, "bot-x.json"), "utf8");
  assert.equal(raw, "{corrupt");
});

test("B·复核 B3：cron 闰年全年枚举闭合 dom/month 绕过（advisor 实测样例）", () => {
  for (const expr of ["*/1 * 8 * *", "*/1 * * 3 *", "*/1 * 29 2 *"]) {
    const r = botSchemaWithIronLaws.safeParse(botInput({ routines: [{ id: "r", name: "n", prompt: "p", schedule: { cron: { expr } } }] }) as never);
    assert.equal(r.success, false, `${expr} 必须拒绝（绕过铁律 2）`);
  }
  const sparse = botSchemaWithIronLaws.safeParse(botInput({ routines: [{ id: "m", name: "月度", prompt: "p", schedule: { cron: { expr: "0 0 1 * *" } } }] }) as never);
  assert.equal(sparse.success, true, "月度稀疏合法放行");
  const never = botSchemaWithIronLaws.safeParse(botInput({ routines: [{ id: "n", name: "永不", prompt: "p", schedule: { cron: { expr: "0 0 30 2 *" } } }] }) as never);
  assert.equal(never.success, false, "2 月 30 日永不触发 → 拒绝静默死 routine");
});
