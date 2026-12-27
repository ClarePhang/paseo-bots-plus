/** 轮询/手动刷新合并协调器（纯 TS，无 React 依赖，node:test 直测）。
 * 语义：
 * - 同 key 无在途任务 → 立即启动；
 * - 同 key 有在途任务 + force=true（手动 refresh / 新 effect 首次拉取）→ 记一笔 rerun，在途完成后立即用**最新 task**补跑一次（不丢刷新、也不并发乱序）；
 * - force=false（周期 interval 触发）→ 撞上在途直接跳过（不叠加空跑）。
 * 正确性关键点：drive 循环从「检查 rerun」到 finally 清 active 之间无 await（事件循环原子段），不存在唤醒丢失。 */
export class PollCoordinator {
  private readonly tasks = new Map<string, () => Promise<void>>();
  private readonly active = new Set<string>();
  private readonly rerun = new Set<string>();

  schedule(key: string, task: () => Promise<void>, opts: { force?: boolean } = {}): void {
    this.tasks.set(key, task);
    if (this.active.has(key)) {
      if (opts.force !== false) this.rerun.add(key);
      return;
    }
    void this.drive(key);
  }

  /** 参数作用域切换时取消旧 key 的补跑标记（在飞网络 Promise 不强制中断，结果由调用方 alive 丢弃）。 */
  cancel(key: string): void {
    this.rerun.delete(key);
    this.tasks.delete(key);
  }

  private async drive(key: string): Promise<void> {
    this.active.add(key);
    try {
      while (true) {
        this.rerun.delete(key);
        const task = this.tasks.get(key);
        if (!task) return;
        try {
          await task();
        } catch {
          // 单次拉取异常由 task 内部捕获 setError；协调器只负责调度，绝不让异常打断 drive/finally。
        }
        if (!this.rerun.has(key)) return;
      }
    } finally {
      this.active.delete(key);
    }
  }
}
