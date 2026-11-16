/** F25 实机验证：创建 lv 验证 bot（F33/F25 on → 新 chat 注入 MCP）→ 查注入结果。 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
const HOME = process.env.PASEO_HOME || `${process.env.HOME}/.paseo`;
const lock = JSON.parse(await readFile(join(HOME, "paseo.pid"), "utf8"));
const listen: string = lock.listen;
let url: string; let socketPath: string | undefined;
if (listen.startsWith("unix://")) { socketPath = listen.slice(7); url = `ws+unix://${socketPath}:/ws`; }
else { const m = /^(?:tcp:\/\/)?(localhost|127\.0\.0\.1):(\d{1,5})$/.exec(listen)!; url = `ws://${m[1]}:${m[2]}/ws`; }
const client = new DaemonClient({ url, socketPath, clientId: "lv-f25d", clientType: "cli", appVersion: "0.15.2", connectTimeoutMs: 8000,
  localCredential: async () => { const t = (await readFile(join(HOME, "local-credential"), "utf8")).trim(); return /^[A-Za-z0-9_-]{43}$/.test(t) ? t : undefined; } });
await client.connect();
const bot = {
  id: "bot-lv-verify4",
  name: "LV Verify 4",
  provider: "omp",
  model: "custom-gateway/glm-5.3-flash",
  contactBots: "allow",
  flags: { F33: true, F25: true },
};
const res = await client.invokePluginRpc("bots-plus", "bots.create", { bot }).then((r: unknown) => JSON.stringify(r)).catch((e: unknown) => ({ error: String(e) }));
console.log("[lv-f25] bots.create:", typeof res === "string" ? res : JSON.stringify(res));
await client.close();
