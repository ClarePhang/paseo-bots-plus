/** lv7 实验实时状态观察（只读）：lv6 主聊天 + delegated chat 708531c4 的 pending。 */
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
const client = new DaemonClient({ url, socketPath, clientId: "lv7-state", clientType: "cli", appVersion: "0.16.0", connectTimeoutMs: 8000,
  localCredential: async () => (await readFile(join(HOME, "local-credential"), "utf8")).trim() });
await client.connect();
const api = createPaseoApi(client);
for (const id of ["4326eefb-23aa-4525-9408-19fb75682f77", "708531c4-499d-43f0-9e99-0ac7741d64c7"]) {
  const snap = await api.agents.ref(id).refresh().catch(() => null);
  const a = snap?.agent;
  const pending = (a?.pendingPermissions ?? []).map((p) => ({ id: p.id, title: typeof p.title === "string" ? p.title.slice(0, 60) : String(p.name ?? "?") }));
  console.log(id.slice(0, 8), "status=", a?.status ?? "?", "pending=", JSON.stringify(pending));
}
await client.close();
