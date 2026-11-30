#!/usr/bin/env node
/**
 * 05-self-test.md LR-10：RPC 全集只读冒烟（批级/里程碑）。
 * 直连 daemon，对生产+影子实例invoke 只读 RPC，校验响应形状。
 * 用法：node --experimental-strip-types scripts/rpc-smoke.mts
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DaemonClient } from "../node_modules/@getpaseo/client/dist/daemon-client.js";

const HOME = process.env.PASEO_HOME || `${process.env.HOME}/.paseo`;
const lock = JSON.parse(readFileSync(path.join(HOME, "paseo.pid"), "utf8"));
const token = readFileSync(path.join(HOME, "local-credential"), "utf8").trim();
const client = new DaemonClient({
  url: `ws://${lock.listen}/ws`,
  clientId: "bots-plus-rpc-smoke",
  clientType: "cli",
  appVersion: "0.18.1",
  connectTimeoutMs: 8000,
  localCredential: async () => token,
});
await client.connect();

let failed = 0;
async function probe(pid: string, method: string, input: unknown, summarize: (r: unknown) => string, expectError = false) {
  try {
    const res = await client.invokePluginRpc(pid, method, input);
    if (expectError) {
      console.log(`LR-10|FAIL|${pid}.${method} → 预期拒绝但成功返回`);
      failed += 1;
    } else {
      console.log(`LR-10|PASS|${pid}.${method} → ${summarize(res)}`);
    }
  } catch (e) {
    if (expectError) {
      console.log(`LR-10|PASS|${pid}.${method} → 拒绝语义正确（${(e as Error).message.slice(0, 50)}）`);
    } else {
      failed += 1;
      console.log(`LR-10|FAIL|${pid}.${method} → ${(e as Error).message.slice(0, 80)}`);
    }
  }
}

const n = (r: unknown, k: string) => (JSON.parse(JSON.stringify(r)) as Record<string, unknown[]>)[k]?.length ?? -1;

await probe("bots-plus", "bots.list", {}, (r) => `${n(r, "bots")} bots`);
await probe("bots-plus", "flags.list", { botId: null }, (r) => `${n(r, "flags")} flags`);
await probe("bots-plus", "approvals.pending", {}, (r) => `${n(r, "cards")} cards`);
await probe("bots-plus", "audit.tail", { n: 5 }, (r) => `${n(r, "lines")} lines`);
await probe("bots-plus", "doctor.run", {}, (r) => `${n(r, "flags")} flag rows`);
await probe("bots-plus", "usage.weekly", {}, (r) => `${n(r, "stats")} stats / ${n(r, "verdicts")} verdicts`);
await probe("bots-plus", "bots.get", { id: "bot_no_such" }, () => "unexpected", true);
await probe("bots-plus", "usage.weekly", { week: "not-a-week" }, () => "unexpected", true);

const shadowRunning = process.argv.includes("--shadow");
if (shadowRunning) {
  await probe("bots-plus-u", "bots.list", {}, (r) => `${n(r, "bots")} bots (shadow isolated)`);
  await probe("bots-plus-u", "flags.list", { botId: null }, (r) => `${n(r, "flags")} flags (shadow)`);
}

await client.close();
process.exit(failed > 0 ? 1 : 0);
