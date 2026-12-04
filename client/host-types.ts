/** Client 侧 daemon API 类型：从 host-injected 的 `@getpaseo/plugin` 派生而非从
 * `@getpaseo/client` 导入——daemon 的 client boundary 构建要求所有导入（含 type-only）
 * 可解析，而 omit=dev 树上 client 不是注入包（见 tests/install-shape.test.ts 与 p0-log）。
 * 派生均为 SDK 公共面，升级时 typecheck 失败即暴露。 */
import type { PluginPaseoApi } from "@getpaseo/plugin/client";

export type PaseoApi = PluginPaseoApi;

type Agents = PaseoApi["agents"];
type AgentHandle = ReturnType<Agents["ref"]>;
/** agent 快照（原 `@getpaseo/client` 的 PaseoAgent = AgentSnapshotPayload；经 handle.current() 派生）。 */
export type PaseoAgent = NonNullable<ReturnType<AgentHandle["current"]>>;
export type PaseoAgentUpdateHandler = Parameters<Agents["subscribe"]>[0];
export type PaseoAgentUpdate = Parameters<PaseoAgentUpdateHandler>[0];
export type PaseoProviderSnapshotResult = Awaited<ReturnType<PaseoApi["providers"]["snapshot"]>>;
