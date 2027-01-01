/** F34 Nightmare 失败复盘（手动触发）：聚合近期 failed/interrupted run → 模型复盘 → 雷区记忆
 * （memory/pitfalls/<id>.md）。补成功沉淀（详情页表单按钮调 library.skills.learn，非 /learn 斜杠命令）未覆盖的失败缺口；requires F04+F17（flag 层门控）。
 * 纯函数式端口（memory/model 注入），便于单测；写路径由调用方审计。 */
import type { DreamModelPort } from "./dream.ts";
import type { RunRecord } from "./scheduler.ts";

export interface NightmareMemoryPort {
  writePitfall(id: string, text: string): Promise<void>;
  listPitfalls(): Promise<string[]>;
}

export interface NightmareDeps {
  botId: string;
  /** 近期 run 记录（调用方跨 routine 聚合）。 */
  runs: RunRecord[];
  memory: NightmareMemoryPort;
  model: DreamModelPort;
  now?: () => Date;
  /** 聚合上限（默认 20；按 endedAt 倒序取最近）。 */
  limit?: number;
}

export interface NightmareResult {
  ok: boolean;
  reason: "no-failures" | "bad-output" | "model-error" | null;
  pitfallId: string | null;
  lines: number;
  failures: number;
  latencyMs: number;
}

const MIN_OUTPUT = 80;
const MAX_OUTPUT = 64 * 1024;

/** 失败事实 → 复盘提示词（只喂事实，不喂历史模型输出；防二次注入）。 */
export function buildNightmarePrompt(botId: string, failures: RunRecord[]): string {
  const facts = failures.map((r) => ({
    routineId: r.routineId,
    runId: r.runId,
    state: r.state,
    stopReason: r.stopReason ?? null,
    bridgeStopReason: r.bridgeStopReason ?? null,
    consecutiveFailures: r.consecutiveFailures,
    writeOccurred: r.writeOccurred,
    endedAt: r.endedAt ?? null,
  }));
  return [
    "你是失败复盘助手。下面是某 bot 最近的例行运行失败事实（JSON）。",
    "请输出一份 Markdown 雷区地图：每个可复现的问题一节（## 症状 / ## 根因假设 / ## 规避动作），",
    "只写能从事实推断的内容；不确定处标注「待验证」。不要编造未出现的错误信息。",
    `botId: ${botId}`,
    "失败事实：",
    JSON.stringify(facts, null, 1),
  ].join("\n");
}

export async function runNightmare(deps: NightmareDeps): Promise<NightmareResult> {
  const now = deps.now ?? (() => new Date());
  const t0 = Date.now();
  const limit = deps.limit ?? 20;
  const failures = deps.runs
    .filter((r) => r.state === "failed" || r.state === "interrupted")
    .sort((a, b) => (b.endedAt ?? "").localeCompare(a.endedAt ?? ""))
    .slice(0, limit);
  if (failures.length === 0) {
    return { ok: false, reason: "no-failures", pitfallId: null, lines: 0, failures: 0, latencyMs: Date.now() - t0 };
  }
  let output: string;
  try {
    output = await deps.model.complete(buildNightmarePrompt(deps.botId, failures));
  } catch {
    return { ok: false, reason: "model-error", pitfallId: null, lines: 0, failures: failures.length, latencyMs: Date.now() - t0 };
  }
  const text = output.trim();
  if (text.length < MIN_OUTPUT || text.length > MAX_OUTPUT || !/(^|\n)#{1,3}\s/.test(text)) {
    return { ok: false, reason: "bad-output", pitfallId: null, lines: 0, failures: failures.length, latencyMs: Date.now() - t0 };
  }
  const day = now().toISOString().slice(0, 10).replaceAll("-", "");
  const digest = failures.map((r) => r.runId).join(",");
  let hash = 0;
  for (const ch of digest) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const pitfallId = `pitfall-${day}-${hash.toString(16).slice(0, 8)}`;
  const body = [
    `# 雷区复盘 ${now().toISOString().slice(0, 10)}（bot ${deps.botId}）`,
    "",
    text,
    "",
    "## 依据",
    ...failures.map(
      (r) => `- ${r.routineId}/${r.runId} · ${r.state} · ${r.stopReason ?? "?"}${r.bridgeStopReason ? ` / ${r.bridgeStopReason}` : ""}`,
    ),
    "",
  ].join("\n");
  await deps.memory.writePitfall(pitfallId, body);
  return {
    ok: true,
    reason: null,
    pitfallId,
    lines: body.split("\n").length,
    failures: failures.length,
    latencyMs: Date.now() - t0,
  };
}
