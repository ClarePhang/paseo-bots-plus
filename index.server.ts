import type { PluginServerContext } from "@getpaseo/plugin/server";

// P0 walking skeleton stub。
// P0 步骤 2–3 将按 04-execution §7 / 02-design §3.6 落地：
//   contracts（★ 6 族 11 法）、storage（原子写+乐观锁 revision）、audit（哈希链）、
//   flag-engine（effective 闭包+用量事件）、registry、compat（上游 golden fixture）、doctor、daemon-client。
export default function contribute(_server: PluginServerContext) {
  return () => {};
}
