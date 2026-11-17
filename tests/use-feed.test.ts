import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PaseoAgent } from "@getpaseo/client";
import { registerLocale } from "../shared/locales.ts";
import { displayTitle } from "../client/model.ts";
import { bubbleOf } from "../client/use-feed.ts";

/**
 * V 批 i18n 接线（office 气泡文案）的纯函数锚点：bubbleOf 的计数/kind 连接/标签前缀
 * 全部经 shared/locales t()（kindLabel 为调用期取词——注册发生在本文件模块体，先于断言）。
 * node --test 每文件一进程，注册不外泄。
 */

const ZH: Record<string, string> = {
  "office.bubble.kind.tool": "工具",
  "office.bubble.kind.plan": "计划",
  "office.bubble.kind.question": "提问",
  "office.bubble.kind.mode": "模式",
  "office.bubble.kind.other": "其他",
  "office.bubble.kindJoin": "、",
  "office.bubble.kindPrefix": "：",
  "office.bubble.pending": "待审批 {count} 项",
  "office.bubble.pendingOne": "待审批 1 项",
};
registerLocale("zh-CN", ZH);

function agent(id: string, pending: { id: string; kind: string }[]): PaseoAgent {
  return {
    provider: "claude",
    cwd: "/repo",
    workspaceId: "ws-a",
    model: "claude-opus-5",
    thinkingOptionId: null,
    createdAt: "2026-11-17T00:00:00.000Z",
    updatedAt: "2026-11-17T00:00:00.000Z",
    lastUserMessageAt: null,
    status: "idle",
    activeTurn: null,
    capabilities: {} as PaseoAgent["capabilities"],
    currentModeId: null,
    availableModes: [],
    // AgentPermissionRequest 需 provider/name；bubbleOf 只读 id/kind。
    pendingPermissions: pending.map((p) => ({ provider: "omp", name: "probe", ...p })) as PaseoAgent["pendingPermissions"],
    persistence: null,
    title: null,
    labels: {},
    id,
  } as PaseoAgent;
}

describe("use-feed bubbleOf i18n", () => {
  it("无挂起返回 null", () => {
    assert.equal(bubbleOf(agent("a", [])), null);
  });

  it("单条挂起：pendingOne 文案 + 单 kind 标签", () => {
    const source = agent("b", [{ id: "r1", kind: "tool" }]);
    const bubble = bubbleOf(source);
    assert.ok(bubble);
    assert.equal(bubble.count, 1);
    assert.equal(bubble.text, "待审批 1 项");
    assert.equal(bubble.label, `${displayTitle(source)} 待审批 1 项：工具 ×1`);
    assert.equal(bubble.tone, "ask");
  });

  it("多条挂起：{count} 插值 + kind 计数按 zh 连接符拼接", () => {
    const source = agent("c", [
      { id: "r1", kind: "tool" },
      { id: "r2", kind: "tool" },
      { id: "r3", kind: "question" },
    ]);
    const bubble = bubbleOf(source);
    assert.ok(bubble);
    assert.equal(bubble.count, 3);
    assert.equal(bubble.text, "待审批 3 项");
    assert.ok(bubble.label.startsWith(`${displayTitle(source)} 待审批 3 项：`));
    assert.ok(bubble.label.includes("工具 ×2"));
    assert.ok(bubble.label.includes("提问 ×1"));
    // kindJoin：工具与提问之间用 zh 连接符 «、» 拼接
    assert.ok(bubble.label.includes("工具 ×2、提问 ×1"));
  });

  it("未知 kind 原样回显（fail-open 数据面）", () => {
    const bubble = bubbleOf(agent("d", [{ id: "r9", kind: "safety-check" }]));
    assert.ok(bubble);
    assert.ok(bubble.label.includes("safety-check ×1"));
    assert.ok(!bubble.label.includes("office.bubble.kind.safety-check"));
  });
});
