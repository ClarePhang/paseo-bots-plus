/** 循环批准 lv5 delegated chat 的挂起审批（每 12s 一轮，最多 15 轮；文件出现/无 pending 且 idle 即停）。 */
import fs2 from "node:fs/promises";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { createPaseoApi } from "@getpaseo/client";
const HOME = process.env.PASEO_HOME || `${process.env.HOME}/.paseo`;
const AGENT = "e8caa08f-a24f-4cf2-877b-11de666904a6";
const lock = JSON.parse(await readFile(join(HOME, "paseo.pid"), "utf8"));
const listen: string = lock.listen;
let url: string; let socketPath: string | undefined;
if (listen.startsWith("unix://")) { socketPath = listen.slice(7); url = `ws+unix://${socketPath}:/ws`; }
else { const m = /^(?:tcp:\/\/)?(localhost|127\.0\.0\.1):(\d{1,5})$/.exec(listen)!; url = `ws://${m[1]}:${m[2]}/ws`; }
const client = new DaemonClient({ url, socketPath, clientId: "lv-loop", clientType: "cli", appVersion: "0.15.2", connectTimeoutMs: 8000,
  localCredential: async () => { const t = (await readFile(join(HOME, "local-credential"), "utf8")).trim(); return /^[A-Za-z0-9_-]{43}$/.test(t) ? t : undefined; } });
await client.connect();
const api = createPaseoApi(client);
for (let round = 0; round < 15; round++) {
  const ref = api.agents.ref(AGENT);
  const snap = await ref.refresh().catch(() => null);
  const pending = snap?.agent.pendingPermissions ?? [];
  for (const p of pending) {
    await ref.respondToPermission({ requestId: p.id, response: { behavior: "allow", updatedInput: (p.input ?? undefined) as Record<string, unknown> | undefined } }).catch(() => {});
    console.log(`round${round}: approved ${p.id}`);
  }
  const wsFile = `${process.env.PASEO_HOME || `${process.env.HOME}/.paseo`}/plugin-data/bots-plus/bots/bot_window_probe/workspace/lv-write-test.txt`;
  const done = await fs2.readFile(wsFile, "utf8").then(() => true).catch(() => false);
  if (done) { console.log(`round${round}: TARGET FILE WRITTEN ✅`); break; }
  if (pending.length === 0 && snap?.agent.status === "idle") { console.log(`round${round}: agent idle，无挂起`); break; }
  await new Promise((r) => setTimeout(r, 12_000));
}
await client.close();
