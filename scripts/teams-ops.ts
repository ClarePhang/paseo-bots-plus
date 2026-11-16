import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
const HOME = process.env.PASEO_HOME || `${process.env.HOME}/.paseo`;
const lock = JSON.parse(await readFile(join(HOME, "paseo.pid"), "utf8"));
const listen: string = lock.listen;
let url: string; let socketPath: string | undefined;
if (listen.startsWith("unix://")) { socketPath = listen.slice(7); url = `ws+unix://${socketPath}:/ws`; }
else { const m = /^(?:tcp:\/\/)?(localhost|127\.0\.0\.1):(\d{1,5})$/.exec(listen)!; url = `ws://${m[1]}:${m[2]}/ws`; }
const client = new DaemonClient({ url, socketPath, clientId: "teams-ops", clientType: "cli", appVersion: "0.15.2", connectTimeoutMs: 8000,
  localCredential: async () => { const t = (await readFile(join(HOME, "local-credential"), "utf8")).trim(); return /^[A-Za-z0-9_-]{43}$/.test(t) ? t : undefined; } });
await client.connect();
const call = (method: string, input: unknown) => client.invokePluginRpc("bots-plus", method, input).then((r: unknown) => JSON.stringify(r)).catch((e: unknown) => ({ error: String(e) }));
console.log("update:", await call("teams.update", { team: { id: "lv-team", name: "LV 验收队 v2", instructions: "更新后的验收指令。" }, expectedRevision: 1 }));
console.log("archive:", await call("teams.archive", { id: "lv-team" }));
console.log("archive again (幂等):", await call("teams.archive", { id: "lv-team" }));
console.log("update after archive:", await call("teams.update", { team: { id: "lv-team", name: "X" }, expectedRevision: 2 }));
await client.close();
