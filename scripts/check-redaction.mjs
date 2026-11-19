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

// 规则外置：.redaction-identity-rules.json（形态对齐 paseo-our-free-model 同名文件——跨项目统一）。
// 分组：employer-*（雇主网关/模型路径/公司名/中文名）+ contributor-host/internal-identity（参考项目共享组）
// + 本项目特有真实标识组（real-*）+ 本机/身份组。规则文件自身为声明式白名单位（patterns 字面量豁免扫描）。
const RULES_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".redaction-identity-rules.json");

function buildRules() {
  const spec = JSON.parse(readFileSync(RULES_FILE, "utf8"));
  return Object.entries(spec).map(([name, def]) => ({
    name,
    pattern: new RegExp(def.patterns.join("|"), def.flags ?? ""),
    description: def.description ?? "",
  }));
}

const rules = buildRules().map((rule) => ({
  ...rule,
  // 合法署名位豁免：NOTICES 的参考项目链接与 package.json 的 repository 字段。
  allowFiles: rule.name === ".redaction-identity-rules.json-file" ? null : (/personal/.test(rule.name) ? /^THIRD_PARTY_NOTICES\.md$|^package\.json$|^\.redaction-identity-rules\.json$/ : (/^(employer|contributor|internal|real|cloud|local|daemon)/.test(rule.name) && rule.name !== "local-absolute-path" && rule.name !== "daemon-serverid" ? /^\.redaction-identity-rules\.json$/ : null)),
}));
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
