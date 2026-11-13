# [source] ScoutPaseoBots — oliexe/paseo-bots 深挖

- 采集：2026-11-10，只读 scout（read URL + web_search，禁止 clone/写盘）
- 证据方式：api.github.com 两次 403（未认证限流）→ 改用 github.com 仓库页 HTML + raw.githubusercontent.com 取证

## oliexe/paseo-bots

- **存在性**: CONFIRMED；证据：github.com 仓库页 HTTP 200（标题/README/License 均渲染），raw README.md HTTP 200，npm 包 `@oliexe/paseo-bots` 独立可见。注：api.github.com 两次 HTTP 403（未认证限流），元数据改从仓库 HTML 页提取。
- **元数据**： stars 61 / forks 13 / watchers 1；created/pushed 未取到（API 限流）；语言 TypeScript；license **MIT**；default_branch main；archived 否（Public）；53 commits；作者 Ondrej Rehacek（oliexe，即 Paseo 本尊作者）；npm 版本 0.2.0；活跃度旁证：issues 页爬取于 1 周前、paseo.cafe 插件目录收录（约 1 个月前），4 open issues / 1 PR。

- **定位**： Paseo 官方作者出品的**个人 bot 插件**（对标 Grok Bot / OpenMausBot）：每 bot 有独立指令(Soul)、模型、记忆、例行任务(routines)、技能/MCP 工具库、Composio 互联应用，可组队(Chief of Staff 模式)。以 Paseo 插件（非独立产品）形态分发。

- **架构**：
  - 技术栈： TypeScript + zod 4（全部 schema 校验）+ React 19 / react-native 0.81（客户端 UI，兼容 Paseo 桌面+移动）+ `@getpaseo/plugin` / `@getpaseo/client` 0.9.2 SDK + vitest。依赖全部在 devDependencies——宿主 Paseo 提供 React/MCP 运行时。
  - 入口： `index.client.tsx`（sidebar UI surface）/ `index.server.ts`（`contribute(server: PluginServerContext)` 注册 RPC 与事件钩子）。根目录 13 个条目：5 目录（client/server/shared/tests/docs）+ 8 文件。
  - 代码规模： `server/` 19 个源文件 + `tools/` 子目录（host/chats/scheduler/memory/journal/library/composio/relay/mcp-probe/mcp-sources/proposals/prompt/commands…）；`client/` 24 个文件 + 6 子目录（chat/library/panel/settings/teams/ui）；`shared/` 31 个文件（类型与 prompt 构造）；`tests/` **21 个测试文件** + helpers。`shared/bot.ts` 实测 **725 行**；其余文件行数未取到（API 限流），按结构推断全仓约 100+ 源文件的中型插件。
  - 运行方式： `paseo plugin install npm:@oliexe/paseo-bots`（或 Settings→Plugins 粘贴源），装进 Paseo 守护进程，要求 Paseo ≥0.9.2。无独立进程——生命周期完全寄生在 Paseo host。

- **bot 定义格式**（`shared/bot.ts`，zod schema，即 bot 文件导入/导出格式）——核心结构完整摘录：
  ```ts
  BotSchema = z.object({
    id: string, name: string,
    title: string.default(""),            // 一句话职责
    description: string.default(""),      // 长简介，进 agent prompt
    avatar: { seed, palette: int|null, shape: circle|rounded|square, imageUrl: string|null },
    hostId: string|null,                  // 多 host 时 bot 跑在哪台 daemon
    provider: string, model: string|null,
    modeId: string|null,                  // Paseo 的 provider 审批档位
    thinkingOptionId: string|null,
    soul: string.default(""),             // 常驻指令，紧跟 persona
    mcpServerIds: string[],               // 从共享库授权的 MCP server
    alwaysAllow: string[],                // 精确到 "server/tool" 的免批工具
    skillIds: string[],                   // 从共享库授权的技能
    apps: string[],                       // Composio toolkit slugs
    appRules: Record<slug, {tools: "all"|"read"|string[], account: string|null}>,
    voice: {name: string|null, readReplies: bool},
    contactBots: "ask"|"allow"|"off",     // 能否求助其他 bot
    routines: [{id, name, prompt, enabled, schedule, resultsChatId}],
      // schedule = daily{time,weekdays} | interval{minutes 5-1440} | once{at}
      //           | cron{五字段} | webhook{}   （discriminated union）
    playbooks: [{id, name, triggers: string[], instructions}],  // 首条消息命中触发词时注入
    cwd: string|null, pinned: bool, archived: bool, createdAt, updatedAt
  })
  ```
  外围类型： `Library`（全局共享 skills+mcpServers，per-bot 开关；skill 带 `reviewedSha` SHA-256 评审门，文件变了要重新 Review）、`BotGroup`（team：logo/leadId/memberIds/instructions）、`TeamFile`（按 bot 序号索引的导入/导出格式，name≤60、members≤50、instructions≤20000）、`Preset`（新 bot 起点：avatar/soul/playbooks/skillIds）、`BotDefaults`（新 bot 默认 provider/model/contactBots）。设置存于 `defineSettings({id:"bots", scope:"host", version:3})`（带版本迁移）。

- **与 Paseo 平台的集成方式**（三种全用上了）：
  1. **插件 API（主通道）**： `paseo-plugin.json`（`{id, description, requirements:{paseo:">=0.9.2"}}`）+ `@getpaseo/plugin` 的 `defineSettings`（host 级设置自动持久化+版本迁移）与 `PluginServerContext`：`server.handle(rpc)` 注册约 30 个 RPC（routine status/runNow/webhookUrl、command allow/remove、export/import bot/team、upload…），`server.on("agent.turn_started"|"agent.permission_requested"|"agent.turn_ended")` 挂 agent 生命周期钩子——权限请求在插件侧按 bot 存的命令白名单自动放行（`context.paseo.agents.ref(id).respondToPermission({behavior:"allow"})`）。
  2. **MCP（bot 获得能力的通道）**： MCP server 配置 discriminated union `stdio{command,args,env} | http{url,headers} | sse{url,headers}`；`shared/paseo-tools.ts` 里 `PASEO_MCP_NAME`/`TOOLS_MCP_NAME`/`APPS_MCP_NAME` 常量表明 **Paseo 原生工具（开 agent、开 workspace、排 schedule、浏览器）是以 MCP server 形式注入 bot 的**；`mcp-probe.ts` 连接测试并列工具。README 明示"Turn on"即为全 host agent 打开 Paseo 工具。
  3. **labels 机制**： bot 的每个 chat 用 agent label `paseo-bots.bot=<botId>` 标记，`BotsHost.chatOf()` 经 `@getpaseo/client` 的 `agents.ref(id).refresh()` 按 label 反查归属（带 500 条缓存）。routine 的 webhook URL、results 线程（结果卡投递到指定 chat）也都走 Paseo 原生 chat/agent 模型。
  - 未观察到直接调 `paseo run/send` CLI——一切经 SDK 进程内 API。

- **安装/配置/更新**： 一行 `paseo plugin install npm:@oliexe/paseo-bots`；配置全在 Paseo 设置内（bot 默认值、Composio API key 留在 host 不下发给 agent）；更新即重装 npm 包。Composio 走**本地 relay**（`server/relay.ts`）白名单过滤，限权时还禁用 Composio remote workbench（防任意工具执行）——安全设计有心思。

- **开关与默认值**： 大量 zod default 即隐式 feature 默认： `contactBots` 默认 `ask`；库内 skill/MCP 默认 `enabled:true` 但 skill 需 `reviewedSha` 评审；Composio 未配 key 即整块关闭；`appRules` 缺省=全工具全账号（限制是 opt-in）；Paseo 工具 per-bot 默认关。无显式 feature flag 体系。

- **优点**： ① 与 Paseo 插件 SDK 的集成是**第一手范本**（作者即平台作者，SDK 用法即官方正解）；② schema 驱动 + host 级设置版本迁移 + bot/team 文件导入导出，数据模型成熟可复用；③ 21 个 vitest 测试文件 + `tsc --noEmit`，工程纪律好；④ 安全细节（skill SHA 评审门、命令白名单自动审批、relay 白名单、key 不进 agent）超过同类个人项目水准。
- **缺点/风险**： ① 无 CI（根目录无 `.github/`，`ci.yml` raw 404 [推断]），测试只在本地跑；② 无 Releases/tags，npm 0.2.0 早期版本，SDK 版本钉死 0.9.2——Paseo 平台升级时插件需跟着改（fork 者承担适配成本）；③ bot 状态存 host 设置单文档（bots 数组），多 bot 高频写可能膨胀；④ 单人维护，bus factor=1。
- **文档完整度**： 单 README 极详尽（每个功能带操作步骤+6 张截图），无 docs/ 目录文档、无 CHANGELOG；docs/ 只放图片。

- **对 paseo bots+ 可借鉴**（具体机制）：
  1. **bot=带 label 的 Paseo agent** 这一定位：不造 agent 运行时，bot 只是 `{soul, provider/model, mcpServerIds, skillIds, routines}` 的配置投影到 Paseo agent 上，用 `labels["paseo-bots.bot"]` 做归属路由——bots+ 若做基座 fork，可原样保留此映射。
  2. zod `BotSchema` 全文可作 bots+ 的数据模型起点（routines discriminated union、`appRules` 工具粒度限权、`alwaysAllow` 精确到 tool 的免批表）。
  3. `defineSettings({scope:"host", version:N})` 的设置版本迁移模式，以及 bot/team 文件（TeamFile 按序号索引）导入导出 = 免费得到用户配置迁移/分享能力。
  4. 事件钩子模式： `agent.permission_requested` + per-bot 命令白名单自动放行、`agent.turn_started/ended` 挂记忆/journal/scheduler——bots+ 的"bot 自治"层可直接挂同一组钩子。
  5. 共享 Library（skills/MCP 全局一份、per-bot 开关、SHA-256 评审门）+ `/learn` 把任务写成 skill 的闭环。
  6. relay 白名单 + API key 不进 agent 的 Composio 集成模式（若 bots+ 要接 SaaS 应用）。

## 结论：作为基座 fork 改进的可行性

**支持证据**：
1. **MIT 许可证**，package.json 与仓库页双重确认——fork、修改、商用、闭包衍生均无法律障碍。
2. **它就是"Paseo 平台上的 bot 框架"完整实现**：bot 定义/记忆/routine/团队/技能库/工具授权/安全限权八件事全部有可运行代码，且带 21 个测试文件护航，fork 后改造有回归网。
3. **作者=Paseo 平台作者**，对 `@getpaseo/plugin` SDK（defineSettings、PluginServerContext、agent 事件、labels）的用法即官方最佳实践，fork 者不用逆向插件协议。
4. 体量适中（约百级源文件、单文件最大实测 725 行、无重型框架），schema 集中在 `shared/`，改造点清晰。
5. 已被 Paseo 官方插件目录收录、有真实用户（4 issues/1 PR/13 forks），说明集成方式经过线上验证。

**反对证据**：
1. **无 CI**（无 `.github/workflows`，`ci.yml` 404 [推断]）：fork 后需自建 CI 才能守住 21 个测试的价值。
2. **强耦合 Paseo SDK 且版本钉死**（`@getpaseo/*` 0.9.2、`requirements.paseo >=0.9.2`）：Paseo 协议一变，fork 要追平台升级；bots+ 若想脱离 Paseo 独立运行，此基座不适配（寄生式架构，无独立进程入口）。
3. **早期版本+单人维护**（v0.2.0、53 commits、无 Releases、bus factor=1）：上游可能大改甚至弃更，fork 即实质接盘。
4. bot 状态存 host 设置单文档（数组+history 每 bot 20 份快照），规模上去后需要 fork 者自己换存储。
5. 文档只有一份面向使用者的 README，无开发者文档/CONTRIBUTING/CHANGELOG，二次开发要读代码。

**裁决**： 作为 **"跑在 Paseo 上的 bots+"** 的 fork 基座——**可行且是当前最优候选**（同构目标、许可干净、SDK 用法权威、有测试）；若 bots+ 目标是脱离 Paseo 的独立 bot 框架，则此基座仅适合**摘取数据模型（BotSchema/Library/RoutineSchedule）与安全设计（评审门/relay 白名单/命令白名单）**，架构本身不可直接承载。

> 方案 v1.0 采纳了裁决的前半句场景（跑在 Paseo 上），但最终路线取 **C 移植式重建**而非直接 fork——理由见主文档 README §路线决策（flags-first/分文件存储/自有资产桥接三项架构诉求 + 无 CI/SDK 钉死/单人维护三项维护风险）。
