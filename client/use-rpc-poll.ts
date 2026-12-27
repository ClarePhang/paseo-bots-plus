import { useCallback, useEffect, useRef, useState } from "react";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import type { PluginRpcContract, RpcInput, RpcOutput } from "@getpaseo/plugin";
import { errorText } from "./controls/native.ts";
import { PollCoordinator } from "./poll-coordinator.ts";

type RpcClient = Pick<PluginClientContext, "rpc">;

/**
 * 周期轮询一个插件 RPC（沿 paseo-im 的 client.rpc 轮询模式）。
 * intervalMs=null 时只在挂载与 refresh() 时拉取一次。
 * input 以 JSON 键参与依赖——键变化时重置数据（E·复核 R5：切作用域不残留旧值）。
 * U 前置：①in-flight 守卫防轮询重叠乱序（advisor 非阻塞项）——守卫按作用域（inputKey）记账，
 * 切作用域时旧 in-flight 不再吞新作用域的首次 load（U 批修正）；②keepKnown 整包 JSON 比对
 * （lobby directory-controller.ts 模式）——载荷未变时跳过 setData，省掉本轮无效 setState。
 * 注意粒度：这是**整包序列化比对，非 item 级恒等**——只免 setState，不承诺零重渲
 * （父级重渲仍会传导；条目级 diff 不做）。
 */
export function useRpcPoll<C extends PluginRpcContract>(
  client: RpcClient,
  contract: C,
  input: unknown,
  intervalMs: number | null,
): { data: RpcOutput<C> | null; error: string | null; loading: boolean; refresh: () => void } {
  const [data, setData] = useState<RpcOutput<C> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  const inputKey = JSON.stringify(input ?? {});
  const [boundKey, setBoundKey] = useState(inputKey);
  const lastDataKey = useRef<string | null>(null);
  const coordRef = useRef<PollCoordinator | null>(null);
  if (!coordRef.current) coordRef.current = new PollCoordinator();
  const coord = coordRef.current;
  const prevKeyRef = useRef(inputKey);
  useEffect(() => {
    if (boundKey !== inputKey) {
      // 作用域/参数已变：立刻清旧值，避免旧 effective 值被当成新作用域的当前状态；取消旧 key 补跑。
      coord.cancel(prevKeyRef.current);
      prevKeyRef.current = inputKey;
      setBoundKey(inputKey);
      setData(null);
      setError(null);
      lastDataKey.current = null;
    }
  }, [boundKey, inputKey, coord]);
  useEffect(() => {
    if (boundKey !== inputKey) return;
    let alive = true;
    const task = async () => {
      try {
        const next = (await client.rpc(contract, JSON.parse(inputKey) as RpcInput<C>)) as RpcOutput<C>;
        if (!alive) return;
        // keepKnown：整包 JSON 比对，载荷未变不触发 setState（省无效 setState；非 item 级恒等，见头注）。
        const nextKey = JSON.stringify(next ?? null);
        if (nextKey !== lastDataKey.current) {
          lastDataKey.current = nextKey;
          setData(next);
        }
        setError(null);
      } catch (e) {
        if (alive) setError(errorText(e));
      }
    };
    // force:true：若旧请求仍在途，登记 rerun——在途结束后由协调器用最新 task 补跑，手动 refresh 不再被吞。
    coord.schedule(inputKey, task, { force: true });
    if (intervalMs === null) {
      return () => {
        alive = false;
      };
    }
    const timer = setInterval(() => coord.schedule(inputKey, task, { force: false }), intervalMs);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [client, contract, intervalMs, inputKey, boundKey, tick, coord]);
  return { data, error, loading: data === null && error === null, refresh };
}
