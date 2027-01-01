# Bots+ 全量实施规划方案评估（2026-12-30）

> **历史快照（非现行契约）**：2026-12-30 规划评估存档；现行 flag 矩阵与默认值见 `docs/flags.md`，现行路线与状态见 `docs/roadmap.md`。

> 范围：覆盖代码功能闭环、产品真实性、工程结构、开源发布卫生、官方插件市场上架、长期运行时验证六个面。
> 本文只做评估与实施路线规划，不含功能代码改动；所有批次独立走门禁、独立提交、push / 外部平台写操作逐次经用户确认。
> 规模标注只给复杂度量级（S 小步 / M 多模块 / L 跨子系统），不做耗时承诺。

---

## 0. 现状基线与已核实事实

- **代码与远端**：本地比 `origin/main` 多 1 个未推送提交（界面语言 `be577ce`），远端 `origin/main` 比 tag `v0.1.0-rc.2` 已多出 **39 个提交**，但 `package.json` 版本仍为 `0.1.0-rc.2`。
- **GitHub 平台**：远端有 tag `v0.1.0-rc.1` / `v0.1.0-rc.2`，但 **GitHub Releases 数量为 0**；仓库 `description` 为空、`repositoryTopics` 为 null、`homepageUrl` 为空。
- **门禁基线**：547 tests 全过；双 tsconfig 0 错；i18n 822 键双语对齐（`en` 值零中文）；LD-1..5 PASS（LD-4 = **46 RPC**）；脱敏 0 命中。
- **已实现能力真实度**：F01–F34 中 **28 项有运行时实现**，6 项（`F22` 晨报分诊、`F27` 主动触发器、`F28` 小模型路由、`F29` 语音配置、`F30` Composio、`F32` 跨 host 分派）为纯占位（已隔离进折叠卡，开启无运行时效果）。
- **跨平台/权限**：client tsconfig 禁 DOM lib，`client/` 无 `document`/`window`/`localStorage` 直用；全部 46 个 RPC 未声明细粒度 `permissions` → 宿主默认 **Owner-only（`daemon.manage`）**，与审批/执行型安全插件定位一致，但需在上架材料中明示。

### 0.1 本次新查实的「上架硬阻塞」与「发布卫生债」

对照官方文档 `https://paseo.sh/docs/plugins/publishing` 逐条核对：

1. **`OVERVIEW.md` 必被 validator 拒收**：
   - 官方规则：**overview 任意位置出现 `paseo plugin add`、`npm install` 或 `npm i` 一律拒绝**（包括安装示例）。
   - 当前 `OVERVIEW.md:19` 明文含 `` `paseo plugin add git:...` `` 与 `` `paseo plugin install` ``，**100% 触发拒绝**。
   - 语言文件错位：官方把 `OVERVIEW.md` 当作默认英文页、`OVERVIEW.<canonical-tag>.md`（如精确大小写的 `OVERVIEW.zh-CN.md`）当翻译；当前只有中文正文的 `OVERVIEW.md`，**没有英文 `OVERVIEW.md` 也没有 `OVERVIEW.zh-CN.md`**。
   - 文体与内容不符：官方要求平实句式的「做什么 → 怎么工作 → 环境与配置 → 能力/数据去向/权限/限制」，省略营销话术、徽章、changelog、贡献/许可说明与纯内部实现黑话；当前文首有内部块注记、正文中夹杂「铁律」类内部口径，且第 4 条限制描述的语音编辑器已不在主列表挂载。
   - `OVERVIEW.md` 中的链接与 README 命令不受 validator 限制，但正文不能出现上述三条命令字面量（可在 README 保留完整安装命令）。
2. **多余安装构建步骤**：`paseo-plugin.json` 声明 `build: [["npm", "ci", "--omit=dev", "--ignore-scripts"]]`，但 `package.json` **运行时 `dependencies` 为 undefined**（`zod`、`@getpaseo/plugin` 由宿主注入，其余全为 Node 内置模块）。官方指南明确「只用宿主库的插件不需要 preparation command」。当前配置让每个外部安装者白跑一次 `npm ci`（要求 daemon 机 PATH 有 npm、访问 registry 网络、增加失败面），CI `manifest-build` job 也只是验证这条命令本身，未验证真正无构建产物的干净编译加载。
3. **CHANGELOG 堆积失真**：`CHANGELOG.md` `[Unreleased]` 堆了数十批流水账，存在：
   - 自相矛盾（多处写「仍 45 RPC」，实际 46；先写侧栏常驻快捷行、后写收敛为单行角标；先写 17 分区折叠、后写两级设置导航）；
   - 排版残缺（如 `+ 按条目撤销...` 缺列表前缀、多条 `：` 开头丢失加粗标题）；
   - 混入内部编号 `Q38 A` 与批次代号，不能直接作为 Release Notes。
4. **上架卡片图细节**：官方要求 `media` 默认图展示当前界面（英文界面下截取、示例数据、隐藏隐私），首张图为商店缩略图。当前 `media` 前 5 张是 HTML 合成宣传卡（其中部分内嵌真实截图、部分是手绘复刻界面卡）。建议**第 1 张补一张纯真实英文工作台界面截图**（示例 bot 数据、无本机路径/真实身份信息），宣传卡保留在后面作补充。
5. **官方 Registry 分发渠道权衡**（提交入口：`paseo.sh/plugins` 的 submission 表单 → 生成 GitHub issue（带 submission label）→ 官方 bot 自动开 review PR → 审查不运行插件代码、记录精确 commit/tag/npm 版本 pin → 通过后用户用 `paseo plugin add <owner>/<slug>` 安装）：
   - **GitHub 源提交**：无需 npm 账号、外部不可逆 npm 发布；用公开 GitHub 仓库 URL + tag/commit。代价：**后续每次发新版都要手动去 registry 重新提交更新**。
   - **npm 包提交**：需要 `npm login` 并公开发布 scoped 包（如 `@clarephang/paseo-bots-plus`），`package.json` 配 `files` 白名单（`paseo-plugin.json`、入口、`client/`、`server/`、`shared/`、`assets/`、`OVERVIEW*`）；无运行时依赖所以不需要 `npm-shrinkwrap.json`；发布后在隔离 daemon 安装实测 `running`。收益：**registry 会为后续 npm 新版本自动开更新 PR**。
   - 官方要求上架材料说明数据去向（发给 agent provider 的提示词/工具结果是否离开本机）与运行时下载/子进程行为（Bots+ 默认无软件下载，MCP stdio/HTTP 由用户显式配置并手动触发探测，模型调用走宿主 provider 配额）。

---

## 1. 剩余工作分批拆解

### 批次 R0 — 发布卫生与上架契约修复（必做前置，规模 M，纯本仓）

1. **重写 `OVERVIEW.md`（英文）与新建 `OVERVIEW.zh-CN.md`**：
   - 严格按官方顺序与平实文体，覆盖：是什么、工作方式、设置与 Paseo 版本要求、能力/权限（明示全部 RPC 为 Owner-only `daemon.manage`）/数据读写与网络去向/已知限制。
   - 两文件均**零** `paseo plugin add` / `npm install` / `npm i` 字面量（安装指引只放 README 与 Release 说明）；同步修正语音编辑器过时描述。
   - 新增单测/门禁守护：两文件不含禁用命令字面量、无内部代号、互相覆盖核心限制项。
2. **重写 `CHANGELOG.md`**：清空堆叠失真流水账，按 Keep a Changelog 结构整理成自 `0.1.0-rc.2` 以来真实生效的 Added / Changed / Security / Fixed 条目（46 RPC、28 实装 + 占位如实说明、界面语言、双栏工作台、可逆归档、审批原子执行等），内部批次号/Q 号一律不进正文。
3. **移除多余 `build` 命令**：`paseo-plugin.json` 删 `build`，CI `manifest-build` job 改为「无 `node_modules` 外部安装产物下的真实 bundle 编译检查」（宿主编译器 esbuild 编译入口通过、`external` 注入集合不变），保留 `release-guard.test.ts` 与生产 daemon `plugin reload bots-plus` 实测。
4. **孤儿与陈旧注释清理**：移除未挂载的 `client/editors/voice-editor.tsx` 及 `client/editors/index.ts` 对应导出（先全仓确认无引用），清理 `avatar/voice→F29` 等过时注释；不扩大改动面。
5. **门禁与文档**：`docs/design.md` 同步，`npm run typecheck && npm test`、i18n、design-check、脱敏全绿。
   - 若用户授权推送，将 `be577ce` 与本批一起推 `origin/main` 并确认远端 CI 绿。

### 批次 D1 — 6 个占位 flag 的终极收口（产品决策，规模 S/M）

占位 flag 长期留在仓库里会持续制造「路线图当功能卖」的半成品观感。三选一：

- **D1-A 退役假开关、路线图回归文档（推荐）**：`FLAGS` 只保留 28 个实装 flag；删除 6 个占位开关 UI（「路线图预览」折叠卡整体移除）、`access-editor` 的 `apps`（F30）死字段编辑或转为纯上游导入保留只读、相关 `fieldGateNote` 分支与测试；`docs/flags.md` 矩阵同步（34→28），新增 `docs/roadmap.md` 记录未来候选方向（晨报、事件触发、模型路由、跨 host 等）作为非承诺规划；对历史 registry/flag override JSON 中残留的 6 个 key 做读取忽略兼容（不崩、不显示）。同步 LD 锚与 Doctor 汇总口径（仍不改 RPC 法数 46）。
- **D1-B 保持现状折叠预览**：零代码风险，代价是 `docs/flags.md` 与界面长期标注「6 个开启无效果的开关」。
- **D1-C 真实现其中 1–2 项（如 F22 晨报 / F27 事件触发）**：属于 L 级新子系统（触发源、防打扰节流、模型配额、新审批/通知链路与跨天实机样本），不建议塞进 0.1.0 窗口，列为 0.2.0 主题另评。

### 批次 D2 — 例行上下文隔离与投递模式（核心功能补强，规模 M）

- **问题**：当前所有例行固定发向 `routineChatId`，长期 daily/interval 共用同一聊天 → 上下文逐周累积污染、token 成本递增、不同日期任务串味（`absorb-2026-12.md` B4-2 已识别但未做）。
- **方案**：例行模型增可选 `deliveryMode: "reuse" | "fresh"`（默认 `reuse` 保现有兼容，新建例行 UI 可选「每次独立会话（推荐）」或全局默认配置）：
  - `fresh` 模式每次运行创建带 `bots-plus.bot` / routine 归属 label 的一次性会话发送 prompt；记录 `runId → agentId` 关联到运行记录与 `routines.status`，确保 `Scheduler.beforeRun` 与 turn 跟踪对齐（复用 F1 闭环关键不变量）。
  - 运行终态后按配置归档该一次性会话（`archiveAgent` 或宿主等价接口，归档不删历史），运行记录面板提供「打开本次会话」直达（不被归档挡住可读历史）。
  - 契约只改 `routines` schema 与 `runs.tail` 既有条目的可选字段，保持向后兼容；不新增 RPC（仍 46）或如需查询单独 agent 则优先复用现有字段避免动 LD-4。
  - 覆盖单测（投递目标选择、终态归档不重复、turn 跟踪 key 一致）与隔离实机验证。

### 批次 D3 — 例行成功可选主动汇报（功能补强，规模 S/M）

- **现状**：失败/熔断有 Doctor 与行角标，成功结果只在详情运行记录被动查看；F1 当时主动缓做 `notifyOnSuccess`。
- **方案**：例行级或全局级 opt-in 开关「例行成功完成时发送 Paseo 通知」（默认**关**），复用 F1 已落地的 turn 终态脱敏摘要（`foldRunSummary`）作为通知正文；与失败通知去重（同一 run 只发一类）、受 F15/通知开关约束；只在终态由服务端发起，刷新 UI 不重发。

### 批次 D4 — 小型防御与体验收口包（规模 S，打包一批）

1. **`compactSnapshot` 兼容展开**：宿主 0.23 协议 `get_providers_snapshot_response` 确有可选 `compactSnapshot` 且 `entries` 为数组（可为空）；在模型目录读取侧加纯函数「仅当 `entries` 为空且存在 `compactSnapshot` 时按上游规则展开（含 `thinkingSets` 索引）」，不全量优先 compact 以免丢字段；配纯函数单测。
2. **Doctor 非回环监听无密码告警**：读 `serverInfo`（协议字段含 `listen` 与 `passwordConfigured`），当 `listen` 为 `0.0.0.0`/非回环且 `passwordConfigured === false` 时在「需要关注」输出 warning（提示设置 `PASEO_PASSWORD`，附官方安全文档入口，不在插件内改 daemon 配置）。
3. **界面语言小尾巴（低成本部分）**：`index.client.tsx` 命令中心标题保持静态可接受；服务端正文 i18n 不强行全翻（工作量大、混入内部排障文本），只对高频直显错误做错误码→客户端 `t()` 映射（如乐观锁冲突、归档冲突两类已有固定文案）或暂列文档限制。

### 批次 R1 — 版本收口、隔离安装演练与 GitHub Release（规模 M）

1. **版本号 bump**：`package.json` + `package-lock.json` 升至 `0.1.0-rc.3`（推荐，先预发布）或直接 `0.1.0`（若 D 批已收口且愿意直接转正）；检查 `requirements.paseo >=0.23.0` 与文档一致。
2. **隔离环境全新安装演练（不碰真实配置）**：
   - 复制必要 daemon 配置到临时目录 `PASEO_HOME`（改 `daemon.listen` 为独立回环端口、关闭 relay/不必要后台监听），记录演练前后真实 `~/.paseo/config.json` 的 sha256。
   - 用 `paseo plugin add git:ClarePhang/paseo-bots-plus --ref <tag 或临时分支>`（或本地打包目录等价安装）在隔离 daemon 全新安装，核验 `running`、生产 bundle 无 `npm ci` 正常加载、核心 RPC `running`、英文/中文界面与首屏渲染；清理临时 daemon 与临时目录，核验真实 `config.json` sha256 不变。
   - 注意：Git 安装 `--ref` 需远端已存在 tag/commit，因此顺序上需先在隔离演练用临时远端分支或先推 main+tag（推送需用户授权），若远端演练发现问题立即撤 tag 重打（避免用私有占位 commit 发布正式 Release）。
3. **GitHub 仓库元数据**（外部写操作，列出具体命令经用户确认后执行）：
   - `gh repo edit ClarePhang/paseo-bots-plus --description "..." --add-topic paseo,plugin,bots,automation --homepage https://paseo.sh`（topics 与 homepage 逐项给用户看）。
4. **推送 main + 打 tag 推送 + `gh release create`**（全部需用户明确授权）：创建 GitHub 上首个正式 Release（附双语摘要、干净 Release Notes、安装命令、已知限制、`paseo plugin add` 更新说明）。
   - 若选 **`v0.1.0-rc.3`**：跑通外部安装后，隔一阶段再收口 `v0.1.0` 正式版；若选 **`v0.1.0`**：跳过 rc.3 直接正式版（但要求 D 批范围已定）。

### 批次 M1 — 官方 Registry 上架提交（外部平台操作，规模 S/M）

- 前置：R0 全完成（OVERVIEW validator 规则零违规、媒体图含真实英文截图、无多余 build 摩擦）、公开 GitHub 仓库、已推稳定 tag/release。
- **分发路径二选一（也可先 Git 上架、以后切 npm）**：
  - **Git 源上架（快、零外部包发布）**：在 `https://paseo.sh/plugins` 点提交表单（链接到官方 GitHub issue 提交），标题填 `Bots+`，Source 填 `https://github.com/ClarePhang/paseo-bots-plus` + tag，勾选 categories、在描述里附公开可访问的图片 HTTPS URL（raw.githubusercontent 固定 tag 链接）。后续盯官方 bot 开的 review PR，按 reviewer 要求回复。
  - **npm 上架（后续版本自动开更新 PR）**：先补 `package.json` `files` 与 scoped name（如 `@clarephang/paseo-bots-plus`），`npm pack --dry-run --ignore-scripts` 检查文件清单，`npm publish --access public`（需用户在本机交互登录 npm 账号，agent 不代持凭证），在隔离 daemon 跑 `paseo plugin install npm:<pkg>@<ver>` 验证 `running`，再走上架表单。
- **边界**：提交 issue/PR 与后续回复属于对外公开写操作，agent 必须先把正文草稿给用户审，得到确认后才用 `gh` 提交；官方审核结果与周期由对方决定，不承诺必过或时长。

### 批次 A1 — `index.server.ts` 领域拆分（纯内部重构，规模 M）

- **现状**：`index.server.ts` **1520 行**，承载启动装配、hooks、scheduler、模型桥接与 **46 个 `server.handle`**（bot、team、routine、flags、library、memory、doctor、compat、audit/usage、dream/approvals 等）。
- **方案**：把 RPC handler 按域迁到 `server/rpc/` 下的独立注册模块（如 `bots-rpc.ts`、`teams-rpc.ts`、`library-rpc.ts`、`memory-rpc.ts`、`approvals-rpc.ts`、`doctor-flags-rpc.ts` 等），共享上下文抽 `RpcContext`（仅传实际用到的 deps，禁止随手引入循环依赖）；严格保持：
  - RPC 名称/输入输出契约与 LD-4 **46** 不变；
  - 「先审计后执行」、`auditMutation` 顺序与 `context.paseo` 调用者权限语义不变；
  - provision 串行链、scheduler `beforeRun` 与 turn 跟踪不变量不变。
- **排期建议**：放在功能批次（D 批）全部落地并发版之后做，避免 1500 行文件移动与功能修改交织产生冲突；用纯 diff（移动块零逻辑改动）+ 全量测试 + 实机 reload 验证。

### 批次 A2 — 可重复的隔离环境 E2E 回归集（工程基建，规模 M）

- **现状**：目前实机验收靠每次临时写 `/tmp` 无头脚本，用完即删，且反复踩「弹窗文案本地化」「第三方插件延迟弹窗遮挡」坑（本轮已记入 `p0-log.md`）。
- **方案**：在 `scripts/e2e/` 沉淀仓库内可维护、可选跑的隔离 E2E：
  - 强制独立临时 `PASEO_HOME` + 独立回环端口 daemon（或复用测试 fixture），跑前快照真实 `config.json` sha256、跑后 finally 断言未变；临时卡/bot/例行自动清理并断言无残留。
  - 内置无头工具库：本地化权限弹窗精确点 `允许`/`Allow`（排除 `不允许`）、自动关闭非目标插件 `What's new` 弹窗、`SettingsSelect` 点值按钮、纯单次 `page.evaluate` 同步定位（禁 XPath `ancestor::*` 与 `pkill -f`）。
  - 首批覆盖 3 条只读/最小副作用链路：①界面语言三态切换；②建临时 bot→纯初始化→归档清理（不触发模型调用）；③常规/Flags/审批/Doctor 页英文渲染冒烟。
  - 不放进默认 `npm test`（避免拖慢与要求浏览器环境），加独立 `npm run test:e2e:smoke` 脚本与 README/CONTRIBUTING 说明。

### 批次 V1 / V2 — 运行时真实样本与特殊环境验证（长期并行，需单独授权）

- **V1. F26 dream 样本累积（3/8 → 8/8）**：需在 `bot_test_1` 跨天执行真实模型 dream 并审批写回，**每次涉及真实模型配额调用，执行前单独确认**；样本满 8 且跨场景稳定后再评估是否调整默认开关。`F34` 维持默认关，`F24` 团队维持默认关——不阻塞 0.1.0。
- **V2. 特殊环境实测**：
  - **密码保护 daemon**：在隔离临时 `PASEO_HOME` 给 daemon 配密码，验证 `PASEO_PASSWORD` 连接、4401 关闭码处理与重连（不碰真实 daemon 密码）。
  - **移动端/真机紧凑布局**：目前窄屏只在桌面窄视口验过，需在 Paseo 移动端（或模拟 compact 平台标记）走查双栏回退单栏、Modal 与 `SettingsSelect` 交互。
  - **非 Owner 协作者账号提示**（低优先）：Bots+ 46 RPC 全 Owner-only，非 Owner 打开侧栏目前会因权限拒绝报错；可选做 `daemon.manage` 权限预检后显示「本插件需 Owner 账号操作」友好空态（规模 S）。

---

## 2. 依赖关系与推荐执行顺序

```
be577ce 本地提交（待推送授权）
   │
   ▼
R0 发布卫生（OVERVIEW 合规中英双文件 + CHANGELOG 重写 + 去多余 build + 死代码）
   │
   ├─► 功能收口（可选范围）：
   │      D1 6 个占位 flag 退役（推荐 D1-A）／或保留
   │      D2 fresh-per-run 例行上下文隔离
   │      D3 例行成功 opt-in 通知
   │      D4 compactSnapshot + Doctor 非回环无密码告警
   │
   ▼
R1 版本 bump（rc.3 或 0.1.0）→ 隔离 PASEO_HOME 全新安装演练 → 推 main/tag + GitHub Release + 仓库元数据
   │
   ├─► M1 官方 Registry 上架提交（Git 源先上 或 npm 源上）——外部写操作逐项审阅授权
   │
   └─► A1 index.server.ts 领域拆分（纯移动，版本稳定后做）
        A2 隔离 E2E 回归集（可与 A1 同阶段或穿插）
V1（F26 跨天模型样本）／V2（密码 daemon、移动端实测）作为长期旁路，不阻塞主线发版
```

### 为什么不把 A1 拆分放在最前面
A1 是 1500 行级纯移动重构，本身不提升用户可感知价值；若放在 D2/D3 功能改动之前，功能补丁要在新旧结构间来回映射，审阅与回滚成本反而更高。先收敛功能与门面，再在安静基线上做纯移动最稳。

### 为什么 F26 / 新 flag（D1-C）不进 0.1.0 阻塞线
两者都需要真实模型配额和跨天运行样本才能给出可信默认值结论；把它们塞进首次公开发版窗口，会把可即时交付的确定性改进拖入不确定周期。默认关 + 文档如实写试点状态，对开源用户更诚实。

---

## 3. 可拍板的整体执行档位

- **档位 P · 极速发版上架（最小必做集）**：
  R0（发布卫生）→ 推送 `be577ce` + R0 → R1（版本 bump + 隔离安装演练 + GitHub 元数据/Release）→ M1 上架材料准备与提交（外部操作单独确认）。不做 D 批新功能；占位 flag 走 D1-B 维持现状。适合尽快让外部用户用上新版本并拿 registry 评审反馈。
- **档位 Q · 全量功能与上架收口（推荐）**：
  第一阶段 R0 → 推送；第二阶段 **D1-A（退役 6 假开关）+ D4（小防御）+ D3（成功 opt-in 通知）+ D2（fresh-per-run）**；第三阶段 R1 隔离演练后发 `v0.1.0-rc.3`（或按意愿直接 `0.1.0`）→ M1 上架；第四阶段 A1 拆分 + A2 E2E。V1/V2 按授权穿插旁路。
  适合一次性消掉「半成品感」的主要来源，再公开上架亮相。
- **档位 R · 精简上架款（不拆结构、少加功能，但先收占位开关）**：
  R0 + D1-A + D4 → 推送 → R1 发 `0.1.0-rc.3` 并上架 → D2/D3/A1/A2 留作 0.2.0  backlog。介于 P 与 Q 之间，把最容易引起「demo 感」质疑的 6 个假开关先拿掉，不碰调度核心模型。
