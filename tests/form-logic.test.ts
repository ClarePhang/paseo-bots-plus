// form-logic 纯函数锚定（P4）：编辑器族无 RN/SDK 依赖，node 直接执行。
// 注册 zh-CN 字典：断言等于 t(...) 输出，同时反向锚定键真实存在（缺键 t 回落键名，断言即红）。
import assert from "node:assert/strict";
import { test } from "node:test";
import zhDict from "../shared/i18n/zh-CN.json" with { type: "json" };
import { registerLocale, t } from "../shared/locales.ts";
import {
  SOUL_HARD_BYTES,
  SOUL_WARN_BYTES,
  blankRoutineDraft,
  buildSchedule,
  cadenceText,
  coerceOptionValue,
  cronErrorText,
  fmt,
  kindOf,
  nameError,
  parseTriggers,
  routineFormError,
  toRoutineDraft,
  utf8ByteLength,
  type Routine,
  type RoutineDraft,
} from "../client/editors/form-logic.ts";

registerLocale("zh-CN", zhDict);

test("fmt：变量替换、重复变量、缺变量保留占位符、0 与空串照常", () => {
  assert.equal(fmt("Hello {name}", { name: "Ada" }), "Hello Ada");
  assert.equal(fmt("{a}-{b}-{a}", { a: 1 }), "1-{b}-1");
  assert.equal(fmt("no vars", {}), "no vars");
  assert.equal(fmt("{n}", { n: 0 }), "0");
  assert.equal(fmt("{s}", { s: "" }), "");
});

test("utf8ByteLength：1/2/3/4 字节与孤立代理", () => {
  assert.equal(utf8ByteLength(""), 0);
  assert.equal(utf8ByteLength("abc"), 3);
  assert.equal(utf8ByteLength("é"), 2); // U+00E9
  assert.equal(utf8ByteLength("中"), 3);
  assert.equal(utf8ByteLength("😀"), 4); // 代理对
  assert.equal(utf8ByteLength("\uD800"), 3); // 孤立高代理
  assert.equal(utf8ByteLength("\uDC00"), 3); // 孤立低代理
  assert.equal(utf8ByteLength("a中😀"), 8);
  assert.equal(SOUL_WARN_BYTES, 24 * 1024);
  assert.equal(SOUL_HARD_BYTES, 64 * 1024);
});

test("nameError：必填、80 字上限（trim 只影响空判断）", () => {
  assert.equal(nameError(""), t("playbooks.name.required"));
  assert.equal(nameError("   "), t("playbooks.name.required"));
  assert.equal(nameError("a".repeat(80)), null);
  assert.equal(nameError("a".repeat(81)), t("playbooks.name.max"));
  assert.equal(nameError("  a  "), null);
});

test("parseTriggers：中英文逗号、trim、去空、保留重复", () => {
  assert.deepEqual(parseTriggers("a, b"), ["a", "b"]);
  assert.deepEqual(parseTriggers("a，b"), ["a", "b"]);
  assert.deepEqual(parseTriggers(" , , "), []);
  assert.deepEqual(parseTriggers(" a ,, b "), ["a", "b"]);
  assert.deepEqual(parseTriggers("a,a"), ["a", "a"]);
});

test("coerceOptionValue：布尔/数字/字符串边界", () => {
  assert.equal(coerceOptionValue("true"), true);
  assert.equal(coerceOptionValue("false"), false);
  assert.equal(coerceOptionValue(" TRUE "), "TRUE");
  assert.equal(coerceOptionValue("12"), 12);
  assert.equal(coerceOptionValue(" 42 "), 42);
  assert.equal(coerceOptionValue("-3"), -3);
  assert.equal(coerceOptionValue("1.5"), 1.5);
  assert.equal(coerceOptionValue("1e3"), "1e3");
  assert.equal(coerceOptionValue(""), "");
  assert.equal(coerceOptionValue("abc"), "abc");
});

const routine = (over: Partial<Routine>): Routine =>
  ({ id: "r1", name: "R", prompt: "P", schedule: { daily: { time: "09:00", weekdays: [0] } }, circuitBreaker: { maxConsecutiveFailures: 10 }, ...over }) as Routine;

test("kindOf：五种 schedule 单键判别", () => {
  assert.equal(kindOf({ daily: { time: "09:00", weekdays: [0] } }), "daily");
  assert.equal(kindOf({ interval: { minutes: 30 } }), "interval");
  assert.equal(kindOf({ once: { at: "2026-12-01T00:00:00Z" } }), "once");
  assert.equal(kindOf({ cron: { expr: "0 9 * * *" } }), "cron");
  assert.equal(kindOf({ webhook: {} }), "webhook");
});

test("toRoutineDraft：映射 + 其余字段默认 + weekdays 拷贝 + raw 保留", () => {
  const daily = toRoutineDraft(routine({ schedule: { daily: { time: "09:30", weekdays: [1, 3] } } }));
  assert.equal(daily.kind, "daily");
  assert.equal(daily.dailyTime, "09:30");
  assert.deepEqual(daily.dailyWeekdays, [1, 3]);
  assert.equal(daily.intervalMinutes, "60");
  assert.equal(daily.onceAt, "");
  assert.equal(daily.cronExpr, "0 9 * * *");
  assert.equal(daily.circuitMax, "10");
  daily.dailyWeekdays.push(5);
  assert.deepEqual((daily.rawSchedule as { daily: { weekdays: number[] } }).daily.weekdays, [1, 3]);

  assert.equal(toRoutineDraft(routine({ schedule: { interval: { minutes: 45 } } })).intervalMinutes, "45");
  assert.equal(toRoutineDraft(routine({ schedule: { once: { at: "2026-12-01T00:00:00Z" } } })).onceAt, "2026-12-01T00:00:00Z");
  assert.equal(toRoutineDraft(routine({ schedule: { cron: { expr: "5 * * * *" } } })).cronExpr, "5 * * * *");
  assert.equal(toRoutineDraft(routine({ schedule: { webhook: {} } })).kind, "webhook");
});

test("blankRoutineDraft：新建默认值", () => {
  assert.deepEqual(blankRoutineDraft(), {
    id: null,
    name: "",
    prompt: "",
    kind: "daily",
    dailyTime: "09:00",
    dailyWeekdays: [0, 1, 2, 3, 4, 5, 6],
    intervalMinutes: "60",
    onceAt: "",
    cronExpr: "0 9 * * *",
    circuitMax: "10",
    notifyOnSuccess: false,
    deliveryMode: "reuse",
    rawSchedule: null,
  });
});

const draft = (over: Partial<RoutineDraft>): RoutineDraft => ({ ...blankRoutineDraft(), name: "R", prompt: "P", ...over });

test("routineFormError：必填、熔断、daily 时间/星期", () => {
  assert.equal(routineFormError(draft({})), null);
  assert.equal(routineFormError(draft({ name: "  " })), t("routine.name.required"));
  assert.equal(routineFormError(draft({ prompt: "  " })), t("routine.prompt.required"));
  for (const circuitMax of ["0", "-1", "1.5", "abc", ""]) {
    assert.equal(routineFormError(draft({ circuitMax })), t("routine.circuitBreaker.invalid"), circuitMax);
  }
  assert.equal(routineFormError(draft({ dailyTime: "24:00" })), t("routine.schedule.daily.time.invalid"));
  assert.equal(routineFormError(draft({ dailyTime: "9:5" })), t("routine.schedule.daily.time.invalid"));
  assert.equal(routineFormError(draft({ dailyTime: "9:05" })), null);
  assert.equal(routineFormError(draft({ dailyWeekdays: [] })), t("routine.schedule.daily.weekdays.required"));
});

test("routineFormError：interval/once/cron/webhook 分支", () => {
  assert.equal(routineFormError(draft({ kind: "interval", intervalMinutes: "14" })), t("routine.schedule.interval.minutes.invalid"));
  assert.equal(routineFormError(draft({ kind: "interval", intervalMinutes: "1441" })), t("routine.schedule.interval.minutes.invalid"));
  assert.equal(routineFormError(draft({ kind: "interval", intervalMinutes: "15" })), null);
  assert.equal(routineFormError(draft({ kind: "interval", intervalMinutes: "1440" })), null);

  assert.equal(routineFormError(draft({ kind: "once", onceAt: "not-a-date" })), t("routine.schedule.once.at.invalid"));
  assert.equal(routineFormError(draft({ kind: "once", onceAt: "2026-12-01T00:00:00Z" })), null);

  assert.equal(routineFormError(draft({ kind: "cron", cronExpr: "0 9 * * *" })), null);
  assert.equal(routineFormError(draft({ kind: "cron", cronExpr: "* * * * *" })), t("routine.schedule.cron.ironLaw"));
  assert.equal(routineFormError(draft({ kind: "webhook", dailyWeekdays: [] })), null);
});

test("cronErrorText：语法/铁律/永不触发", () => {
  assert.equal(cronErrorText("0 9 * * *"), null);
  assert.equal(cronErrorText("0 9 * *"), t("routine.schedule.cron.invalid"));
  assert.equal(cronErrorText("* * * * *"), t("routine.schedule.cron.ironLaw"));
  assert.equal(cronErrorText("0 0 30 2 *"), t("routine.schedule.cron.ironLaw")); // 2 月 30 日永不匹配
});

test("buildSchedule：daily 补零/排序、interval/once/cron 归一化", () => {
  assert.deepEqual(buildSchedule(draft({ dailyTime: "9:05", dailyWeekdays: [3, 1] }), null), {
    daily: { time: "09:05", weekdays: [1, 3] },
  });
  assert.deepEqual(buildSchedule(draft({ kind: "interval", intervalMinutes: "30" }), null), { interval: { minutes: 30 } });
  assert.deepEqual(buildSchedule(draft({ kind: "once", onceAt: " 2026-12-01T00:00:00Z " }), null), { once: { at: "2026-12-01T00:00:00Z" } });
  assert.deepEqual(buildSchedule(draft({ kind: "cron", cronExpr: " 0 9 * * * " }), null), { cron: { expr: "0 9 * * *" } });
});

test("buildSchedule：webhook 保留旧 schedule / rawSchedule / 空对象", () => {
  const previous = routine({ schedule: { webhook: {} } });
  const built = buildSchedule(draft({ kind: "webhook" }), previous);
  assert.equal(built, previous.schedule, "旧 webhook schedule 原样返回");
  const raw = { webhook: {} };
  assert.equal(buildSchedule(draft({ kind: "webhook", rawSchedule: raw }), null), raw);
  assert.deepEqual(buildSchedule(draft({ kind: "webhook" }), null), { webhook: {} });
});

test("cadenceText：五类文案带参数（字典已注册）", () => {
  assert.match(cadenceText({ daily: { time: "09:00", weekdays: [1, 2] } }), /09:00/);
  assert.match(cadenceText({ daily: { time: "09:00", weekdays: [1, 2] } }), /1\/2/);
  assert.match(cadenceText({ interval: { minutes: 30 } }), /30/);
  assert.match(cadenceText({ once: { at: "2026-12-01T00:00:00Z" } }), /2026-12-01/);
  assert.match(cadenceText({ cron: { expr: "0 9 * * *" } }), /0 9 \* \* \*/);
  assert.equal(cadenceText({ webhook: {} }), t("bots.schedule.webhook"));
});
