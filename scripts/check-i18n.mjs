#!/usr/bin/env node
/**
 * i18n 键集一致性校验：shared/i18n/zh-CN.json 与 shared/i18n/en.json 必须是同键集的 flat 字符串映射。
 * 缺键、嵌套值、非字符串值、JSON 损坏一律 exit 1。
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const repoRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const files = {
  "zh-CN": path.join(repoRoot, "shared", "i18n", "zh-CN.json"),
  en: path.join(repoRoot, "shared", "i18n", "en.json"),
};

/** 读入并校验单语言字典，返回键列表；任何不合规直接退出。 */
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

const missingInEn = [...zhKeys].filter((key) => !enKeys.has(key));
const missingInZh = [...enKeys].filter((key) => !zhKeys.has(key));
if (missingInEn.length > 0 || missingInZh.length > 0) {
  for (const key of missingInEn) console.error(`✗ 缺 en 键: ${key}`);
  for (const key of missingInZh) console.error(`✗ 缺 zh-CN 键: ${key}`);
  process.exit(1);
}

// 代码引用扫描：client/ 内 t("...")/fmt(t("...")…) 的字面键必须存在（advisor-2 复核 R4：键集一致≠引用全命中，盲绿）。
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(tsx?|ts)$/.test(name)) out.push(p);
  }
  return out;
}
const used = new Set();
for (const file of walk(join(repoRoot, "client"))) {
  const src = readFileSync(file, "utf8");
  for (const m of src.matchAll(/\bt\(\s*"([^"]+)"/g)) used.add(m[1]);
}
for (const rootFile of ["index.client.tsx"]) {
  const src = readFileSync(join(repoRoot, rootFile), "utf8");
  for (const m of src.matchAll(/\bt\(\s*"([^"]+)"/g)) used.add(m[1]);
}
const missingUsed = [...used].filter((key) => !zhKeys.has(key) || !enKeys.has(key));
if (missingUsed.length > 0) {
  for (const key of missingUsed) console.error(`✗ 代码引用键缺字典: ${key}`);
  process.exit(1);
}

console.log(`✓ i18n 键集一致：${zhKeys.size} 键（shared/i18n/zh-CN.json ⇄ shared/i18n/en.json）；代码引用 ${used.size} 键全命中`);
