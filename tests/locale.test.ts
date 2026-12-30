import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import test, { afterEach } from "node:test";
import ts from "typescript";
import {
  DEFAULT_LOCALE,
  LOCALE_NATIVE_NAMES,
  getActiveLocale,
  registerLocale,
  resolveLocale,
  setActiveLocale,
  t,
} from "../shared/locales.ts";
import { BRIDGE_OFF_SENTINEL } from "../shared/contracts.ts";
import { bridgeStatusKind, summarizeDoctor } from "../client/doctor-model.ts";
import { connectHostI18n, subscribeLocale, syncPreference } from "../client/locale-store.ts";
import { botsPlusUiSettings } from "../client/sidebar-settings.ts";

const root = path.resolve(import.meta.dirname, "..");

afterEach(() => {
  syncPreference("auto");
  setActiveLocale("zh-CN");
});

test("resolveLocale：auto 跟随宿主中文、其余非空宿主语言回落 en、空值回落默认中文；显式偏好优先", () => {
  assert.equal(DEFAULT_LOCALE, "zh-CN");
  for (const host of ["zh-CN", "zh", "zh-Hans-CN", "zh-TW"]) {
    assert.equal(resolveLocale(host, "auto"), "zh-CN", host);
  }
  for (const host of ["en", "en-US", "ja", "ko", "es", "pt-BR", "fr", "ru"]) {
    assert.equal(resolveLocale(host, "auto"), "en", host);
  }
  assert.equal(resolveLocale(null, "auto"), "zh-CN");
  assert.equal(resolveLocale("   ", "auto"), "zh-CN");
  assert.equal(resolveLocale("en-US", "zh-CN"), "zh-CN", "显式选简体中文覆盖英文宿主");
  assert.equal(resolveLocale("zh-CN", "en"), "en", "显式选 English 覆盖中文宿主");
});

test("t() 默认读取 activeLocale，且显式传 locale 不受影响、缺键回落 zh-CN", () => {
  registerLocale("zh-CN", { "sample.greet": "你好", "sample.onlyZh": "仅中文" });
  registerLocale("en", { "sample.greet": "Hello" });
  setActiveLocale("zh-CN");
  assert.equal(t("sample.greet"), "你好");
  setActiveLocale("en");
  assert.equal(t("sample.greet"), "Hello");
  assert.equal(t("sample.onlyZh"), "仅中文", "en 缺键时回落 zh-CN 字典");
  assert.equal(t("sample.missing"), "sample.missing", "双语都缺返回 key");
  assert.equal(t("sample.greet", "zh-CN"), "你好", "显式 locale 参数不被 activeLocale 覆盖");
});

test("locale-store：connectHostI18n 响应宿主语言变更通知订阅者，syncPreference 立即写入 activeLocale", () => {
  const hostListeners = new Set<() => void>();
  const mockHost = {
    locale: "zh-CN",
    subscribe(fn: () => void) {
      hostListeners.add(fn);
      return () => hostListeners.delete(fn);
    },
  };
  let notified = 0;
  const unsubscribeUi = subscribeLocale(() => { notified += 1; });
  const disconnect = connectHostI18n(mockHost);
  assert.equal(getActiveLocale(), "zh-CN");

  mockHost.locale = "en-US";
  for (const fn of [...hostListeners]) fn();
  assert.equal(getActiveLocale(), "en");
  assert.equal(notified, 1, "有效语言变化才通知订阅者");

  mockHost.locale = "ja";
  for (const fn of [...hostListeners]) fn();
  assert.equal(getActiveLocale(), "en");
  assert.equal(notified, 1, "ja 与 en-US 都解析为 en，不重复触发重渲染");

  assert.equal(syncPreference("zh-CN"), "zh-CN");
  assert.equal(getActiveLocale(), "zh-CN");
  assert.equal(notified, 1, "渲染期 syncPreference 不反向通知订阅者");

  disconnect();
  unsubscribeUi();
  assert.equal(hostListeners.size, 0, "disconnect 解除宿主订阅");
});

test("connectHostI18n 兼容无 subscribe 的最小宿主替身", () => {
  const disconnect = connectHostI18n({ locale: "en" });
  assert.equal(getActiveLocale(), "en");
  assert.doesNotThrow(() => disconnect());
});

test("界面语言设备设置：默认值 auto、旧文档兼容、非法值 catch 为 auto", () => {
  assert.equal(botsPlusUiSettings.schema.parse({}).language, "auto");
  assert.equal(botsPlusUiSettings.schema.parse({ language: "en" }).language, "en");
  assert.equal(botsPlusUiSettings.schema.parse({ language: "fr" }).language, "auto");
  assert.equal(LOCALE_NATIVE_NAMES["zh-CN"], "简体中文");
  assert.equal(LOCALE_NATIVE_NAMES.en, "English");
});

test("Doctor bridgeHealth 的未启用哨兵是协议常量，切换英文界面后仍判 off 不误报 warn", () => {
  assert.equal(BRIDGE_OFF_SENTINEL, "未启用");
  setActiveLocale("en");
  assert.equal(bridgeStatusKind(BRIDGE_OFF_SENTINEL), "off");
  const summary = summarizeDoctor({ flags: [], circuitStates: {}, bridgeHealth: { "paseo-im(F20)": BRIDGE_OFF_SENTINEL } });
  assert.equal(summary.bridgeOffCount, 1);
  assert.equal(summary.bridgeWarnCount, 0);
  assert.equal(summary.hasIssues, false);
});

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

test("防回归：client 与 index.client.tsx 不允许模块顶层（函数体外）调用 t() 固化语言快照", () => {
  const files = [...walk(path.join(root, "client")), path.join(root, "index.client.tsx")];
  const offenders: string[] = [];
  for (const file of files) {
    const sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "t") {
        let p: ts.Node | undefined = node.parent;
        let inFunction = false;
        while (p) {
          if (ts.isFunctionLike(p)) { inFunction = true; break; }
          p = p.parent;
        }
        if (!inFunction) {
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
          offenders.push(`${path.relative(root, file)}:${line + 1} ${node.getText(sf).slice(0, 60)}`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  assert.deepEqual(offenders, [], `发现模块顶层 t() 调用，切换语言时不会重算:\n${offenders.join("\n")}`);
});

test("入口接线防回归：LocaleGate 包在 MenuProvider 外层并挂载 connectHostI18n 生命周期", () => {
  const src = readFileSync(path.join(root, "index.client.tsx"), "utf8");
  assert.ok(src.includes("connectHostI18n(client.i18n)"), "contribute 连接宿主 i18n");
  assert.ok(src.includes("disconnectI18n()"), "cleanup 解绑宿主 i18n");
  assert.ok(src.includes("<LocaleGate>\n          <MenuProvider"), "LocaleGate 在 MenuProvider 外层，切语言重挂载同时关闭残留菜单");
});
