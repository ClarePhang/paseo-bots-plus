#!/usr/bin/env node
/**
 * 05-self-test.md §3 LR 每日机器检查（T 批落地）。
 * LR-2 审计链回放 / LR-3 registry 不变量 / LR-5 窗口场景断言 / LR-6 usage 形状+verdict 冒烟。
 * 输出：CASE|PASS|detail（机器可读，巡检 v2 与复盘直接消费）；本地数据检查（LR-2/3/5/6）失败 → exit 1。
 * 用法：node --experimental-strip-types scripts/self-check.ts [--date YYYY-MM-DD]（默认 UTC 今日；
 *       runs dayPath=UTC，窗口例行 08:50 CST=00:50 UTC 落当日文件）。
 * 纯函数导出（analyzeLr5DayFile / isLr5TailMismatch）供 tests/scripts-gates.test.ts 单测。
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { verifyChain } from "../server/audit.ts";
import { auditDir, registryDir, runsDir, usageDir } from "../server/paths.ts";
import { botSchema } from "../shared/bot-schema.ts";
import { currentWeek, verdict, weeklyStats } from "../server/usage.ts";

const KNOWN_STATES = new Set(["queued", "running", "done", "failed", "interrupted", "skipped", "circuit-open", "disabled"]);
const TERMINAL_STATES = new Set(["done", "failed", "interrupted", "skipped", "circuit-open", "disabled"]);

export interface Lr5DayAnalysis {
  totalRows: number;
  corruptLines: number;
  badStates: string[];
  doubleFire: boolean;
  overlappingRunIds: string[];
  lastRow: { runId: string; state: string } | null;
}

/**
 * LR-5 双发判据（基于真实 RunRecord 字段——日 jsonl 无 slotKey，含 botId/routineId/runId/state/startedAt/endedAt）：
 * 按 runId 重建生命周期区间（首次 queued/running → 终态 done/failed/interrupted/skipped/circuit-open/disabled），
 * 若某 run 尚未进入终态时另一不同 runId 已进入 queued/running（两条未闭合 running 链同时存在）→ 判双发。
 * 正常同日多次顺序执行、interrupted 后人工重试（新 runId 在原 run 终态后启动）区间不重叠，不误报。
 * 若未来行携带非 manual/retry 的 slotKey，额外校验同 slotKey 不得有 >1 个进入 running 的 runId。
 */
export function analyzeLr5DayFile(rawLines: readonly string[]): Lr5DayAnalysis {
  let corruptLines = 0;
  const badStates: string[] = [];
  const openRunIds = new Set<string>();
  const overlapping = new Set<string>();
  const slotRunningIds = new Map<string, Set<string>>();
  let lastRow: { runId: string; state: string } | null = null;
  let totalRows = 0;

  for (const raw of rawLines) {
    if (raw.trim() === "") continue;
    let row: unknown;
    try {
      row = JSON.parse(raw);
    } catch {
      corruptLines += 1;
      continue;
    }
    if (!row || typeof row !== "object" || !("runId" in row) || typeof row.runId !== "string" || !("state" in row) || typeof row.state !== "string") {
      corruptLines += 1;
      continue;
    }
    const { runId, state } = row;
    totalRows += 1;
    lastRow = { runId, state };
    if (!KNOWN_STATES.has(state)) badStates.push(`${runId}:${state}`);

    const slotKey = "slotKey" in row && typeof row.slotKey === "string" ? row.slotKey : null;
    if (slotKey && !/^(?:manual|retry):/.test(slotKey) && state === "running") {
      let ids = slotRunningIds.get(slotKey);
      if (!ids) slotRunningIds.set(slotKey, (ids = new Set()));
      ids.add(runId);
      if (ids.size > 1) for (const id of ids) overlapping.add(id);
    }

    if (state === "queued" || state === "running") {
      if (openRunIds.size > 0 && !(openRunIds.size === 1 && openRunIds.has(runId))) {
        for (const id of openRunIds) overlapping.add(id);
        overlapping.add(runId);
      }
      openRunIds.add(runId);
    } else if (TERMINAL_STATES.has(state)) {
      openRunIds.delete(runId);
    }
  }

  const slotOverlaps = [...slotRunningIds.values()].some((ids) => ids.size > 1);
  return {
    totalRows,
    corruptLines,
    badStates,
    doubleFire: overlapping.size > 0 || slotOverlaps,
    overlappingRunIds: [...overlapping],
    lastRow,
  };
}

/** state.json 终态快照与当日尾行一致性（runId 相同且非 queued 状态却不同 → 不一致；跨日不同 runId 合法）。 */
export function isLr5TailMismatch(stateJson: unknown, lastRow: { runId: string; state: string } | null): boolean {
  if (!stateJson || typeof stateJson !== "object" || !lastRow) return false;
  const runId = "runId" in stateJson && typeof stateJson.runId === "string" ? stateJson.runId : null;
  const state = "state" in stateJson && typeof stateJson.state === "string" ? stateJson.state : null;
  return runId !== null && runId === lastRow.runId && state !== lastRow.state && lastRow.state !== "queued";
}

export async function runSelfCheck(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const date = argv.includes("--date") ? argv[argv.indexOf("--date") + 1]! : new Date().toISOString().slice(0, 10);
  let fatal = false;
  const lines: string[] = [];
  function report(id: string, ok: boolean, detail: string, fatalCase = true) {
    lines.push(`${id}|${ok ? "PASS" : "FAIL"}|${detail}`);
    if (!ok && fatalCase) fatal = true;
  }

  // ── LR-2 审计链回放（null=完好；数字=首条破坏行号；抛错同判失败 → FATAL）──
  try {
    const broken = await verifyChain(auditDir);
    report("LR-2", broken === null, broken === null ? "chain intact" : `broken at line ${broken}`, true);
  } catch (e) {
    report("LR-2", false, `verifyChain 抛错: ${(e as Error).message.slice(0, 80)}`, true);
  }

  // ── LR-3 registry 不变量（FATAL）──
  const botIds: string[] = [];
  let parseFail = 0;
  for (const f of existsSync(registryDir) ? readdirSync(registryDir) : []) {
    if (!f.endsWith(".json")) continue;
    try {
      const parsed = botSchema.safeParse(JSON.parse(readFileSync(path.join(registryDir, f), "utf8")));
      if (!parsed.success) {
        parseFail += 1;
        lines.push(`LR-3|FAIL|registry ${f} schema 解析失败`);
        fatal = true;
        continue;
      }
      botIds.push(parsed.data.id);
    } catch (e) {
      parseFail += 1;
      lines.push(`LR-3|FAIL|registry ${f} 不可读: ${(e as Error).message.slice(0, 60)}`);
      fatal = true;
    }
  }
  let orphanStates = 0;
  let stateCount = 0;
  if (existsSync(runsDir)) {
    for (const bot of readdirSync(runsDir)) {
      const botDir = path.join(runsDir, bot);
      for (const routine of readdirSync(botDir)) {
        const stateFile = path.join(botDir, routine, "state.json");
        if (!existsSync(stateFile)) continue;
        stateCount += 1;
        try {
          const st: unknown = JSON.parse(readFileSync(stateFile, "utf8"));
          const stBotId = st && typeof st === "object" && "botId" in st && typeof st.botId === "string" ? st.botId : null;
          if (!stBotId || !botIds.includes(stBotId)) {
            orphanStates += 1;
            lines.push(`LR-3|FAIL|孤儿 state: ${bot}/${routine} (botId=${stBotId ?? "null"})`);
            fatal = true;
          }
        } catch {
          orphanStates += 1;
          lines.push(`LR-3|FAIL|state 不可读: ${bot}/${routine}`);
          fatal = true;
        }
      }
    }
  }
  if (parseFail === 0 && orphanStates === 0) report("LR-3", true, `bots=${botIds.length} states=${stateCount} orphans=0`, true);

  // ── LR-5 窗口场景断言（尾行不一致/双发/坏行=FAIL 且 exit 1；缺当日 run 文件=WARN 不 fail）──
  let todayRuns = 0;
  let doubleFire = 0;
  let tailMismatch = 0;
  let badStates = 0;
  let corruptLines = 0;
  if (existsSync(runsDir)) {
    for (const bot of readdirSync(runsDir)) {
      for (const routine of readdirSync(path.join(runsDir, bot))) {
        const dayFile = path.join(runsDir, bot, routine, `${date}.jsonl`);
        if (!existsSync(dayFile)) continue;
        todayRuns += 1;
        let rawLines: string[];
        try {
          rawLines = readFileSync(dayFile, "utf8").split("\n");
        } catch (e) {
          corruptLines += 1;
          lines.push(`LR-5|FAIL|run 文件不可读: ${bot}/${routine} ${(e as Error).message.slice(0, 40)}`);
          continue;
        }
        const analysis = analyzeLr5DayFile(rawLines);
        corruptLines += analysis.corruptLines;
        badStates += analysis.badStates.length;
        if (analysis.corruptLines > 0) {
          lines.push(`LR-5|FAIL|坏行 ${analysis.corruptLines} 行（JSON/形状不可解析）: ${bot}/${routine}`);
        }
        if (analysis.doubleFire) {
          doubleFire += 1;
          lines.push(`LR-5|FAIL|双发疑点: ${bot}/${routine} 区间重叠 runIds=[${analysis.overlappingRunIds.slice(0, 4).join(",")}]`);
        }
        for (const s of analysis.badStates) {
          lines.push(`LR-5|FAIL|未知 state "${s}": ${bot}/${routine}`);
        }
        const stateFile = path.join(runsDir, bot, routine, "state.json");
        if (existsSync(stateFile)) {
          try {
            const st: unknown = JSON.parse(readFileSync(stateFile, "utf8"));
            if (isLr5TailMismatch(st, analysis.lastRow)) {
              tailMismatch += 1;
              const stState = st && typeof st === "object" && "state" in st ? String(st.state) : "?";
              lines.push(`LR-5|FAIL|尾行不一致: ${bot}/${routine} state=${stState} jsonl=${analysis.lastRow?.state}`);
            }
          } catch {
            tailMismatch += 1;
            lines.push(`LR-5|FAIL|state.json 不可解析: ${bot}/${routine}`);
          }
        }
      }
    }
  }
  const enabledRoutines = botIds.length;
  report("LR-5", doubleFire === 0 && tailMismatch === 0 && badStates === 0 && corruptLines === 0,
    `${date} runs=${todayRuns} doubleFire=${doubleFire} tailMismatch=${tailMismatch} badStates=${badStates} corrupt=${corruptLines}${todayRuns === 0 ? ` (WARN: 无当日 run 记录——enabled=${enabledRoutines})` : ""}`,
    true);

  // ── LR-6 usage 形状 + verdict 冒烟（坏行/verdict 抛错均 FAIL 且 exit 1）──
  const week = currentWeek(new Date(`${date}T12:00:00Z`));
  const usageFile = path.join(usageDir, `${week}.jsonl`);
  let events = 0;
  let badLines = 0;
  if (existsSync(usageFile)) {
    for (const line of readFileSync(usageFile, "utf8").split("\n")) {
      if (line.trim() === "") continue;
      try {
        const e: unknown = JSON.parse(line);
        const valid = e && typeof e === "object" && "ts" in e && typeof e.ts === "string" && !Number.isNaN(Date.parse(e.ts))
          && "flag" in e && typeof e.flag === "string" && e.flag.length > 0
          && "event" in e && typeof e.event === "string" && e.event.length > 0;
        if (!valid) badLines += 1;
        else events += 1;
      } catch {
        badLines += 1;
      }
    }
  }
  let verdictOk = true;
  let verdictDetail = "no data";
  try {
    const stats = await weeklyStats(usageDir, week);
    const v = verdict(stats);
    verdictDetail = `stats=${stats.length} verdicts=${v.length}`;
  } catch (e) {
    verdictOk = false;
    verdictDetail = `verdict 抛错: ${(e as Error).message.slice(0, 60)}`;
  }
  report("LR-6", verdictOk && badLines === 0, `week=${week} events=${events} badLines=${badLines} ${verdictDetail}`, true);

  for (const l of lines) console.log(l);
  return fatal ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runSelfCheck();
}
