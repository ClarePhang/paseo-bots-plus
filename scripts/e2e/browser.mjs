// scripts/e2e/browser.mjs
/** A2 浏览器层冒烟断言（由 run.mjs 调用；踩坑规则见 run.mjs 头注）。 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 权限弹窗（role=dialog 内精确 `允许`/`Allow`）与第三方「What's new」更新窗的统一清理。 */
async function dismissModals(page) {
  return await page.evaluate(() => {
    const fire = (el) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
    const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter((d) => d.getBoundingClientRect().width > 0);
    for (const d of dialogs) {
      const allow = [...d.querySelectorAll("button,[role='button']")].find((x) => ["允许", "Allow"].includes((x.textContent || "").trim()));
      if (allow) {
        allow.click();
        return true;
      }
      if ((d.innerText || "").includes("What's new in")) {
        const r = d.getBoundingClientRect();
        const cands = [...d.querySelectorAll("button,[role='button'],svg")]
          .filter((b) => {
            const br = b.getBoundingClientRect();
            return br.width > 0 && br.width <= 60 && br.height <= 60 && br.x - r.x > r.width * 0.7 && br.y - r.y < 80;
          })
          .sort((a, b) => b.getBoundingClientRect().x - a.getBoundingClientRect().x);
        if (cands[0]) {
          fire(cands[0]);
          return true;
        }
      }
    }
    return false;
  });
}

/** 弹窗全部清静（连续 quietRounds 轮无弹窗动作）。 */
async function waitForQuiet(page, { maxRounds = 120, quietRounds = 4, gearSelector = '[aria-label="左侧栏入口设置"], [aria-label="Sidebar entry settings"]' } = {}) {
  let quiet = 0;
  for (let i = 0; i < maxRounds && quiet < quietRounds; i++) {
    if (await dismissModals(page)) {
      quiet = 0;
      await sleep(200);
      continue;
    }
    const gear = await page.evaluate((sel) => !!document.querySelector(sel), gearSelector);
    if (gear) quiet++;
    else quiet = 0;
    await sleep(500);
  }
  return await page.evaluate((sel) => !!document.querySelector(sel), gearSelector);
}

/** 找「自有文本节点」命中谓词的元素，返回其（或可点上溯元素）中心坐标；禁 XPath 后代扫描。 */
async function findLeaf(page, predSrc, label, { timeoutMs = 12000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const rect = await page.evaluate((src) => {
      const pred = new Function("text", "x", "y", `return (${src});`);
      for (const el of document.querySelectorAll("div, span")) {
        const r = el.getBoundingClientRect();
        if (r.width === 0) continue;
        const own = [...el.childNodes]
          .filter((n) => n.nodeType === 3)
          .map((n) => n.textContent)
          .join("")
          .trim();
        if (own && pred(own, r.x, r.y)) {
          const btn = el.closest("button,[role='button']");
          const t = btn && btn.getBoundingClientRect().width > 0 ? btn.getBoundingClientRect() : r;
          return { x: t.x + Math.min(t.width / 2, 80), y: t.y + t.height / 2 };
        }
      }
      return null;
    }, predSrc);
    if (rect) return rect;
    await sleep(400);
  }
  throw new Error(`leaf not found: ${label}`);
}

export async function runBrowserSmoke({ browser, baseUrl, log }) {
  const errors = [];
  const ctx = await browser.newContext({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  try {
    page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
    await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await sleep(4000);
    const gear = await waitForQuiet(page);
    if (!gear) throw new Error("侧栏齿轮未就绪（权限弹窗未清净或插件未挂载）");
    log("弹窗清静、Bots+ 侧栏入口可见");

    // Owner 路径回归：工作台正常渲染，且未误判权限门卡
    const row = await findLeaf(page, `text === "Bots+" && x < 150`, "bots-row");
    await page.mouse.click(row.x, row.y);
    let wsOk = false;
    for (let i = 0; i < 20 && !wsOk; i++) {
      await sleep(400);
      wsOk = await page.evaluate(() => document.body.innerText.includes("Bots+ 工作台") || document.body.innerText.includes("新建 bot"));
    }
    if (!wsOk) throw new Error("Bots+ 工作台未渲染");
    const noGate = await page.evaluate(() => !document.body.innerText.includes("需要 Owner 权限") && !document.body.innerText.includes("Owner permission required"));
    if (!noGate) throw new Error("Owner 路径被误判为权限门卡");
    log("工作台渲染正常、无误判权限门卡");

    if (errors.length > 0) throw new Error(`页面 JS 错误 ${errors.length} 条：${errors[0]}`);
    log("pageerror=0");
  } finally {
    await ctx.close().catch(() => {});
  }
}
