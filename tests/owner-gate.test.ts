import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { isOwnerGateError, OWNER_GATE_PATTERN } from "../client/owner-gate-model.ts";

const REPO = path.resolve(import.meta.dirname, "..");

test("isOwnerGateError：命中宿主 PluginAccessDeniedError 消息（含传输包装与大小写变体）", () => {
  // 宿主 runtime.js 原始 message
  assert.equal(isOwnerGateError("Session is not authorized for plugin RPC bots-plus.bots.list"), true);
  // client errorText 剥壳后的形态
  assert.equal(isOwnerGateError("Session is not authorized for plugin RPC bots-plus.approvals.pending"), true);
  // 未经剥壳的原始 Error.message（Request failed: … requestType=… code=…）
  assert.equal(
    isOwnerGateError("Request failed: Session is not authorized for plugin RPC bots-plus.flags.list requestType=plugin.rpc.invoke code=access_denied"),
    true,
  );
  assert.equal(isOwnerGateError("session is NOT AUTHORIZED for plugin rpc bots-plus.bots.archive"), true);
});

test("isOwnerGateError：普通错误与空值不误判（fail-open 走既有错误呈现）", () => {
  assert.equal(isOwnerGateError("Bot 不存在：bot-1"), false);
  assert.equal(isOwnerGateError("Network timeout"), false);
  assert.equal(isOwnerGateError("Unauthorized"), false);
  assert.equal(isOwnerGateError("access_denied"), false);
  assert.equal(isOwnerGateError(null), false);
  assert.equal(isOwnerGateError(undefined), false);
  assert.equal(isOwnerGateError(""), false);
});

test("OwnerGate 双语文案与诊断行键齐备", () => {
  const zh = JSON.parse(fs.readFileSync(path.join(REPO, "shared/i18n/zh-CN.json"), "utf8")) as Record<string, string>;
  const en = JSON.parse(fs.readFileSync(path.join(REPO, "shared/i18n/en.json"), "utf8")) as Record<string, string>;
  for (const key of ["owner.gate.title", "owner.gate.body", "owner.gate.hint"]) {
    assert.ok(zh[key]?.length, `zh 缺 ${key}`);
    assert.ok(en[key]?.length, `en 缺 ${key}`);
    assert.equal(/[\u4e00-\u9fff]/.test(en[key]!), false, `en ${key} 含中文`);
  }
});

test("OwnerGate 接线：主工作台/详情/审批/Doctor/办公室与设置四 Tab 全部接入匹配器", () => {
  for (const file of [
    "client/bots-screen.tsx",
    "client/approvals-screen.tsx",
    "client/doctor-screen.tsx",
    "client/office-panel.tsx",
    "client/flags-settings.tsx",
    "client/library-settings.tsx",
    "client/compat-settings.tsx",
  ]) {
    const src = fs.readFileSync(path.join(REPO, file), "utf8");
    assert.ok(src.includes("isOwnerGateError("), `${file} 未接入权限空态匹配器`);
    assert.ok(src.includes("OwnerGate"), `${file} 未渲染 OwnerGate`);
  }
  const model = fs.readFileSync(path.join(REPO, "client/owner-gate-model.ts"), "utf8");
  assert.ok(model.includes("OWNER_GATE_PATTERN = /not authorized for plugin rpc/i"), "匹配器锚点漂移");
  const gate = fs.readFileSync(path.join(REPO, "client/owner-gate.tsx"), "utf8");
  assert.ok(gate.includes('name="AlertTriangle"'), "门卡图标锚点漂移");
});
