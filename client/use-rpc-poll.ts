import { useCallback, useEffect, useRef, useState } from "react";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import type { PluginRpcContract, RpcInput, RpcOutput } from "@getpaseo/plugin";

type RpcClient = Pick<PluginClientContext, "rpc">;

/**
 * 周期轮询一个插件 RPC（沿 paseo-im 的 client.rpc 轮询模式）。
 * intervalMs=null 时只在挂载与 refresh() 时拉取一次。
 * input 以 JSON 键参与依赖——键变化时重置数据（E·复核 R5：切作用域不残留旧值）。
 * U 前置：①in-flight 守卫防轮询重叠乱序（advisor 非阻塞项）；②keepKnown 恒等共享
 * （lobby directory-controller.ts 模式）——载荷未变时跳过 setData，列表/详情零重渲。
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
  const inFlight = useRef(false);
  useEffect(() => {
    if (boundKey !== inputKey) {
      // 作用域/参数已变：立刻清旧值，避免旧 effective 值被当成新作用域的当前状态。
      setBoundKey(inputKey);
      setData(null);
      setError(null);
      lastDataKey.current = null;
    }
  }, [boundKey, inputKey]);
  useEffect(() => {
    if (boundKey !== inputKey) return;
    let alive = true;
    const load = async () => {
      if (inFlight.current) return;
      inFlight.current = true;
      try {
        const next = (await client.rpc(contract, JSON.parse(inputKey) as RpcInput<C>)) as RpcOutput<C>;
        if (!alive) return;
        // keepKnown：载荷未变不触发 setState（深比较语义，沿 lobby keepKnown）。
        const nextKey = JSON.stringify(next ?? null);
        if (nextKey !== lastDataKey.current) {
          lastDataKey.current = nextKey;
          setData(next);
        }
        setError(null);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      } finally {
        inFlight.current = false;
      }
    };
    void load();
    if (intervalMs === null) {
      return () => {
        alive = false;
      };
    }
    const timer = setInterval(() => void load(), intervalMs);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [client, contract, intervalMs, inputKey, boundKey, tick]);
  return { data, error, loading: data === null && error === null, refresh };
}
