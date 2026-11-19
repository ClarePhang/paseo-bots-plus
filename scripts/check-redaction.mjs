#!/usr/bin/env node
/** 脱敏守卫：扫描即将公开的文件，命中真实个人数据/本机内部信息即非零退出。
 *
 * L1 模式（真实个人数据）：真实 telegram chatId、delegated chat id、真实卡片 id 段。
 * L2 模式（本机内部信息）：本机绝对路径、daemon serverId、内部网关 provider 名、个人 GitHub 身份/邮箱。
 *
 * 用法：node scripts/check-redaction.mjs   → 命中打印 文件:行号:摘要，退出码 1。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

// 规则两层（形态对齐 paseo-our-free-model：规则文件 local-only，gitignore 不入库）：
// ① 内置通用组（守卫脚本内联——拦截**形态**而非具体值，公开安全：路径/serverId/host 名格式）；
// ② 本地规则文件 .redaction-identity-rules.json（**真实标识值**：雇主网关/公司名/真人姓名/真实 id——
//    含敏感字面量故 gitignore，各开发者本地维护；缺失时只跑①并告警）。
const RULES_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".redaction-identity-rules.json");

function builtinRules() {
  return [
    { name: "local-absolute-path", pattern: /\/home\/[a-z_]+\//i, description: "Local absolute path (/home/<user>/)" },
    { name: "daemon-serverid", pattern: /srv_[A-Za-z0-9_]{8,}|LAPTOP-[A-Z0-9-]+/, description: "Daemon serverId or Windows laptop hostname" },
    { name: "contributor-host", pattern: /\b(?:LAPTOP|DESKTOP)-[A-Z0-9]{4,}\b/, description: "Contributor hostname" },
  ];
}

function loadLocalRules() {
  try {
    const spec = JSON.parse(readFileSync(RULES_FILE, "utf8"));
    return Object.entries(spec).map(([name, def]) => ({
      name,
      pattern: new RegExp(def.patterns.join("|"), def.flags ?? ""),
      description: def.description ?? "",
      local: true,
    }));
  } catch {
    console.warn(`[redaction] 本地规则文件缺失（${RULES_FILE}）——仅运行内置通用组；真实标识值（雇主/个人/真实 id）本仓不设防。`);
    return [];
  }
}

function buildRules() {
  return [...builtinRules(), ...loadLocalRules()];
}

const rules = buildRules().map((rule) => ({
  ...rule,
  // 豁免两层：① 规则文件自身=声明式规则源（patterns 字面量白名单位，全组豁免）；
  // ② personal 组在合法署名位（NOTICES/package.json repository）豁免。
  // local 组（真实值）豁免规则文件自身；personal 组额外豁免合法署名位（NOTICES/package.json repository）。
  allowFiles: /personal/.test(rule.name)
    ? /^THIRD_PARTY_NOTICES\.md$|^package\.json$|^\.redaction-identity-rules\.json$/
    : rule.local ? /^\.redaction-identity-rules\.json$/ : null,
}));
if (process.argv.includes("--message")) {
  // push 前兜底：全量提交信息扫描（commit-msg hook 是本地即时拦截，本模式为发布前终验）。
  const log = execSync("git log --all --format=%B", { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  let bad = 0;
  for (const { name, pattern, description } of buildRules()) {
    const m = log.match(pattern);
    if (m) { console.log(`[message] ${name}（${description}）命中：${m[0].slice(0, 40)}`); bad++; }
  }
  if (bad > 0) { console.error(`提交信息脱敏扫描：${bad} 组规则命中，禁止推送。`); process.exit(1); }
  console.log("提交信息脱敏扫描：通过（0 命中）");
  process.exit(0);
}

const files = execSync("git ls-files --cached --others --exclude-standard", { encoding: "utf8" })
  .split("\n")
  // P1-1（RevDocs 11-19）：守卫此前漏 .mts/.sh/.点文件——.adv2.mts（含 channelUser）曾以点前缀躲检。
  // 改为全量扫描+二进制/杂项白名单剔除。
  .filter((f) => f && !/\.(png|jpg|jpeg|gif|ico|woff|woff2|ttf|eot|mp4|webm|zip|tar|gz|node_modules\/)/.test(f));

let hits = 0;
for (const file of files) {
  let text;
  try { text = readFileSync(file, "utf8"); } catch { continue; }
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    for (const rule of rules) {
      if (rule.allowFiles && rule.allowFiles.test(file)) continue;
      if (rule.pattern.test(lines[i])) {
        console.log(`${file}:${i + 1}: [${rule.name}] ${lines[i].trim().slice(0, 90)}`);
        hits++;
      }
    }
  }
}
if (hits > 0) { console.error(`\n脱敏守卫：${hits} 处命中，禁止提交/发布。请脱敏后重试。`); process.exit(1); }
console.log("脱敏守卫：通过（0 命中）");
