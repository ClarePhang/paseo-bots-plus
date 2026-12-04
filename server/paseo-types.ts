/** Daemon API 类型：从 host-injected 的 `@getpaseo/plugin` 派生而非从 `@getpaseo/client`
 * 导入（连 type-only 导入也会被 daemon 的 client boundary 构建要求可解析——omit=dev 树上
 * client 不是注入包）。Paseo 从源码编译插件且仅注入 `@getpaseo/plugin`，由此派生保持
 * `@getpaseo/client` 为纯 devDep（typecheck 用），宿主升级永不迫使本仓发布固定 client 副本。
 * 沿 paseo-im server/paseo-types.ts 先例。 */
import type { PluginHandlerContext } from "@getpaseo/plugin/server";

export type PaseoApi = PluginHandlerContext["paseo"];
