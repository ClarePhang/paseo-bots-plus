/** delegated chat 消息读取（P2c v3 诊断定稿方法论）：
 *  daemon API 路 = DaemonClient.fetchAgentTimeline(chatId) —— entries[].item.{type,text} 直读
 *  （fetchAgentHistory 是 agent 列表 API，非消息；refresh 快照无 nativeHandle 字段——文件系统路仅兜底）。
 *  文件系统兜底路 = ~/.omp/agent/sessions/<cwd 路径斜杠换连字符>/<ts>_<sessionUuid>.jsonl
 *  （chatId 与文件名 uuid 不同源，需按内容/时间定位——grep -rl chatId）。
 *  用法: npx tsx scripts/delegated-history.ts <chatId> [limit] */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
const HOME = process.env.PASEO_HOME || `${process.env.HOME}/.paseo`;
const chatId = process.argv[2];
const limit = Number(process.argv[3] ?? 50);
if (!chatId) { console.error("用法: npx tsx scripts/delegated-history.ts <chatAgentId> [limit]"); process.exit(1); }
const lock = JSON.parse(await readFile(join(HOME, "paseo.pid"), "utf8"));
const listen: string = lock.listen;
let url: string; let socketPath: string | undefined;
if (listen.startsWith("unix://")) { socketPath = listen.slice(7); url = `ws+unix://${socketPath}:/ws`; }
else { const m = /^(?:tcp:\/\/)?(localhost|127\.0\.0\.1):(\d{1,5})$/.exec(listen)!; url = `ws://${m[1]}:${m[2]}/ws`; }
const client = new DaemonClient({ url, socketPath, clientId: "delegated-hist", clientType: "cli", appVersion: "0.16.0", connectTimeoutMs: 8000,
  localCredential: async () => { const t = (await readFile(join(HOME, "local-credential"), "utf8")).trim(); return /^[A-Za-z0-9_-]{43}$/.test(t) ? t : undefined; } });
await client.connect();
const tl = await client.fetchAgentTimeline(chatId, { limit }).catch((e) => { console.error("fetchAgentTimeline 失败:", e instanceof Error ? e.message : e); return null; });
if (!tl) { await client.close(); process.exit(1); }
const entries = "entries" in tl && Array.isArray(tl.entries) ? tl.entries : [];
console.log(`# ${chatId} entries=${entries.length} hasOlder=${"hasOlder" in tl ? tl.hasOlder : "?"}`);
for (const e of entries) {
  if (!e || typeof e !== "object" || !("item" in e)) continue;
  const item = e.item;
  if (!item || typeof item !== "object" || !("type" in item)) continue;
  const ts = "timestamp" in e && typeof e.timestamp === "string" ? e.timestamp : "";
  if (item.type === "user_message" || item.type === "assistant_message" || item.type === "reasoning") {
    console.log(`[${ts}] ${item.type}: ${String("text" in item ? item.text : "").replace(/\n/g, " ").slice(0, 400)}`);
  } else if (item.type === "toolCall" || item.type === "tool_call" || item.type === "toolUse") {
    console.log(`[${ts}] TOOL: ${JSON.stringify(item).replace(/\n/g, " ").slice(0, 300)}`);
  } else {
    console.log(`[${ts}] ${item.type}: ${JSON.stringify(item).replace(/\n/g, " ").slice(0, 200)}`);
  }
}
await client.close();
