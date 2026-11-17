/** P2b 远程批准完整验证卡：approvals.propose → outbox → TG →（你回「批 card-xxx」）→ decisions → 代批 → receipt。 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
const HOME = process.env.PASEO_HOME || `${process.env.HOME}/.paseo`;
const lock = JSON.parse(await readFile(join(HOME, "paseo.pid"), "utf8"));
const listen: string = lock.listen;
let url: string; let socketPath: string | undefined;
if (listen.startsWith("unix://")) { socketPath = listen.slice(7); url = `ws+unix://${socketPath}:/ws`; }
else { const m = /^(?:tcp:\/\/)?(localhost|127\.0\.0\.1):(\d{1,5})$/.exec(listen)!; url = `ws://${m[1]}:${m[2]}/ws`; }
const client = new DaemonClient({ url, socketPath, clientId: "lv-proposal", clientType: "cli", appVersion: "0.16.0", connectTimeoutMs: 8000,
  localCredential: async () => { const t = (await readFile(join(HOME, "local-credential"), "utf8")).trim(); return /^[A-Za-z0-9_-]{43}$/.test(t) ? t : undefined; } });
await client.connect();
const res = await client
  .invokePluginRpc("bots-plus", "approvals.propose", {
    botId: "bot_p0_probe",
    kind: "custom",
    title: "[P2b 远程批准验证] 请在 TG 回复「批 card-xxx」完成闭环",
    body: "P2b 全链验证卡：outbox→TG 通知→owner 回「批 card-xxx」→decisions→代批→receipt。",
  })
  .then((r: unknown) => JSON.stringify(r))
  .catch((e: unknown) => ({ error: String(e) }));
console.log("[lv-proposal]", res);
await client.close();
