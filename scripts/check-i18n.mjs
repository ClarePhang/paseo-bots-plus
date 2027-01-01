#!/usr/bin/env node
/**
 * i18n 键集一致性校验：shared/i18n/zh-CN.json 与 shared/i18n/en.json 必须是同键集的 flat 字符串映射。
 * 缺键、嵌套值、非字符串值、JSON 损坏、代码引用缺失（含单引号与模板前缀域）一律 exit 1。
 * 纯函数导出供 tests/scripts-gates.test.ts 单测（import 时不执行检查）。
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path, { join, relative } from "node:path";
import ts from "typescript";
/**
 * 扫描源码中的 t() 引用：
 * - 双引号/单引号字面量（兼容转义）→ literalKeys；
 * - 模板字面量：无插值 → literalKeys；带插值 → 取 `${` 前静态 prefix 加入 templatePrefixes。
 */
export function collectTKeyRefs(source) {
  const literalKeys = new Set();
  const templatePrefixes = new Set();
  for (const m of source.matchAll(/\bt\(\s*"((?:[^"\\]|\\.)*)"/g)) literalKeys.add(m[1]);
  for (const m of source.matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)) literalKeys.add(m[1]);
  for (const m of source.matchAll(/\bt\(\s*`([^`]*)`/g)) {
    const raw = m[1];
    const spanIdx = raw.indexOf("${");
    if (spanIdx === -1) literalKeys.add(raw);
    else if (spanIdx > 0) templatePrefixes.add(raw.slice(0, spanIdx));
  }
  return { literalKeys: [...literalKeys], templatePrefixes: [...templatePrefixes] };
}

/** 模板静态前缀域校验：每个前缀必须在字典中命中至少一个键（抓拼错的前缀域，如 common.rng.）。 */
export function findUnmatchedTemplatePrefixes(templatePrefixes, catalogKeys) {
  const keys = catalogKeys instanceof Set ? catalogKeys : new Set(catalogKeys);
  return templatePrefixes.filter((prefix) => {
    for (const key of keys) if (key.startsWith(prefix)) return false;
    return true;
  });
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(tsx?|ts)$/.test(name)) out.push(p);
  }
  return out;
}

function main() {
  const repoRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const files = {
    "zh-CN": join(repoRoot, "shared", "i18n", "zh-CN.json"),
    en: join(repoRoot, "shared", "i18n", "en.json"),
  };

  function loadKeys(label, file) {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      console.error(`✗ ${label}（${file}）：JSON 解析失败（${error.message}）`);
      process.exit(1);
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      console.error(`✗ ${label}（${file}）：顶层必须是对象`);
      process.exit(1);
    }
    const keys = Object.keys(parsed);
    for (const key of keys) {
      if (typeof parsed[key] !== "string") {
        console.error(`✗ ${label}（${file}）：键 "${key}" 的值必须是字符串（flat 字典禁嵌套）`);
        process.exit(1);
      }
    }
    return keys;
  }

  const zhKeys = new Set(loadKeys("zh-CN", files["zh-CN"]));
  const enKeys = new Set(loadKeys("en", files.en));
  const cjkRegex = /[一-鿿]/;

  const missingInEn = [...zhKeys].filter((key) => !enKeys.has(key));
  const missingInZh = [...enKeys].filter((key) => !zhKeys.has(key));
  if (missingInEn.length > 0 || missingInZh.length > 0) {
    for (const key of missingInEn) console.error(`✗ 缺 en 键: ${key}`);
    for (const key of missingInZh) console.error(`✗ 缺 zh-CN 键: ${key}`);
    process.exit(1);
  }

  // 代码引用扫描：client/ 与 index.client.tsx 内 t("...")/t('...')/t(`...`) 字面键与前缀域必须命中。
  const literalRefs = new Set();
  const templatePrefixes = new Set();
  const scanFiles = [...walk(join(repoRoot, "client")), join(repoRoot, "index.client.tsx")];
  for (const file of scanFiles) {
    const refs = collectTKeyRefs(readFileSync(file, "utf8"));
    for (const key of refs.literalKeys) literalRefs.add(key);
    for (const prefix of refs.templatePrefixes) templatePrefixes.add(prefix);
  }
  const used = new Set(literalRefs);
  const missingUsed = [...used].filter((key) => !zhKeys.has(key) || !enKeys.has(key));
  if (missingUsed.length > 0) {
    for (const key of missingUsed) console.error(`✗ 代码引用键缺字典: ${key}`);
    process.exit(1);
  }
  const unmatchedPrefixes = findUnmatchedTemplatePrefixes([...templatePrefixes], zhKeys);
  if (unmatchedPrefixes.length > 0) {
    for (const prefix of unmatchedPrefixes) console.error(`✗ 代码模板键前缀域无匹配字典键: t(\`${prefix}\${...}\`)`);
    process.exit(1);
  }

  // en 值不得残留中文（防哨兵值/漏翻混入英文界面；语言本名走代码常量 LOCALE_NATIVE_NAMES 不入字典）。
  const enDict = JSON.parse(readFileSync(files.en, "utf8"));
  const cjkEnValues = Object.entries(enDict).filter(([, value]) => cjkRegex.test(value));
  if (cjkEnValues.length > 0) {
    for (const [key] of cjkEnValues) console.error(`✗ en 值含未翻译中文: ${key}`);
    process.exit(1);
  }

  // 硬编码文案扫描（P4·红线⑧）：TS AST 天然跳过注释；JSX 文本 / 可翻译属性 / 普通中文字面量
  // 未走 t() 即红。白名单：名为 keywords 的属性/字段（中英搜索词）与 t("...") 的直接实参。
  const cjk = /[一-鿿]/;
  function insideKeywords(node) {
    for (let p = node.parent; p; p = p.parent) {
      if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === "keywords") return true;
      if (ts.isJsxAttribute(p) && ts.isIdentifier(p.name) && p.name.text === "keywords") return true;
    }
    return false;
  }
  function insideTCall(node) {
    const parent = node.parent;
    return ts.isCallExpression(parent) && ts.isIdentifier(parent.expression) && parent.expression.text === "t" && parent.arguments.includes(node);
  }
  const hardcoded = [];
  for (const file of scanFiles) {
    const source = readFileSync(file, "utf8");
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const report = (node, kind) => {
      const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      const text = node.getText(sf).replace(/\s+/g, " ").slice(0, 80);
      hardcoded.push(`${relative(repoRoot, file)}:${line + 1}:${character + 1} ${kind} ${text}`);
    };
    const visit = (node) => {
      if (ts.isJsxText(node) && cjk.test(node.text)) {
        report(node, "JSX文本");
      } else if (
        ts.isJsxAttribute(node) &&
        !(ts.isIdentifier(node.name) && node.name.text === "keywords") &&
        node.initializer &&
        ts.isStringLiteral(node.initializer) &&
        cjk.test(node.initializer.text)
      ) {
        report(node, "属性");
      } else if (
        (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
        cjk.test(node.text) &&
        !ts.isJsxAttribute(node.parent) &&
        !insideTCall(node) &&
        !insideKeywords(node)
      ) {
        report(node, "字面量");
      } else if (ts.isTemplateExpression(node) && !insideTCall(node) && !insideKeywords(node)) {
        // office i18n 审计（2026-11-30）发现的盲区：带插值的模板字面量（`剩余 ${n} 项`）此前漏扫——
        // 拼接首尾静态段判 CJK；t(`...`) 直接实参已在 insideTCall 豁免。
        const literal = node.head.text + node.templateSpans.map((span) => span.literal.text).join("");
        if (cjk.test(literal)) report(node, "模板");
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  if (hardcoded.length > 0) {
    for (const line of hardcoded) console.error(`✗ 未翻译文案: ${line}`);
    console.error(`✗ 未翻译文案 ${hardcoded.length} 处——UI 文案必须走 t()/字典；搜索关键词请用 keywords 属性。`);
    process.exit(1);
  }

  console.log(`✓ i18n 键集一致：${zhKeys.size} 键（shared/i18n/zh-CN.json ⇄ shared/i18n/en.json）；代码引用 ${used.size} 键全命中 + 模板前缀域 ${templatePrefixes.size} 个全命中；未翻译文案 0`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
