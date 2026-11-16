/** 实验：window bot 临时切 OMP full 档（写审批豁免）——delegated 写场景验证用，验后恢复。 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
const HOME = process.env.PASEO_HOME || `${process.env.HOME}/.paseo`;
const lock = JSON.parse(await readFile(join(HOME, "paseo.pid"), "utf8"));
const listen: string = lock.listen;
let url: string; let socketPath: string | undefined;
if (listen.startsWith("unix://")) { socketPath = listen.slice(7); url = `ws+unix://${socketPath}:/ws`; }
else { const m = /^(?:tcp:\/\/)?(localhost|127\.0\.0\.1):(\d{1,5})$/.exec(listen)!; url = `ws://${m[1]}:${m[2]}/ws`; }
const client = new DaemonClient({ url, socketPath, clientId: "lv-mode", clientType: "cli", appVersion: "0.15.2", connectTimeoutMs: 8000,
  localCredential: async () => { const t = (await readFile(join(HOME, "local-credential"), "utf8")).trim(); return /^[A-Za-z0-9_-]{43}$/.test(t) ? t : undefined; } });
await client.connect();
const r = await client.invokePluginRpc("bots-plus", "bots.update", { bot: { id: "bot_window_probe", modeId: "full" }, expectedRevision: 4 }).then((x: unknown) => JSON.stringify(x)).catch((e: unknown) => String(e));
console.log("modeId=full:", r.slice(0, 80));
await client.close();
