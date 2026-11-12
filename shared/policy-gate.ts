// shared/policy-gate.ts
/**
 * F10 clamp 词表的 client 投影（R 批新增）：ModelEditor 的 mode 下拉过滤与
 * providerOptions 键限定按服务端 clamp 语义对齐（server/policy-gate.ts 是权威实现）。
 * 纯数据 + 纯函数，无 node 依赖——client 与 server 两侧 tsconfig 均可直接 import。
 *
 * ⚠ 单一来源缺口（R 批记录）：本文件与 server/policy-gate.ts 各持一份词表——R 批
 * 禁动 server/，未能让 server 侧改为 re-export 本文件。后续批次收口：server/policy-gate.ts
 * 的 SAFE_MODE_BY_PROVIDER / KNOWN_MODES / LOOSE_MODES / PROVIDER_OPTION_ALLOWLIST /
 * PROVIDER_OPTION_TYPES / safeModeId 改为从本文件 import + re-export，语义改动只改这里。
 */

/** 各 provider 的安全兜底档（F10 下 null/未知/危险 modeId 一律替换为此值）。 */
const SAFE_MODE_BY_PROVIDER: Record<string, string> = {
  omp: "ask",
  claude: "default",
  "codebuddy-code": "default",
  "dsh-acp": "read-only",
};

/** 各 provider 已知档位（F10 下出现未知档位 → 替换为安全兜底）。 */
const KNOWN_MODES: Record<string, Record<string, true>> = {
  omp: { full: true, write: true, ask: true },
  claude: { default: true, acceptEdits: true, plan: true, auto: true, dontAsk: true, bypassPermissions: true, fullAccess: true },
  "codebuddy-code": { default: true, acceptEdits: true, plan: true, auto: true, dontAsk: true, bypassPermissions: true, fullAccess: true },
  "dsh-acp": { "read-only": true, "workspace-write": true, "danger-full-access": true },
};

/** 危险（放宽/非审批系）档位：F10 下必须替换为安全兜底。 */
const LOOSE_MODES: Record<string, true> = {
  full: true, fullAccess: true, bypassPermissions: true, acceptEdits: true, auto: true, "danger-full-access": true,
};

/** D·批 ④（F03 provider-aware）：各 provider 已验证的 providerOptions 键白名单。
 * claude / codebuddy-code / dsh-acp：词表未验证 → 空白名单（F10 下全剥离，fail-closed）。 */
export const PROVIDER_OPTION_ALLOWLIST: Record<string, Record<string, true>> = {
  omp: { sessionDir: true, rpcTimeoutMs: true, smolModel: true, slowModel: true, planModel: true },
  codex: { approval_policy: true, sandbox_mode: true },
};

/** clamp 规则①（provider-aware）：F10 生效时返回该 provider 的安全档位（语义与
 * server/policy-gate.ts safeModeId 一致，详见其注释）。 */
export function safeModeId(provider: string, modeId: string | null | undefined, f10: boolean): string | undefined {
  const fallback = SAFE_MODE_BY_PROVIDER[provider];
  if (fallback === undefined) return undefined; // 未知 provider：调用方 fail-closed
  if (!f10) return modeId ?? undefined;
  if (!modeId) return fallback;
  const known = KNOWN_MODES[provider];
  if (known !== undefined && known[modeId] === true && LOOSE_MODES[modeId] !== true) return modeId;
  return fallback; // 未知档位或危险档位 → 安全兜底
}
