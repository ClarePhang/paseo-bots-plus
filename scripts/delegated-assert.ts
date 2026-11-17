/** P2c v3 断言脚本：delegated 写审批闭环端到端断言（lv 实验 bot 专用）。
 *  断言：① 文件落盘（target workspace）② 审计 permission.before 归属 botId=target
 *        ③ delegated chat 时间线含 write 工具完成 + target 应答
 *  用法: npx tsx scripts/delegated-assert.ts <targetBotId> <fileName> [delegatedChatId]
 *  退出码：全过=0，任一失败=1（供 CI/巡检消费）。 */
import { readFile, stat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
const HOME = process.env.PASEO_HOME || `${process.env.HOME}/.paseo`;
const DATA = `${HOME}/plugin-data/bots-plus`;
const [targetBotId, fileName, chatIdArg] = process.argv.slice(2);
if (!targetBotId || !fileName) { console.error("用法: npx tsx scripts/delegated-assert.ts <targetBotId> <fileName> [delegatedChatId]"); process.exit(1); }
let failures = 0;
const check = (name: string, ok: boolean, detail: string) => { console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`); if (!ok) failures++; };

// ① 文件落盘
const wsFile = join(DATA, "bots", targetBotId, "workspace", fileName);
const size = await stat(wsFile).then((s) => s.size).catch(() => -1);
check("文件落盘", size >= 0, `${wsFile} (${size}B)`);

// ② 审计归属：今日+昨日 audit 目录里找 botId=target 的 permission.before
const today = new Date();
const dayDirs = [0, 1].map((d) => { const t = new Date(today.getTime() - d * 86_400_000); return `${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, "0")}${String(t.getDate()).padStart(2, "0")}`; });
let auditHit: { ts: string; requestId: string } | null = null;
for (const day of dayDirs) {
  const dir = join(DATA, "audit", day);
  let files: string[] = [];
  try { files = await readdir(dir); } catch { continue; }
  for (const fn of files) {
    const lines = (await readFile(join(dir, fn), "utf8").catch(() => "")).split("\n");
    for (const l of lines) {
      if (!l.trim()) continue;
      try {
        const d = JSON.parse(l) as { action?: string; payload?: { botId?: string; requestId?: string } };
        if (d.action === "permission.before" && d.payload?.botId === targetBotId) auditHit = { ts: String((d as { ts?: string }).ts ?? ""), requestId: d.payload.requestId ?? "" };
      } catch { /* 坏行跳过 */ }
    }
  }
}
check("审计归属 botId=target", auditHit !== null, auditHit ? `ts=${auditHit.ts} requestId=${auditHit.requestId.slice(0, 20)}` : "audit 无 permission.before{botId=target}");

// ③ delegated chat 时间线：write 完成 + 应答（chatId 缺省=从审计 requestId 的 agentId 反查不可得，需显式传）
if (chatIdArg) {
  const lock = JSON.parse(await readFile(join(HOME, "paseo.pid"), "utf8"));
  const listen: string = lock.listen;
  let url: string; let socketPath: string | undefined;
  if (listen.startsWith("unix://")) { socketPath = listen.slice(7); url = `ws+unix://${socketPath}:/ws`; }
  else { const m = /^(?:tcp:\/\/)?(localhost|127\.0\.0\.1):(\d{1,5})$/.exec(listen)!; url = `ws://${m[1]}:${m[2]}/ws`; }
  const client = new DaemonClient({ url, socketPath, clientId: "delegated-assert", clientType: "cli", appVersion: "0.16.0", connectTimeoutMs: 8000,
    localCredential: async () => { const t = (await readFile(join(HOME, "local-credential"), "utf8")).trim(); return /^[A-Za-z0-9_-]{43}$/.test(t) ? t : undefined; } });
  await client.connect();
  const tl = await client.fetchAgentTimeline(chatIdArg, { limit: 50 }).catch(() => null);
  const entries = tl && typeof tl === "object" && "entries" in tl && Array.isArray(tl.entries) ? tl.entries : [];
  const writeDone = entries.some((e) => { if (!e || typeof e !== "object" || !("item" in e)) return false; const it = e.item; return it && typeof it === "object" && "name" in it && it.name === "write" && "status" in it && it.status === "completed"; });
  check("delegated chat write 工具完成", writeDone, `chat=${chatIdArg.slice(0, 8)} entries=${entries.length}`);
  const replied = entries.some((e) => { if (!e || typeof e !== "object" || !("item" in e)) return false; const it = e.item; return it && typeof it === "object" && "type" in it && it.type === "assistant_message"; });
  check("target 应答", replied);
  await client.close();
} else {
  console.log("⏭️ 时间线断言跳过（未传 delegatedChatId）");
}

console.log(failures === 0 ? "\nASSERT PASS" : `\nASSERT FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
