// client/editors/write-queue.ts
/**
 * U3 编辑器地基：per-bot 串行写队列（02-design §3.9 ② 级编辑器的唯一写路径）。
 *
 * 语义：
 * - commit(botId, mutate)：bots.get 取最新 → mutate(current) 产 patch → bots.update({bot, expectedRevision: current.revision})。
 * - 同一 bot 的 commit 严格串行（链式 tail，前一笔无论成败都出队后再入下一笔）；不同 bot 并行互不阻塞。
 * - 乐观锁冲突（服务端 RevisionConflictError，经 RPC 包装后消息子串保留）→ 重读重试，
 *   最多 3 次，50ms 线性退避（50/100/150）；重试时 mutate 用重读后的最新 bot 重新求值。
 * - 其余错误（bot 不存在、schema 拒绝、网络）不重试，原样抛给调用方（调用方接 UI toast；
 *   编辑器族经 common.useCommitRun 就地显示并可选 onError 旁路）。
 * - mutate 在队列 worker 内同步执行：只做纯映射（current → patch），不得有副作用；
 *   mutate 抛出（如客户端铁律预检）同样原样上抛、不重试。
 * - no-op 检测（R 批 LV-4）：patch 应用到 current 后若与 current 深等（JSON.stringify 比对，
 *   依赖编辑器 patch 的稳定键序），跳过 bots.update 直接返回 current——同值提交不占一次
 *   提交、不产生审计/快照行、不推 revision。
 */
import { useRef } from "react";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import type { RpcInput } from "@getpaseo/plugin";
import { botsGetRpc, botsUpdateRpc } from "../../shared/contracts.ts";
import type { Bot } from "../../shared/bot-schema.ts";

/** bots.update 的 patch（botSchema.partial() + 必带 id）。 */
export type BotPatch = RpcInput<typeof botsUpdateRpc>["bot"];

/** 编辑器提交入口：mutate 收到当刻最新 bot，返回 patch（id 可省，队列补全）。 */
export type BotCommit = (mutate: (current: Bot) => BotPatch) => Promise<Bot>;

export interface WriteQueueOptions {
  /** 初次写入之外的冲突重试次数。默认 3。 */
  maxRetries?: number;
  /** 退避基数 ms，按第 n 次重试线性放大（50/100/150）。默认 50。 */
  backoffMs?: number;
}

export interface WriteQueue {
  /** 入队一次读-改-写；resolve=服务端落盘后的全量 bot，reject=最终失败（已耗尽重试或非冲突错误）。 */
  commit(botId: string, mutate: (current: Bot) => BotPatch): Promise<Bot>;
}

/**
 * 服务端 RevisionConflictError 的消息指纹（server/registry.ts / teams.ts：
 * "bots.update 乐观锁冲突：bot=… expected=N actual=M"；instanceof 跨 RPC 边界不可用，按消息判定）。
 * P3-10：`expected=\d+` 子句移除——该词过宽，任意消息含 expected=N 的非冲突错误会被误判为冲突
 * 而触发无谓重读重写；保守退避仍由乐观锁关键词（乐观锁冲突/RevisionConflict）保留。
 */
export function isRevisionConflict(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /乐观锁冲突|RevisionConflict/.test(message);
}

export function createWriteQueue(client: Pick<PluginClientContext, "rpc">, options?: WriteQueueOptions): WriteQueue {
  const maxRetries = options?.maxRetries ?? 3;
  const backoffMs = options?.backoffMs ?? 50;
  /** botId → 串行链尾（settled，永不断链）。 */
  const tails = new Map<string, Promise<unknown>>();

  async function attempt(botId: string, mutate: (current: Bot) => BotPatch): Promise<Bot> {
    for (let retry = 0; ; retry++) {
      // SDK RpcOutput 是 z.input 侧（default 字段可选）；服务端 output 校验后实发全量——边界按 Bot 断言（沿 BotDetailScreen）。
      const detail = await client.rpc(botsGetRpc, { id: botId });
      const current = detail.bot as Bot;
      const { revision: _stale, ...patch } = mutate(current);
      // no-op（R 批 LV-4）：patch 应用后与 current 深等 → 不发 update（同值提交不推 revision、
      // 不产生审计/快照行）。比对按 JSON.stringify：编辑器 patch 以固定字面量构造，键序稳定。
      const next = { ...current, ...patch };
      if (JSON.stringify(next) === JSON.stringify(current)) return current;
      try {
        const updated = await client.rpc(botsUpdateRpc, {
          bot: { ...patch, id: patch.id ?? botId },
          expectedRevision: current.revision,
        });
        return updated.bot as Bot;
      } catch (error) {
        if (retry >= maxRetries || !isRevisionConflict(error)) throw error;
        const { promise, resolve } = Promise.withResolvers<void>();
        setTimeout(resolve, backoffMs * (retry + 1));
        await promise;
      }
    }
  }

  return {
    commit(botId, mutate) {
      const prev = tails.get(botId) ?? Promise.resolve();
      const task = prev.then(() => attempt(botId, mutate));
      tails.set(botId, task.catch(() => {}));
      return task;
    },
  };
}

/**
 * React 绑定：按 client 身份稳定持有队列（重渲染/轮询不重置串行链；
 * inline options 只在首次创建生效）。U4 集成：`const queue = useWriteQueue(client)`。
 */
export function useWriteQueue(client: Pick<PluginClientContext, "rpc">, options?: WriteQueueOptions): WriteQueue {
  const queue = useRef<WriteQueue | null>(null);
  const boundClient = useRef(client);
  if (queue.current === null || boundClient.current !== client) {
    queue.current = createWriteQueue(client, options);
    boundClient.current = client;
  }
  return queue.current;
}
