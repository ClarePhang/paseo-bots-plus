/** Q60 权限空态的纯匹配逻辑（零 React/RN 依赖，可 Node 单测）。 */

/** 宿主 daemon 对协作者调用插件 RPC 的拒绝消息（runtime.js PluginAccessDeniedError，code=access_denied）。 */
export const OWNER_GATE_PATTERN = /not authorized for plugin rpc/i;

/** 类型守卫：命中宿主权限拒绝时收窄为非空字符串，便于调用点直接传给 OwnerGate。 */
export function isOwnerGateError(error: string | null | undefined): error is string {
  return typeof error === "string" && OWNER_GATE_PATTERN.test(error);
}
