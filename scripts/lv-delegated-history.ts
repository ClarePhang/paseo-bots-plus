import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
const HOME = process.env.PASEO_HOME || `${process.env.HOME}/.paseo`;
const lock = JSON.parse(await readFile(join(HOME, "paseo.pid"), "utf8"));
const listen: string = lock.listen;
let url: string; let socketPath: string | undefined;
if (listen.startsWith("unix://")) { socketPath = listen.slice(7); url = `ws+unix://${socketPath}:/ws`; }
else { const m = /^(?:tcp:\/\/)?(localhost|127\.0\.0\.1):(\d{1,5})$/.exec(listen)!; url = `ws://${m[1]}:${m[2]}/ws`; }
const client = new DaemonClient({ url, socketPath, clientId: "lv-hist", clientType: "cli", appVersion: "0.15.2", connectTimeoutMs: 8000,
  localCredential: async () => { const t = (await readFile(join(HOME, "local-credential"), "utf8")).trim(); return /^[A-Za-z0-9_-]{43}$/.test(t) ? t : undefined; } });
await client.connect();
const chatId = process.argv[2] ?? "17926515-d58b-425b-817b-793bc0d90ddc";
const hist = await client.fetchAgentHistory({ agentId: chatId });
const entries = (hist.entries ?? []).slice(-4);
for (const e of entries) {
  const c = typeof e.content === "string" ? e.content : JSON.stringify(e).slice(0, 400);
  console.log("-", e.role ?? e.type ?? "?", "|", String(c).slice(0, 300).replace(/\n/g, " "));
}
await client.close();
