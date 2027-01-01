import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { bizError, parseBizErrorTag } from "../shared/biz-error.ts";
import { registerLocale, setActiveLocale } from "../shared/locales.ts";
import { localizeServerError } from "../client/srv-error-i18n.ts";
registerLocale("zh-CN", JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "../shared/i18n/zh-CN.json"), "utf8")));
registerLocale("en", JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "../shared/i18n/en.json"), "utf8")));
import { localizeDoctorDetail } from "../client/doctor-model.ts";

const REPO = path.resolve(import.meta.dirname, "..");

test("bizError / parseBizErrorTag：中文原文保留、尾部编码参数可往返（含中文与括号）", () => {
  const err = bizError("E_BOT_NOT_FOUND", "bot 不存在：a-1", { id: "a 1] \"中文\"" });
  assert.ok(err.message.startsWith("bot 不存在：a-1"));
  const parsed = parseBizErrorTag(err.message)!;
  assert.equal(parsed.code, "E_BOT_NOT_FOUND");
  assert.equal(parsed.zh, "bot 不存在：a-1");
  assert.deepEqual(parsed.params, { id: 'a 1] "中文"' });
  assert.equal(parseBizErrorTag("普通错误"), null);
});

test("localizeServerError：中文界面回原中文、英文界面按模板插值、未知 code fail-open", () => {
  const tagged = bizError("E_BOT_NOT_FOUND", "bot 不存在：bot-1", { id: "bot-1" }).message;
  setActiveLocale("zh-CN");
  assert.equal(localizeServerError(tagged), "bot 不存在：bot-1");
  setActiveLocale("en");
  assert.equal(localizeServerError(tagged), "Bot not found: bot-1");

  const cas = bizError("E_MEMORY_CAS_CONFLICT", "记忆文件已被其他操作修改").message;
  assert.match(localizeServerError(cas), /revision mismatch/);

  const unknown = bizError("E_UNKNOWN_FUTURE_CODE", "服务端新报错：x", { x: "1" }).message;
  assert.equal(localizeServerError(unknown), "服务端新报错：x");
  assert.equal(localizeServerError("普通未编码错误"), "普通未编码错误");
  setActiveLocale("zh-CN");
});

test("localizeDoctorDetail：中文原样、英文翻译 stale/missing/审计链并保留状态关键字判定", () => {
  const staleZh = "ready（targets: stale（30h 未更新，疑似对端未消费/未写））";
  assert.equal(localizeDoctorDetail(staleZh, false), staleZh);
  assert.match(localizeDoctorDetail(staleZh, true), /30h since last update/);
  assert.match(localizeDoctorDetail("stale（5h 未更新，疑似对端未消费/未写）", true), /Contract file stale \(5h/);
  assert.match(localizeDoctorDetail("missing（契约文件不存在，对端未运行）", true), /Contract file missing/);
  assert.equal(localizeDoctorDetail("哈希链第 12 行损坏", true), "Audit hash chain is broken at line 12");
});

test("静态完整性：全部 bizError code 都登记在 en 词典与本地化映射中，errorText 接入 localizeServerError", () => {
  const en = JSON.parse(fs.readFileSync(path.join(REPO, "shared/i18n/en.json"), "utf8")) as Record<string, string>;
  const zh = JSON.parse(fs.readFileSync(path.join(REPO, "shared/i18n/zh-CN.json"), "utf8")) as Record<string, string>;
  const srvMap = fs.readFileSync(path.join(REPO, "client/srv-error-i18n.ts"), "utf8");
  const nativeSrc = fs.readFileSync(path.join(REPO, "client/controls/native.ts"), "utf8");
  assert.ok(nativeSrc.includes("localizeServerError(stripped)"), "errorText 未接入 localizeServerError");

  const files = ["index.server.ts", ...fs.readdirSync(path.join(REPO, "server")).filter((f) => f.endsWith(".ts")).map((f) => `server/${f}`),
    ...fs.readdirSync(path.join(REPO, "server/rpc")).filter((f) => f.endsWith(".ts")).map((f) => `server/rpc/${f}`)];
  const codes = new Set<string>();
  for (const f of files) {
    const src = fs.readFileSync(path.join(REPO, f), "utf8");
    for (const m of src.matchAll(/bizError\(\s*"(E_[A-Z0-9_]+)"/g)) codes.add(m[1]!);
  }
  assert.ok(codes.size >= 20, `预期至少 20 个精选业务错误码，实得 ${codes.size}`);
  for (const code of codes) {
    assert.ok(en[`srvErr.${code}`], `en 缺 srvErr.${code}`);
    assert.ok(zh[`srvErr.${code}`], `zh 缺 srvErr.${code}`);
    assert.ok(!/[\u4e00-\u9fff]/.test(en[`srvErr.${code}`]!), `en srvErr.${code} 含中文`);
    assert.ok(srvMap.includes(`case "${code}":`), `srv-error-i18n.ts 缺 ${code} 分支`);
  }
});
