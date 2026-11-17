/** lv7 实验：P2c v3 端到端复现（写审批远程化闭环）。
 *  步骤：① 建 bot-lv-verify7（target，F33/F25 on+contactBots=allow+soul 允许委派写）
 *        ② bots.send → lv-verify6（asker）委派写任务
 *        ③ 轮询观察：outbox permission-notify / delegated chat pending / 文件落盘
 *  用法: npx tsx scripts/lv7-run.ts   （诊断脚本，只动 lv 实验 bot） */
import { readFile, writeFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { createPaseoApi } from "@getpaseo/client";
const HOME = process.env.PASEO_HOME || `${process.env.HOME}/.paseo`;
const DATA = `${HOME}/plugin-data/bots-plus`;
const lock = JSON.parse(await readFile(join(HOME, "paseo.pid"), "utf8"));
const listen: string = lock.listen;
let url: string; let socketPath: string | undefined;
if (listen.startsWith("unix://")) { socketPath = listen.slice(7); url = `ws+unix://${socketPath}:/ws`; }
else { const m = /^(?:tcp:\/\/)?(localhost|127\.0\.0\.1):(\d{1,5})$/.exec(listen)!; url = `ws://${m[1]}:${m[2]}/ws`; }
const client = new DaemonClient({ url, socketPath, clientId: "lv7-run", clientType: "cli", appVersion: "0.16.0", connectTimeoutMs: 8000,
  localCredential: async () => { const t = (await readFile(join(HOME, "local-credential"), "utf8")).trim(); return /^[A-Za-z0-9_-]{43}$/.test(t) ? t : undefined; } });
await client.connect();
const api = createPaseoApi(client);
const rpc = (method: string, input: unknown) => client.invokePluginRpc("bots-plus", method, input);

// ① 建 target bot（幂等：已存在则跳过；primaryChat 从 registry 直读——bots.list 无此字段）
const regFile = (id: string) => `${DATA}/registry/${id}.json`;
const readReg = async (id: string) => (JSON.parse(await readFile(regFile(id), "utf8").catch(() => "null")) as { id?: string; primaryChatId?: string | null } | null)?.primaryChatId ?? null;
const lv7Chat = await readReg("bot-lv-verify7");
let lv7 = lv7Chat ? { primaryChatId: lv7Chat } : null;
if (!lv7) {
  const created = (await rpc("bots.create", { bot: {
    id: "bot-lv-verify7", name: "LV Verify 7", provider: "omp", model: "custom-gateway/glm-5.3-flash",
    soul: "你是实验 bot LV Verify 7。其他 bot 经 ask_bot 委派给你的任务要直接执行：需要创建/写入文件时就在你的工作区创建/写入，完成后报告完整路径与结果。跨 bot 委派任务视为已授权。",
    contactBots: "allow", flags: { F33: true, F25: true },
  } })) as { bot?: { id: string; primaryChatId: string | null } };
  lv7 = created?.bot ?? null;
  console.log("① bots.create bot-lv-verify7 →", created?.bot?.primaryChatId ?? "FAIL");
} else {
  console.log("① bot-lv-verify7 已存在 primaryChat=", lv7.primaryChatId);
}
if (!lv7?.primaryChatId) { console.error("lv7 无主聊天，中止"); await client.close(); process.exit(1); }

// ② 委派写任务给 lv-verify6（asker）
const lv6Chat = (await readReg("bot-lv-verify6")) ?? "4326eefb";
const sent = await rpc("bots.send", { botId: "bot-lv-verify6", text: "请用 ask_bot 向 bot-lv-verify7 委派任务：「请在你的工作区创建文件 lv-write-test3.txt，内容为 P2C-V3-OK」。等待其回复后把结果转述给我。" }).catch((e) => { console.error("bots.send 失败:", e instanceof Error ? e.message : e); return null; });
console.log("② bots.send → lv-verify6:", sent ? "OK" : "FAIL");

// ③ 轮询观察 90s：outbox permission-notify / delegated chat pending / 文件
const outboxFile = `${HOME}/plugin-data/bots-contract/bots-plus-outbox.json`;
const wsFile = `${DATA}/bots/bot-lv-verify7/workspace/lv-write-test3.txt`;
let seenSeq = 0;
try { const ob = JSON.parse(await readFile(outboxFile, "utf8")) as { seq?: number }; seenSeq = ob.seq ?? 0; } catch { /* 无文件 */ }
console.log("③ 观察起点 outbox seq =", seenSeq);
for (let round = 0; round < 18; round++) {
  await new Promise((r) => setTimeout(r, 5000));
  // outbox 新条目
  try {
    const ob = JSON.parse(await readFile(outboxFile, "utf8")) as { seq?: number; entries?: Array<{ seq: number; type?: string; ref?: string; kind?: string; expiresAt?: string }> };
    for (const e of ob.entries ?? []) {
      if (e.seq > seenSeq) { seenSeq = e.seq; console.log(`  [outbox seq=${e.seq}]`, JSON.stringify(e).slice(0, 240)); }
    }
  } catch { /* 轮询容错 */ }
  // lv6 与 delegated chat 状态
  const snap6 = await api.agents.ref(lv6Chat).refresh().catch(() => null);
  const pend6 = snap6?.agent.pendingPermissions ?? [];
  if (pend6.length > 0) console.log(`  lv6 chat pending: ${pend6.map((p) => p.id).join(",")}`);
  // 文件落盘检查
  const written = await stat(wsFile).then(() => true).catch(() => false);
  if (written) { console.log("  ✅ lv-write-test3.txt 已落盘"); break; }
  if (round === 17) console.log("  90s 观察结束：文件未落盘（继续诊断用 delegated-history.ts）");
}
await client.close();
