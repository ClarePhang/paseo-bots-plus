> **档案说明**：本目录为研发过程中的调研、决策与验收记录存档（历史研发档案），非终端用户操作文档。用户文档见 [docs/README.md](../README.md) 与根目录 `README.md`。

# paseo bots+ 可执行方案（v1.6 · 按 research/* 惯例组织）

- **日期**：2026-11-10（v1.0 拍板；同日完成两轮自审查与目录重组）
- **版本**：**v1.6**（2026-11-12：**P3 设计线归并**——proposals-p3.md v2（advisor 裁定）并入 design §3.4/§3.5/§3.6/§3.9.2/§3.10、03 F24/F25/F33 行、execution §6.2 R24-R26/§7 P3a/P3b/P2b；proposals-p3.md 保留为过程稿。v1.5.3=模型选择器评估（design §3.9.1）；v1.5.2=2026-11-11：timeline go/no-go spike 实测 **NO-GO**——`plugin:` 身份仅 daemon-spawn socket 可持有（websocket-server.js:1216），路线关闭、P4 不再留 spike；审批卡维持 E 批 RPC+screen；THIRD_PARTY_NOTICES + agent-lobby@0.1.6 快照冻结落盘；keepKnown 恒等共享入 use-rpc-poll。v1.5.1=同日 §3.9 按 advisor 设计审查全量修订[6 处事实修正/U 批拆分/办公室映射拍板/治理 per-flag/红线 9 条/R19-R23]；v1.5=同日新增 design §3.9；v1.4 及此前见 execution 附录）
- **决策状态**：路线 **C（移植式重建）**；D1–D10 全部按建议列拍板。**advisor 终审（2026-11-10）：v1.4 可作为 P0 开工基线**。**执行（2026-11-11 起）**：P0 完成；A-D 修复批 + E 批 + U/V 批 + P2b（两步）+ P2c（v3）+ C 批 + UI 批 + 全量审查（P1/P2/P3 处置）逐批完成——每批走「实施→自审查→顾问审查→复核」pipeline；7 天窗口复盘（11-17）已过。**当前态（2026-11-19）**：风险表 R1-R26（execution §6.2）；self-test 执行记录至 §9.7（机器层 10/10）+ §9.8（视觉层 4/4）；本文件自 v1.6 起冻结为目录入口，最新进度以 execution §7 与 p0-log 为准。**
- **调研证据**：12 个参考仓库全部核验（4 个并行 scout + 直读 + 本地源码），证据全文在 [`sources/`](sources/README.md)；本机基线实测记录在 `sources/local-baseline-2026-11-10.md`。

## TL;DR

| 项 | 结论 |
|---|---|
| 路线 | **C 移植式重建**——新建 `bots-plus` Paseo 插件，成体系移植 paseo-bots 机制，与 0.2.0 冻结快照互导兼容；不直接 fork（回退触发器见下） |
| 形态 | Paseo 插件（server+client 双入口）；**bot=配置记录**：每 bot 专属 workspace + N 个带 `bots-plus.bot=<id>` label 的 chat agent（主聊天=primaryChatId） |
| 特性 | **34 项**，四环：核心环 16 + 守护环 3 默认**开**；渠道环 4 + 智能环 11 默认**关**（F26 按 D-1 路线 P2 手动 → P3 晋级默认开）；host 全局默认 + bot 级覆盖 |
| 固化 | 每 flag 本地用量**事件**（v1.2 扩展 schema）→ 30/60 天复盘 → 四档判定；低频高价值项用任务型 eval |
| 工作量 | **31–46 人日**（无 buffer 最好情况）；建议计划口径 40–69 或 **MVP=P0–P1（14–21）**；P0=5 spike+skeleton（8–12）起步 |

## 文档导航（按 research/* 目录惯例）

| 文件 | 内容 | 对应原 v1.0 单文件节号 |
|---|---|---|
| `landscape.md` | 调研全景：背景目标、12 仓核验与证据摘要、上游 issue 覆盖、分组详评、机制横向对比（**冻结于 2026-11-10**） | §1 |
| `landscape-2026-12.md` | **调研补章（2026-12）**：技能标准化（SKILL.md/AAIF）、持久执行引擎、A2A/MCP 安全基线、宿主 0.20 原生技能——F12–F14/F13/F25/F32 的取舍更新；与 landscape 冲突处以补章为准 | — |
| `absorb-2026-12.md` | **同类插件吸收调研（2026-12-27）**：上游 0.2.0→0.15.0 演进与 personal-assistants/swarm/playbooks/lobby/better-paseo 机制对比、P0/P1/P2 吸收建议与不吸收清单、F13 工具快照/probe 与 ACP 记忆/连接修正 | — |
| `flags-default-review-2026-12.md` | **③ Flag 默认审查与全开评估（2026-12-27）**：L1/L2/L3 结果（含 F31 requires 文档漂移与 F33 relay kill-switch 修复实证）、34 项逐条默认裁决表、全开结论与 F34 候选晋级 | — |
| `ui-ux-review-2026-12.md` | **② UI/UX 审查（2026-12-27）**：静态代码级 findings（U1-1 refresh 被吞、设置页缺未实现标识、非记忆卡确认无执行、库盲审/MCP 无表单/假状态、错误包装尾巴）+ 分批修复方案与 Paseo 表单规范基线 | — |
| `design.md` | 分层架构（mermaid）+ 设计细节：数据模型/存储布局、flag 框架、调度状态机、安全治理时序、三桥集成、RPC 契约、工程结构、**§3.9 UI 吸收评估（上游设置页+agent-lobby，v1.5.1）** | §2–§3 |
| `flags.md` | 34 项特性覆盖清单与默认开/关矩阵（含 30 天核心指标列）、requires 边、四档量化固化管线 | §5（框架契约在 design §3.2） |
| `execution.md` | 依赖关系（平台/flag/DAG/许可证）、工作量估算、**26 项风险表**（R1-R26；R24-R26 v1.6）、P0=5 spike+walking skeleton、**U 批（UI 吸收，v1.5.1）**、附录 A 自审查记录、**附录 B v1.1 / B-2 v1.2 / B-3 v1.3 / B-4 v1.4 变更记录** | §4、§6、§7、附录 A/B |
| `self-test.md` | **自测试/自验收方案（v1.1，2026-11-12）**：三通道现状与 8 项不足、三层用例体系（LD 设计一致性/LP 规划-进度/LR 实现+运行时，逐条可执行可验收）、**LV 实机人工验收域（12 条，含步骤/判定标准/关联）**、通用方法论 11 规则、执行记录 §9.1–§9.8（§9.7 机器层 10/10、§9.8 视觉层 4/4） | — |
| `sources/` | 原始证据存档：4 份 scout 报告全文、官方插件页快照、本地基线实测、DeepSeek v4.1 备选方案原文、advisor 审查报告全文 | — |
| `reference/` | 上游参考库薄引用（**源码不入库**，见 `.gitignore`）：位置与用途索引在 [`reference/README.md`](reference/README.md)；现含 paseo-bots@0.2.0 本地存档（MIT） | — |

> 编号已去（2026-11-13 迁入主仓）：文档间引用一律写〈design/execution/self-test §N〉；原 03-flags-matrix 已并入主仓 [`docs/flags.md`](../../flags.md)（运行时权威，实现后行级更新），历史版本见 git。**迁移注记**：2026-11-13 本目录自 research workspace（`~/workspace/clare_workspace/research/paseo-bots-plus`）全量迁入主仓（153 文件 sha256 逐字节核对一致，commit `dac4e01`）；`reference/` 快照实体迁至主仓 [`third_party/paseo-bots@0.2.0/`](../../../third_party/paseo-bots@0.2.0/)，本目录仅存索引。

## 路线决策

| 路线 | 结论 |
|---|---|
| A 直接 fork paseo-bots | 弃。**真实理由（产品/架构）**：无 flag 体系、单文档存储、无 CI/Releases、自有资产难塞入。兼容性非主要理由——旧钩子 alias 存续至 2027-04-30，fork 仍需升 SDK+修 timeline |
| B 全新重写不参考上游 | 弃。重造已验证的 routine 引擎/审批白名单/schema，+6–9 人日且质量风险高 |
| **C 移植式重建** | **采纳**。新建 `bots-plus` 插件（flags-first、分文件存储、桥接自有资产），成体系移植上游机制（BotSchema、label 映射、设置版本迁移、钩子模式、白名单、SHA 评审门、`/learn`、relay 白名单），冻结 0.2.0 源码快照做兼容参照与互导 |

**回退触发器（v1.3）**：P0 spike①（桥契约）或②（调度启动）fail → 回退 **"fork+0.15 移植"**（升 SDK/修 timeline/换 node:test，另估 3–5 人日）。

## 基础方案决策 D1–D10（已拍板，不再改动）

| # | 决策点 | 拍板内容 | 关键理由 |
|---|---|---|---|
| D1 | 产品形态 | **Paseo 插件**（server+client 双入口） | 平台原语免建；已有插件开发链 |
| D2 | 总路线 | **C 移植式重建** | 见上表 |
| D3 | bot 本体 | **bot=配置记录，chat=带 `bots-plus.bot=<id>` label 的 Paseo agent**（不自建运行时；每 bot 专属 workspace + N chats，主聊天=primaryChatId；label 前缀 `bots-plus.bot=` 与上游 `paseo-bots.bot=` 区分以便并存迁移；枚举靠 `agents.list` label 过滤） | 权限/审批/工作区/移动端继承平台 |
| D4 | 开关体系 | **flags-first**：manifest 声明 FlagDef，host 默认 + bot 级覆盖 | 用户核心诉求；固化管线的数据基础 |
| D5 | 存储 | **每 bot 一目录**，替代上游单文档数组 | 并发安全、规模、域隔离、可备份 |
| D6 | 渠道/观测 | **复用 paseo-im + agent-observatory + 版本化契约**（B1：target / 导出 RPC，P0 spike 定稿；契约改造约 0.5–1 人日/资产） | 两大层核心逻辑零重写（非零新建）；桥层隔离+契约测试 |
| D7 | 语言 | **TypeScript + zod**（平台强制，非常规偏好） | 插件运行时决定 |
| D8 | 安全治理 | **简化网关序**：resolve→读写分类→审计→执行，fail-closed + alwaysAllow 白名单 + secret write-only | 五仓最佳实践"够用版"，不引 CEL 引擎 |
| D9 | 工程规范 | **沿用 paseo-plugins 系工程约定**（顶层 tests/ 目录 + node:test、en/zh-CN i18n、双 tsconfig typecheck 门禁、门禁脚本入仓补 CI 缺位），落盘**独立 repo** `$BOTS_PLUS_DIR` | 上游无 CI 是明确短板；独立 repo 自带发布/回滚 |
| D10 | 上游兼容 | **与 paseo-bots 0.2.0 冻结快照导入导出互通** | 保留升级/回退双路径，仅 +1–2 人日 |

**决策依赖**：D2 是根决策（改 A 则 D4/D5 作废、D6 难度上升）；D1 决定 D7；D5 的并发正确性依赖 D8 单写者。

## 下一步

1. **窗口例行巡检**（每日 09:00 heartbeat）至 **2026-11-17 复盘**；F15 遥测累积（窗口 bot 走主聊天路径，per-agent 归因残余不影响）。
2. **复盘后拍板**：P4 固化（前置=weeklyStats 剔除 baseline）+ **P3a（F33 relay+F24+F25）与 P2b（IM 审批闭环，B1 扩权确认）纳入拍板范围——无数据前置可先做（execution §7 门控表）**；P3b（dream 量化/proactive 等）按 F15 手动样本（≥8）决策；专用 routine chat 迁移（根治 turn 归属残余）在窗口后做。
3. **V 批·UI 全面设计与优化**（用户拍板待办，execution §7）：模型选择器 C+A 落地（design §3.9.1）+ office i18n + 44pt/a11y 全量 + controls 缺口 + 主题/移动端走查 + 实机验收问题归集——独立专项，11-17 复盘时定排期。
4. **P4 收口清单**：i18n 完整性（locales 自管方案 ✅ 骨架已落 shared/i18n 257 键+引用扫描）、client 纯函数测试、44pt 触控目标；**timeline 路线已实测 NO-GO 关闭（v1.5.2）**；U 批 UI 吸收 ✅ 已提前完成（加速计划）。
