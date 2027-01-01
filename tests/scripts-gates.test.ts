import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { extractRpcNames, isShadowGuardedScript, bubbleUsesPixelFont } from "../scripts/design-check.ts";
import { analyzeLr5DayFile, isLr5TailMismatch } from "../scripts/self-check.ts";
import { matchesExpectedError } from "../scripts/rpc-smoke.mts";
import { assertAcceptSafety } from "../scripts/self-test-accept.mts";
// @ts-expect-error plain .mjs script exports (no bundled d.ts)
import { collectTKeyRefs, findUnmatchedTemplatePrefixes } from "../scripts/check-i18n.mjs";
// @ts-expect-error plain .mjs script exports (no bundled d.ts)
import { builtinRules, isGenericOnlySpec, loadLocalRules, loadRules, localRulesFromSpec, scanText } from "../scripts/check-redaction.mjs";
// @ts-expect-error plain .mjs script exports (no bundled d.ts)
import { resolveE2eBrowserUrl } from "../scripts/e2e/run.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// 测试内敏感形态字面量拆分构造，避免测试源码自身触发脱敏门禁。
const HOME_PATH_SAMPLE = ["", "home", "tester", "secret.txt"].join("/");
const MAC_PATH_SAMPLE = ["", "Users", "tester", "secret.txt"].join("/");
const PERSONAL_REL_SAMPLE = ["~", "clare_oss", "repo"].join("/");

test("LD-4 extractRpcNames 只提取 defineRpc 块内 name，忽略游离 name: 字段", () => {
  const sample = `
    const meta = { name: "not-an-rpc" };
    export const a = defineRpc({
      name: "bots.list",
      input: z.object({ name: z.string() }),
    });
    export const b = defineRpc({ name: "webhook.rotate-secret", input: empty });
  `;
  assert.deepEqual(extractRpcNames(sample), ["bots.list", "webhook.rotate-secret"]);
  const real = extractRpcNames(readFileSync(path.join(repoRoot, "shared/contracts.ts"), "utf8"));
  assert.equal(new Set(real).size, real.length);
  assert.ok(real.includes("webhook.rotate-secret"));
  assert.ok(real.length >= 40);
});

test("LD-5 isShadowGuardedScript 对真实脚本通过，对破坏隔离顺序/路径形态拒绝", () => {
  const real = readFileSync(path.join(repoRoot, "scripts/sync-shadow.sh"), "utf8");
  assert.equal(isShadowGuardedScript(real), true);
  assert.equal(isShadowGuardedScript(real.replace('mktemp -d', 'echo')), false, "去 mktemp 必须失败");
  assert.equal(isShadowGuardedScript(real.replace('print("guards OK")', 'print("ok")')), false, "去守卫标记必须失败");
  assert.equal(isShadowGuardedScript('open("~/' + 'clare_oss/x")\n' + real), false, "字面 home 路径必须失败");
  // 模拟在 staging 守卫前 rm -rf "$DST"
  const earlyWipe = real.replace("STAGING=", 'rm -rf -- "$DST"\nSTAGING=');
  assert.equal(isShadowGuardedScript(earlyWipe), false, "守卫前清理 DST 必须失败");
});

test("LD-5 bubbleUsesPixelFont 校验 tag() 走像素 wrapText+stampText", () => {
  const real = readFileSync(path.join(repoRoot, "client/pixel/bubble.ts"), "utf8");
  assert.equal(bubbleUsesPixelFont(real), true);
  assert.equal(bubbleUsesPixelFont(real.replace(/stampText/g, "drawRaw")), false);
});

test("check-i18n 捕获双引号/单引号/模板字面量并校验模板前缀域", () => {
  const refs = collectTKeyRefs(`
    t("common.ok");
    t('flags.title.F01');
    t('single\\'quoted');
    t(\`static.key\`);
    t(\`flags.title.\${id}\`);
    t(\`common.rng.\${ring}\`);
  `);
  assert.ok(refs.literalKeys.includes("common.ok"));
  assert.ok(refs.literalKeys.includes("flags.title.F01"));
  assert.ok(refs.literalKeys.includes("static.key"));
  assert.ok(refs.templatePrefixes.includes("flags.title."));
  assert.ok(refs.templatePrefixes.includes("common.rng."));
  const zh = JSON.parse(readFileSync(path.join(repoRoot, "shared/i18n/zh-CN.json"), "utf8")) as Record<string, string>;
  assert.deepEqual(findUnmatchedTemplatePrefixes(["flags.title.", "common.ring.", "common.rng."], new Set(Object.keys(zh))), ["common.rng."]);
});

test("脱敏 scanText 内置路径形态覆盖 /home、/Users、个人 home 子目录", () => {
  const rules = builtinRules();
  for (const sample of [HOME_PATH_SAMPLE, MAC_PATH_SAMPLE, PERSONAL_REL_SAMPLE]) {
    const hits = scanText(`line1 ok\n  here is ${sample}\n`, { rules });
    assert.ok(hits.length >= 1, `应命中形态：${sample}`);
    assert.equal(hits[0].line, 2);
  }
  assert.equal(scanText("clean commit subject without paths", { rules }).length, 0);
});

test("脱敏 g 标志本地规则不推进 lastIndex，scanText 重复调用与多行结果稳定", () => {
  const local = localRulesFromSpec({ custom: { patterns: ["leakmarker"], flags: "g" } });
  const rules = [...builtinRules(), ...local];
  const text = "leakmarker one\nleakmarker two\n";
  const first = scanText(text, { rules });
  const second = scanText(text, { rules });
  assert.equal(first.filter((h: { name: string }) => h.name === "custom").length, 2);
  assert.equal(second.length, first.length);
});

test("本地规则解析跳过 _ 前缀元数据键，识别通用组-only 与缺失文件状态", () => {
  const example = loadLocalRules(path.join(repoRoot, ".redaction-identity-rules.example.json"));
  assert.equal(example.status, "generic-only", "example 文件跳过 _ 键后仅剩 3 个通用组");
  assert.ok(example.rules.every((r: { name: string }) => !r.name.startsWith("_")));

  const tmp = mkdtempSync(path.join(os.tmpdir(), "redaction-test-"));
  try {
    const customFile = path.join(tmp, "rules.json");
    writeFileSync(customFile, JSON.stringify({
      _readme: "metadata string ignored",
      employer_gateway: { patterns: ["gateway-internal-marker"], flags: "gi" },
    }));
    const loaded = loadLocalRules(customFile);
    assert.equal(loaded.status, "ok");
    assert.equal(loaded.rules.length, 1);
    assert.ok(!isGenericOnlySpec({ employer_gateway: { patterns: ["x"] } }));
    assert.ok(isGenericOnlySpec({ "contributor-host": { patterns: ["x"] } }));
    assert.equal(loadLocalRules(path.join(tmp, "missing.json")).status, "missing");
    const withRules = loadRules({ localFile: customFile });
    assert.ok(scanText("gateway-internal-marker", { rules: withRules.rules }).some((h: { name: string }) => h.name === "employer_gateway"));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test(".githooks/commit-msg 子进程：本地规则缺失 fail-closed、有规则时干净文本 0/敏感非零，且不受 cwd 影响", () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "commit-msg-test-"));
  try {
    // 复制钩子与脚本到临时伪仓根，使规则文件路径指向 tmp 内，不依赖宿主机是否配置本地规则。
    mkdirSync(path.join(tmp, ".githooks"), { recursive: true });
    mkdirSync(path.join(tmp, "scripts"), { recursive: true });
    copyFileSync(path.join(repoRoot, ".githooks/commit-msg"), path.join(tmp, ".githooks/commit-msg"));
    copyFileSync(path.join(repoRoot, "scripts/check-redaction.mjs"), path.join(tmp, "scripts/check-redaction.mjs"));
    const cleanFile = path.join(tmp, "clean.txt");
    const badFile = path.join(tmp, "bad.txt");
    writeFileSync(cleanFile, "feat: clean subject\n\nbody details\n");
    writeFileSync(badFile, `fix: leak ${HOME_PATH_SAMPLE}\n`);
    const hook = path.join(tmp, ".githooks/commit-msg");
    const run = (file: string, cwd: string) => spawnSync(process.execPath, [hook, file], { cwd, stdio: "pipe" }).status ?? 1;
    assert.notEqual(run(cleanFile, tmp), 0, "本地规则文件缺失时 commit-msg 必须 fail-closed（AGENTS §3）");

    writeFileSync(path.join(tmp, ".redaction-identity-rules.json"), readFileSync(path.join(repoRoot, ".redaction-identity-rules.example.json")));
    assert.equal(run(cleanFile, tmp), 0);
    assert.notEqual(run(badFile, tmp), 0);
    assert.equal(run(cleanFile, os.tmpdir()), 0, "从其他 cwd 调用仍能定位脚本与本地规则");
    assert.notEqual(run(badFile, os.tmpdir()), 0);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("LR-5 生命周期区间重叠判双发：顺序多跑/中断重试不误报，并发重叠与坏行捕获", () => {
  const line = (runId: string, state: string, extra: Record<string, unknown> = {}) => JSON.stringify({ runId, state, botId: "b1", routineId: "r1", ...extra });
  // 同日顺序跑两次 → 不误报
  const seq = [line("a", "queued"), line("a", "running"), line("a", "done"), line("b", "queued"), line("b", "running"), line("b", "done")];
  const seqRes = analyzeLr5DayFile(seq);
  assert.equal(seqRes.doubleFire, false);
  assert.equal(seqRes.totalRows, 6);
  // interrupted 后人工重试（新 runId 在原终态后启动）→ 不误报
  const retrySeq = [line("a", "running"), line("a", "interrupted"), line("b", "queued"), line("b", "running"), line("b", "done")];
  assert.equal(analyzeLr5DayFile(retrySeq).doubleFire, false);
  // 并发双发：b 在 a 未终态时进入 running → 判双发
  const overlap = [line("a", "running"), line("b", "queued"), line("b", "running"), line("a", "done"), line("b", "done")];
  const ov = analyzeLr5DayFile(overlap);
  assert.equal(ov.doubleFire, true);
  assert.ok(ov.overlappingRunIds.includes("a") && ov.overlappingRunIds.includes("b"));
  // 坏行与错误形状不崩溃且计数，未知 state 单独计数，lastRow 取最后有效行
  const mixed = [line("a", "running"), "{not json", JSON.stringify({ state: "running" }), line("a", "done"), line("b", "weird-state")];
  const mx = analyzeLr5DayFile(mixed);
  assert.equal(mx.corruptLines, 2);
  assert.equal(mx.badStates.length, 1);
  assert.equal(mx.lastRow?.runId, "b");
  assert.equal(mx.doubleFire, false);
  // 若行含 slotKey：同一非 manual/retry slot 两个不同 running runId 判双发
  const slotDup = [line("a", "running", { slotKey: "daily:10:00" }), line("a", "done", { slotKey: "daily:10:00" }), line("b", "running", { slotKey: "daily:10:00" })];
  assert.equal(analyzeLr5DayFile(slotDup).doubleFire, true);
});

test("LR-5 尾行一致性判断与 exit 语义纯函数边界", () => {
  assert.equal(isLr5TailMismatch({ runId: "a", state: "running" }, { runId: "a", state: "done" }), true);
  assert.equal(isLr5TailMismatch({ runId: "old", state: "running" }, { runId: "a", state: "done" }), false, "跨日不同 runId 合法");
  assert.equal(isLr5TailMismatch({ runId: "a", state: "done" }, { runId: "a", state: "queued" }), false);
});

test("M20 expectError 匹配具体业务错误，连接错误一律不算 PASS", () => {
  const patterns = [/\[BPE:E_BOT_NOT_FOUND/, /bot_no_such[\s\S]*(不存在|not found)/i];
  assert.equal(matchesExpectedError("bot 不存在：bot_no_such [BPE:E_BOT_NOT_FOUND]", patterns), true);
  assert.equal(matchesExpectedError("connect ECONNREFUSED 127.0.0.1:6767", patterns), false);
  assert.equal(matchesExpectedError("connection closed unexpectedly (bot 不存在)", patterns), false, "断连文本不算业务拒绝");
});

test("M20 self-test-accept 安全闸默认拒绝生产 home，显式 opt-in 或隔离 home 放行", () => {
  assert.throws(() => assertAcceptSafety({}, os.homedir()), /安全|生产|PASEO_HOME/);
  assert.throws(() => assertAcceptSafety({ PASEO_HOME: path.join(os.homedir(), ".paseo") }, os.homedir()), /生产/);
  const iso = path.join(os.tmpdir(), "paseo-accept-iso-home");
  assert.equal(assertAcceptSafety({ PASEO_HOME: iso }, os.homedir()), path.resolve(iso));
  assert.equal(assertAcceptSafety({ SELF_TEST_ACCEPT_ALLOW: "YES" }, os.homedir()), path.resolve(os.homedir(), ".paseo"));
});

test("M20 e2e 浏览器目标 URL：缺省/生产 6767 拒绝，显式隔离地址或显式生产确认放行", () => {
  assert.throws(() => resolveE2eBrowserUrl({}), /E2E_DAEMON_URL/);
  assert.throws(() => resolveE2eBrowserUrl({ E2E_DAEMON_URL: "http://127.0.0.1:6767/" }), /6767/);
  assert.equal(resolveE2eBrowserUrl({ E2E_DAEMON_URL: "http://127.0.0.1:6767/", E2E_ALLOW_PRODUCTION: "YES" }), "http://127.0.0.1:6767/");
  assert.equal(resolveE2eBrowserUrl({ BOTS_PLUS_E2E_DAEMON_URL: "http://127.0.0.1:49152" }), "http://127.0.0.1:49152/");
  // 确认 pathToFileURL 引用有效（辅助 import 守卫一致性）
  assert.ok(pathToFileURL(repoRoot).href.startsWith("file:"));
});
