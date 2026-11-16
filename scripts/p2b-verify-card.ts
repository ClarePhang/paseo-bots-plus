/** P2b 第二步真链路验证：daemon RPC propose 一张验证审批卡 → outbox → Telegram 通知 → owner 回「批 card-xxx」→ decisions 代批 → receipt。 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";

const HOME = process.env.PASEO_HOME || `${process.env.HOME}/.paseo`;
const lock = JSON.parse(await readFile(join(HOME, "paseo.pid"), "utf8"));
const listen: string = lock.listen;
let url: string;
let socketPath: string | undefined;
if (listen.startsWith("unix://")) {
  socketPath = listen.slice(7);
  url = `ws+unix://${socketPath}:/ws`;
} else {
  const m = /^(?:tcp:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|\[::\]):(\d{1,5})$/.exec(listen)!;
  url = `ws://${m[1] === "0.0.0.0" ? "127.0.0.1" : m[1]}:${m[2]}/ws`;
}
const client = new DaemonClient({
  url,
  socketPath,
  clientId: "paseo-bots-plus-verify",
  clientType: "cli",
  appVersion: "0.15.2",
  connectTimeoutMs: 8000,
  localCredential: async () => {
    const current: { pid?: number; listen?: string } = JSON.parse(await readFile(join(HOME, "paseo.pid"), "utf8"));
    if (current.pid !== lock.pid || current.listen !== lock.listen) throw new Error("daemon 实例已更换");
    try {
      const token = (await readFile(join(HOME, "local-credential"), "utf8")).trim();
      return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined;
    } catch {
      return undefined;
    }
  },
});
await client.connect();
const res = await client
  .invokePluginRpc("bots-plus", "approvals.propose", {
    botId: "bot_p0_probe",
    kind: "custom",
    title: "[P2b 第二步验证] 远程审批闭环测试卡（可批准）",
    body: "验证：outbox→TG 通知→owner 回「批 card-xxx」→decisions→代批→receipt 全链路。",
  })
  .then((r: unknown) => JSON.stringify(r))
  .catch((e: unknown) => ({ error: String(e) }));
console.log("[p2b-verify] propose 结果:", typeof res === "string" ? res : JSON.stringify(res));
await client.close();
