/** 诊断探针：delegated chat 消息读取三路实测（只读）。
 *  用法: npx tsx scripts/probe-history.ts <chatId>
 *  路 A: agents.ref(chatId).refresh() —— 快照+nativeHandle？
 *  路 B: daemonClient.fetchAgentTimeline(chatId) —— 消息？
 *  路 C: fetchAgentHistory({filter.labels}) —— 列表里 delegated chat 长啥样？
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { createPaseoApi } from "@getpaseo/client";
const HOME = process.env.PASEO_HOME || `${process.env.HOME}/.paseo`;
const chatId = process.argv[2];
if (!chatId) { console.error("用法: node probe-history.ts <chatId>"); process.exit(1); }
const lock = JSON.parse(await readFile(join(HOME, "paseo.pid"), "utf8"));
const listen: string = lock.listen;
let url: string; let socketPath: string | undefined;
if (listen.startsWith("unix://")) { socketPath = listen.slice(7); url = `ws+unix://${socketPath}:/ws`; }
else { const m = /^(?:tcp:\/\/)?(localhost|127\.0\.0\.1):(\d{1,5})$/.exec(listen)!; url = `ws://${m[1]}:${m[2]}/ws`; }
const client = new DaemonClient({ url, socketPath, clientId: "probe-hist", clientType: "cli", appVersion: "0.16.0", connectTimeoutMs: 8000,
  localCredential: async () => { const t = (await readFile(join(HOME, "local-credential"), "utf8")).trim(); return /^[A-Za-z0-9_-]{43}$/.test(t) ? t : undefined; } });
await client.connect();
const api = createPaseoApi(client);

// 路 A: refresh —— nativeHandle 属 agent 扩展字段，用 in 收窄而非断言
const snap = await api.agents.ref(chatId).refresh().catch((e) => { console.log("A refresh err:", e instanceof Error ? e.message : e); return null; });
if (snap?.agent) {
  const a: Record<string, unknown> = { ...snap.agent };
  console.log("A refresh:", { status: snap.agent.status, labels: snap.agent.labels, pending: snap.agent.pendingPermissions?.length ?? 0,
    nativeHandle: "nativeHandle" in a ? a.nativeHandle : "(字段不存在)", providerHandle: "providerHandle" in a ? a.providerHandle : "(无)" });
} else {
  console.log("A refresh: null");
}

// 路 B: fetchAgentTimeline —— 载荷形状未知，dump keys 后逐条概览
const tl = await client.fetchAgentTimeline(chatId, { limit: 20 }).catch((e) => { console.log("B timeline err:", e instanceof Error ? e.message : e); return null; });
if (tl && typeof tl === "object") {
  const keys = Object.keys(tl);
  console.log("B timeline keys:", keys.join(","));
  const items = "entries" in tl && Array.isArray(tl.entries) ? tl.entries : [];
  console.log("B entries:", items.length);
  for (const it of items.slice(-10)) {
    if (it && typeof it === "object") console.log("  -", JSON.stringify(it).replace(/\\n/g, " ").slice(0, 260));
  }
} else {
  console.log("B timeline:", tl === null ? "err/null" : typeof tl);
}

// 路 C: fetchAgentHistory 按标签过滤（列表面语义验证）
const hist = await client.fetchAgentHistory({ filter: { labels: { "bots-plus.bot": "bot_window_probe" }, includeArchived: true } }).catch((e) => { console.log("C history err:", e instanceof Error ? e.message : e); return null; });
if (hist && typeof hist === "object" && "entries" in hist && Array.isArray(hist.entries)) {
  console.log("C history entries:", hist.entries.length);
  for (const e of hist.entries.slice(0, 8)) {
    if (e && typeof e === "object" && "id" in e) {
      const labels = "labels" in e && e.labels && typeof e.labels === "object" ? e.labels as Record<string, string> : {};
      console.log("  -", e.id, "role=", labels["role"], "status=", "status" in e ? e.status : "?", "title=", String("title" in e ? e.title : "").slice(0, 60));
    }
  }
} else {
  console.log("C history:", hist === null ? "err/null" : typeof hist);
}
await client.close();
