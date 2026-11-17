/** 手动批准指定 agent 的挂起 permission（参数化：agentId 为唯一参数）。 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { createPaseoApi } from "@getpaseo/client";
const HOME = process.env.PASEO_HOME || `${process.env.HOME}/.paseo`;
const agentId = process.argv[2];
if (!agentId) { console.error("用法: node lv-approve-pending.ts <agentId>"); process.exit(1); }
const lock = JSON.parse(await readFile(join(HOME, "paseo.pid"), "utf8"));
const listen: string = lock.listen;
let url: string; let socketPath: string | undefined;
if (listen.startsWith("unix://")) { socketPath = listen.slice(7); url = `ws+unix://${socketPath}:/ws`; }
else { const m = /^(?:tcp:\/\/)?(localhost|127\.0\.0\.1):(\d{1,5})$/.exec(listen)!; url = `ws://${m[1]}:${m[2]}/ws`; }
const client = new DaemonClient({ url, socketPath, clientId: "lv-approve", clientType: "cli", appVersion: "0.15.2", connectTimeoutMs: 8000,
  localCredential: async () => { const t = (await readFile(join(HOME, "local-credential"), "utf8")).trim(); return /^[A-Za-z0-9_-]{43}$/.test(t) ? t : undefined; } });
await client.connect();
const api = createPaseoApi(client);
const ref = api.agents.ref(agentId);
const snap = await ref.refresh().catch(() => null);
const pending = snap?.agent.pendingPermissions ?? [];
console.log("pending:", JSON.stringify(pending.map((p) => ({ id: p.id, tool: (p as { tool?: string }).tool, kind: p.kind }))));
for (const p of pending) {
  await ref.respondToPermission({ requestId: p.id, response: { behavior: "allow", updatedInput: (p.input ?? undefined) as Record<string, unknown> | undefined } });
  console.log("approved:", p.id);
}
await client.close();
