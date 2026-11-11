/** Plugin RPC 契约——P0 范围=标 ★ 的 6 族 11 法（02-design §3.6）。 */
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { botSchema } from "./bot-schema.ts";

const empty = z.object({}).strict();
const idInput = z.object({ id: z.string() }).strict();

/** ── bots.list/get ── */
export const botsListRpc = defineRpc({
  name: "bots.list",
  input: empty,
  output: z.object({
    bots: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        title: z.string(),
        archived: z.boolean(),
        effectiveFlags: z.record(z.string(), z.boolean()),
        unmetRequires: z.record(z.string(), z.array(z.string())),
        source: z.string(),
      }),
    ),
  }),
});

export const botsGetRpc = defineRpc({
  name: "bots.get",
  input: idInput,
  output: z.object({ bot: botSchema, effectiveFlags: z.record(z.string(), z.boolean()) }),
});

/** ── bots.create/update/archive ── */
export const botsCreateRpc = defineRpc({
  name: "bots.create",
  input: z.object({ bot: botSchema.omit({ createdAt: true, updatedAt: true }) }),
  output: z.object({ bot: botSchema }),
});

export const botsUpdateRpc = defineRpc({
  name: "bots.update",
  input: z.object({ bot: botSchema.partial().extend({ id: z.string() }), expectedRevision: z.number().int() }),
  output: z.object({ bot: botSchema }),
});

export const botsArchiveRpc = defineRpc({
  name: "bots.archive",
  input: idInput,
  output: z.object({ ok: z.boolean() }),
});

/** walking skeleton 专用（v1.4）：建主聊天（幂等）→ 发 prompt。 */
export const botsSendRpc = defineRpc({
  name: "bots.send",
  input: z.object({ botId: z.string(), text: z.string().min(1) }),
  output: z.object({ workspaceId: z.string(), primaryChatId: z.string() }),
});

/** ── flags.list/set ── */
export const flagsListRpc = defineRpc({
  name: "flags.list",
  input: z.object({ botId: z.string().nullable().default(null) }),
  output: z.object({
    flags: z.array(
      z.object({ id: z.string(), effective: z.boolean(), source: z.string(), requiresUnmet: z.array(z.string()) }),
    ),
  }),
});

export const flagsSetRpc = defineRpc({
  name: "flags.set",
  input: z.object({
    scope: z.enum(["host", "bot"]),
    botId: z.string().nullable(),
    id: z.string(),
    value: z.boolean().nullable(),
  }),
  output: z.object({ ok: z.boolean() }),
});

/** ── doctor.run ── */
export const doctorRunRpc = defineRpc({
  name: "doctor.run",
  input: empty,
  output: z.object({
    flags: z.array(z.object({ id: z.string(), effective: z.boolean(), source: z.string(), requiresUnmet: z.array(z.string()) })),
    auditTail: z.array(z.string()),
    circuitStates: z.record(z.string(), z.string()),
    bridgeHealth: z.record(z.string(), z.string()),
  }),
});

/** ── compat.importUpstream / exportUpstream ── */
export const compatImportUpstreamRpc = defineRpc({
  name: "compat.import-upstream",
  input: z.object({ json: z.string() }),
  output: z.object({ botId: z.string() }),
});

export const compatExportUpstreamRpc = defineRpc({
  name: "compat.export-upstream",
  input: idInput,
  output: z.object({ json: z.string() }),
});

/** ── audit.tail ── */
export const auditTailRpc = defineRpc({
  name: "audit.tail",
  input: z.object({ n: z.number().int().min(1).max(200).default(20) }),
  output: z.object({ lines: z.array(z.string()) }),
});

/** ── approvals.pending/decide（C⑦：F08 审批表面；SDK 无 timeline 面实锤，RPC 即表面）── */
export const approvalsPendingRpc = defineRpc({
  name: "approvals.pending",
  input: z.object({}).strict(),
  output: z.object({
    cards: z.array(
      z.object({
        botId: z.string(),
        cardId: z.string(),
        kind: z.string(),
        title: z.string(),
        body: z.string(),
        createdAt: z.string(),
      }).strict(),
    ),
  }),
});

export const approvalsDecideRpc = defineRpc({
  name: "approvals.decide",
  input: z.object({ cardId: z.string().regex(/^card-[a-z0-9]+$/), approve: z.boolean(), note: z.string().max(500).optional() }).strict(),
  output: z.object({ applied: z.boolean(), status: z.enum(["applied", "rejected", "already-decided", "not-found"]) }).strict(),
});
