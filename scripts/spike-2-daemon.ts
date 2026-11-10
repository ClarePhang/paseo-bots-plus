/** spike②+⑤+walking skeleton 实机验证：daemon 直连→建 probe bot→主聊天→label 枚举→发 prompt。 */
import { mkdirSync } from "node:fs";
import { connectLocalDaemon } from "../server/daemon-client.ts";
import { createBot, getBot, updateBot } from "../server/registry.ts";
import { dataRoot, registryDir, workspaceDir } from "../server/paths.ts";
import { provisionPrimaryChat, BOT_LABEL } from "../server/executor.ts";
import { computeFlags } from "../server/flag-engine.ts";

const HOME = process.env.PASEO_HOME || `${process.env.HOME}/.paseo`;
const BOT_ID = "bot_p0_probe";

const conn = await connectLocalDaemon(HOME);
console.log("[spike②] daemon 直连成功 serverId:", conn.serverId);

mkdirSync(workspaceDir(BOT_ID), { recursive: true });
const existing = await getBot(registryDir, BOT_ID, {});
const bot = existing?.bot
  ? (existing.bot.model
    ? existing.bot
    : await updateBot(registryDir, { id: BOT_ID, provider: "omp", model: "custom-gateway/glm-5.3-flash" }, existing.bot.revision))
  : (await createBot(registryDir, {
    id: BOT_ID,
    name: "P0 Probe",
    provider: "omp",
    model: "custom-gateway/glm-5.3-flash",
    soul: "P0 冒烟探针：尽量只输出 OK。",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  } as never));
console.log("[skeleton] bot 就绪 revision:", bot.revision, "provider:", bot.provider, "model:", bot.model);

const provisioned = await provisionPrimaryChat(conn.api, bot, (id, patch) => updateBot(registryDir, { id, ...patch }, bot.revision));
console.log("[skeleton] workspaceId:", provisioned.workspaceId);
console.log("[skeleton] primaryChatId:", provisioned.primaryChatId);

const agents = await conn.api.agents.list({ filter: { labels: { [BOT_LABEL]: BOT_ID } } });
const entries = (agents as { entries?: Array<{ agent: { id: string } }> }).entries ?? [];
console.log("[spike⑤] label 枚举到 bot chats:", entries.map((e) => e.agent.id));
if (!entries.some((e) => e.agent.id === provisioned.primaryChatId)) {
  throw new Error("主聊天未出现在 label 枚举结果中");
}

const ws = dataRoot;
console.log("[证据] workspace cwd:", ws, "→", workspaceDir(BOT_ID));

await conn.api.agents.ref(provisioned.primaryChatId).send(
  "P0 walking skeleton 冒烟：请只回复 OK。",
  { activeTurnBehavior: "steer" },
);
console.log("[spike②⑤] prompt 已投递（往返在 Paseo 界面/该 agent timeline 可见）");

const hostFlags = {};
const states = computeFlags({}, hostFlags);
console.log("[doctor 预览] effective F01=%s F10=%s F20=%s F33=%s",
  states.find((s) => s.id === "F01")?.effective,
  states.find((s) => s.id === "F10")?.effective,
  states.find((s) => s.id === "F20")?.effective,
  states.find((s) => s.id === "F33")?.effective);

await conn.close();
console.log("DONE");
