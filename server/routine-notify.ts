/** D3 例行成功通知文案与载荷（纯函数可单测）：空白折叠 + 长度截断，空摘要用固定兜底文案；不含密钥/路径拼接。 */

export const ROUTINE_SUCCESS_TITLE_MAX = 120;
export const ROUTINE_SUCCESS_BODY_MAX = 240;

export const ROUTINE_SUCCESS_FALLBACK_BODY = "例行运行已完成。";

export interface RoutineSuccessNotifyInput {
  botId: string;
  routineId: string;
  runId: string;
  botName: string;
  routineName: string;
  summary?: string | null;
}

export interface RoutineSuccessNotification {
  title: string;
  body: string;
  key: string;
  open: { type: "screen"; screenId: "bot-detail"; params: Record<string, string> };
}

function clean(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function formatRoutineSuccessNotification(input: {
  botName: string;
  routineName: string;
  summary?: string | null;
}): { title: string; body: string } {
  const botName = clean(input.botName) || "bot";
  const routineName = clean(input.routineName) || "routine";
  const title = (clean(`例行完成 · ${botName} / ${routineName}`) || "例行完成").slice(0, ROUTINE_SUCCESS_TITLE_MAX);
  const summary = clean(input.summary ?? "").slice(0, ROUTINE_SUCCESS_BODY_MAX);
  return { title, body: summary || ROUTINE_SUCCESS_FALLBACK_BODY };
}

export function buildRoutineSuccessNotification(input: RoutineSuccessNotifyInput): RoutineSuccessNotification {
  const { title, body } = formatRoutineSuccessNotification(input);
  return {
    title,
    body,
    key: `bots-plus:routine-success:${input.botId}:${input.routineId}:${input.runId}`,
    open: { type: "screen", screenId: "bot-detail", params: { botId: input.botId, section: "routines" } },
  };
}
