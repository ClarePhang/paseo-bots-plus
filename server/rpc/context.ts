// server/rpc/context.ts
/**
 * A1 领域拆分（2027-01-01）：RPC handler 按领域迁至 server/rpc/*，本文件是共享依赖的
 * 显式契约。纯移动重构：契约/审计/调度不变量不变；index.server.ts 保留基础设施装配
 * （relay/scheduler/approvals/webhook/bridges/hooks/共享闭包）与生命周期清理。
 */
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { Relay } from "../relay.ts";
import type { Scheduler } from "../scheduler.ts";
import type { ApprovalService } from "../approvals.ts";
import type { McpSecretNamespaces } from "../mcp-secrets.ts";
import type { provisionPrimaryChat } from "../executor.ts";

/** registerSettings 的返回类型以宿主 SDK 为准（compat.import 仅 void 消费保注册面）。 */
type RegisteredSettings = ReturnType<PluginServerContext["registerSettings"]>;

export interface RpcHandlerDeps {
  // ── 路径与存储 ──
  registryDir: string;
  dataRoot: string;
  auditDir: string;
  usageDir: string;
  runsDir: string;
  libraryDir: string;
  hostFlagsFile: string;
  historyDir: string;
  // ── 状态服务 ──
  scheduler: Scheduler;
  approvals: ApprovalService;
  relay: Relay;
  mcpSecrets: {
    get(id: string): Promise<McpSecretNamespaces>;
    set(id: string, patch: { env?: Record<string, string>; headers?: Record<string, string> }): Promise<McpSecretNamespaces>;
  };
  settings: RegisteredSettings;
  // ── 共享闭包（装配面在 index.server.ts）──
  hostFlags: () => Promise<Record<string, boolean>>;
  auditMutation: <T>(action: string, payload: Record<string, unknown>, fn: () => Promise<T>) => Promise<T>;
  usageWrite: (entry: Parameters<(typeof import("../flag-engine.ts"))["recordUsage"]>[1]) => Promise<void>;
  auditClampRejected: (payload: { botId: string; key: string; valueKind: string; provider: string }) => Promise<never>;
  provisionForBot: (botId: string, api: import("../paseo-types.ts").PaseoApi) => Promise<Awaited<ReturnType<typeof provisionPrimaryChat>>>;
  syncImTargetsSafe: (trigger: string) => void;
  syncLibraryMcpSafe: (api: import("../paseo-types.ts").PaseoApi, botId: string, trigger: string) => Promise<void>;
  cleanupF12InactiveSkillsSafe: (scope: "host" | "bot", botId: string | null, trigger: string) => Promise<void>;
  bridgeHealth: () => Promise<Record<string, string>>;
  /** R3：routine 清单闭包（scheduler 清闩与 routines.status 的 stale 过滤共用；装配面在 index.server.ts）。 */
  routineInventoryOf: () => Promise<Array<{ botId: string; routineId: string; enabled: boolean } | { botId: string; corrupt: true }>>;
  applyMemoryForCard: (botId: string, cardId: string) => Promise<{ applied: boolean; reason: string }>;
  // ── flag 门（host 生效值）──
  f08On: () => Promise<boolean>;
  f12On: () => Promise<boolean>;
  f13On: () => Promise<boolean>;
  f14On: () => Promise<boolean>;
  f24On: () => Promise<boolean>;
  // ── webhook kill-switch（flags.set F21 用）──
  startWebhook: () => Promise<void>;
  stopWebhook: () => Promise<void>;
  /** L4 F21 webhook secret 轮换（不含审计，由 handler 经 auditMutation 包裹）；返回 null=目标不存在。 */
  rotateWebhookSecret: (botId: string, routineId: string) => Promise<{ hookId: string; secret: string; rotatedAt: string } | null>;
}
