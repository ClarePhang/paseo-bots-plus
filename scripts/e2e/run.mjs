// scripts/e2e/run.mjs
/**
 * A2：可重复的隔离 E2E 回归集（不进默认 `npm test`；`npm run e2e` 手动跑）。
 *
 * 覆盖两层：
 * 1. **daemon 层（任何机器可跑）**：临时 PASEO_HOME + 随机空闲端口起隔离 daemon →
 *    从本仓目录 `paseo plugin add`（真实信任/安装路径）→ 重启加载 → 断言插件 running。
 * 2. **浏览器层（可选，提供环境变量才跑）**：无头 Chromium 打开隔离 daemon 的 Web UI，
 *    按 p0-log 沉淀的踩坑规则清掉本地化权限弹窗/更新日志窗，断言 Bots+ 工作台正常渲染、
 *    Owner 路径无误判权限门卡、页面零 `pageerror`。
 *
 * 环境变量（浏览器层）：
 * - `E2E_PLAYWRIGHT_CORE`：playwright-core 的 index.mjs 绝对路径（本机装在别处，仓库不依赖）。
 * - `E2E_CHROMIUM`：chrome-headless-shell 可执行文件绝对路径。
 * 两者任一缺失 → 只跑 daemon 层并提示跳过原因（退出码 0，不算失败）。
 *
 * 硬性规则（来自 docs/research/p0-log.md 多次踩坑）：
 * - 所有清理在 `finally` 内执行；禁止进程内 setTimeout 直接 process.exit（会跳过清理）。
 * - 权限弹窗按钮只在 `role=dialog` 内找精确 `允许`/`Allow`（绝不全页模糊匹配，避开「不允许」）。
 * - 第三方「What's new」更新日志窗按右上角几何特征关（宽 ≤60、x 超右缘、y 靠顶）。
 * - 点击用坐标 `page.mouse.click`（透明遮罩会让 DOM `.click()` 失效）；文本定位只取
 *   「自有文本节点」，用 `closest` 上溯可点元素，禁 XPath 后代扫描。
 * - screenMode 设置页可能吞掉侧栏首次点击 → 关键跳转带重试循环。
 * - 隔离 home 的 `config.json` 必须带 `pluginsEnabled: true`（全新 home 缺省时插件全局禁用），
 *   且新装插件需要 daemon 重启（reload 不加载）。
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const REPO = path.resolve(import.meta.dirname, "../..");
const PLUGIN_ID = "bots-plus";
const DAEMON_READY_MS = 90_000;
const PLUGIN_READY_MS = 120_000;

function log(msg) {
  console.log(`[e2e] ${msg}`);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

function paseo(args, { timeoutMs = 30_000 } = {}) {
  return execFileSync("paseo", args, { encoding: "utf8", timeout: timeoutMs });
}

async function waitDaemonReady(home, deadlineMs) {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    try {
      const out = paseo(["status", "--home", home, "--json"]);
      const j = JSON.parse(out);
      if ((j.localDaemon === "running" || j.connectedDaemon === "reachable") && j.listen) return j;
    } catch {
      /* daemon 未就绪，继续等 */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`daemon 未在 ${deadlineMs}ms 内就绪`);
}

async function waitPluginRunning(home, deadlineMs) {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    try {
      const out = paseo(["plugin", "ls", "--home", home]);
      const line = out.split("\n").find((l) => l.includes(PLUGIN_ID));
      if (line && /\brunning\b/.test(line)) return;
      if (line && /\berror\b/i.test(line)) throw new Error(`插件加载失败：${line.trim()}`);
    } catch (e) {
      if (/加载失败/.test(e.message)) throw e;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`插件未在 ${deadlineMs}ms 内进入 running`);
}

function makeHomeConfig(listen) {
  // 全新 home 最小配置：schema/version 从真实 home 投影（只取这两项，不碰任何真实数据）。
  let schema = null;
  let version = null;
  try {
    const real = JSON.parse(fs.readFileSync(path.join(os.homedir(), ".paseo", "config.json"), "utf8"));
    schema = real.$schema ?? null;
    version = real.version ?? null;
  } catch {
    /* 无真实 home 也能跑：daemon 接受最小配置 */
  }
  return {
    ...(schema ? { $schema: schema } : {}),
    ...(version ? { version } : {}),
    daemon: { listen },
    pluginsEnabled: true,
  };
}

async function daemonPhase() {
  const port = await freePort();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "paseo-e2e-"));
  fs.writeFileSync(path.join(home, "config.json"), JSON.stringify(makeHomeConfig(`127.0.0.1:${port}`), null, 2) + "\n");
  log(`隔离 home=${home} listen=127.0.0.1:${port}`);
  let child = null;
  return {
    home,
    async start() {
      // stdio 必须保留可写管道（daemon 向 stdout/stderr 写日志；全 ignore 时进程会立即退出）。
      const out = fs.openSync(path.join(home, "daemon-e2e.log"), "a");
      child = spawn("paseo", ["daemon", "run", "--home", home], { stdio: ["ignore", out, out], detached: false });
      let exitInfo = null;
      child.on("exit", (code, signal) => {
        exitInfo = `code=${code} signal=${signal}`;
        child = null;
      });
      await waitDaemonReady(home, DAEMON_READY_MS).catch((e) => {
        const tail = fs.existsSync(path.join(home, "daemon-e2e.log")) ? fs.readFileSync(path.join(home, "daemon-e2e.log"), "utf8").slice(-600) : "";
        throw new Error(`${e.message}${exitInfo ? `（daemon 提前退出 ${exitInfo}）` : ""}\n daemon 日志尾：${tail}`);
      });
      log("daemon 就绪");
    },
    async installPlugin() {
      const out = paseo(["plugin", "add", REPO, "--home", home], { timeoutMs: PLUGIN_READY_MS });
      if (!out.includes(PLUGIN_ID)) throw new Error(`plugin add 输出异常：${out.slice(0, 400)}`);
      // 目录源安装：信任+安装+加载一体完成（实测 add 后即 running；git 源在旧版宿主才需重启）。
      log("插件已安装（源=本仓目录）");
    },
    async assertRunning() {
      await waitPluginRunning(home, PLUGIN_READY_MS);
      log(`插件 ${PLUGIN_ID} running`);
    },
    url() {
      return `http://127.0.0.1:${port}/`;
    },
    async cleanup() {
      try {
        if (child) child.kill("SIGTERM");
      } catch {
        /* 忽略 */
      }
      // 子进程 kill 只杀 CLI 包装；worker 可能由 supervisor 托管，必须走 daemon stop 兜底。
      try {
        paseo(["daemon", "stop", "--home", home], { timeoutMs: 30_000 });
      } catch {
        /* 已停或从未起 */
      }
      fs.rmSync(home, { recursive: true, force: true });
      log("隔离环境已清理");
    },
  };
}

/**
 * 浏览器层目标 URL 守卫：必须显式给 E2E_DAEMON_URL / BOTS_PLUS_E2E_DAEMON_URL / E2E_BASE_URL，
 * 绝不默认回落生产 127.0.0.1:6767；端口 6767 仅在 E2E_ALLOW_PRODUCTION=YES 时放行。
 */
export function resolveE2eBrowserUrl(envObj = process.env) {
  const raw = envObj.E2E_DAEMON_URL || envObj.BOTS_PLUS_E2E_DAEMON_URL || envObj.E2E_BASE_URL;
  if (!raw) {
    throw new Error("浏览器层必须显式设置 E2E_DAEMON_URL 指向目标 daemon（拒绝默认连接生产 127.0.0.1:6767）。");
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`E2E_DAEMON_URL 不是合法 URL：${raw}`);
  }
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  if (port === "6767" && envObj.E2E_ALLOW_PRODUCTION !== "YES") {
    throw new Error("E2E_DAEMON_URL 指向生产默认端口 6767；如确需对生产做只读冒烟，请显式设置 E2E_ALLOW_PRODUCTION=YES。");
  }
  return url.href;
}

async function browserPhase() {
  const pw = process.env.E2E_PLAYWRIGHT_CORE;
  const exe = process.env.E2E_CHROMIUM;
  if (!pw || !exe) {
    log("跳过浏览器层：未设置 E2E_PLAYWRIGHT_CORE / E2E_CHROMIUM（daemon 层已通过）");
    return;
  }
  // 浏览器层显式目标 daemon 做只读冒烟（全新浏览器 profile + 零改动断言），未设地址即 fail fast。
  const baseUrl = resolveE2eBrowserUrl();
  const { chromium } = await import(pw);
  const browser = await chromium.launch({ executablePath: exe, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  try {
    const { runBrowserSmoke } = await import("./browser.mjs");
    await runBrowserSmoke({ browser, baseUrl, log });
  } finally {
    await browser.close().catch(() => {});
  }
}

async function main() {
  const env = await daemonPhase();
  try {
    await env.start();
    await env.installPlugin();
    await env.assertRunning();
    await browserPhase();
    log("E2E PASSED");
  } finally {
    await env.cleanup();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
