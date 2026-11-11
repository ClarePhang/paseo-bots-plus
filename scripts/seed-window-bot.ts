/** P1 7 天验收窗口 seed：建 bot_window_probe + daily 08:50 轻例行（scheduler→executor 全链 subject，幂等可重跑）。 */
import { mkdirSync } from "node:fs";
import { connectLocalDaemon } from "../server/daemon-client.ts";
import { createBot, getBot, updateBot } from "../server/registry.ts";
import { registryDir, workspaceDir } from "../server/paths.ts";
import { provisionPrimaryChat } from "../server/executor.ts";

const HOME = process.env.PASEO_HOME || `${process.env.HOME}/.paseo`;
const BOT_ID = "bot_window_probe";

const conn = await connectLocalDaemon(HOME);
console.log("[seed] daemon 连接 serverId:", conn.serverId);

mkdirSync(workspaceDir(BOT_ID), { recursive: true });
const existing = await getBot(registryDir, BOT_ID, {});
const bot = existing?.bot
  ? existing.bot
  : (await createBot(registryDir, {
    id: BOT_ID,
    name: "P1 Window Probe",
    provider: "omp",
    model: "custom-gateway/glm-5.3-flash",
    soul: "P1 验收窗口探针：收到例行 prompt 只回复 OK 加当前日期时间，不使用任何工具。",
    routines: [{
      id: "routine_daily_ok",
      name: "daily-ok",
      prompt: "只回复 OK 加当前日期时间，不调用任何工具。",
      enabled: true,
      schedule: { daily: { time: "08:50", weekdays: [0, 1, 2, 3, 4, 5, 6] } },
    }],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  } as never));
console.log("[seed] bot 就绪 revision:", bot.revision, "routines:", bot.routines.length);

if (!bot.primaryChatId || !bot.workspaceId) {
    const provisioned = await provisionPrimaryChat(conn.api, bot, (id, patch) =>
      updateBot(registryDir, { id, ...patch }, bot.revision), { f10: true });
  console.log("[seed] provisioned workspace:", provisioned.workspaceId, "primaryChat:", provisioned.primaryChatId);
} else {
  console.log("[seed] 已就绪 workspace:", bot.workspaceId, "primaryChat:", bot.primaryChatId);
}

await conn.close();
console.log("DONE — reload 后 scheduler 依 daily 08:50 触发 routine_daily_ok");
