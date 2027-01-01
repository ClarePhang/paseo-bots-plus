// shared/biz-error.ts
/**
 * 精选业务报错的双语编码（纯模块，无 Node Buffer / atob 依赖，服务端与客户端共用）。
 *
 * 宿主插件 RPC 只回传 `error.message`（自定义属性被丢弃）。为了：
 *  ① 服务端/存量测试对中文消息子串的断言保持不变；
 *  ② 客户端仍能通过消息子串做逻辑判定（如 isRevisionConflict 的「乐观锁冲突」指纹）；
 *  ③ 客户端在展示最后一刻按当前界面语言替换为英文，
 * 约定消息形态为：`<原有中文消息> [BPE:<CODE>]` 或 `<原有中文消息> [BPE:<CODE>:<encodeURIComponent(JSON)>]`。
 * 中文界面直接剥掉尾部标记回原中文；英文界面用 params 套字典模板；缺字典/解析失败 fail-open 回原中文。
 */

const TAG_TAIL = /\s*\[BPE:([A-Z0-9_]+)(?::([^\]]*))?\]$/;

export function bizError(code: string, zhMessage: string, params?: Record<string, string>): Error {
  const encoded = params && Object.keys(params).length > 0 ? encodeURIComponent(JSON.stringify(params)) : "";
  return new Error(`${zhMessage} [BPE:${code}${encoded ? `:${encoded}` : ""}]`);
}

export function parseBizErrorTag(text: string): { code: string; params: Record<string, string>; zh: string } | null {
  const m = TAG_TAIL.exec(text);
  if (!m) return null;
  const code = m[1]!;
  const decoded: Record<string, string> = {};
  if (m[2]) {
    try {
      const parsed: unknown = JSON.parse(decodeURIComponent(m[2]));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) decoded[k] = String(v);
      }
    } catch {
      // 解析失败按空参数处理
    }
  }
  return { code, params: decoded, zh: text.slice(0, m.index).trimEnd() };
}

/** 截断长消息但保留尾部 BPE 标签（用于 skipped reason 160 字上限，避免把标签切掉后客户端无法翻译）。 */
export function clipBizMessage(text: string, max = 160): string {
  const m = /\s*(\[BPE:[A-Z0-9_]+(?::[^\]]*)?\])$/.exec(text);
  if (!m) return text.slice(0, max);
  const budget = max - m[1]!.length - 1;
  if (budget < 1) return text;
  return `${text.slice(0, budget).trimEnd()} ${m[1]}`;
}
