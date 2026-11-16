/** F25 实机：给 lv bot primary chat 发委派指令 → 触发 ask_bot MCP 调用 → bot_window_probe 应答。 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
const HOME = process.env.PASEO_HOME || `${process.env.HOME}/.paseo`;
const lock = JSON.parse(await readFile(join(HOME, "paseo.pid"), "utf8"));
const listen: string = lock.listen;
let url: string; let socketPath: string | undefined;
if (listen.startsWith("unix://")) { socketPath = listen.slice(7); url = `ws+unix://${socketPath}:/ws`; }
else { const m = /^(?:tcp:\/\/)?(localhost|127\.0\.0\.1):(\d{1,5})$/.exec(listen)!; url = `ws://${m[1]}:${m[2]}/ws`; }
const client = new DaemonClient({ url, socketPath, clientId: "lv-f25-ask4", clientType: "cli", appVersion: "0.15.2", connectTimeoutMs: 8000,
  localCredential: async () => { const t = (await readFile(join(HOME, "local-credential"), "utf8")).trim(); return /^[A-Za-z0-9_-]{43}$/.test(t) ? t : undefined; } });
await client.connect();
const api = (client as unknown as { createPaseoApi?: () => never }) && null;
// 用 PaseoApi 发消息：直接经 client 的 agents 通道（sendPrompt 同款）——此处复刻 executor.sendPrompt 的 ref.send。
const ref = (client as unknown as { sendAgentMessage?: never }) && null;
const mod = await import("@getpaseo/client");
const { createPaseoApi } = mod;
const api2 = createPaseoApi(client);
await api2.agents.ref("89bfdaee-b742-49ec-89af-c8d8a9689752").send("请用 list_bots 看看有哪些 bot，然后用 ask_bot 向 bot_window_probe 提问：「LV 验收：请回复 OK 加你的 bot 名」。等待其回复并转述给我。", { activeTurnBehavior: "steer" });
console.log("[lv-f25] 委派指令已发到 lv bot primary chat");
await client.close();
