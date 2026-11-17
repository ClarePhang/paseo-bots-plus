/** 抓 delegated chat 823ca2ab 挂起审批的原始载荷（name/title/options——native question 反解扩展设计依据）。 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { createPaseoApi } from "@getpaseo/client";
const HOME = process.env.PASEO_HOME || `${process.env.HOME}/.paseo`;
const lock = JSON.parse(await readFile(join(HOME, "paseo.pid"), "utf8"));
const listen: string = lock.listen;
let url: string; let socketPath: string | undefined;
if (listen.startsWith("unix://")) { socketPath = listen.slice(7); url = `ws+unix://${socketPath}:/ws`; }
else { const m = /^(?:tcp:\/\/)?(localhost|127\.0\.0\.1):(\d{1,5})$/.exec(listen)!; url = `ws://${m[1]}:${m[2]}/ws`; }
const client = new DaemonClient({ url, socketPath, clientId: "lv7-pending", clientType: "cli", appVersion: "0.16.0", connectTimeoutMs: 8000,
  localCredential: async () => (await readFile(join(HOME, "local-credential"), "utf8")).trim() });
await client.connect();
const api = createPaseoApi(client);
const chatId = process.argv[2];
if (!chatId) { console.error("用法: npx tsx scripts/lv7-pending-dump.ts <delegated-chat-id>"); process.exit(1); }
const snap = await api.agents.ref(chatId).refresh().catch(() => null);
for (const p of snap?.agent.pendingPermissions ?? []) {
  console.log("id:", p.id);
  console.log("name:", JSON.stringify(p.name));
  console.log("title:", JSON.stringify(p.title));
  console.log("input:", JSON.stringify(p.input).slice(0, 600));
  console.log("metadata:", JSON.stringify(p.metadata).slice(0, 400));
}
if ((snap?.agent.pendingPermissions ?? []).length === 0) console.log("无挂起（status=", snap?.agent.status, "）");
await client.close();
