/** daemon 监听暴露判定（纯字符串逻辑，server 采集与 client Doctor 汇总共用；零 Node/RN 依赖）。 */

/** 是否为回环/本地 socket 监听：只有 localhost、127.0.0.1、[::1]/::1 或本地 socket 路径算本地。
 *  注意 0.0.0.0 / [::] 是通配绑定，连接方等价回环但对外暴露，故不算 loopback。 */
export function isLoopbackListen(listen: string | null | undefined): boolean {
  const raw = (listen ?? "").trim();
  if (!raw) return true;
  if (raw.startsWith("unix://")) return true;
  if (raw.startsWith("\\\\.\\pipe\\")) return true;
  const withoutScheme = raw.replace(/^(?:tcp|ws|wss|http|https):\/\//i, "");
  if (withoutScheme === "::1") return true;
  if (withoutScheme.startsWith("/") || /^[A-Za-z]:[\\/]/.test(withoutScheme)) return true;
  const match = /^(\[[^\]]+\]|[^:\s]+)(?::\d{1,5})?$/.exec(withoutScheme);
  if (!match) return false;
  const host = match[1]!.toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

/** 非回环监听且明确未配置访问密码时才告警（passwordConfigured 未知为 null 时不告警，避免误报）。 */
export function daemonExposureWarning(
  listen: string | null | undefined,
  passwordConfigured: boolean | null | undefined,
): boolean {
  if (passwordConfigured !== false) return false;
  const raw = (listen ?? "").trim();
  if (!raw) return false;
  return !isLoopbackListen(raw);
}
