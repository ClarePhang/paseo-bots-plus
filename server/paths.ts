import os from "node:os";
import path from "node:path";

/** $PASEO_HOME（缺省 ~/.paseo）+ bots-plus 数据根（02-design §3.1 存储布局）。 */
export const paseoHome = process.env.PASEO_HOME || path.join(os.homedir(), ".paseo");
export const dataRoot = path.join(paseoHome, "plugin-data", "bots-plus");

export const registryDir = path.join(dataRoot, "registry");
export const journalDir = path.join(dataRoot, "journal");
export const runsDir = path.join(dataRoot, "runs");
export const auditDir = path.join(dataRoot, "audit");
export const usageDir = path.join(dataRoot, "usage");
export const secretsDir = path.join(dataRoot, "secrets");

/** 数据面 = bot workspace cwd（v1.4 P1-1 选项 a）：仅 memory/聊天日志等 bot 可编辑内容。 */
export const workspaceDir = (botId: string) => path.join(dataRoot, "bots", botId, "workspace");
