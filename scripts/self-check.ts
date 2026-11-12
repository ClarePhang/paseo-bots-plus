#!/usr/bin/env node
/**
 * 05-self-test.md §3 LR 每日机器检查（T 批落地）。
 * LR-2 审计链回放 / LR-3 registry 不变量 / LR-5 窗口场景断言 / LR-6 usage 形状+verdict 冒烟。
 * 输出：CASE|PASS|detail（机器可读，巡检 v2 与复盘直接消费）；FATAL 项失败 → exit 1。
 * 用法：node --experimental-strip-types scripts/self-check.ts [--date YYYY-MM-DD]（默认 UTC 今日；
 *       runs dayPath=UTC，窗口例行 08:50 CST=00:50 UTC 落当日文件）。
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { verifyChain } from "../server/audit.ts";
import { auditDir, registryDir, runsDir, usageDir } from "../server/paths.ts";
import { botSchema } from "../shared/bot-schema.ts";
import { currentWeek, verdict, weeklyStats } from "../server/usage.ts";

const args = process.argv.slice(2);
const date = args.includes("--date") ? args[args.indexOf("--date") + 1] : new Date().toISOString().slice(0, 10);
let fatal = false;
const lines: string[] = [];
function report(id: string, ok: boolean, detail: string, fatalCase = false) {
  lines.push(`${id}|${ok ? "PASS" : "FAIL"}|${detail}`);
  if (!ok && fatalCase) fatal = true;
}

// ── LR-2 审计链回放（null=完好；数字=首条破坏行号 → FATAL）──
const broken = await verifyChain(auditDir);
report("LR-2", broken === null, broken === null ? "chain intact" : `broken at line ${broken}`, true);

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
const runsRoot = runsDir;
if (existsSync(runsRoot)) {
  for (const bot of readdirSync(runsRoot)) {
    const botDir = path.join(runsRoot, bot);
    for (const routine of readdirSync(botDir)) {
      const stateFile = path.join(botDir, routine, "state.json");
      if (!existsSync(stateFile)) continue;
      stateCount += 1;
      try {
        const st = JSON.parse(readFileSync(stateFile, "utf8")) as { botId?: string };
        if (!st.botId || !botIds.includes(st.botId)) {
          orphanStates += 1;
          lines.push(`LR-3|FAIL|孤儿 state: ${bot}/${routine} (botId=${st.botId ?? "null"})`);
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

// ── LR-5 窗口场景断言（尾行一致=FATAL；缺当日文件/双发=WARN）──
const KNOWN_STATES = new Set(["queued", "running", "done", "failed", "interrupted", "skipped", "circuit-open", "disabled"]);
let todayRuns = 0;
let doubleFire = 0;
let tailMismatch = 0;
let badStates = 0;
if (existsSync(runsRoot)) {
  for (const bot of readdirSync(runsRoot)) {
    for (const routine of readdirSync(path.join(runsRoot, bot))) {
      const dayFile = path.join(runsRoot, bot, routine, `${date}.jsonl`);
      if (!existsSync(dayFile)) continue;
      const rows = readFileSync(dayFile, "utf8").split("\n").filter((l) => l.trim() !== "").map((l) => JSON.parse(l) as { runId: string; state: string });
      todayRuns += 1;
      const runningIds = new Set(rows.filter((r) => r.state === "running").map((r) => r.runId));
      if (runningIds.size > 1) {
        doubleFire += 1;
        lines.push(`LR-5|FAIL|双发疑点: ${bot}/${routine} 同日 ${runningIds.size} 个 running runId`);
      }
      for (const r of rows) {
        if (!KNOWN_STATES.has(r.state)) {
          badStates += 1;
          lines.push(`LR-5|FAIL|未知 state "${r.state}": ${bot}/${routine}`);
        }
      }
      const stateFile = path.join(runsRoot, bot, routine, "state.json");
      if (existsSync(stateFile)) {
        const st = JSON.parse(readFileSync(stateFile, "utf8")) as { state?: string; runId?: string };
        const last = rows[rows.length - 1];
        // state.json 是终态快照（含 extras），与当日尾行不同步是合法（跨日）；只校验 runId 归属一致
        if (st.runId && last && st.runId === last.runId && st.state !== last.state && last.state !== "queued") {
          tailMismatch += 1;
          lines.push(`LR-5|FAIL|尾行不一致: ${bot}/${routine} state=${st.state} jsonl=${last.state}`);
          fatal = true;
        }
      }
    }
  }
}
const enabledRoutines = botIds.length; // 近似：存在 registry 即期望当日有 run 记录
report("LR-5", doubleFire === 0 && tailMismatch === 0 && badStates === 0,
  `${date} runs=${todayRuns} doubleFire=${doubleFire} tailMismatch=${tailMismatch} badStates=${badStates}${todayRuns === 0 ? ` (WARN: 无当日 run 记录——enabled=${enabledRoutines})` : ""}`,
  false);

// ── LR-6 usage 形状 + verdict 冒烟（坏行=WARN；verdict 抛错=FAIL）──
const week = currentWeek(new Date(`${date}T12:00:00Z`));
const usageFile = path.join(usageDir, `${week}.jsonl`);
let events = 0;
let badLines = 0;
if (existsSync(usageFile)) {
  for (const line of readFileSync(usageFile, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    try {
      const e = JSON.parse(line) as { ts?: string; flag?: string; event?: string };
      if (!e.ts || Number.isNaN(Date.parse(e.ts)) || typeof e.flag !== "string" || e.flag.length === 0 || typeof e.event !== "string" || e.event.length === 0) {
        badLines += 1;
      } else {
        events += 1;
      }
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
report("LR-6", verdictOk && badLines === 0, `week=${week} events=${events} badLines=${badLines} ${verdictDetail}`, false);

for (const l of lines) console.log(l);
process.exit(fatal ? 1 : 0);
