/** lv4 残留清理：归档 bot 的 chat agent 关闭（固化注入指向已死 relay 的崩溃循环根除）。 */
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
const client = new DaemonClient({ url, socketPath, clientId: "lv4-clean", clientType: "cli", appVersion: "0.15.2", connectTimeoutMs: 8000,
  localCredential: async () => { const t = (await readFile(join(HOME, "local-credential"), "utf8")).trim(); return /^[A-Za-z0-9_-]{43}$/.test(t) ? t : undefined; } });
await client.connect();
const api = createPaseoApi(client);
const bot = JSON.parse(await readFile(join(HOME, "plugin-data/bots-plus/registry/bot-lv-verify4.json"), "utf8"));
const ids = [bot.primaryChatId, bot.routineChatId].filter(Boolean);
for (const id of ids) {
  const r = await api.agents
    .ref(id)
    .archive()
    .then(() => `archived chat ${id.slice(0, 8)}`)
    .catch((e: unknown) => `fail ${id.slice(0, 8)}: ${String(e).slice(0, 80)}`);
  console.log(r);
}
await client.close();
