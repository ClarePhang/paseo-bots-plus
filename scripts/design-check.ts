#!/usr/bin/env node
/**
 * self-test.md §3 LD 设计一致性检查（T 批落地）。LD-6（mermaid↔正文）保持人工。
 * 输出：CASE|PASS|detail；任何失败 → exit 1。
 * 用法：node --experimental-strip-types scripts/design-check.ts
 * 纯函数导出供 tests/scripts-gates.test.ts 单测（import 时不执行检查）。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { FLAGS } from "../shared/flags.ts";

const defaultRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** LD-4：只从 defineRpc({ name: "..." }) 块提取 RPC 名，避免全文件扫描误计其他 name: 字段。 */
export function extractRpcNames(contractsSource: string): string[] {
  return [...contractsSource.matchAll(/defineRpc\s*\(\s*\{[\s\S]*?name:\s*"([^"]+)"/g)].map((m) => m[1]!);
}

/** LD-5 影子脚本不变量：staging 临时目录 patch + 守卫先于 DST 切换、无字面 home 路径、无预清 DST。 */
export function isShadowGuardedScript(script: string): boolean {
  const requiredTokens = [
    "bots-contract-u",
    "bots-plus-u",
    "paseo-bots-plus-u",
    "guards OK",
    "mktemp -d",
    ".shadow-staging.",
    "sys.argv[1]",
    'python3 - "$STAGING"',
  ];
  if (!requiredTokens.every((token) => script.includes(token))) return false;
  if (script.includes("'~/") || script.includes('"~/') || script.includes("~/" + "clare_oss")) return false;
  // 禁止任何对 "$DST 的直接 rm -rf（DST 清理只能 find -mindepth 1 且排除 node_modules，且在 staging 守卫之后）
  if (/rm\s+-rf[^\n]*"\$DST/.test(script)) return false;
  const guardIdx = script.indexOf('print("guards OK")');
  const cleanIdx = script.indexOf('find "$DST" -mindepth 1');
  return guardIdx !== -1 && cleanIdx !== -1 && guardIdx < cleanIdx;
}

/** LD-5 像素字体不变量：bubble.ts 的 tag() 必须经像素 text.ts 的 wrapText + stampText 绘制。 */
export function bubbleUsesPixelFont(bubbleSource: string): boolean {
  const importsPixelText = /from\s*["']\.\/text\.ts["']/.test(bubbleSource) && /\bstampText\b/.test(bubbleSource);
  if (!importsPixelText) return false;
  const tagStart = bubbleSource.indexOf("export function tag(");
  if (tagStart === -1) return false;
  const nextExport = bubbleSource.indexOf("\nexport ", tagStart + 1);
  const body = bubbleSource.slice(tagStart, nextExport === -1 ? undefined : nextExport);
  return body.includes("wrapText(") && body.includes("stampText(");
}

export function runDesignChecks(root: string = defaultRoot): boolean {
  let failed = false;
  const lines: string[] = [];
  function report(id: string, ok: boolean, detail: string) {
    lines.push(`${id}|${ok ? "PASS" : "FAIL"}|${detail}`);
    if (!ok) failed = true;
  }

  // LD-1 flag ID 唯一
  const ids = FLAGS.map((f) => f.id);
  const unique = new Set(ids);
  report("LD-1", unique.size === ids.length, `${ids.length} flags, ${ids.length - unique.size} duplicates`);

  // LD-2 矩阵同源（docs/flags.md 的 F-id 集合 == FLAGS 集合）
  const flagsDoc = readFileSync(path.join(root, "docs", "flags.md"), "utf8");
  const docIds = new Set([...flagsDoc.matchAll(/\bF\d{2}\b/g)].map((m) => m[0]));
  const codeIds = new Set(ids);
  const onlyDoc = [...docIds].filter((id) => !codeIds.has(id));
  const onlyCode = [...codeIds].filter((id) => !docIds.has(id));
  report("LD-2", onlyDoc.length === 0 && onlyCode.length === 0,
    onlyDoc.length === 0 && onlyCode.length === 0 ? "matrix==code" : `doc-only=[${onlyDoc}] code-only=[${onlyCode}]`);

  // LD-3 requires 闭环（全部指向存在的 flag id）
  const dangling = FLAGS.flatMap((f) => f.requires.filter((r) => !codeIds.has(r)));
  report("LD-3", dangling.length === 0, dangling.length === 0 ? `${FLAGS.reduce((n, f) => n + f.requires.length, 0)} edges closed` : `dangling=[${dangling}]`);

  // LD-4 RPC 清单↔契约同源（docs/design.md「RPC 全集」行 == shared/contracts.ts 的 defineRpc name 集合）
  const researchDir = path.join(root, "docs");
  const design = readFileSync(path.join(researchDir, "design.md"), "utf8");
  const fullSetMatch = design.match(/\*\*RPC 全集[^\n]*\*\*：([\s\S]*?)（C 批/);
  const fullSetText = fullSetMatch?.[1] ?? "";
  const docNames = new Set([...fullSetText.matchAll(/`([a-z][a-z-]*(?:\.[a-z-]+)+)`/g)].map((m) => m[1]));
  const contracts = readFileSync(path.join(root, "shared", "contracts.ts"), "utf8");
  const rpcNames = new Set(extractRpcNames(contracts));
  const rpcOnly = [...rpcNames].filter((n) => !docNames.has(n));
  const docOnly = [...docNames].filter((n) => !rpcNames.has(n));
  report("LD-4", rpcOnly.length === 0 && docOnly.length === 0 && docNames.size > 0,
    rpcOnly.length === 0 && docOnly.length === 0 ? `${rpcNames.size} rpc in sync` : `code-only=[${rpcOnly}] doc-only=[${docOnly}]`);

  // LD-5 红线↔代码检查点
  const sprite = readFileSync(path.join(root, "client", "pixel", "sprite.tsx"), "utf8");
  const spriteDeclared = sprite.includes("已知") || sprite.includes("已知接受") || sprite.includes("CPU 尖峰");
  const syncScript = readFileSync(path.join(root, "scripts", "sync-shadow.sh"), "utf8");
  const shadowGuarded = isShadowGuardedScript(syncScript);
  const officeView = readFileSync(path.join(root, "client", "office-view.tsx"), "utf8");
  const bubbleSource = readFileSync(path.join(root, "client", "pixel", "bubble.ts"), "utf8");
  // office-view 文字必须经 pixel/bubble.ts 的 tag()（像素字体内部绘制），不得绕过 tag 直接用 foldText/pixel/text；
  // 同时正向校验 tag() 自身确实走像素 text.ts 的 wrapText + stampText。
  const officeUsesTag = officeView.includes('from "./pixel/bubble.ts"') && /\btag\(/.test(officeView);
  const officeBypassesPixel = /pixel\/text|foldText/.test(officeView);
  const bubblePixelOk = bubbleUsesPixelFont(bubbleSource);
  report("LD-5", spriteDeclared && shadowGuarded && officeUsesTag && !officeBypassesPixel && bubblePixelOk,
    `sprite-declared=${spriteDeclared} shadow-guarded=${shadowGuarded} office-uses-tag=${officeUsesTag} office-bypasses-tag=${officeBypassesPixel} tag-uses-pixel-font=${bubblePixelOk}`);

  for (const line of lines) console.log(line);
  return !failed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runDesignChecks() ? 0 : 1;
}
