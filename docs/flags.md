# 特性覆盖清单与默认开关矩阵（flags，v1.2）

> **运行时权威**（LD-2 对照 `shared/flags.ts` FLAGS 集合）；母本=研究期 03-flags-matrix（git 历史与研究仓迁移 commit 可见），实现后行级更新（F24/F25/F33 行含落地注记）。

> **34 项特性**，四环分级：**核心环（core，16）/ 守护环（guard，3）默认开，渠道环（channel，4）/ 智能环（smart，11）默认关**；用户可按 bot 覆盖任意开关（解析序与 kill-switch 语义见 design §3.2；FlagDef zod 契约含 `metrics` 字段）。

## 环与默认值总览

| 环 | 数量 | 默认 | 特性 |
|---|---|---|---|
| core 核心环 | 16 | **ON** | F01–F16：清单/工作区/模型档位/记忆/五态 routines/跳过/熔断/提案卡/白名单/读写二分/审计/技能库/MCP 库//learn/用量遥测/doctor |
| guard 守护环 | 3 | **ON** | F17 observatory 停因桥 · F18 失败重试固化 · F19 Interrupted 显式重试 |
| channel 渠道环 | 4 | OFF | F20 IM 渠道 · F21 webhook 入站 · F22 晨报/分诊 · F23 出站敏感检查（paseo-im 承载） |
| smart 智能环 | 11 | OFF | F24 团队 · F25 ask_bot · F26 dream（P3 晋级） · F27 主动触发器 · F28 路由器 · F29 语音/头像 · F30 Composio · F31 团队包 · F32 跨 host · F33 Paseo 工具注入 · F34 Nightmare |

## 全量矩阵（34 项）

| ID | 特性 | 环 | 默认 | 理由 | 关闭后行为 | 机制来源 | requires | 30 天核心指标 |
|---|---|---|---|---|---|---|---|---|
| F01 | bot 清单/CRUD/导入导出（上游兼容） | core | **ON** | 无此不成为产品 | 插件不可用 | paseo-bots | — | bot 创建/导入次数 |
| F02 | 专属聊天工作区（label 映射） | core | **ON** | 同上 | bot 无法对话 | paseo-bots | F01 | 会话往返数 |
| F03 | per-bot 模型/档位（控制模型编辑权限） | core | **ON** | 同上 | **锁定模型编辑器**（已保存的模型配置仍按配置运行） | paseo-bots | F01 | 模型/档位调整次数 |
| F04 | 记忆+日志+撤销（MEMORY.md/topics 查看编辑+undo；聊天日志按日浏览/删除） | core | **ON** | 低风险高价值 | bot 无记忆，仅会话 | paseo-bots+opendreams | F01 | 记忆读取次数；undo 次数 |
| F05 | routines（daily/interval/once/cron；自建 tick+daemon 直连） | core | **ON** | 安全底线三参数所在 | routines 不可用 | paseo-bots | F01 | 准时触发率 |
| F06 | 上轮未完自动跳过 | core | **ON** | 防队列堆积 | 不跳过（危险，doctor 警告） | paseo-bots | F05 | skip 率（异常升高即告警） |
| F07 | 连败熔断自动停用 | core | **ON** | 防失控 | 不熔断（危险） | OpenBot | F05 | 熔断触发次数（预期≈0） |
| F08 | 提案审批（记忆写回） | core | **ON** | 信任基线 | bot 可直改配置（UI 标红） | paseo-bots | F02+F11 | 处置耗时；批准率 |
| F09 | 工具白名单 alwaysAllow | core | **ON** | 同上 | 每次都问 | paseo-bots | F10+F11 | 白名单命中率 |
| F10 | 读写二分审批（v1.1：+sensitive 三级与参数模式） | core | **ON** | 同上 | 全靠白名单，无分类 | OpenDots | — | 审批耗时；误拒率 |
| F11 | 审计日志（先于动作+哈希链） | core | **ON** | 同上 | **不允许关闭**（M2：铁律 5 审计先于动作，显式 off 被拒绝；UI 标红） | OpenBot | — | 审计查询次数 |
| F12 | 技能库+SHA 评审门 | core | **ON** | 导入默认关+评审门已内建安全 | 技能面板隐藏 | paseo-bots | F01 | 技能启用数；评审耗时 |
| F13 | MCP 库+per-bot 授权（目录+评审门+启用状态；chat 注入一期=无秘密子集） | core | **ON** | 同上 | MCP 面板隐藏 | paseo-bots | F01 | MCP 调用成功率 |
| F14 | /learn 技能沉淀 | core | **ON** | 低成本高价值，有评审门兜底 | 面板隐藏 | paseo-bots | F12 | /learn 次数→技能被启用数 |
| F15 | 本地用量遥测（JSONL） | core | **ON** | 固化管线数据来源；仅本地 | off=不写 usage JSONL（周评审无数据） | 自设计 | F01 | 计数完整率 |
| F16 | doctor 自检 | core | **ON** | 部署验收标配 | 无法自检 | OpenTag | F01 | doctor 通过率 |
| F17 | observatory 停因桥（版本化只读导出，文件契约 bots-contract/） | guard | **ON** | 只读、安全 | off=不读停因桥（停因不可见） | observatory | — | 停因归因成功率 |
| F18 | 失败重试固化（**仅副作用前自动重试**） | guard | **ON** | 同因第二次固化=工作区纪律 | 失败仅记录不自愈 | 自设计 | F05+F17 | 固化提案采纳率 |
| F19 | Interrupted 显式重试 | guard | **ON** | 崩溃安全语义 | 崩溃后按 Failed 处理（有隐式重试风险） | openmuse/OpenDots | F05 | Interrupted→重试成功率 |
| F20 | IM 渠道（paseo-im 版本化 target） | channel | OFF | 需外部凭据，暴露面大 | 渠道菜单显示"未启用" | paseo-im | F01 | IM 审批闭环耗时 |
| F21 | webhook 入站触发（含限流） | channel | OFF | 需入站端口 | 不监听端口 | OpenMausBot | F05 | webhook 触发数 |
| F22 | 晨报/proactive 分诊 | channel | OFF | 主动打扰需先验证信噪比 | 无晨报 | OpenDuet+dsh 宪法 | F05+F17 | 晨报打开率；信噪比评分 |
| F23 | 出站敏感信息检查（**paseo-im 发送侧承载**） | channel | OFF | 先观察误报率；开启 F20 时 doctor 标红建议开启 | 不做出站检查 | paseo-im（v1.2 移交） | F20 | 拦截率；误报率 |
| F24 | 团队/Chief-of-Staff | smart | OFF | 多 bot 语义复杂，后置；teams.json（logo/leadId/memberIds/instructions 沿上游 TeamFile）+`teams.*` RPC（create/list/get/update/archive，roster fail-closed：memberIds 须指向存在且未归档 bot、leadId∈memberIds，revision 乐观锁）+list_bots/bots.list 增 team 视图+office team room（有 team 的 bot 进 team 房间，无 team 现状） | 单 bot 模式 | paseo-bots | F33 | 分派任务完成率 |
| F25 | ask_bot bot 间多轮委派 | smart | OFF | 同上；上游 #3/#4 的完整解 | 不可委派 | paseo-bots issues | F33 | 委派响应率（askbot_requested/answered/timeout/perm-wait 事件，v1.6）。**变更仅对新 chat 生效（既有 chat config 已固化）** |
| F26 | dream 记忆固化（4 阶段+90 天） | smart | OFF *（D-1：P2 手动→P3 晋级 ON）* | 域内固化 +4pp 零回归（opendreams）；diff 预览+dreamModel 兜底 | 手动整理记忆 | dream-skill/opendreams | F04 | MEMORY.md 行数下降比；重复询问次数 |
| F27 | 主动触发器（变化/阈值/上线） | smart | OFF | 触发器风暴风险 | 仅定时触发 | nanoMuse | F05 | 命中率；误触发数 |
| F28 | 小模型路由器 | smart | OFF | 增加模型依赖 | 手选 bot | OpenMausBot | F01 | 路由准确率；手动重@率 |
| F29 | 语音配置（未接入运行时） | smart | OFF | 依赖外部付费凭据 | 纯文本+像素头像 | paseo-bots | —（TTS 凭据由 doctor 检查） | 语音使用时长 |
| F30 | Composio 互联应用 | smart | OFF | 外部 SaaS+relay | apps 字段忽略 | paseo-bots | —（Composio key 由 doctor 检查） | app 调用成功率 |
| F31 | 团队包单文件导入 | smart | OFF | 导入面（默认全关+剥密钥） | 不提供包导入 | OpenMausBot | F12+F24 | 包导入次数 |
| F32 | 跨 host 分派 | smart | OFF | 需多 host 注册 | 单 host | paseo-bots | —（多 host 由 doctor 检查） | 跨 host 任务成功率 |
| F33 | Paseo 工具注入（编排权；注入名 `bots-plus`） | smart | OFF | **安全敏感**：bot 获得 host 编排权 | bot 无 Paseo 工具、relay 监听端口关闭（上游默认同） | paseo-bots | — | Paseo 工具调用成功率。**注入变更对新 chat 生效（既有 chat config 已固化）** |
| F34 | Nightmare 失败复盘（手动 /nightmare） | smart | OFF | 补 /learn 只沉淀成功的缺口；手动触发避免噪音 | 不产出雷区记忆 | DeepSeek v1.1 提案（附录 B） | F04+F17 | Pitfall 被引用次数；触发频率 |

> **接线形态拍板（2026-12-09）**：F12 采用 SKILL.md（AAIF 标准）为存储格式，定位=库管理+评审门（安装/选择复用宿主，插件 SDK 暂无 skills API）；F13 按 MCP 安全清单（描述快照/变更重审/出站白名单）——详见 execution「接线批」节与 `research/landscape-2026-12.md`。
>
> **未实现标注（M3，2026-11-30 全量审查；2026-12-09 接线批更新）**：**F12/F13/F14 已接线**——`library.skills.list/add/review/enable/learn` + `library.mcp.list/add/review/enable`（双哈希评审门 + 注入扫描 + bot workspace `.claude/skills/` 注入）；**F13 chat 注入一期已接线**（按 `bot.mcpServerIds` 授权 + 评审指纹复核；限无秘密子集：stdio 无 envKeys / http 无 headers；provision 与 delegated 建 chat 时注入，存量主聊天经 `setOptions` 尝试热同步——**ACP 下运行中会话拒改 `mcpServers`，需新聊天/重开会话生效**；秘密 env/headers 已接 0600 write-only secrets store）；工具快照手动探测已落地为 `library.mcp.probe`（仅用户点击时执行，非后台自动联网；不设独立 `library.mcp.test`）；**F19 已接线**（`routines.retry`：仅 interrupted 可人工重放一次，审计 `scheduler.manual-retry`；运行明细卡重试按钮）；**F31 已接线**（`teams.import` 团队包：全量预校验后一次性创建，bot flags 全关 + channels 剥离 + 运行态清空；UI 在 Teams 区）；**F34 已接线**（`nightmare.run`：手动触发，聚合 failed/interrupted run → 模型复盘 → `memory/pitfalls/*.md`，审计 + F34 usage 事件；requires F04+F17）；F22/F27/F28/F29/F30/F32 矩阵在册但**尚无运行时实现**（其中 F29 仅头像部分已常开解耦可用，语音部分未实现）——开启不产生运行时效果（**F28 路由器本体未实现**：切模型低层 `DaemonClient` 已有 API，但运行策略与 systemPrompt 热更限制未拍板，见 execution 冻结待触发清单）；doctor（`unimplementedFlags`）与设置页标注。F29 头像已去 F29 门控常开可用（基础外观），语音分区不再在主设置挂载、F29 语音整体归入未实现预览区。

## requires 依赖边（与 execution §4.2 一致）

F21→F05；F22→F05+F17；F24→F33；F25→F33（跨 bot 委派直接依赖工具注入，不再强制开启团队面）；F26→F04；F28→F01；F31→F12+F24（团队包导入必建 team）；F34→F04+F17；**F08→F11、F09→F11（安全依赖：有审批必有审计，v1.2 补）**；**F23→F20（v1.2：拦截点在 paseo-im 发送侧，F20 未开则 F23 无处生效；开启 F20 时 doctor 标红建议开启 F23）**。F29/F30/F32 依赖外部条件（TTS 凭据/Composio key/多 host 注册），**不进 requires**（requires 仅含 flag id），由 doctor 的环境检查承担并在 UI 提示；启用带未满足依赖的 flag 不自动级联（fail-closed）。

## 固化管线（v1.2：扩展事件 schema + 复盘仪式定位，F15 驱动）

1. **事件 schema（v1.2 扩展）**：`{flag, botId, event: "enabled"|"triggered"|"disabled"|"metric", opportunityId?, outcome?, latencyMs?, value?, ts}`——指标列（审批耗时/误拒率/成功率等）由带 `event:"metric"` 的采集器写入，**不再假设可从 enabled 事件推导**；每 flag 在实现时声明其采集器（对应矩阵末列）。
2. **评估周期**：每特性启用 30 天首评，之后每 60 天复评；**定位=强制复盘仪式 + 书面决策**（单用户无 cohort，不作统计检验声称）。
3. **四档判定**（分母=启用状态记录；样本不足不下结论）：
   - **晋级默认开**：启用样本 ≥8 且 7 天持续启用率 >60%，且核心指标不劣化（**高频环适用**）；
   - **保持默认关**：启用率 20%–60%，或样本不足但指标向好；
   - **降级/标实验**：启用率 <20%，或用户频繁手动关闭，或核心指标无改善；
   - **移出主发布**：连续两个周期不达标 → 移入实验分支；
4. **低频高价值项（F24/F26/F32/F34）不适用启用率**：改用**任务型 eval**——F26 的晋级充分条件是 P3 的「固化前后 15 任务对照」（≥8 次手动样本仍为必要条件）；F24/F28 用"同一批任务双路径对比"；F34 用"pitfall 被引用 ≥1 次"。
5. 每次默认值变更写审计并出 diff 报告（承重声明同轮验证纪律）。
