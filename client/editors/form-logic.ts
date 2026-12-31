// client/editors/form-logic.ts
/**
 * 编辑器族纯逻辑（无 react-native/SDK 依赖——node 可直接执行与验证）：
 * 字节预算、表单校验、schedule 草稿映射、cadence 描述、{var} 插值、id 生成。
 * 文案仍走 shared/locales t()（缺键 fail-visible 返回键名）。
 */
import { cronFrequency, parseCron } from "../../shared/cron.ts";
import { t } from "../../shared/locales.ts";
import type { Bot, RoutineSchedule } from "../../shared/bot-schema.ts";

/** 编辑器内部别名：bot-schema 未单导 Playbook/Routine（本批不改 shared），从 Bot 投影等价类型。 */
export type Playbook = Bot["playbooks"][number];
export type Routine = Bot["routines"][number];

// ---------------------------------------------------------------- misc

/** locales 值的 {var} 插值：未提供的变量原样保留占位符（fail-visible）。 */
export function fmt(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (raw, key: string) => (key in vars ? String(vars[key]) : raw));
}

/** 宿主全局：crypto.randomUUID（RN Hermes 无保证，运行时探测）。 */
const host = globalThis as unknown as { crypto?: { randomUUID?: () => string } };

/** 编辑器侧新对象 id（playbook/routine）：时间戳段 + 随机段，crypto.randomUUID 可用则取用（RN Hermes 无保证）。 */
export function newEditorId(prefix: string): string {
  const uuid = host.crypto?.randomUUID?.();
  if (uuid) return `${prefix}-${uuid}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// ---------------------------------------------------------------- soul 预算

/** UI 预算水位（字节）：>80% 变黄（上游前端校验水位）。 */
export const SOUL_WARN_BYTES = 24 * 1024;
/** 存储上限（字节）：>64KiB 禁存（server botSchema soul max 65536）。 */
export const SOUL_HARD_BYTES = 64 * 1024;

/**
 * 手动 UTF-8 字节长（client 禁 DOM，TextEncoder 为 DOM/Node 全局、RN Hermes 侧无保证——不用）：
 * ASCII 1B，U+0800 起 3B，代理对 4B；孤立代理按替换字符 U+FFFD 记 3B（不低估）。
 */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : -1;
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

// ---------------------------------------------------------------- playbooks

const PLAYBOOK_NAME_MAX = 80;

/** 剧本名校验：必填 + 80 字上限。 */
export function nameError(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length === 0) return t("playbooks.name.required");
  if (name.length > PLAYBOOK_NAME_MAX) return t("playbooks.name.max");
  return null;
}

/** 触发词解析：中英文逗号均拆，去空。 */
export function parseTriggers(raw: string): string[] {
  return raw.split(/[,，]/).map((part) => part.trim()).filter((part) => part.length > 0);
}

// ---------------------------------------------------------------- model providerOptions

/** 字面值收敛：true/false→布尔、数字串→数字、其余按字符串（rpcTimeoutMs 类数字键需要）。 */
export function coerceOptionValue(raw: string): string | number | boolean {
  const value = raw.trim();
  if (value === "true") return true;
  if (value === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  return value;
}

// ---------------------------------------------------------------- routines

export type ScheduleKind = "daily" | "interval" | "once" | "cron" | "webhook";

export interface RoutineDraft {
  /** null=新建。 */
  id: string | null;
  name: string;
  prompt: string;
  kind: ScheduleKind;
  dailyTime: string;
  dailyWeekdays: number[];
  intervalMinutes: string;
  onceAt: string;
  cronExpr: string;
  circuitMax: string;
  notifyOnSuccess: boolean;
  deliveryMode: "reuse" | "fresh";
  /** webhook 等不可编辑 schedule 的原样保留（编辑时回写）。 */
  rawSchedule: RoutineSchedule | null;
}

const TIME_PATTERN = /^([01]?\d|2[0-3]):([0-5]\d)$/;
export const ROUTINES_MAX = 20;
const WEEKDAYS_ALL = [0, 1, 2, 3, 4, 5, 6];

export function kindOf(schedule: RoutineSchedule): ScheduleKind {
  if ("daily" in schedule) return "daily";
  if ("interval" in schedule) return "interval";
  if ("once" in schedule) return "once";
  if ("cron" in schedule) return "cron";
  return "webhook";
}

export function toRoutineDraft(routine: Routine): RoutineDraft {
  const schedule = routine.schedule;
  return {
    id: routine.id,
    name: routine.name,
    prompt: routine.prompt,
    kind: kindOf(schedule),
    dailyTime: "daily" in schedule ? schedule.daily.time : "09:00",
    dailyWeekdays: "daily" in schedule ? [...schedule.daily.weekdays] : [...WEEKDAYS_ALL],
    intervalMinutes: "interval" in schedule ? String(schedule.interval.minutes) : "60",
    onceAt: "once" in schedule ? schedule.once.at : "",
    cronExpr: "cron" in schedule ? schedule.cron.expr : "0 9 * * *",
    circuitMax: String(routine.circuitBreaker.maxConsecutiveFailures),
    notifyOnSuccess: routine.notifyOnSuccess === true,
    deliveryMode: routine.deliveryMode === "fresh" ? "fresh" : "reuse",
    rawSchedule: schedule,
  };
}

export function blankRoutineDraft(): RoutineDraft {
  return { id: null, name: "", prompt: "", kind: "daily", dailyTime: "09:00", dailyWeekdays: [...WEEKDAYS_ALL], intervalMinutes: "60", onceAt: "", cronExpr: "0 9 * * *", circuitMax: "10", notifyOnSuccess: false, deliveryMode: "reuse", rawSchedule: null };
}

/** 表单校验：返回首个错误文案（null=可存）。cron 铁律预检失败同样返回错误（服务端必拒）。 */
export function routineFormError(draft: RoutineDraft): string | null {
  if (draft.name.trim().length === 0) return t("routine.name.required");
  if (draft.prompt.trim().length === 0) return t("routine.prompt.required");
  const circuitMax = Number(draft.circuitMax);
  if (!Number.isInteger(circuitMax) || circuitMax < 1) return t("routine.circuitBreaker.invalid");
  if (draft.kind === "daily") {
    if (!TIME_PATTERN.test(draft.dailyTime.trim())) return t("routine.schedule.daily.time.invalid");
    // daily 空 weekdays = 永不到点（scheduler dueSlot 空数组恒 null）——静默死 routine，拒存（advisor-2 R3）。
    if (draft.dailyWeekdays.length === 0) return t("routine.schedule.daily.weekdays.required");
    return null;
  }
  if (draft.kind === "interval") {
    const minutes = Number(draft.intervalMinutes);
    if (!Number.isInteger(minutes) || minutes < 15 || minutes > 1440) return t("routine.schedule.interval.minutes.invalid");
    return null;
  }
  if (draft.kind === "once") {
    if (Number.isNaN(new Date(draft.onceAt.trim()).getTime())) return t("routine.schedule.once.at.invalid");
    return null;
  }
  if (draft.kind === "cron") {
    return cronErrorText(draft.cronExpr);
  }
  return null;
}

/** cron 就地错误文案：语法 → invalid；通过语法但触发不了/太密 → 铁律。 */
export function cronErrorText(expr: string): string | null {
  const trimmed = expr.trim();
  if (parseCron(trimmed) === null) return t("routine.schedule.cron.invalid");
  const { minGapMinutes, matchesInYear } = cronFrequency(trimmed);
  if (matchesInYear === 0 || (minGapMinutes !== null && minGapMinutes < 15)) return t("routine.schedule.cron.ironLaw");
  return null;
}

/** 草稿 → scheduleSchema 单键对象（webhook 保留原样）。 */
export function buildSchedule(draft: RoutineDraft, previous: Routine | null): RoutineSchedule {
  if (draft.kind === "webhook") {
    if (previous && kindOf(previous.schedule) === "webhook") return previous.schedule;
    return draft.rawSchedule ?? { webhook: {} };
  }
  if (draft.kind === "daily") {
    const [hh, mm] = draft.dailyTime.trim().split(":");
    return { daily: { time: `${hh!.padStart(2, "0")}:${mm!.padStart(2, "0")}`, weekdays: [...draft.dailyWeekdays].sort((a, b) => a - b) } };
  }
  if (draft.kind === "interval") return { interval: { minutes: Number(draft.intervalMinutes) } };
  if (draft.kind === "once") return { once: { at: draft.onceAt.trim() } };
  return { cron: { expr: draft.cronExpr.trim() } };
}

/** cadence 描述：复用 bots 面的 bots.schedule.* 文案键。 */
export function cadenceText(schedule: RoutineSchedule): string {
  if ("daily" in schedule) {
    const base = fmt(t("bots.schedule.daily"), { time: schedule.daily.time });
    return schedule.daily.weekdays.length > 0 ? `${base} ${fmt(t("bots.schedule.weekdays"), { days: schedule.daily.weekdays.join("/") })}` : base;
  }
  if ("interval" in schedule) return fmt(t("bots.schedule.interval"), { minutes: schedule.interval.minutes });
  if ("once" in schedule) return fmt(t("bots.schedule.once"), { at: schedule.once.at });
  if ("cron" in schedule) return fmt(t("bots.schedule.cron"), { expr: schedule.cron.expr });
  return t("bots.schedule.webhook");
}
