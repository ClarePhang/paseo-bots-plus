/** delegated chat 消息读取（P2c 验收方法论）：nativeHandle → omp session jsonl 直读。
 *  fetchAgentHistory=agent 列表过滤（非单 chat 消息）——单 chat 消息走本路径。 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { createPaseoApi } from "@getpaseo/client";
const HOME = process.env.PASEO_HOME || `${process.env.HOME}/.paseo`;
const chatId = process.argv[2];
if (!chatId) { console.error("用法: node delegated-history.ts <chatAgentId>"); process.exit(1); }
const lock = JSON.parse(await readFile(join(HOME, "paseo.pid"), "utf8"));
const listen: string = lock.listen;
let url: string; let socketPath: string | undefined;
if (listen.startsWith("unix://")) { socketPath = listen.slice(7); url = `ws+unix://${socketPath}:/ws`; }
else { const m = /^(?:tcp:\/\/)?(localhost|127\.0\.0\.1):(\d{1,5})$/.exec(listen)!; url = `ws://${m[1]}:${m[2]}/ws`; }
const client = new DaemonClient({ url, socketPath, clientId: "delegated-hist", clientType: "cli", appVersion: "0.16.0", connectTimeoutMs: 8000,
  localCredential: async () => { const t = (await readFile(join(HOME, "local-credential"), "utf8")).trim(); return /^[A-Za-z0-9_-]{43}$/.test(t) ? t : undefined; } });
await client.connect();
const api = createPaseoApi(client);
const snap = await api.agents.ref(chatId).refresh().catch(() => null);
const handle: string | undefined = snap?.agent.nativeHandle;
if (!handle) { console.log("nativeHandle 不可得（agent 不存在/未提供）"); await client.close(); process.exit(0); }
console.log("nativeHandle:", handle);
const raw = await readFile(handle, "utf8");
const lines = raw.split("\n").filter((l) => l.trim());
console.log("会话行数:", lines.length);
for (const line of lines.slice(-6)) {
  try {
    const d = JSON.parse(line);
    const msg = d.message ?? d;
    const role = msg.role ?? msg.type ?? "?";
    const content = typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content ?? "").slice(0, 200);
    console.log("-", role, "|", String(content).slice(0, 240).replace(/\n/g, " "));
  } catch { /* 跳过非 JSON 行 */ }
}
await client.close();
