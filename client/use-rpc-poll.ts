import { useCallback, useEffect, useState } from "react";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import type { PluginRpcContract, RpcInput, RpcOutput } from "@getpaseo/plugin";

type RpcClient = Pick<PluginClientContext, "rpc">;

/**
 * 周期轮询一个插件 RPC（沿 paseo-im 的 client.rpc 轮询模式）。
 * intervalMs=null 时只在挂载与 refresh() 时拉取一次。
 * input 以 JSON 键参与依赖——键变化时重置数据（E·复核 R5：切作用域不残留旧值）；
 * in-flight 守卫防轮询重叠乱序。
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
  useEffect(() => {
    if (boundKey !== inputKey) {
      // 作用域/参数已变：立刻清旧值，避免旧 effective 值被当成新作用域的当前状态。
      setBoundKey(inputKey);
      setData(null);
      setError(null);
    }
  }, [boundKey, inputKey]);
  useEffect(() => {
    if (boundKey !== inputKey) return;
    let alive = true;
    const load = async () => {
      try {
        const next = (await client.rpc(contract, JSON.parse(inputKey) as RpcInput<C>)) as RpcOutput<C>;
        if (alive) {
          setData(next);
          setError(null);
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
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
