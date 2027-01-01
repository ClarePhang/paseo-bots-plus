import assert from "node:assert/strict";
import { test } from "node:test";
import { safeModeId as sharedSafeModeId, PROVIDER_OPTION_ALLOWLIST, BOT_TOOL_CLASSES as sharedClasses } from "../shared/policy-gate.ts";
import { assertModeIdSafe, assertProviderOptionsSafe, safeModeId as serverSafeModeId, BOT_TOOL_CLASSES as serverClasses } from "../server/policy-gate.ts";

/** R 批 advisor-2 裁决④：shared 投影与 server 权威词表的 parity 锚——
 *  P4 re-export 前任何一侧改动让 UI 显示与服务端语义分叉时此测试必红。
 *  口径：safeModeId 全矩阵逐项相等；allowlist 键喂合法值后 server 不剥离。 */

const PROVIDERS = ["omp", "codex", "claude", "codebuddy-code", "dsh-acp", "opencode", "custom-gateway", "unknown-x"];
const MODES = ["ask", "write", "build", "plan", "auto", "acceptEdits", "full", "fullAccess", "default", "bypassPermissions", "dontAsk", "granular", "never", "untrusted", "on-failure", "on-request", "yolo", "read-only", "work", "danger-full-access", "workspace-write", ""];

test("parity：safeModeId 全矩阵逐项相等（shared 投影 vs server 权威）", () => {
  let checked = 0;
  for (const provider of PROVIDERS) {
    for (const mode of MODES) {
      for (const f10 of [true, false]) {
        assert.equal(
          sharedSafeModeId(provider, mode, f10),
          serverSafeModeId(provider, mode, f10),
          `safeModeId 分叉: ${provider}/${mode || "<empty>"}/f10=${f10}`,
        );
        checked += 1;
      }
    }
  }
  assert.ok(checked >= PROVIDERS.length * MODES.length * 2);
});

test("parity：allowlist 键喂政策合法值 → server 不剥离（键集两侧一致）", () => {
  // 合法且 F10-safe 的样本值：codex 两键有值词表（approval_policy 危险值 never/granular 会被 F10 剥离，须喂安全档）
  const SAMPLE: Record<string, unknown> = { approval_policy: "on-request", sandbox_mode: "workspace-write", rpcTimeoutMs: 5000 };
  for (const [provider, keys] of Object.entries(PROVIDER_OPTION_ALLOWLIST)) {
    assert.ok(keys && typeof keys === "object", `allowlist[${provider}] 形状错`);
    for (const key of Object.keys(keys)) {
      const v = key in SAMPLE ? SAMPLE[key] : key.endsWith("Ms") ? 5000 : "x";
      const out = assertProviderOptionsSafe(provider, { [key]: v }, true);
      assert.ok(!out.strippedKeys.includes(key), `server 剥离了 shared allowlist 键 ${provider}.${key}`);
    }
  }
  // 反向：server 对非 allowlist provider（claude 空白名单 fail-closed）= 该键进 strippedKeys（不抛——抛的是 index.server 的 auditClampRejected 包装）
  assert.equal(PROVIDER_OPTION_ALLOWLIST.claude, undefined);
  const stripped = assertProviderOptionsSafe("claude", { anything: 1 }, true);
  assert.ok(stripped.strippedKeys.includes("anything"), "claude 未知键应被剥离");
});

test("parity：BOT_TOOL_CLASSES 两侧镜像相等（F25 显式分类表；P3 残余①补锚）", () => {
  assert.deepEqual(sharedClasses, serverClasses);
  // 反解语义的关键锚：分类表只覆盖 bots-plus 三工具且 ask_bot=sensitive（hook 永不自动应答）。
  for (const [qualified, cls] of Object.entries(serverClasses)) {
    assert.match(qualified, /^bots-plus\//, `分类表键应为 server 限定形态: ${qualified}`);
    assert.ok(["read", "write", "sensitive"].includes(cls), `非法分类: ${qualified}=${cls}`);
  }
  assert.equal(serverClasses["bots-plus/ask_bot"], "sensitive");
});

test("H1：Codex never/granular 双侧 F10 clamp 一致（safeModeId 替换 + assertModeIdSafe 拒绝）", () => {
  for (const mode of ["never", "granular"]) {
    assert.equal(serverSafeModeId("codex", mode, true), "untrusted");
    assert.equal(sharedSafeModeId("codex", mode, true), "untrusted");
    assert.equal(serverSafeModeId("codex", mode, false), mode);
    assert.equal(sharedSafeModeId("codex", mode, false), mode);
    assert.throws(() => assertModeIdSafe("codex", mode, true), /clamp 规则①/);
    assert.doesNotThrow(() => assertModeIdSafe("codex", mode, false));
  }
  // L3 parity 维度：opencode build/plan 与 omp write 两侧同判
  assert.equal(sharedSafeModeId("opencode", "build", true), "build");
  assert.equal(serverSafeModeId("opencode", "build", true), "build");
  assert.equal(sharedSafeModeId("omp", "write", true), "write");
});
