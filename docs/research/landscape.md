# 01 · 调研全景（landscape）

> **时效边界**：本文冻结于 2026-11-10；2026-12 增量（技能标准化/持久执行/A2A/MCP 安全/宿主 0.20 技能）见 [`landscape-2026-12.md`](landscape-2026-12.md)，冲突处以补章为准。
>
> 引用约定：本文中 §N 指 design 对应节；机制来源的证据全文在 `sources/`（scout-1~4、paseo-plugin-bots-page、local-baseline）。采集日期 2026-11-10。

## 1. 背景与目标

以 `oliexe/paseo-bots`（Paseo 官方作者的 bot 框架插件，MIT，v0.2.0，21 个测试文件）为机制基座，吸收 12 个参考项目之长，构建运行在 Paseo 平台上的改进版 bot 框架 **paseo bots+**：

1. **原型阶段支持尽可能多特性**——34 项特性全部实现，用特性开关控制启停；
2. **数据驱动固化（v1.3 口径）**——每项特性本地用量事件（enabled/triggered/metric）+ 30/60 天复盘 + 四档判定；低频高价值项用任务型 eval，不以启用率作统计检验；
3. **默认开/默认关**——四环分级（核心环/守护环默认开，渠道环/智能环默认关），用户可按 bot 覆盖任意开关。

## 2. 存在性核验与证据摘要（12/12 实存，1 个中途删库）

| # | 仓库 | 状态 | ★ | 许可 | 形态 | 一句话 |
|---|---|---|---|---|---|---|
| 1 | oliexe/paseo-bots | ✅ | 61 | MIT | Paseo 插件 (TS) | **基座同构物**：Paseo 官方作者的 bot 框架，0.2.0，718 安装 |
| 2 | milind-soni/OpenMausBot | ✅ | 19.9k | Apache-2.0 | 桌面聊天壳+harness server | 开源 Grok Bot：双进程、driver SPI、Markdown+YAML 团队包 |
| 3 | CopilotKit/OpenBot | ✅ | 11k | MIT 模板 + Intelligence 闭核 | 企业平台底座 | 治理最重：动作网关 resolve→CEL policy→audit→act，fail-closed |
| 4 | CopilotKit/OpenDots | ✅ | 6.5k | MIT | 常驻 coworker 模板 | 多角色 Dot+Spaces 文档+语音通话；读写二分审批、Interrupted 语义 |
| 5 | CopilotKit/openmuse | ✅ | 6.4k | MIT | 移动优先个人 agent | **任务引擎最严谨**：SQL 租约、无隐式重试、边车可整体摘除 |
| 6 | CopilotKit/OpenDuet | ✅ | 2k | MIT | proactive 模板 | triage→晨报→任务卡三件套；tenant 包=改产品只拷一个目录 |
| 7 | CopilotKit/OpenTag | ✅ | 1.3k | MIT | 渠道 starter (Py+TS) | 渠道运维经验最浓：写拦截器、claim 投递、互斥拒启 |
| 8 | nano-muse/nanoMuse | ✅ | 3.4k | **GPL-3.0+** | 多端个人 agent | 跨设备 Hub 协议；记忆=可编辑 Markdown；工程纪律标杆 |
| 9 | deepseek-ai/dsh-superagent-prototype | ✅ | 21.8k | MIT | DSH 绑定 orchestrator | 单 commit 推送；单写者 Engine+事务内副作用队列+Mandate 授权边界 |
| 10 | grandamenium/dream-skill | ✅ | 163 | MIT | Claude Code 技能 | 记忆固化 4 阶段；ONBOARDING 自删除巧思 |
| 11 | vincx2000/opendreams | ✅ | 8 | MIT | 跨框架记忆管线 | 有 eval 文化；**跨项目记忆污染实测 −20pp → 记忆必须域隔离** |
| 12 | linmh8/agent-lobby | ⚠️ 上游已删（调研期间账号消失） | 曾 5 | MIT | Paseo 可视化插件 | 像素办公室观察面；**本地完整源码在盘且仍在运行** |

证据全文：scout-1（基座深挖+fork 裁决）、scout-2（CopilotKit 五仓+106 仓枚举）、scout-3、scout-4、paseo-plugin-bots-page（官方插件页）、local-baseline（本机实测）。

### 2.1 证据摘要 → 本方案用法映射

| 来源 | 关键事实（2026-11-10 实测） | 本方案的用法 |
|---|---|---|
| oliexe/paseo-bots | 61★/MIT/TS；bot=配置记录，chat=带 label 的 agent；zod BotSchema（725 行）；defineSettings(scope:host,version:3)；约 30 RPC；三事件钩子；21 测试文件；**无 CI/无 Releases；SDK 钉死 0.9.2（本机 daemon 0.15.3）；issue #7 显示 0.13+ 适配破损未修** | 机制移植来源 + 兼容目标（冻结 0.2.0 快照） |
| OpenMausBot | 19.9k★；driver SPI；secrets write-only；团队包导入默认全关+剥密钥 | 团队包格式（F31）、secret 规范 |
| OpenBot | 11k★；动作网关 fail-closed；routines 三参数（15min 下限/20 个上限/连败 10 次熔断） | 治理序（§3.4）、熔断参数（F07） |
| openmuse | 6.4k★；SQL 租约；**不确定的外部写入后无隐式重试** | 崩溃语义（F19） |
| OpenDots | 6.5k★；读写二分审批；worker 崩溃→Interrupted 等人工 Retry | 审批模型（F10） |
| OpenDuet | 2k★；triage→晨报→任务卡；分诊带标注评测集 | proactive 三件套（F22） |
| OpenTag | 1.3k★；写拦截器；同名 Channel 静默丢消息教训→命名即所有权；互斥拒启 | 桥层运维纪律（§3.5） |
| nanoMuse | 3.4k★/**GPL-3.0+**；记忆=可编辑 Markdown；触发器四类 | 记忆文件策略（F04/F26）；**只学机制禁拷码** |
| dsh-superagent | 21.8k★；单写者 Engine+副作用队列+Outbox；Mandate | 单写者存储（D5/D8）、授权边界对象 |
| dream-skill | 163★；固化 4 阶段；索引 ≤200 行+90 天归档 | dream 固化策略（F26） |
| opendreams | 8★；**域隔离教训**；固化必须带量化对比 | 域隔离铁律（§3.4）、固化管线评测 |
| agent-lobby | 上游已删；本地 16.6k LOC；list+单订阅发现；订阅预算制 | vendor 教训（R9）；远期可视化参照 |
| paseo-im（**用户创建**，2026-11-13 B1 评估确认可按需修改） | 12 渠道（3 个实机验收）；routing/policy/queue/防重放/逐通道测试 | 渠道层复用；**新增版本化 target（B1）**（F20/F23） |
| agent-observatory（**第三方**，fork+贡献模式：上游 Zhihan JIANG，用户 Clare Phang 深度贡献；非"自有"——2026-11-13 B1 评估勘误） | v2.18.x；停因分类/需要处理/就地审批/发送账本/遥测 | 守护环复用；版本化导出（B1 部分）**已兑现**（bots-contract/v1 readonly export，commit `c613d0e`，生产在写）；P2b 不再触碰本资产 |

### 2.2 上游四个 open issue 的覆盖对照

| 上游 issue | 内容 | bots+ 覆盖 |
|---|---|---|
| #3 / #4 | ask_bot：bot 间委派无完成通知 / 不能多轮续聊 | F25（多轮续聊+回执通知，P3） |
| #5 | 提案卡被批准/驳回后聊天无通知 | F08 事件化（处置写审计并回执聊天，P1） |
| #7 | Paseo 0.13+ routine 卡正文恒空（agent.turn_ended.timeline 变化） | 直接以 0.15.x SDK 起步 + 兼容测试入门禁（D9），不背 0.9.2 历史包袱 |

## 3. 分组详评（机制级，证据见 sources/）

### 3.1 基座同构物 — oliexe/paseo-bots

- 架构要点：bot = `{soul, provider/model, modeId, mcpServerIds, skillIds, apps, routines[], playbooks[]}` 投影到带 `paseo-bots.bot=<id>` label 的 Paseo agent；`defineSettings(scope:host, version:3)` 存储含版本迁移；约 30 个 RPC；`agent.turn_started / permission_requested / turn_ended` 三钩子挂调度/记忆/自动审批（0.9.2 旧名；现行名勘误见 design §3.4）。
- 优点：作者=Paseo 平台作者（SDK 用法即官方正解）；zod schema 成熟（routines discriminated union、`appRules` 工具粒度限权、`alwaysAllow` 精确到 tool）；21 测试文件；安全细节好（skill SHA-256 评审门、Composio relay 白名单、key 不进 agent）。
- 缺点：SDK/requirements 钉死 0.9.2（本机 0.15.3）；无 CI、无 Releases、无开发文档；bot 状态存 host 设置**单文档数组**（settings history 每 bot 20 份快照——**注：这是上游 settings 历史，非 undo journal**；bots+ 的 undo journal 为 KEEP=200 的控制面 `journal/<botId>.ndjson`（v1.4 起在控制面、不在 bot cwd；见 design §3.1））；无特性开关体系；bus factor=1。
- 可移植清单：BotSchema 全文、label 映射、设置版本迁移、事件钩子模式、Library+评审门、`/learn` 闭环、relay 白名单。

### 3.2 产品形态竞品

- **OpenMausBot**：driver SPI（`contracts.ts` 极小接口+一文件一 provider+一行注册）；UI 零 transport（typed HTTP+单 SSE）；secrets write-only；聊天一句话建 trigger+live 卡片（Edit/Pause/Undo）；团队包 Markdown+YAML 导入默认全关+自动剥离 secret。深度绑定 Boat/Composio 两个 SaaS。
- **nanoMuse**：Hub frames 协议（跨设备互为手脚、审批回发起设备）；四类触发器+goals+晨报；记忆四文件（SOUL/USER/MEMORY/HEARTBEAT.md）+召回+整理；Sentinel 单组件过全部动作路径+`{{vault:}}` 占位密钥。**GPL 传染——机制可学，代码禁拷。**
- **OpenBot**：网关三步序+审计先行；routines 防失控三参数；每 bot 独立 computer 容器（可选 gVisor）；缺关键 env 拒绝启动；未分类工具一律按 write。Intelligence 闭核（生产需 license）。
- **openmuse**：任务引擎（SQL 租约恢复中断、不确定的外部写入后无隐式重试）；浏览器 worker 独立进程+token+可整体摘除；computer 容器底线（非 root/无宿主挂载/30s 命令上限/终端断网）。
- **OpenDuet**：proactive 三件套（分诊 needs-you vs can-wait 带一行理由+标注评测集、跨设备去重晨报、任务状态机）；tenant 包；fake-google 零凭据测试替身。
- **OpenDots**：Dot=角色模板（name+role+工具白名单+权限集）；读写二分审批；崩溃→Interrupted 等人工 Retry；审批卡与草稿绑定幂等；"未配置即不出手"。
- **OpenTag**：写拦截器（mutation 发出前代码级拦截→confirm 卡→审批恢复）；凭据存在才注册工具源；互斥依赖显式拒启；同名 Channel 静默丢消息→**命名即所有权、冲突必须显性报错**。

### 3.3 机制宝库

- **dsh-superagent**：注意力经济学宪法（默认沉默，只在必须有人行动/结果可用时出声）；Engine 单写者+事务内入队副作用+Outbox 回执（3 次失败降级）；Mandate 授权边界对象（policy 变更精确通知受影响工单）；Eval 批处理+deadline+过期标 unavailable 防触发器风暴。绑死 DSH 私有生态，代码不可复用。
- **dream-skill**：技能最低公分母格式（frontmatter+自包含目录）；条件触发做成独立可测 shell（exit code 协议）+旗标文件；固化策略（索引≤200 行、90 天无引用归档、相对日期绝对化、矛盾带溯源）；ONBOARDING 自删除巧思。
- **opendreams**：Adapter 基类+注册表（50 行/adapter）；AGENTS.md 幂等标记段导出；两阶段模型分级；**发布固化类功能必须带量化对比**（two-pass eval）。
- **agent-lobby**（本地源码 16.6k LOC，纯客户端）：发现标准面=一次全量 list+单订阅增量+断线全量重拉+5 分钟兜底；"用户输入 ≠ bot 消息"平台不变量；启动者森林运行时推导组织结构；订阅预算制（每连接上限/共享/降级重试）；角色标签只改展示不改权限。**上游已消失——外部依赖必须本地资产化的活教训。**

### 3.4 自有资产（bots+ 的现成积木）

| 资产 | 状态 | 在 bots+ 中的角色 |
|---|---|---|
| paseo-im | running，12 渠道（Telegram/QQ/微信实机验收），路由/策略/队列/密钥库/防重放/逐通道测试 | **渠道层**，复用+版本化 target（B1）（F20/F23） |
| agent-observatory | running v2.18.x，停因分类/需要处理/就地审批/发送账本/多 harness 遥测/i18n | **看护+注意力+遥测层**，复用+版本化只读导出（文件契约 bots-contract/；B1）（F17–F19） |
| vivid-activity / paseo-prompt-kit | running | 时间线渲染/提示词管理参照 |
| paseo-plugins 单仓约定 | 成熟（顶层 tests/、en/zh-CN i18n、generated chunks、node:test） | **工程规范沿用**（D9；落独立 repo `$BOTS_PLUS_DIR`） |

## 4. 机制横向对比（维度 × 最强来源）

| 维度 | 业界最强实现 | bots+ 采纳 |
|---|---|---|
| 调度语义 | openmuse 租约 + OpenBot 三参数 + paseo-bots skip-if-running | 三者合并（design §3.3） |
| 审批治理 | OpenBot 网关序 + OpenDots 读写二分 + paseo-bots 白名单 | 简化版网关（design §3.4） |
| proactive | OpenDuet 三件套 + dsh 注意力宪法 | 默认关，采纳判据（F22） |
| 记忆 | dream-skill 策略 + opendreams 域隔离教训 + paseo-bots 撤销/评审门 | 合并（design §3.4） |
| 渠道 | **paseo-im（自有，12 渠道）** + OpenTag 运维教训 | 复用+版本化契约（B1）（design §3.5） |
| 观测 | **agent-observatory（自有）** | 桥接复用（design §3.5） |
| 多 bot 协作 | paseo-bots teams + OpenMausBot 包 + lobby 启动者森林 | 分阶段（F24/F25 默认关） |
| 可视化 | agent-lobby 模式 | 远期，不在 P0–P3 |
