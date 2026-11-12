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
/** F33 relay 控制面状态（{port, secret}；0600——见 server/relay.ts）。 */
export const relayStateFile = path.join(dataRoot, "relay.json");

/** bots-contract/v1 共享契约目录（三仓中立区：observatory 写导出、paseo-im 读 targets、bots+ 双向）。 */
export const contractDir = path.join(paseoHome, "plugin-data", "bots-contract");
export const observatoryExportFile = path.join(contractDir, "observatory-export.json");
export const paseoImTargetsFile = path.join(contractDir, "paseo-im-targets.json");

/** 数据面 = bot workspace cwd（v1.4 P1-1 选项 a）：仅 memory/聊天日志等 bot 可编辑内容。 */
export const workspaceDir = (botId: string) => path.join(dataRoot, "bots", botId, "workspace");
