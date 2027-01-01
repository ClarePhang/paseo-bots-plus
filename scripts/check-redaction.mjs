#!/usr/bin/env node
/** 脱敏守卫：扫描即将公开的文件，命中真实个人数据/本机内部信息即非零退出。
 *
 * L1 模式（真实个人数据）：真实 telegram chatId、delegated chat id、真实卡片 id 段（本地规则文件提供）。
 * L2 模式（本机内部信息）：本机绝对路径（/home/<user>/、/Users/<user>/ 与个人 home 检出子目录）、daemon serverId、内部网关 provider 名。
 *
 * 用法：node scripts/check-redaction.mjs [--message]
 * 纯函数导出（builtinRules/loadRules/scanText）供 .githooks/commit-msg 与 tests/scripts-gates.test.ts 复用。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

export const RULES_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".redaction-identity-rules.json");
export const REPO_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const GENERIC_LOCAL_GROUP_NAMES = new Set(["contributor-host", "local-absolute-path", "daemon-serverid"]);
export const GENERIC_ONLY_WARNING = "[redaction] 降级告警：本地规则仅含通用形态组，无真实标识值组——真实 chatId/内部网关/姓名不设防。";

/** 构造无状态正则：剥离 g/y 防 lastIndex 推进导致间歇漏检。 */
function compilePattern(source, flags) {
  return new RegExp(source, String(flags ?? "").replace(/[gy]/g, ""));
}

export function builtinRules() {
  return [
    { name: "local-absolute-path", pattern: compilePattern("\\/home\\/[a-z_]+\\/", "i"), description: "Local absolute path (/home/<user>/)" },
    { name: "mac-absolute-path", pattern: compilePattern("\\/Users\\/[a-z_]+\\/", "i"), description: "macOS absolute path (/Users/<user>/)" },
    { name: "home-relative-personal-path", pattern: compilePattern("~\\/clare_oss\\b", ""), description: "Home-relative personal checkout" },
    { name: "daemon-serverid", pattern: compilePattern("srv_[A-Za-z0-9_]{8,}|LAPTOP-[A-Z0-9-]+", ""), description: "Daemon serverId or Windows laptop hostname" },
    { name: "contributor-host", pattern: compilePattern("\\b(?:LAPTOP|DESKTOP)-[A-Z0-9]{4,}\\b", ""), description: "Contributor hostname" },
  ];
}

/** 只认 def.patterns 为数组且非 `_` 前缀元数据键的组；判断有效组名是否全落在通用组集合内。 */
export function isGenericOnlySpec(spec) {
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) return false;
  const entries = Object.entries(spec).filter(([name, def]) => !name.startsWith("_") && def && typeof def === "object" && Array.isArray(def.patterns));
  return entries.length === 0 || entries.every(([name]) => GENERIC_LOCAL_GROUP_NAMES.has(name));
}

export function localRulesFromSpec(spec) {
  const out = [];
  for (const [name, def] of Object.entries(spec)) {
    if (name.startsWith("_") || !def || typeof def !== "object" || !Array.isArray(def.patterns)) continue;
    out.push({
      name,
      pattern: compilePattern(def.patterns.join("|"), def.flags ?? ""),
      description: typeof def.description === "string" ? def.description : "",
      local: true,
    });
  }
  return out;
}

/** 读取本地规则文件（不打印日志）；缺失/损坏/非对象一律 status="missing" 由调用方决定告警或 fail-closed。 */
export function loadLocalRules(filePath = RULES_FILE) {
  let spec;
  try {
    spec = JSON.parse(readFileSync(filePath, "utf8"));
    if (!spec || typeof spec !== "object" || Array.isArray(spec)) throw new Error("顶层非对象");
  } catch {
    return { rules: [], status: "missing" };
  }
  try {
    return { rules: localRulesFromSpec(spec), status: isGenericOnlySpec(spec) ? "generic-only" : "ok" };
  } catch {
    return { rules: [], status: "missing" };
  }
}

function decorateRules(rules) {
  return rules.map((rule) => ({
    ...rule,
    // 豁免两层：① 规则文件自身=声明式规则源（patterns 字面量白名单位，local 组豁免自身）；
    // ② personal 组在合法署名位（NOTICES/package.json repository）豁免。
    allowFiles: /personal/.test(rule.name)
      ? /^THIRD_PARTY_NOTICES\.md$|^package\.json$|^\.redaction-identity-rules\.json$/
      : rule.local ? /^\.redaction-identity-rules\.json$/ : null,
  }));
}

export function loadRules(opts = {}) {
  const localFile = opts.localFile ?? RULES_FILE;
  const local = loadLocalRules(localFile);
  return { rules: decorateRules([...builtinRules(), ...local.rules]), localStatus: local.status, localFile };
}

export function buildRules(opts = {}) {
  return loadRules(opts).rules;
}

/**
 * 纯文本扫描：返回命中数组 [{ name, description, match, line, text }]（line 从 1 起；不传 file 时不套文件豁免）。
 * 每次 exec 前显式重置 lastIndex（双保险）。
 */
export function scanText(text, opts = {}) {
  const rules = opts.rules ?? buildRules();
  const file = opts.file ?? null;
  const hits = [];
  const lines = String(text).split("\n");
  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i];
    for (const rule of rules) {
      if (file && rule.allowFiles && rule.allowFiles.test(file)) continue;
      rule.pattern.lastIndex = 0;
      const m = rule.pattern.exec(lineText);
      if (m) hits.push({ name: rule.name, description: rule.description ?? "", match: m[0], line: i + 1, text: lineText.trim().slice(0, 90) });
    }
  }
  return hits;
}

export function warnLocalStatus(localStatus, localFile = RULES_FILE) {
  if (localStatus === "generic-only") {
    console.warn(GENERIC_ONLY_WARNING);
  } else if (localStatus === "missing") {
    console.warn(`[redaction] 本地规则文件缺失（${localFile}）——仅运行内置通用组；真实标识值（雇主/个人/真实 id）本仓不设防。`);
  }
}

function main() {
  const { rules, localStatus, localFile } = loadRules();
  warnLocalStatus(localStatus, localFile);

  if (process.argv.includes("--message")) {
    // push 前兜底：全量提交信息扫描（commit-msg hook 是本地即时拦截，本模式为发布前终验）。
    const log = execFileSync("git", ["log", "--all", "--format=%B"], { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    const hits = scanText(log, { rules });
    if (hits.length > 0) {
      const byRule = new Map();
      for (const h of hits) if (!byRule.has(h.name)) byRule.set(h.name, h);
      for (const [name, h] of byRule) {
        console.log(`[message] ${name}（${h.description}）命中（共 ${hits.filter((x) => x.name === name).length} 处）：${h.match.slice(0, 40)}`);
      }
      console.error(`提交信息脱敏扫描：${byRule.size} 组规则命中，禁止推送。`);
      process.exit(1);
    }
    console.log("提交信息脱敏扫描：通过（0 命中）");
    process.exit(0);
  }

  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\0")
    // -z：非 ASCII 文件名不 C-quote；全量扫描+二进制/第三方 vendored 快照（含上游测试 /Users/... 占位路径）剔除。
    .filter((f) => f && !f.startsWith("third_party/") && !/\.(png|jpg|jpeg|gif|ico|woff|woff2|ttf|eot|mp4|webm|zip|tar|gz)$/.test(f) && !f.includes("node_modules/"));

  let hits = 0;
  let readErrors = 0;
  for (const file of files) {
    let text;
    try {
      text = readFileSync(path.join(REPO_ROOT, file), "utf8");
    } catch (err) {
      // 仅 ENOENT（列出后被删除）可跳过；其余读取错误 fail-closed，绝不静默漏扫。
      if (err && err.code === "ENOENT") continue;
      console.error(`[redaction] 读取失败（fail-closed）: ${file}: ${err instanceof Error ? err.message : String(err)}`);
      readErrors += 1;
      continue;
    }
    for (const h of scanText(text, { rules, file })) {
      console.log(`${file}:${h.line}: [${h.name}] ${h.text}`);
      hits++;
    }
  }
  if (readErrors > 0) { console.error(`\n脱敏守卫：${readErrors} 个文件读取失败，禁止提交/发布。`); process.exit(1); }
  if (hits > 0) { console.error(`\n脱敏守卫：${hits} 处命中，禁止提交/发布。请脱敏后重试。`); process.exit(1); }
  console.log("脱敏守卫：通过（0 命中）");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
