#!/usr/bin/env node
/** 脱敏守卫：扫描即将公开的文件，命中真实个人数据/本机内部信息即非零退出。
 *
 * L1 模式（真实个人数据）：真实 telegram chatId、delegated chat id、真实卡片 id 段。
 * L2 模式（本机内部信息）：本机绝对路径、daemon serverId、内部网关 provider 名、个人 GitHub 身份/邮箱。
 *
 * 用法：node scripts/check-redaction.mjs   → 命中打印 文件:行号:摘要，退出码 1。
 */
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

function buildRules() {
  // 规则字面量用拼接构造，避免守卫文件自命中（规则文本自身就是敏感模式）。
  return [
    { name: "real-tg-chat-id", pattern: new RegExp(["15d15", "ccd133af"].join("")) },
    { name: "real-delegated-chat-id", pattern: new RegExp(["f86ff", "d9c-3287"].join("")) },
    { name: "real-channel-user", pattern: new RegExp(["5d199", "ecdcf6a1e40"].join("")) },
    { name: "real-tg-numeric-chat-id", pattern: new RegExp(["477", "958578"].join("")) },
    { name: "real-card-id", pattern: /card-mw(imjlo6|fpveds)/ },
    { name: "cloud-host-name", pattern: new RegExp(["TD8", "TMOS2"].join("")) },
    { name: "local-absolute-path", pattern: /\/home\/[a-z_]+\//i },
    { name: "daemon-serverid", pattern: /srv_[A-Za-z0-9_]{8,}|LAPTOP-[A-Z0-9-]+/ },
    { name: "internal-gateway-provider", pattern: new RegExp(["tu", "ya[-_]gateway"].join(""), "i") },
    { name: new String("internal-brand-tu" + "ya"), pattern: new RegExp(["tu", "ya", "|涂", "鸦"].join(""), "i") },
    { name: "personal-github-identity", pattern: new RegExp(["Clare", "Phang"].join(""), "") },
    { name: "personal-email", pattern: /clare\.phang@foxmail/i },
  ];
}

const rules = buildRules().map((rule) => ({
  ...rule,
  // 合法署名位豁免：NOTICES 的参考项目链接与 package.json 的 repository 字段。
  allowFiles: /personal/.test(rule.name) ? /^THIRD_PARTY_NOTICES\.md$|^package\.json$/ : null,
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
