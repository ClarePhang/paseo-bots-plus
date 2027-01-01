# Changelog

格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)；版本遵循语义化版本（预发布阶段）。

## [Unreleased]

### Added

- 新增 `webhook.rotate-secret` RPC 与 bot 详情例行区「轮换 webhook secret」入口（现行 RPC 全集由 48 增至 **49**，LD-4 与契约全集锚已同步）；新 secret 仅一次性返回给已认证客户端，不落 `.display` 文件、不进审计。
- 新增 `policy.json`（`$PASEO_HOME/plugin-data/bots-plus/policy.json`）运行时策略加载：`paramPattern` 匹配序列化工具参数，支持显式 `ask` 与 `deny-annotate` / `autoDenySensitive` 自动拒绝（损坏时 fail-closed 禁自动放行）。

### Fixed

- **`bots.update` 窄 patch 清配置（Critical）**：剥离 `botPatchInput` 字段默认值并 `.strict()`，`registry.updateBot` 仅合并显式非 `undefined` 键；宽 `expectedRevision` 乐观锁在 per-file 锁内校验，杜绝窄更新清空 `model/routines/flags/channels`。
- **F10 clamp 绕过**：Codex `never`、`granular` 纳入 `LOOSE_MODES`（服务端与客户端共享表同步）。
- **F31 团队包默认关**：导入 bot 的非锁定 flag 显式写 `false`（F11 审计锁保持默认开启），导入 routines 强制 `enabled:false`。
- **上游兼容导入**：兼容上游 ≥0.11/0.15.x 导出中的 `bot.options`（映射 `providerOptions`）、`sameChat`（映射 `deliveryMode`）、`archiveRunChat` 与日程 `timeZone` 字段，导出形状可往返。
- **安全边界**：MCP HTTP 探测禁跟随重定向、拒 URL userinfo、校验非空 `egress` 白名单（注入与探测双侧）；技能物化写盘拒跟随/覆写外部符号链接；team `leadId/memberIds` 在 schema 与存储层双重 `SAFE_ID` 校验。
- **调度与审批**：统一 manual/webhook/retry/tick 同例行互斥单飞；`steer` 回合归属、fresh `prepareError` 重复计败与 `runNow` 终态回报修正；审批 `memory-write` 失败与崩溃缺口可幂等重放，IM 回执按真实写回结果回报，`applyDream` 部分失败可续跑 `pruneArchive`；F06/F07 开关接入调度器。
- **并发与存储**：registry/flags/library-mcp 读改写全部纳入 `withFileLock` 并配 UUID 临时文件名；记忆 `undoLast` 同步快照并校验白名单文件名；MCP 配置变更不再向 `setOptions({mcpServers})` 虚报热同步成功（如实返回需新会话）；daemon 重启后直连凭据与共享连接可自动重连。
- **审计与性能**：外部 mutation RPC 统一 `auditMutation` 意图/结果双行且子审计先于父 `ok:true`；`auditMutation` 结果审计 I/O 失败不再误报业务 `ok:false`；审计读取错误（EACCES 等）不再误报健康；`tailLines` 反向限量读、Doctor 校验限近 7 天且让出事件循环；`Relay.close()` 增加宽限超时不再永久挂起。
- **Web 与详情展示**：默认关闭 flag 的 `requiresUnmet` 不再误报（Doctor 默认 `hasIssues` 不再误报）；详情熔断键与审计 JSON `botId` 精确过滤；办公室 feed 订阅受 F24 门控、办公室搜索与重试终态轮询修复；私有 `decisions-notified.json` 归位 `dataRoot`、桥共享文件统一走 `contractDir`、权限通知 ref 超 64 字符改确定性短 ref 并原子去重。
- **工具链守卫**：重写影子同步脚本（staging 先 patch 验证后切换、参数传路径不依赖 `~` 展开）；`self-check` LR-5 按 run 生命周期重叠判双发且失败非零退出；冒烟/验收脚本连接与错误断言修正、加生产安全闸；`check-redaction` 修复 `-z` 路径、正则 `lastIndex` 与 `_` 元数据键跳过并在本地规则仅通用组时显式告警；LD-4/LD-5/i18n 静态检查收紧。

### Documentation

- 归档全量审查报告至 `docs/research/sources/audit-report-main-2027-01-02.md`；同步 `design.md`、`flags.md`、`self-test.md`、`AGENTS.md`、`OVERVIEW*`、`README*` 中 RPC 数、权限自动应答边界、铁律 1 单飞、存储布局、flag off 行为、策略文件格式与 LR 判据；历史评估稿加「历史快照」横幅。

## [0.1.0-rc.5] - 2027-01-01

> 预发布版本（pre-release）：面向早期试用与反馈，API 与配置格式在 0.1.0 正式版前仍可能调整。

### Added

- **官方上架英文默认截图**：新增 `assets/workspace-en.png`（1600×900、Paseo Language=English、隔离 daemon 纯示例数据实拍工作台）置于默认 `media` 首位；默认 `media` 收敛为纯英文界面图（实拍 + 内嵌英文界面的 02/03 宣传卡），内嵌中文界面的 01/04/05 宣传卡不再混入英文默认列表，`zh-CN.media` 保持 5 张中文宣传图。

### Fixed

- **技能 URL 导入体验与审计闭环**：技能导入的 URL 白名单、frontmatter、资源超限、路径与 git 拉取报错在英文界面显示为英文；导入结果中的跳过原因（重名、重复来源项、超限、未找到等）同样随界面语言翻译；导入拉取失败时补齐 `library.skills.fetch` 失败 result 审计行（不再只留无下文的 intent）。

### Documentation

- 校正上架说明页与中文翻译中技能导入的网络/落盘披露（明确导入附属资源到待评审草稿、不执行脚本、评审启用后才写入 bot 工作区），并将 `docs/roadmap.md` 更新为当前真实剩余事项盘点。

## [0.1.0-rc.4] - 2027-01-01

> 预发布版本（pre-release）：面向早期试用与反馈，API 与配置格式在 0.1.0 正式版前仍可能调整。

### Added

- **技能来源 URL 导入**：技能库支持从 `github.com`（仓库根 / tree/blob 目录）与 `skills.sh` 链接导入 SKILL.md（新 RPC `library.skills.import`）；仅 https 白名单与加固浅克隆（隔离临时目录、禁凭据提示/钩子/ext 协议），导入即 `pending` 待评审草稿（带注入扫描结果、重复跳过），须评审并启用才生效。
- **导入技能的多文件资源与评审门**：从 GitHub/skills.sh 导入的技能连同目录内脚本/文档/资源一起入库与物化（单批限量限大小、拒符号链接与隐藏文件），任一资源文件在评审后改动都会令评审失效并拒绝注入/撤下旧副本。
- **例行「立即运行一次」手动试跑**：例行行菜单与运行历史卡新增「立即运行」入口（新 RPC `routines.trigger`，RPC 总数达 48）；走完整调度闭环且手动试跑不消费定时槽位，支持对已停用自动排程的例行单独试跑，并按 F05 停用/运行中/熔断保护原因给出本地化提示。
- **服务端精选错误与 Doctor 诊断双语化**：25 类高频业务报错（bot/团队不存在、归档拒绝、乐观锁冲突、功能开关门控、MCP 秘密配置与键白名单、记忆冲突/文件名等）在英文界面下显示为英文提示；Doctor 桥接过期/缺失与审计链损坏明细在英文界面下英文化（内部状态判定仍基于原值）。编码标记附在报错尾部、中文前缀保留，中文界面原样显示。
- **协作者友好权限空态**：宿主对插件 RPC 默认仅 Owner 可调用；协作者账号打开 Bots+ 时不再满屏拒绝红字，各主界面改为友好的「需要 Owner 权限」说明卡（含处置指引与原始错误诊断行）。
- **可重复隔离 E2E 回归集**：新增 `npm run e2e`（不进默认测试与 CI）——daemon 层在独立 home + 随机端口从本仓目录真实安装并断言插件运行，浏览器层可选地对本机 daemon 做只读冒烟（弹窗清理、工作台渲染、权限门卡无误判、页面零 JS 错误）。

### Changed

- **服务端领域拆分**：46 个 RPC handler 从单文件入口（约 1600 行）按领域迁至 `server/rpc/` 九模块（bots/teams/routines/flags/library/memory/dream/approvals/system），共享依赖显式化为 `RpcHandlerDeps` 契约；纯移动重构，契约与审计/调度不变量不变。
- **CI 运行时升级**：GitHub Actions 升级至 `actions/checkout@v7` 与 `actions/setup-node@v7`（Node 24 运行时），消除 Node 20 弃用提示。

## [0.1.0-rc.3] - 2027-01-01

> 预发布版本（pre-release）：面向早期试用与反馈，API 与配置格式在 0.1.0 正式版前仍可能调整。

### Added

- **界面语言设置**：内置简体中文与英文，默认跟随 Paseo 应用语言（未支持的宿主语言回落英文），可在 Bots+ 设置 → 常规中按设备固定语言并立即生效；订阅宿主语言变更并重挂载界面子树。
- **双栏工作台与设置中心**：宽屏左侧 300px 可折叠 bot 列表列（搜索、概览/团队切换、行内固定/预设/归档菜单、例行异常计数）+ 右栏概览/内嵌详情/团队视图，窄屏回退单栏；设置中心收敛为单入口并改为五项左竖导航（常规 / Flags / 技能与 MCP 库 / 预设 / 上游兼容导入导出），用量评审收纳为 Flags 底部默认折叠卡。
- **Bot 详情两级设置导航**：分区行卡片列表 → 二级详情页，一次只挂载当前分区内容；支持按 `params.section` 直达分区。
- **可逆归档**：bot 与 team 支持归档与恢复（归档默认隐藏、可查看，team 恢复重校成员存在性与唯一性）；不提供物理删除。
- **审批服务端原子执行与持久化重试**：`memory-write` 卡的批准与写回由服务端单一协调流程完成（审批页与 IM 代批共用），`applyState`/`applyError` 持久化到卡文件；失败卡跨刷新/重启保留且可幂等重试（`dream.apply`）。
- **建 bot 到运行结果主闭环**：新建 bot 自动/按钮初始化主聊天；例行 `beforeRun` 自动补齐初始化；`agent.turn.after` 提取并脱敏折叠最后助手回复作为运行摘要；`runs.tail` 按 `runId` 去重；bot 详情例行分区展示最近 8 次运行记录、摘要与重试入口。
- **记忆强化**：bot 直接改盘与 UI 写入统一经磁盘快照 diff 记入 journal，支持按条目 CAS 撤销与 `memory.write` 乐观锁（`expectedSha256`）。
- **MCP secrets 与工具探测**：`envKeys`/`headerKeys` 秘密值只写本地 `secrets/mcp/<id>.json`（0600，write-only），白名单注入、未配齐 fail-closed；显式 MCP 工具快照探测（完整 description 哈希、错误脱敏、SSRF 防护与进程组清理）。
- **例行权限等待超时**：非 question 型权限等待超过阈值（默认 5 分钟）自动转 `interrupted` 并释放占位。
- **例行独立会话投递模式（fresh-per-run）**：例行新增 `deliveryMode`（默认 `reuse` 兼容旧行为；`fresh` 每次运行创建带归属标签的独立例行会话，终态自动归档且失败不回落共享聊天；`runs.tail` 的聊天链接指向本次会话）。
- **例行成功可选的 Paseo 原生通知**：例行新增 `notifyOnSuccess` 开关（默认关）；开启后成功终态发送一条 Paseo 通知（标题含 bot/例行名，正文为脱敏折叠的最后回复摘要，空摘要用兜底文案，key 按 runId 去重，点击直达 bot 详情例行分区）；失败/取消不发成功通知，通知异常不影响 run 终态。
- **Provider 模型目录 compactSnapshot 兼容**：宿主仅返回紧凑形态快照时按 `thinkingSets` 展开模型目录，完整与紧凑并存时保留完整 `entries`。
- **开源门面与自动化**：GitHub Actions CI 双 job（typecheck/测试/i18n/设计门禁/脱敏 + manifest 契约）；双语宣传图接入 manifest `media`；完整中文 README 与文档导航归档。

### Changed

- **侧栏入口收敛为单行**：`Bots+` 一行带待批角标与设置齿轮，撤掉常驻快捷子行；置顶 bot 行按状态汇总优先级显示状态点，点击可配置打开详情或主聊天。
- **设置与入口收口**：新建 bot/team 与设置入口统一收口；旧 5 个设置 id 兼容为重定向壳；Flags 主列表与详情仅展示 28 个已实现 flag；开关值绑定请求态 `requested`，依赖未满足只拦开启。D1-A 将 6 个无运行时实现的占位 flag（F22/F27/F28/F29/F30/F32）退役出矩阵与 UI（34→28，历史配置残留 key 读取忽略，未来方向移至 `docs/roadmap.md`）。
- **依赖与门控语义**：F25 跨 bot 委派直接依赖 F33 工具注入，不再强制要求 F24；F29 归入未实现占位，头像编辑去除 F29 门控，语音分区移出详情主列表。
- **Bot 详情与表单体验**：未打开分区不挂载轮询与文件读取；访问控制页 `apps`/`cwd` 收进默认折叠兼容字段区；表单校验、空态与错误提示统一；`SettingsSelect` 空值占位与提示完善。
- **文档与元数据**：英文 README 重写并新增完整中文版；`OVERVIEW.md` 按官方插件上架规范提供英文默认页与中文 `OVERVIEW.zh-CN.md` 翻译；历史计划文档归档至 `docs/history/`；`.gitattributes` 标记第三方 vendor 目录与文档语言属性。
- **依赖与安装形态**：升级到 Paseo 0.23.0 SDK；移除 manifest 的安装时构建步骤（运行时无第三方依赖，`zod` 与 `@getpaseo/plugin` 由宿主编译与运行时注入）。

### Security

- **Doctor daemon 暴露告警**：daemon 在非回环地址（如 `0.0.0.0` / `[::]`）监听且未配置访问密码（`PASEO_PASSWORD` 或持久化密码）时，Doctor「需要关注」显示风险提示与处置建议；只读取监听地址与密码是否存在，不读取密码内容。
- **文件与日志**：`O_NOFOLLOW` 有界读写与 0600 权限接入日志与技能正文读取；F12 关闭时清理已注入技能副本；聊天日志先 `redactSecrets` 脱敏并按本地时区分日。
- **审批与门控**：F08 关闭时审批页提示并禁用操作；关闭被依赖 flag 时提前列出级联失效项；MCP 探测错误与 stderr 摘要替换实际秘密值后输出；`PASEO_PASSWORD` 透传与密码保护 daemon 重连。
- **命令解析**：MCP 命令行分词对齐严格转义规则，拒绝控制字符与换行，保留 Windows 路径反斜杠。
- **菜单修复**：`MenuProvider` 上移至屏幕注册外层，修复 bot 行与详情页 kebab 菜单读到默认空上下文而无法打开的问题。

### Fixed

- **交互修复**：`NewBotSheet` 异步预填种子丢失（控件在种子就绪后挂载）；`tailRuns` 同 run 重复行；`tab=usage` 深链被入口提前归一为 flags；侧栏已归档/失效置顶 id 自动清理；`KebabButton` 点击区放大至 32px。
- **轮询与状态**：`PollCoordinator` 手动刷新不丢失在途结果；Doctor 页区分生效/未开启/依赖未满足/异常并默认折叠明细；审批/Doctor 导航高亮与 bot 名称标题修复；F26 dream 触发入口。
- **办公室与审批体验**：办公室窄面板不再锁死列表并修复 F24 未开死胡同；点击角色先弹摘要卡；非记忆审批卡文案改为知悉确认并如实说明不执行动作；错误提示统一剥离传输包装。

## [0.1.0-rc.2] - 2026-12-11

基线：`v0.1.0-rc.1`（2026-12-01）。本版累计 27 个 commit、63 个文件。

### Added

- **F04 记忆面**：`memory.list/read/write/undo`——`MEMORY.md` 与 `topics/*.md` 查看/编辑，写路径 journal 先于写，undo 保留最近 200 条；bot 详情「记忆」节（保存二次确认 + 撤销）；`buildBotChatConfig` 追加恒定记忆协议段（不注入内容）。
- **F04 日志面**：`memory.logs.list/read/delete`——`logs/chats/YYYY-MM-DD.md` 按日浏览与删除（删除走审计）；写入只走调度终态 `appendLog`（done/failed/interrupted），RPC 不提供写，避免日志成为第二套记忆写路径；bot 详情「日志」节。
- **F12/F13/F14 共享库**：`library.skills.{list,add,review,enable,learn}` + `library.mcp.{list,add,review,enable}`——SKILL.md 目录/评审/启用、双哈希评审门、注入扫描、bot workspace `.claude/skills/` 注入；设置页「技能与 MCP 库」+ 新增技能表单。F13 v1 范围=目录/评审/启用状态（MCP 条目注入 chat config 留待 v2）。
- **F19 显式重试**：`routines.retry`——仅 interrupted run 可人工重放一次，审计 `scheduler.manual-retry`；运行明细卡重试按钮。
- **F31 团队包**：`teams.import`——单文件团队包全量预校验后一次性创建；bot flags 全关、channels 剥离、运行态清空；Teams 区导入卡。
- **F34 Nightmare**：`nightmare.run`——手动聚合 failed/interrupted run → 模型复盘 → `memory/pitfalls/*.md`，审计 + F34 usage 事件。
- **品牌资产**：`assets/icon.svg` 矢量母版 + `assets/icon.png`，9 个插件 UI 图标位统一应用。
- **宿主兼容**：daemon 直连改为宿主加载（`server/daemon-client.ts`），`requirements` 取下界 `>=0.18.0`，不再绑定单一宿主版本；类型全部派生自宿主注入的插件 SDK。

### Fixed

- **记忆并发**：journal/refs 写入串行化 + CAS 应用；修正 prune 语义（此前并发读改写可能互相覆盖）。
- **全量审查 19 项**：重试槽位保留、F31 授权字段剥离、F24 依赖闭包、回环地址拒绝、宿主加载加固、导入扫描放宽、PATH 锚 realpath 还原、图标黑角与合成检查。
- **web 确认框**：`confirmDialog` 在无桌面桥（app.paseo.sh）时直接返回 false，导致记忆保存、团队归档等确认动作静默失效——改为 `globalThis.confirm` 回退（桌面桥优先，行为不变）。
- **pre-push hook**：改用 `PASEO_PUSH_CONFIRM` 环境变量确认（原交互路径不可达，推送被误判拒绝）。

### Docs

- `docs/design.md` §3.6「RPC 全集」锚行 41 → 44 法（新增 `memory.logs.*`），LD-4 同源校验持续生效。
- `docs/flags.md`：F04 行去掉「日志面未接」；`docs/execution.md` 新增「冻结待触发清单」（F22/F27/F28/F30/F32 解冻条件）。
- `docs/research/p0-log.md`：F04 记忆面/日志面、app.paseo.sh 自验收、依赖面核验、隔离安装演练记录。

### 门禁

typecheck 0（双 tsconfig）· 438 tests · i18n 622 键（未翻译 0）· design-check LD-1..5 PASS · redaction 0 命中。
