#!/usr/bin/env node
/**
 * 05-self-test.md §3 LD 设计一致性检查（T 批落地）。LD-6（mermaid↔正文）保持人工。
 * 输出：CASE|PASS|detail；任何失败 → exit 1。
 * 用法：node --experimental-strip-types scripts/design-check.ts
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FLAGS } from "../shared/flags.ts";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// research workspace 与 repo 是两棵独立的树（/home/clare/workspace vs /home/clare/clare_oss）——绝对路径。
const researchDir = "/home/clare/workspace/clare_workspace/research/paseo-bots-plus";
let failed = false;
function report(id: string, ok: boolean, detail: string) {
  console.log(`${id}|${ok ? "PASS" : "FAIL"}|${detail}`);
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

// LD-4 RPC 清单↔契约同源（02 §3.6 的「RPC 全集」行 == shared/contracts.ts 的 name 集合；
// 表格中的规划项（learn.capture/nightmare.run 等）不在全集行，不计入断言）
const design = readFileSync(path.join(researchDir, "02-design.md"), "utf8");
const fullSetMatch = design.match(/\*\*RPC 全集[^\n]*\*\*：([\s\S]*?)（C 批/);
const fullSetText = fullSetMatch?.[1] ?? "";
const docNames = new Set([...fullSetText.matchAll(/`([a-z]+\.[a-z-]+)`/g)].map((m) => m[1]));
const contracts = readFileSync(path.join(root, "shared", "contracts.ts"), "utf8");
const rpcNames = new Set([...contracts.matchAll(/name: "([^"]+)"/g)].map((m) => m[1]));
const rpcOnly = [...rpcNames].filter((n) => !docNames.has(n));
const docOnly = [...docNames].filter((n) => !rpcNames.has(n));
report("LD-4", rpcOnly.length === 0 && docOnly.length === 0 && docNames.size > 0,
  rpcOnly.length === 0 && docOnly.length === 0 ? `${rpcNames.size} rpc in sync` : `code-only=[${rpcOnly}] doc-only=[${docOnly}]`);

// LD-5 红线↔代码检查点（三处）
const sprite = readFileSync(path.join(root, "client", "pixel", "sprite.tsx"), "utf8");
const spriteDeclared = sprite.includes("已知") || sprite.includes("已知接受") || sprite.includes("CPU 尖峰");
const syncScript = readFileSync(path.join(root, "scripts", "sync-shadow.sh"), "utf8");
const shadowGuarded = syncScript.includes("bots-contract-u") && syncScript.includes("guards OK");
let chineseInPixel = false;
const officeView = readFileSync(path.join(root, "client", "office-view.tsx"), "utf8");
chineseInPixel = /pixel\/text|foldText/.test(officeView); // 红线②代理检查：office 文本不走像素字体
report("LD-5", spriteDeclared && shadowGuarded && !chineseInPixel,
  `sprite-declared=${spriteDeclared} shadow-guarded=${shadowGuarded} office-uses-pixel-font=${chineseInPixel}`);

process.exit(failed ? 1 : 0);
