import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { archiveBot, createBot, listBots, updateBot, getBot } from "../server/registry.ts";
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

test("路径消毒：id 即路径段——穿越形态在 registry 各入口被拒（advisor 11-11 低危·防御纵深）", async () => {
  const dir = await tmpRoot();
  for (const bad of ["../evil", "a/b", "..", ".hidden"]) {
    await assert.rejects(() => createBot(dir, botInput({ id: bad }) as never), /非法 bot id/, `createBot 拒绝 ${bad}`);
    await assert.rejects(() => getBot(dir, bad, {}), /非法 bot id/, `getBot 拒绝 ${bad}`);
    await assert.rejects(() => updateBot(dir, { id: bad } as never, 0), /非法 bot id/, `updateBot 拒绝 ${bad}`);
  }
  // 目录外无文件被写出
  const files = await fs.readdir(dir);
  assert.deepEqual(files, []);
});

test("createdAt 建档后不可变：patch 携带 createdAt 不覆盖（advisor 11-11 低危）", async () => {
  const dir = await tmpRoot();
  const bot = await createBot(dir, botInput({}));
  const updated = await updateBot(dir, { id: bot.id, name: "改名", createdAt: "1999-01-01T00:00:00.000Z" } as never, bot.revision);
  assert.equal(updated.createdAt, bot.createdAt);
  assert.equal(updated.name, "改名");
  assert.notEqual(updated.revision, bot.revision);
});

test("routineId 路径段消毒：穿越 id 被 schema 拒绝（advisor 11-18 同批补丁）", async () => {
  const { routineSchema } = await import("../shared/bot-schema.ts");
  const schedule = { daily: { time: "08:50", weekdays: [1, 2, 3, 4, 5] } };
  for (const evil of ["../../escape", "../bots-contract", "a/../b", "."]) {
    const r = routineSchema.safeParse({ id: evil, name: "x", prompt: "y", schedule });
    assert.equal(r.success, false, `穿越 id 应被拒：${evil}`);
  }
  for (const good of ["routine_daily_ok", "daily-1", "x.y_z-9"]) {
    const r = routineSchema.safeParse({ id: good, name: "x", prompt: "y", schedule });
    assert.equal(r.success, true, `合法 id 应通过：${good}`);
  }
});

test("M8：daily.time 非法 / weekdays 空 / once.at 非法日期 → 静默死 routine 拒存（与 cron 同口径）", () => {
  const base = { id: "r", name: "r", prompt: "p" };
  assert.throws(
    () => botSchemaWithIronLaws.parse(botInput({ routines: [{ ...base, schedule: { daily: { time: "25:00", weekdays: [1] } } }] })),
    /daily\.time 非法/,
  );
  assert.throws(
    () => botSchemaWithIronLaws.parse(botInput({ routines: [{ ...base, schedule: { daily: { time: "9:5", weekdays: [1] } } }] })),
    /daily\.time 非法/,
  );
  assert.throws(
    () => botSchemaWithIronLaws.parse(botInput({ routines: [{ ...base, schedule: { daily: { time: "09:00", weekdays: [] } } }] })),
    /永不到点/,
  );
  assert.throws(
    () => botSchemaWithIronLaws.parse(botInput({ routines: [{ ...base, schedule: { once: { at: "not-a-date" } } }] })),
    /once\.at 非法/,
  );
  // 合法形态放行（"9:05" 单数字补齐形态合法；once 合法 ISO）
  botSchemaWithIronLaws.parse(botInput({ routines: [{ ...base, schedule: { daily: { time: "9:05", weekdays: [1] } } }] }));
  botSchemaWithIronLaws.parse(botInput({ routines: [{ ...base, schedule: { once: { at: "2026-12-01T00:00:00Z" } } }] }));
});

test("归档递增 revision，且归档后拒绝更新（M5）", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bp-reg-"));
  const created = await createBot(dir, botInput());
  assert.equal(await archiveBot(dir, created.id), true);
  const after = (await getBot(dir, created.id, {}))!;
  assert.equal(after.bot.revision, created.revision + 1);
  assert.equal(after.bot.archived, true);
  await assert.rejects(() => updateBot(dir, { id: created.id, name: "x" }, after.bot.revision), /已归档/);
});

test("可逆归档：archiveBot 支持恢复归档并恢复可编辑、目标态幂等不空涨 revision、契约 archived 默认 true", async () => {
  const { botsArchiveRpc } = await import("../shared/contracts.ts");
  assert.equal(botsArchiveRpc.input.parse({ id: "b1" }).archived, true, "不传 archived 默认 true 向后兼容");
  assert.equal(botsArchiveRpc.input.parse({ id: "b1", archived: false }).archived, false);
  assert.throws(() => botsArchiveRpc.input.parse({ id: "b1", archived: false, extra: 1 }), "strict 拒未知字段");

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bp-unarch-"));
  const created = await createBot(dir, botInput());
  assert.equal(await archiveBot(dir, created.id, true), true);
  const arch = (await getBot(dir, created.id, {}))!.bot;
  assert.equal(arch.archived, true);
  assert.equal(arch.revision, created.revision + 1);
  await assert.rejects(() => updateBot(dir, { id: created.id, name: "x" }, arch.revision), /已归档/);

  assert.equal(await archiveBot(dir, created.id, false), true, "恢复归档返回 true");
  const restored = (await getBot(dir, created.id, {}))!.bot;
  assert.equal(restored.archived, false);
  assert.equal(restored.revision, arch.revision + 1, "恢复也递增 revision");
  assert.equal(await archiveBot(dir, created.id, false), true, "已未归档再恢复幂等返回 true");
  assert.equal((await getBot(dir, created.id, {}))!.bot.revision, restored.revision, "幂等不写盘不涨 revision");

  const updated = await updateBot(dir, { id: created.id, name: "恢复后改名" }, restored.revision);
  assert.equal(updated.name, "恢复后改名", "恢复后可正常 update");
  assert.equal(await archiveBot(dir, "ghost-bot", false), false, "不存在 bot 返回 false");
});
