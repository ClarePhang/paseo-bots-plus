/** 跨模块端口（P1 并行期间的接口锁；实现方只依赖此类型，不互相 import）。 */

export interface ProposalInput {
  botId: string;
  kind: "routine-disabled" | "fix-script" | "flag-promotion" | "memory-write" | "custom";
  title: string;
  body: string;
  /** 服务端绑定载荷（C⑦）：dream.apply 从卡片读回，不信任客户端回传（advisor 复核修复）。 */
  data?: unknown;
}

export interface ProposalCard {
  cardId: string;
  createdAt: string;
}

/** 提案卡端口：审批卡落时间线/存储（F08）。scheduler/memory/library 依赖它发提案。 */
export interface ProposalsPort {
  createProposal(input: ProposalInput): Promise<ProposalCard>;
}
