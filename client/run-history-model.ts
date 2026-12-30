/** 例行运行历史展示纯模型（无 RN/DOM 依赖，供单测与组件复用）。 */

export type RunTone = "ok" | "active" | "warn" | "danger" | "muted";

export function runStateTone(state: string): RunTone {
  if (state === "done") return "ok";
  if (state === "running" || state === "queued") return "active";
  if (state === "interrupted") return "warn";
  if (state === "failed" || state === "circuit-open") return "danger";
  return "muted";
}

/** 按 botId 统计需要用户关注的例行数（失败/熔断/interrupted 待重试）。 */
export function summarizeBotRoutineIssues(
  routines: readonly { botId: string; state: string }[],
): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of routines) {
    if (r.state !== "failed" && r.state !== "circuit-open" && r.state !== "interrupted") continue;
    out.set(r.botId, (out.get(r.botId) ?? 0) + 1);
  }
  return out;
}

/** 本地短时间格式 MM-DD HH:mm（非法输入返回空串）。 */
export function formatRunTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
