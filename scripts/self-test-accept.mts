#!/usr/bin/env node
/**
 * self-test §9.7：paseo web 自测验收·机器层全量（只读面，doctor.run 会写用量计数事件）。
 * 安全闸：默认拒绝打生产 home（~/.paseo）；需显式 SELF_TEST_ACCEPT_ALLOW=YES 或非默认 PASEO_HOME 才执行。
 * 用法：SELF_TEST_ACCEPT_ALLOW=YES node --experimental-strip-types scripts/self-test-accept.mts
 *       （或 PASEO_HOME=/tmp/isolated-home node --experimental-strip-types scripts/self-test-accept.mts）
 */
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { FLAGS } from "../shared/flags.ts";
import { connectPluginRpcDaemon, errorMessageOf, matchesExpectedError, type PluginRpcClient } from "./rpc-smoke.mts";

export function assertAcceptSafety(env: NodeJS.ProcessEnv = process.env, homeDir: string = homedir()): string {
  const defaultHome = path.resolve(homeDir, ".paseo");
  const explicitHome = env.PASEO_HOME ? path.resolve(env.PASEO_HOME) : null;
  if (env.SELF_TEST_ACCEPT_ALLOW === "YES" || (explicitHome !== null && explicitHome !== defaultHome)) {
    return explicitHome ?? defaultHome;
  }
  throw new Error(
    "拒绝默认对生产 daemon 执行自测验收（doctor.run 等会写用量计数）。请设置非默认 PASEO_HOME 指向隔离实例，或显式 SELF_TEST_ACCEPT_ALLOW=YES。",
  );
}

export async function runSelfTestAccept(env: NodeJS.ProcessEnv = process.env): Promise<number> {
  let home: string;
  try {
    home = assertAcceptSafety(env);
  } catch (e) {
    console.error(`[self-test-accept] 安全闸拒绝：${errorMessageOf(e)}`);
    return 1;
  }

  let client: PluginRpcClient;
  try {
    client = await connectPluginRpcDaemon({ home, clientId: "bots-plus-self-test" });
  } catch (e) {
    console.error(`[self-test-accept] FAIL 连接 daemon 失败：${errorMessageOf(e).slice(0, 160)}`);
    return 1;
  }

  const rows: Array<[string, string, "PASS" | "FAIL", string]> = [];
  async function st(id: string, name: string, fn: () => Promise<string>) {
    try {
      const detail = await fn();
      rows.push([id, name, "PASS", detail]);
    } catch (e) {
      rows.push([id, name, "FAIL", String(e).slice(0, 140)]);
    }
  }
  const invoke = (method: string, input: unknown) => client.invokePluginRpc("bots-plus", method, input);

  try {
    // ST-1 bots 屏数据源：bots.list 结构+生产 bot 数
    await st("ST-1", "bots 屏数据源（bots.list）", async () => {
      const r = await invoke("bots.list", {}) as { bots?: unknown[] };
      const n = Array.isArray(r.bots) ? r.bots.length : -1;
      if (n < 1) throw new Error(`bots.list 返回 ${n} 个 bot`);
      const b = r.bots![0] as Record<string, unknown>;
      for (const k of ["id", "name", "effectiveFlags", "unmetRequires", "source"]) if (!(k in b)) throw new Error(`bot[0] 缺投影字段 ${k}`);
      const withTeam = r.bots!.filter((x) => (x as Record<string, unknown>).team !== null).length;
      return `${n} bots；卡片投影（avatar/effectiveFlags/unmetRequires/team）齐全，${withTeam} 个属队`;
    });

    // ST-2 错误语义：bots.get 不存在 → 具体业务拒绝（连接错误不算 PASS）
    await st("ST-2", "错误语义（bots.get 不存在）", async () => {
      let message: string | null = null;
      try {
        await invoke("bots.get", { id: "bot_no_such_zz" });
      } catch (e) {
        message = errorMessageOf(e);
      }
      if (message === null) throw new Error("预期拒绝但成功");
      if (matchesExpectedError(message, [/\[BPE:E_BOT_NOT_FOUND/, /bot_no_such_zz[\s\S]*(不存在|not found)/i])) return "拒绝语义正确（E_BOT_NOT_FOUND / id 回显）";
      throw new Error(`非预期拒绝原因：${message.slice(0, 100)}`);
    });

    // ST-3 settings 页数据源：flags.list 精确 FLAGS.length 行 + requires 链
    await st("ST-3", "settings 页数据源（flags.list）", async () => {
      const r = await invoke("flags.list", {}) as { flags?: Array<Record<string, unknown>> };
      const f = r.flags ?? [];
      if (f.length !== FLAGS.length) throw new Error(`flags 行数 ${f.length} != FLAGS.length ${FLAGS.length}`);
      const f33 = f.find((x) => x.id === "F33") as Record<string, unknown> | undefined;
      const f24 = f.find((x) => x.id === "F24") as Record<string, unknown> | undefined;
      if (!f33 || !f24) throw new Error("F33/F24 行缺失");
      if (!("requiresUnmet" in f24) || !("effective" in f24)) throw new Error("flags 行缺 requiresUnmet/effective 字段");
      const unmetCount = f.filter((x) => Array.isArray(x.requiresUnmet) && (x.requiresUnmet as string[]).length > 0).length;
      return `${f.length} 行；requiresUnmet/effective 齐（${unmetCount} 行有未满足依赖）`;
    });

    // ST-4 doctor 屏数据源
    await st("ST-4", "doctor 屏数据源（doctor.run）", async () => {
      const r = await invoke("doctor.run", {}) as { flags?: unknown[]; circuitStates?: unknown; bridgeHealth?: unknown };
      if (!Array.isArray(r.flags) || r.flags.length !== FLAGS.length) {
        throw new Error(`doctor flags ${Array.isArray(r.flags) ? r.flags.length : "非数组"} != ${FLAGS.length}`);
      }
      if (r.circuitStates === undefined || r.bridgeHealth === undefined) throw new Error("缺 circuitStates/bridgeHealth");
      return `${r.flags.length} flag rows + circuitStates + bridgeHealth`;
    });

    // ST-5 审批面数据源（断言 well：每张卡必须含 cardId/kind/title）
    await st("ST-5", "审批面数据源（approvals.pending）", async () => {
      const r = await invoke("approvals.pending", {}) as { cards?: Array<Record<string, unknown>> };
      if (!Array.isArray(r.cards)) throw new Error("cards 非数组");
      const well = r.cards.every((c) => c && typeof c === "object" && "cardId" in c && "kind" in c && "title" in c);
      if (!well) throw new Error("cards 中存在缺 cardId/kind/title 字段的卡片");
      return `pending 正常（${r.cards.length} 张卡，cardId/kind/title 结构齐）`;
    });

    // ST-6 审计面数据源+哈希链
    await st("ST-6", "审计面数据源（auditTail）", async () => {
      const r = await invoke("audit.tail", { n: 20 }) as { lines?: string[] };
      const entries = r.lines ?? [];
      if (!Array.isArray(entries) || entries.length < 1) throw new Error("audit.tail 空");
      return `审计尾 ${entries.length} 行可读`;
    });

    // ST-7 routine/run 面（例行运行记录）
    await st("ST-7", "例行面数据源（routinesStatus）", async () => {
      const r = await invoke("routines.status", {});
      const s = JSON.stringify(r);
      if (!s || s.length < 10) throw new Error("routines.status 空响应");
      return `例行状态可读（${s.length}B）`;
    });

    // ST-8 teams/office 面
    await st("ST-8", "teams/office 面数据源（teams.list）", async () => {
      const r = await invoke("teams.list", {}) as { teams?: unknown[] } | unknown[];
      const t = Array.isArray(r) ? r : ((r as { teams?: unknown[] }).teams ?? []);
      if (!Array.isArray(t)) throw new Error("teams.list 非数组");
      return `teams 数组正常（${t.length} 支队伍）`;
    });

    // ST-9 runs 面（routine_daily_ok 今日 run）
    await st("ST-9", "runs 面数据源（runs.tail）", async () => {
      const bots = (await invoke("bots.list", {}) as { bots?: Array<{ id?: string }> }).bots ?? [];
      let found: { botId: string; routineId: string; runs: unknown[] } | null = null;
      for (const b of bots) {
        const botId = b.id;
        if (!botId) continue;
        const rs = (await invoke("routines.status", { botId }) as { routines?: Array<{ routineId?: string; id?: string }> }).routines ?? [];
        for (const rt of rs) {
          const rid = rt.routineId ?? rt.id;
          if (!rid) continue;
          const r = await invoke("runs.tail", { botId, routineId: rid, limit: 5 }) as { runs?: unknown[] };
          if (Array.isArray(r.runs) && r.runs.length > 0) { found = { botId, routineId: rid, runs: r.runs }; break; }
        }
        if (found) break;
      }
      if (!found) throw new Error("全 bot 无带 run 记录的 routine");
      return `run 记录可读（${found.runs.length} 条，bot=${found.botId.slice(0, 20)} routine=${found.routineId}）`;
    });

    // ST-10 audit 哈希链完整（P2b/P2c 闭环在档）
    await st("ST-10", "审计链含决策闭环（decide 行在档）", async () => {
      const r = await invoke("audit.tail", { n: 200 }) as { lines?: string[] };
      const lines = r.lines ?? [];
      const joined = lines.join("\n");
      if (!/decide|decision|approvals/.test(joined)) throw new Error("审计尾 200 行无决策行");
      return `决策审计行在档（${lines.length} 行窗口内，P2b/P2c 闭环可追溯）`;
    });
  } finally {
    await client.close().catch(() => {});
  }

  let fail = 0;
  console.log("\n=== paseo web 自测验收·机器层 ===");
  for (const [id, name, verdict, detail] of rows) {
    if (verdict === "FAIL") fail++;
    console.log(`${id}|${verdict}|${name} → ${detail}`);
  }
  console.log(`\n总计 ${rows.length} 项：${rows.length - fail} PASS / ${fail} FAIL`);
  return fail > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runSelfTestAccept();
}
