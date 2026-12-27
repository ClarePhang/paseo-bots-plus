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
