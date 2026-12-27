/** UI 快修批 A 源码门禁：防回归锚（无行为运行时导入，纯源码检查）。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

test("UI 门禁：UI 展示屏的错误 toast/setError 统一走 errorText（不带 requestType/code 包装尾巴）", () => {
  const screens = [
    "client/bots-screen.tsx",
    "client/flags-settings.tsx",
    "client/library-settings.tsx",
    "client/approvals-screen.tsx",
    "client/doctor-screen.tsx",
    "client/office-panel.tsx",
    "client/compat-settings.tsx",
    "client/usage-review.tsx",
    "client/use-rpc-poll.ts",
  ];
  for (const f of screens) {
    const s = read(f);
    assert.ok(!/e instanceof Error \? e\.message/.test(s), `${f} 仍存在未清洗的 e.message`);
    assert.ok(s.includes("errorText("), `${f} 应使用 errorText`);
  }
});

test("UI 门禁：Flags 设置页渲染未实现徽标并在确认弹窗提示、弹窗正文使用冻结 scopeKey", () => {
  const s = read("client/flags-settings.tsx");
  assert.ok(s.includes("UNIMPLEMENTED_FLAGS.includes(f.id)"), "flag 行未接 UNIMPLEMENTED_FLAGS 徽标");
  assert.ok(s.includes("UNIMPLEMENTED_FLAGS.includes(pendingConfirm.id)"), "确认弹窗缺未实现提示");
  assert.ok(s.includes('t("doctor.unimplemented.note")'), "确认弹窗未复用未实现说明文案");
  assert.ok(s.includes('pendingConfirm.scopeKey === "@host"'), "弹窗 scope 文案未使用冻结 pendingConfirm.scopeKey");
});

test("UI 门禁：非 memory-write 审批卡明确「仅记录决定不执行」，useRpcPoll 走 PollCoordinator，SheetActions 换行", () => {
  const ap = read("client/approvals-screen.tsx");
  assert.ok(ap.includes('t("approvals.recordDecision")'), "非记忆卡按钮仍用误导性「确认」");
  assert.ok(ap.includes('t("approvals.note.recordOnly")'), "非记忆卡缺仅记录说明");
  assert.ok(ap.includes('t("approvals.toast.recorded")'), "非记忆卡 toast 未改诚实文案");

  const poll = read("client/use-rpc-poll.ts");
  assert.ok(poll.includes("new PollCoordinator()"), "useRpcPoll 未接 PollCoordinator");

  const ctl = read("client/controls/controls.tsx");
  const sa = ctl.slice(ctl.indexOf("export function SheetActions"), ctl.indexOf("// ---------------------------------------------------------------- text areas"));
  assert.ok(sa.includes('flexWrap: "wrap"'), "SheetActions 未允许换行");
});

test("UI 批 C 门禁：34 个 flag 标题双语键齐全且英文无中文；Flags/doctor 不再直接渲染中文 def.title；详情折叠懒挂载", async () => {
  const { FLAGS } = await import("../shared/flags.ts");
  const zh = JSON.parse(read("shared/i18n/zh-CN.json")) as Record<string, string>;
  const en = JSON.parse(read("shared/i18n/en.json")) as Record<string, string>;
  for (const f of FLAGS) {
    assert.ok(zh[`flags.title.${f.id}`], `缺 zh flags.title.${f.id}`);
    const enTitle = en[`flags.title.${f.id}`];
    assert.ok(enTitle, `缺 en flags.title.${f.id}`);
    assert.ok(!/[一-鿿]/.test(enTitle), `en flags.title.${f.id} 仍含中文：${enTitle}`);
  }
  const fsSrc = read("client/flags-settings.tsx");
  assert.ok(fsSrc.includes("t(`flags.title.${f.id}`)"), "Flags 设置页未使用双语 flag 标题键");
  const docSrc = read("client/doctor-screen.tsx");
  assert.ok(docSrc.includes("t(`flags.title.${f.id}`)"), "doctor 页未使用双语 flag 标题键");

  const bs = read("client/bots-screen.tsx");
  assert.ok(bs.includes("{isOpen ? s.content : null}"), "详情分区未做收起不挂载（懒挂载）");
  assert.ok(bs.includes("trailing="), "详情分区未提供折叠 trailing 按钮");
});

test("收尾小项门禁：cascadeIfTurnedOff 传递闭包正确、审批页 F08 off 门控、FlagOffNote 用双语标题", async () => {
  const { FLAGS, effectiveFlags } = await import("../shared/flags.ts");
  const { cascadeIfTurnedOff } = await import("../shared/flags.ts");
  const allOn = Object.fromEntries(FLAGS.map((f) => [f.id, true]));
  const rows = FLAGS.map((f) => ({ id: f.id, effective: effectiveFlags(allOn, FLAGS).effective[f.id] }));
  const afterF33 = cascadeIfTurnedOff(rows, "F33");
  assert.ok(afterF33.includes("F24") && afterF33.includes("F25"), "关 F33 传递影响 F24 与 F25");
  assert.ok(!afterF33.includes("F33"), "不含目标自身");
  assert.deepEqual(cascadeIfTurnedOff(rows, "F16"), [], "无依赖叶节点关闭无级联");

  const ap = read("client/approvals-screen.tsx");
  assert.ok(ap.includes('f.id === "F08"') && ap.includes('<FlagOffNote theme={theme} flagId="F08" />'), "审批页缺 F08 off 提示");
  const bs = read("client/bots-screen.tsx");
  assert.ok(bs.includes("export function FlagOffNote") && bs.includes("const title = t(`flags.title.${flagId}`);"), "FlagOffNote 未用双语标题");
});
