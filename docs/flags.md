# 特性覆盖清单与默认开关矩阵（flags，v1.2；2026-12-30 D1-A 退役占位后 28 项）

> **运行时权威**（LD-2 对照 `shared/flags.ts` FLAGS 集合）；母本=研究期 03-flags-matrix（git 历史与研究仓迁移 commit 可见），实现后行级更新（F24/F25/F33 行含落地注记）。

> **28 项特性**，四环分级：**核心环（core，16）/ 守护环（guard，3）默认开，渠道环（channel，3）/ 智能环（smart，6）默认关**；用户可按 bot 覆盖任意开关（解析序与 kill-switch 语义见 design §3.2；FlagDef zod 契约含 `metrics` 字段）。

## 环与默认值总览

| 环 | 数量 | 默认 | 特性 |
|---|---|---|---|
| core 核心环 | 16 | **ON** | F01–F16：清单/工作区/模型档位/记忆/五态 routines/跳过/熔断/提案卡/白名单/读写二分/审计/技能库/MCP 库//learn/用量遥测/doctor |
| guard 守护环 | 3 | **ON** | F17 observatory 停因桥 · F18 失败重试固化 · F19 Interrupted 显式重试 |
| channel 渠道环 | 3 | OFF | F20 IM 渠道 · F21 webhook 入站 · F23 出站敏感检查（paseo-im 承载） |
| smart 智能环 | 6 | OFF | F24 团队 · F25 ask_bot · F26 dream（P3 晋级） · F31 团队包 · F33 Paseo 工具注入 · F34 Nightmare |

## 全量矩阵（28 项）

| ID | 特性 | 环 | 默认 | 理由 | 关闭后行为 | 机制来源 | requires | 候选观察指标（多数未单独埋点，不参与 `verdict`） |
|---|---|---|---|---|---|---|---|---|
| F01 | bot 清单/CRUD/导入导出（上游兼容） | core | **ON** | 无此不成为产品 | 身份/Soul/Playbook 编辑器锁定（CRUD RPC 不熔断） | paseo-bots | — | bot 创建/导入次数 |
| F02 | 专属聊天工作区（label 映射） | core | **ON** | 同上 | bot 无法对话 | paseo-bots | F01 | 会话往返数 |
| F03 | per-bot 模型/档位（控制模型编辑权限） | core | **ON** | 同上 | **锁定模型编辑器**（已保存的模型配置仍按配置运行） | paseo-bots | F01 | 模型/档位调整次数 |
| F04 | 记忆+日志+撤销（MEMORY.md/topics 查看编辑+undo；聊天日志按日浏览/删除） | core | **ON** | 低风险高价值 | bot 无记忆，仅会话 | paseo-bots+opendreams | F01 | 记忆读取次数；undo 次数 |
| F05 | routines（daily/interval/once/cron；自建 tick+daemon 直连） | core | **ON** | 安全底线三参数所在 | routines 不可用 | paseo-bots | F01 | 准时触发率 |
| F06 | 上轮未完自动跳过 | core | **ON** | 防队列堆积 | 不做 F06 跳过（调度器单飞/互斥安全占位仍保留） | paseo-bots | F05 | skip 率（异常升高即告警） |
| F07 | 连败熔断自动停用 | core | **ON** | 防失控 | 不熔断（危险） | OpenBot | F05 | 熔断触发次数（预期≈0） |
| F08 | 提案审批（记忆写回） | core | **ON** | 信任基线 | `approvals.propose` / `approvals.decide` 拒绝（`E_F08_OFF`，fail-closed） | paseo-bots | F02+F11 | 处置耗时；批准率 |
| F09 | 工具白名单 alwaysAllow | core | **ON** | 同上 | 每次都问 | paseo-bots | F10+F11 | 白名单命中率 |
| F10 | 读写二分审批（v1.1：+sensitive 三级与参数模式） | core | **ON** | 同上 | 全靠白名单，无分类 | OpenDots | — | 审批耗时；误拒率 |
| F11 | 审计日志（先于动作+哈希链） | core | **ON** | 同上 | **不允许关闭**（M2：铁律 5 审计先于动作，显式 off 被拒绝；UI 标红） | OpenBot | — | 审计查询次数 |
| F12 | 技能库+SHA 评审门 | core | **ON** | 导入默认关+评审门已内建安全 | 技能面板隐藏 | paseo-bots | F01 | 技能启用数；评审耗时 |
| F13 | MCP 库+per-bot 授权（目录+评审门+启用状态；chat 注入一期=无秘密子集） | core | **ON** | 同上 | MCP 面板隐藏 | paseo-bots | F01 | MCP 调用成功率 |
| F14 | 技能沉淀 learn（`library.skills.learn` + UI 入口，非聊天 slash 命令） | core | **ON** | 低成本高价值，有评审门兜底 | `library.skills.learn` 拒绝（fail-closed） | paseo-bots | F12 | learn 次数→技能被启用数 |
| F15 | 本地用量遥测（JSONL） | core | **ON** | 固化管线数据来源；仅本地 | off=不写 usage JSONL（周评审无数据） | 自设计 | F01 | 计数完整率 |
| F16 | doctor 自检 | core | **ON** | 部署验收标配 | 无法自检 | OpenTag | F01 | doctor 通过率 |
| F17 | observatory 停因桥（版本化只读导出，文件契约 bots-contract/） | guard | **ON** | 只读、安全 | off=不读停因桥（停因不可见） | observatory | — | 停因归因成功率 |
| F18 | 失败重试固化（**仅副作用前自动重试**） | guard | **ON** | 同因第二次固化=工作区纪律 | 失败仅记录不自愈 | 自设计 | F05+F17 | 固化提案采纳率 |
| F19 | Interrupted 显式重试 | guard | **ON** | 崩溃安全语义 | 崩溃后按 Failed 处理（有隐式重试风险） | openmuse/OpenDots | F05 | Interrupted→重试成功率 |
| F20 | IM 渠道（paseo-im 版本化 target） | channel | OFF | 需外部凭据，暴露面大 | 渠道菜单显示"未启用" | paseo-im | F01 | IM 审批闭环耗时 |
| F21 | webhook 入站触发（含限流） | channel | OFF | 需入站端口 | host F21 关=不监听端口；bot F21 关=HMAC 验证后返回 403 不触发 | OpenMausBot | F05 | webhook 触发数 |
| F23 | 出站敏感信息检查（**paseo-im 发送侧承载**） | channel | OFF | 先观察误报率；开启 F20 时 doctor 标红建议开启 | 不做出站检查 | paseo-im（v1.2 移交） | F20 | 拦截率；误报率 |
| F24 | 团队/Chief-of-Staff | smart | OFF | 多 bot 语义复杂，后置；teams.json（logo/leadId/memberIds/instructions 沿上游 TeamFile）+`teams.*` RPC（create/list/get/update/archive，roster fail-closed：memberIds 须指向存在且未归档 bot、leadId∈memberIds，revision 乐观锁）+list_bots/bots.list 增 team 视图+office team room（有 team 的 bot 进 team 房间，无 team 现状） | 单 bot 模式 | paseo-bots | F33 | 分派任务完成率 |
| F25 | ask_bot bot 间多轮委派 | smart | OFF | 同上；上游 #3/#4 的完整解 | 不可委派 | paseo-bots issues | F33 | 委派响应率（askbot_requested/answered/timeout/perm-wait 事件，v1.6）。**变更仅对新 chat 生效（既有 chat config 已固化）** |
| F26 | dream 记忆固化（4 阶段+90 天） | smart | OFF *（D-1：P2 手动→P3 晋级 ON）* | 域内固化 +4pp 零回归（opendreams）；diff 预览+dreamModel 兜底 | 手动整理记忆（`dream.run/apply` 受 F26 门控） | dream-skill/opendreams | F04 | 候选：F26 开关显式 `enabled` 样本与 7d 留存（`verdict` 分母，非 dream 运行次数）；MEMORY.md 行数变化为人工观察 |
| F31 | 团队包单文件导入 | smart | OFF | 导入面（默认全关+剥密钥） | 不提供包导入 | OpenMausBot | F12+F24 | 包导入次数 |
| F33 | Paseo 工具注入（编排权；注入名 `bots-plus`） | smart | OFF | **安全敏感**：bot 获得 host 编排权 | bot 无 Paseo 工具、relay 监听端口关闭（上游默认同） | paseo-bots | — | Paseo 工具调用成功率。**注入变更对新 chat 生效（既有 chat config 已固化）** |
| F34 | Nightmare 失败复盘（详情页手动按钮 / `nightmare.run`，非 slash 命令） | smart | OFF | 补 learn 只沉淀成功的缺口；手动触发避免噪音 | 不产出雷区记忆（`nightmare.run` fail-closed） | DeepSeek v1.1 提案（附录 B） | F04+F17 | 已采集 `F34` `triggered` usage 事件（ok/fail + latencyMs）；pitfall 被引用次数暂无埋点（bot 经记忆协议读取 `memory/pitfalls/`） |

> **接线形态拍板（2026-12-09）**：F12 采用 SKILL.md（AAIF 标准）为存储格式，定位=库管理+评审门（安装/选择复用宿主，插件 SDK 暂无 skills API）；F13 按 MCP 安全清单（描述快照/变更重审/出站白名单）——详见 execution「接线批」节与 `research/landscape-2026-12.md`。
>
> **接线与边界说明（2026-12-09；2027-01-02 复核修订）**：**F12/F13/F14 已接线**——`library.skills.list/add/review/enable/learn` + `library.mcp.list/add/review/enable`（双哈希评审门 + 注入扫描 + bot workspace `.claude/skills/` 注入，注入集合取库级 `enabled` 且评审通过项）；**F13 chat 注入**按 `bot.mcpServerIds` 授权 + 评审指纹复核（支持 0600 write-only secrets store 的 env/headers 白名单注入与 `egress` 出站目标约束）；MCP 变更在新建聊天/provision 会话时可靠生效，宿主 `setOptions` 不对存量会话热应用 `mcpServers`（同步接口如实报告需新会话，不虚报热同步成功）；HTTP MCP 探测禁止跟随重定向、拒绝 URL userinfo 并校验 egress；工具快照探测为 `library.mcp.probe`（仅用户点击执行）；**F19 已接线**（`routines.retry`：仅 interrupted 可人工重放一次）；**F31 已接线**（`teams.import`：全量预校验后一次性创建，非锁定 flag 显式置 false、导入 routines 强制 `enabled:false`、channels 剥离、运行态清空）；**F34 已接线**（`nightmare.run`：手动 RPC/UI 触发复盘写 `memory/pitfalls/*.md`，非 slash 命令，记忆协议已指引 bot 操作前参考 pitfalls）。（**D1-A，2026-12-30**）6 个无运行时实现的占位 flag 已退役出矩阵与 UI，未来方向移至 [roadmap.md](roadmap.md) 非承诺规划；历史配置中的残留 key 读取时忽略。

## requires 依赖边（与 execution §4.2 一致）

以 `shared/flags.ts` `FLAGS[].requires` 为唯一事实源（LD-2 校验）：`F02/F03/F04/F05/F12/F13/F15/F16→F01`；`F06/F07/F19/F21→F05`；`F08→F02+F11`（有审批必有审计）；`F09→F10+F11`；`F14→F12`；`F18→F05+F17`；`F20→F01`；`F23→F20`（拦截点在 paseo-im 发送侧）；`F24/F25→F33`；`F26→F04`；`F31→F12+F24`；`F34→F04+F17`；`F01/F10/F11/F17/F33` 无依赖。启用带未满足依赖的 flag 不自动级联（fail-closed，`computeFlags` 仅对显式/默认请求开启的 flag 记 `unmet`）。

## 固化管线（v1.2：扩展事件 schema + 复盘仪式定位，F15 驱动）

1. **事件 schema**（`server/usage.ts` `UsageEvent`）：`{flag, botId, event: "enabled"|"triggered"|"disabled"|"cleared"|"metric", outcome: "ok"|"fail"|null, latencyMs: number|null, value, ts}`——指标列由带 `event:"metric"` 的采集器写入，`verdict()` 的失败证据取 `outcome:"fail"`；启动基线 `enabled` 事件带 `value.baseline:true`，在 `weeklyStats` 中不计入显式启用样本分母。矩阵「候选观察指标」列除注明已采集者外均为候选口径，不进入 `verdict()`。
2. **评估周期**：每特性启用 30 天首评，之后每 60 天复评（人工复盘仪式 + 书面决策）；代码内 `verdict()` 单次判定的窗口为**最近 7 天持续启用留存率**（`MIN_SAMPLES=8`），两者不要混读。
3. **`verdict()` 机械判定档**（人工评审另结合核心指标与下方任务型 eval）：
   - **晋级 `promote`**：无 `outcome=fail` 失败样本、显式启用样本 ≥8、7 天持续启用留存率 >60%；
   - **保持 `keep`**：显式启用样本 ≥8 且 7 天留存率在 20%–60%（含 60%）；
   - **降级 `demote`**：存在 `outcome=fail` 失败样本（优先级最高，不受样本数门槛限制），或 7 天留存率 <20%；
   - **证据不足 `insufficient`**：显式启用样本 <8（`insufficient-samples`）或 7 天窗口数据不足（`insufficient-window`）；是否移出主发布由人工复盘决定，`verdict()` 不自动改默认。
4. **低频高价值项（F24/F26/F34）不适用启用率**：改用**任务型 eval**——F26 的晋级充分条件是 P3 的「固化前后 15 任务对照」（≥8 次手动样本仍为必要条件）；F24 用"同一批任务双路径对比"；F34 用"pitfall 被引用 ≥1 次"。
5. 每次默认值变更写审计并出 diff 报告（承重声明同轮验证纪律）。
