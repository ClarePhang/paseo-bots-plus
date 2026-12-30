# 04 · 依赖、工作量与执行计划（execution）

> 引用约定：§N 指 design 对应节；"03" 指 flags.md。本文件含原方案 v1.0 的 §4（依赖）、§6（工作量与风险）、§7（执行计划）与附录 A（自审查记录）。

## 4. 依赖关系

### 4.1 平台原语依赖（对应 design §2 架构图 PLAT 区）

| bots+ 组件 | 依赖的平台能力 | 版本要求 |
|---|---|---|
| F01/F02/F03（registry/executor） | 插件 SDK：`defineSettings`、RPC、`agents.ref().refresh()`、labels、`agents.list` 的 label 过滤（枚举 bot chats） | **≥0.15.2（manifest 下限）**；上游在 0.9.2 验证过同族 API，仅供溯源；实测基线 0.15.3 |
| F05（scheduler） | **插件自建 tick + daemon client 直连**（读 `paseo.pid`+`local-credential`，沿 paseo-im `server/daemon.ts` 先例）。**PaseoApi 无 schedules 命名空间**（advisor 实证，observatory 代码自证）——v1.1"heartbeats/schedules API"假设作废 | requirements `>=0.18.0`（2026-12-05 起去上界，宿主加载模式；此前 `>=0.18.0 <0.19.0`，§3.13 演进） |
| F08（提案卡） | timeline row append（pluginTimelineItems feature） | ≥0.11.2（lobby 依赖同级） |
| F17（observatory 桥） | observatory **版本化只读导出（文件契约 bots-contract/）**（停因/需要处理；v1.4 措辞同步；「导出 RPC」系 v1.2 原措辞——SDK 无插件间 RPC，p0-log 11-11 勘误） | 随其 v2.18.x + `bots-contract/v1`（P0 spike 定稿） |
| F20（IM 桥） | paseo-im **版本化 target**（携带 sensitiveCheck） | 随其在装版本 + `bots-contract/v1` |
| F33（Paseo 工具注入） | MCP 注入（`agent.open.before` 等待钩子；0.14 `server.addHook` API，钩子名勘误见 design §3.4） | ≥0.14 |

无循环依赖：client→server 单向 RPC；bridges→自有资产单向；compat→上游快照只读。

### 4.2 flag 依赖（requires 边，与 03 矩阵一致）

F21→F05；F22→F05+F17；F24→F33；F25→F24（F33 经 F24 传递）；F26→F04；F28→F01；F31→F12+F24；F34→F04+F17；**F08→F11、F09→F11（安全依赖：有审批必有审计，v1.2 补）**；**F23→F20（拦截点在 paseo-im 发送侧，v1.2）**。F29/F30/F32 依赖外部条件（TTS 凭据/Composio key/多 host 注册），**不进 requires**（requires 仅含 flag id），由 doctor 的环境检查承担并在 UI 提示。

### 4.3 里程碑 DAG 与回退

```mermaid
graph LR
  V["P0-0 vendor 上游快照(npm pack)"] --> P0["P0 spike+骨架 8-12d"]
  P0 --> P1["P1 核心环 6-9d"]
  P1 --> P2["P2 守护/渠道 5-7d"]
  P1 --> P3["P3 智能环 9-13d（全默认关）"]
  P2 --> P4["P4 固化 3-5d"]
  P3 --> P4
  P0 -. "spike①桥契约或②调度启动 fail → 回退 fork+0.15 移植(另估3-5d)" .-> FA["fork + 0.15 移植（3–5d）"]
```

### 4.4 外部依赖与许可证

| 依赖 | 许可 | 用法边界 |
|---|---|---|
| oliexe/paseo-bots 0.2.0 快照 | MIT | 机制移植 + 兼容参照；保留版权声明 |
| agent-lobby 本地快照（v1.5.1 新增） | **MIT（仅 package.json 声明；checkout 无 LICENSE 文件，上游已删库，版权人按 git author linmhq 记）** | design §3.9 吸收源。约束：vendor 冻结进 `third_party/agent-lobby@<ver>/`（同 P0-0 程序）+ THIRD_PARTY_NOTICES 收 MIT 全文与快照来源注记；**无 LICENSE 文件有法律顾虑则降级"只学机制禁拷码"**（nanoMuse 模式）。pixel 零独立资产（代码生成位图） |
| nanoMuse | GPL-3.0+ | **只学机制禁拷码**（记忆文件策略、触发器分类）；THIRD_PARTY_NOTICES 注明思想来源 |
| OpenMausBot / CopilotKit Open* | Apache-2.0 / MIT | 机制借鉴；不拷代码（架构差异大，移植成本高于重写） |
| paseo-im / agent-observatory | 自有 | **允许改其内部以新增版本化契约（v1.2 B1 决策：target / 导出 RPC）**；bots+ 不改其渠道/观测核心逻辑 |

---

## 6. 工作量与风险评估

### 6.1 阶段估算（人日；按本机 agent 会话节奏约 1.5–2 倍日历天）

| 阶段 | 范围 | 估算 |
|---|---|---|
| P0（含 P0-0 vendor） | **5 项 spike + walking skeleton**（桥契约/调度启动/审批覆盖/事件恢复/身份模型）+ schema/flagEngine/registry/doctor/compat | 8–12 |
| P1 | 核心环：scheduler+memory+approvals+audit+library+/learn | 6–9 |
| P2 | 守护/渠道：observatory 版本化导出+paseo-im 版本化 target 实现（契约已在 P0 spike 定稿）+webhook+/dream 手动 MVP | 5–7 |
| P3 | 智能环（全默认关）：teams/ask_bot/dream/proactive/router/团队包/跨 host/nightmare | 9–13 |
| P4 | 固化：用量数据裁剪+文档+i18n+发布候选 | 3–5 |
| **合计（无 buffer 最好情况）** | | **31–46** |
| **计划口径（建议）** | +30–50% buffer（**40–69**），或切 **MVP=P0–P1**（14–21；P2/P3 作为独立 release bet） | 拍板项 |

### 6.2 风险表

| 风险 | 概率/影响 | 缓解 |
|---|---|---|
| R1 平台 API 快速演进（0.15.x 周更） | 高/中 | requirements 去上界（2026-12-05 起 `>=0.18.0`；上界会被 daemon 升级立即拒装）+ **直连宿主加载**（运行时加载 daemon 自带 `@getpaseo/client`，握手恒匹配）+ 安装形态门禁 `tests/install-shape.test.ts` + 周检 changelog |
| R2 34 特性范围失控 | 高/高 | flag 即边界：P3 前不新增清单外特性；每 flag 独立可关 |
| R3 多 bot token 成本 | 中/中 | token 观测走 observatory 的 provider usage（**非 F15 flag 计数**，v1.2 修正）+ routine 上限/频率下限 |
| R4 IM 渠道凭据/封号（WhatsApp/微信非官方） | 中/高 | F20 默认 OFF + 渠道白名单 + secret write-only |
| R5 上游漂移致兼容层失效 | 中/低 | 只对 0.2.0 冻结快照互通，不追上游 main |
| R6 GPL 传染（nanoMuse） | 低/中 | 只学机制禁拷码；THIRD_PARTY_NOTICES |
| R7 自家资产版本耦合 | 中/中 | 桥层隔离 + 契约测试；桥故障降级不阻塞核心环 |
| R8 存储并发写 | 中/中 | server 单写者 + 原子写（tmp+rename）+ 乐观锁 revision |
| R9 外部依赖消失（agent-lobby 前车之鉴） | 已发生/低 | P0-0 vendor 冻结快照 |
| R10 单人 bus factor | 中/中 | D9 门禁 + docs/flags.md + 本目录文档集 |
| R11 LLM 固化错改记忆（F26/F34，v1.1） | 低/中 | diff 预览强制+用户确认写回；shasum 快照可回滚；域隔离铁律 |
| R12 桥契约漂移（v1.2：B1 决策后残余风险） | 中/中 | 版本化契约+双向契约测试入库；spike 在 P0 定稿，fail 即降级手动 target |
| R13 hook 事件丢失/无 replay（best-effort） | 高/中 | run 状态以租约+运行记录为准；`turn.after` 仅作增量信号，定时对账走 SDK history |
| R14 同 UID 文件隔离仅逻辑层 | 中/中 | 控制面与 bot 目录分离+audit 哈希链+明示"逻辑隔离"；后续可选容器/独立 UID |
| R15 审批疲劳（F08/F10/F23 卡片叠加） | 中/高 | 审批预算 UX（每日提示上限/批量处置/"为什么现在问"）；F10 默认开但监控打扰率（核心指标列） |
| R16 数据丢失/插件卸载误删 plugin-data | 低/高 | `exportAll`/恢复演练入门禁；bot 目录=天然备份单元；卸载前强制导出提示 |
| R17 旧 paseo-bots 数据/label 迁移 | 低/低 | 明示"旧历史不自动迁移"；compat 支持从上游 settings v3 批量导入；旧 label 双读过渡可选 |
| R18 指标不可计算 | 已降级为「采集器待实现」 | v1.2 已扩 usage 事件 schema；**逐 flag 采集器是 P0/P1 验收项（flag 验收必须检查采集器存在）**，未实现前不宣称"数据驱动" |
| R19 UI 吸收范围蔓延（v1.5.1） | 高/中 | design §3.9 分级清单 + 独立 U 批 + 拷码前许可证程序；"未列项=未吸收"总注 |
| R20 第三方 UI 代码许可/署名（v1.5.1） | 中/中 | agent-lobby 无 LICENSE 文件（§4.4 行）→ THIRD_PARTY_NOTICES + vendor 冻结快照；法律顾虑则禁拷码 |
| R21 像素渲染移动端 CPU/内存（v1.5.1） | 中/中 | 缓存键含 palette/主题/PixelRatio + 懒编码/空闲调度 + LRU 设界 + 真机验证 |
| R22 timeline append 身份门控（v1.5.1） | ~~中/低~~ **已实测 NO-GO 关闭（v1.5.2，2026-11-11）** | websocket-server.js:1216 门控=daemon spawn socket 专属；重开条件=SDK 暴露 append 或 daemon 放宽；审批卡维持 E 批 RPC+screen |
| R23 办公室数据映射不成立（v1.5.1） | 中/中 | v1.5.1 已拍板 bot 级映射（room=bot/character=chat/routine=道具）；v1.6 树状映射已拍板 A+C（design §3.9.2）——风险**收窄**为纯展示语义，关闭=映射测试+真机验收 |
| R24 远程审批授权面（Telegram 决策伪造/越权/重放，v1.6） | 中/高 | ownerId only+私聊 only+notified-ref-only+decisionId/watermark 去重+TTL 拒过期+全决策审计（design §3.4 远程审批通道威胁模型） |
| R25 F33 relay 端口/令牌生命周期（v1.6） | 中/中 | 127.0.0.1 only+per-chat HMAC token+端口持久化+relay secret 轮换即全量失效；三 provider spike 验证（design §3.10） |
| R26 delegated chat 归属错账与委派滥用（v1.6） | 中/高 | 运行期 Map 三级回填+审计 botId=target 验收+并发 ≤3+频控 20/h+防循环双层（design §3.10） |

---

## 7. 执行计划（照做即可）

### P0（8–12 人日）——5 项 spike + walking skeleton（v1.2 重定义 gate；v1.3 上调：spike① 含两 repo 契约改造，advisor 建议 8–12 或拆 pre-P0）—— ✅ 完成（执行记录 p0-log.md）

**五个 spike（每项有明确 pass/fail 证据，先于骨架）**：

| spike | 验证假设 | pass 证据 |
|---|---|---|
| ①桥契约 | paseo-im 版本化 target + observatory 版本化只读导出（文件契约 bots-contract/）可落地（B1）。**前置：两 repo（paseo-im/agent-observatory）授权 + 契约版本号 `bots-contract/v1` + 发布/回滚协调 + 不动正在运行的渠道** | 双方契约测试入库；bots+ 收到一条 IM 消息路由到 bot chat；读到一条停因 |
| ②调度启动 | daemon client 直连后，**重启且 App 未开 routine 照触发**（B2） | 重启演练日志 + routine 运行记录 |
| ③审批覆盖 | permission.before+respondToPermission 覆盖目标工具，且 mode/toolPolicy/providerOptions 三条绕过面被 clamp 拦截（B4） | 绕过矩阵测试全绿 |
| ④事件恢复 | run 状态靠租约+运行记录对账恢复（R13）。**两类注入测试**：杀进程（崩溃恢复）+ **静默丢弃一次 turn.after 且进程不杀**（对账必须经 SDK history 把 run 标成成功/失败，不允许只标 Interrupted） | 两个注入场景均恢复正确 |
| ⑤身份模型 | bot→workspace→N chats+primaryChatId 支撑 F02/F25/F26/F34（D3；`agents.list({filter:{labels}})` 枚举 bot chats） | 一个 bot 两个 chat 的 history 归属正确 |

**walking skeleton（spike 全 pass 后）**：

| 步 | 动作 | 验证 |
|---|---|---|
| 0 | vendor：`npm pack @oliexe/paseo-bots@0.2.0` → 解包到 `reference/paseo-bots@0.2.0/`（**放弃 git clone+找 commit 程序**，npm tarball 带完整性哈希且本机源码已证实在盘） | LICENSE 在、目录树可读 |
| 1 | 建独立 repo `$BOTS_PLUS_DIR`（§3.7 目录树；`git init` + MIT LICENSE；`paseo-plugin.json` id=bots-plus，requirements `>=0.15.2 <0.16.0` + build 字段） | repo 就绪；`paseo plugin install $BOTS_PLUS_DIR` 后 `paseo plugin ls` running 无 error |
| 2 | `shared/`：BotSchema v1（§3.1 全字段，含 schemaVersion/workspaceId/primaryChatId）+ FlagDef（34 项，含 metrics）+ RPC 契约（§3.6 标 ★ 6 族 11 法） | typecheck 过 |
| 3 | `server/`：storage.ts → audit.ts（哈希链）→ flag-engine.ts → registry.ts → daemon-client.ts（spike②产物）→ compat.ts（**golden fixture**）→ doctor.ts | node --test 过 |
| 4 | walking skeleton：createBot → 建 workspace + primary chat agent（label `bots-plus.bot=<id>`）→ 发 prompt → 结果卡回 `resultsChatId` | 桌面端可见一轮往返 |
| 5 | 冒烟：doctor.run JSON；compat golden fixture 等值 | flags 全列、requiresUnmet 为空、fixture 等值 |
| 6 | **验收**：五 spike pass/fail 记录 + walking skeleton 往返 + ①桥契约已定稿 | 产出 `docs/flags.md` 34 行矩阵 + P0 报告（含 spike 证据） |

**回退检查点（v1.2 重定义）**：spike ①或② fail → 回退 **"fork + 0.15 移植"**（升 SDK、修 timeline、换 node:test，另估 3–5 人日，非"先跑"；fork 的真实理由是无 flag 体系/单文档存储/无 CI——兼容理由已被旧钩子 alias 存续削弱）。

### P1（6–9 人日）——核心环 ✅ 实施完成，经 A/B/C/D 修复批（顾问审查 pipeline）收敛；窗口 11-17 复盘完成：4 天全绿+3 天网关 WARN（异常期标注），连败清零自动恢复——守护链全程按设计工作。**更正（2026-11-30 全量审查）**：F12/F13/F14 运行时**未接线**（server/library.ts 零引用、/learn 无入口）——doctor.unimplementedFlags 已标注，见 flags.md 未实现注记；接线或摘除待排期

scheduler（铁律 1–5 + 熔断）→ memory（MEMORY.md ≤200 行 + 聊天日志 + **undo journal `journal/<botId>.ndjson` KEEP=200**（v1.4 起在控制面，bot cwd 外））→ approvals/policyGate（**按 v1.3 时序实现：插件只应答权限**）→ audit → library（SHA 评审门）→ `/learn`。**终审约束（v1.4）**：turn.after/R13 对账的写类扫描**复用 policyGate 同一分类表且覆盖整个 turn**（SDK history 分页取全）。
**验收**：daily routine 连跑 7 天零堆积；人工触发熔断（连败 10 次）自动停用+提案卡；审计 JSONL 可回放一次完整动作链；`/learn` 产出的技能默认关、评审后可开；**"先写后失败"用例→不自动重试（writeOccurred 置位），含三个变体：未经预批的写工具（permission.before 置位）、F09 预批写工具（permission.after/history 兜底置位）、静默丢 turn.after（R13 对账兜底置位）**；**每个默认开 flag 的采集器存在且能写出 metric 事件**。

### P2（5–7 人日）——守护/渠道（默认关，手动开验证）✅ 实施完成（webhook F21 门禁/A 批；dream MVP/C 批 apply 面/E 批 UI 接线）；observatory/paseo-im 桥接入按窗口后排期

observatory 版本化只读导出（文件契约 bots-contract/；消费 P0 spike 定稿的契约）→ paseo-im 版本化 target 接入（Telegram 单渠道试点）→ webhook（`/health`+`/hooks/<id>`+限流）→ **/dream 手动 MVP**（Orient→Gather→Consolidate→Prune，diff 预览，确认前不写回；F15 记录手动样本）。
**验收**：Telegram 内完成一次审批闭环（问→批→执行→回执）；observatory 停因出现在 routine 失败卡；F18 同因第二次失败产出固化提案卡；桥断开时核心环照常（降级证明）；**手动 /dream 的 diff 在确认前不落盘**。
**P2b（v1.6 新增；3-5 人日，跨两仓；B1 扩权待用户显式确认）**——IM 审批闭环（Telegram 试点）：bots+ 侧契约双文件（`bots-plus-outbox/v1`+`paseo-im-decisions/v1`）+通知 allowlist+R13 对账 gating+F18 不重复通知（1-2d）；paseo-im 侧审批会话绑定/命令解析/outbox 消费/decisions 原子写/owner 校验/回执（2-3d）。授权面与威胁模型=design §3.4 v1.6 小节；数据流=design §3.5 v1.6 块+proposals-p3.md 稿三 v2。**前置：B1 范围扩展（第三、四契约文件）用户确认；确认前设计先行不动码。**

### U 批（UI 吸收，v1.5.1 新增）—— ✅ 提前完成（加速计划：窗口期内并行实施，双 advisor 并行审查+修正波闭环；详见 p0-log「加速计划」节）

design §3.9 ② 级清单全落地 + teams 展示面（bot 级办公室）随批完成。门禁：typecheck 0 / **212/212** / i18n 254 键 / 影子隔离实测。审查记录：U 批=advisor-2（放行带必改→修正波闭环回送复核）；teams=原 advisor（未通过→P0 事故恢复+15 项修正→回送复核）。拷码许可程序已执行（THIRD_PARTY_NOTICES 登记表 T1/T2/U 批行）。

### T 批（自测试落地，2026-11-12 用户拍板立即执行）—— ✅ 完成（commit `0472cc9`）

self-test.md 的落地批（估 1 人日）：`scripts/self-check.ts`（LR-2 审计链回放/LR-3 registry 不变量/LR-5 窗口场景断言/LR-6 usage 形状+verdict 冒烟；node --experimental-strip-types，机器可读输出 `CASE|PASS|detail`，FATAL exit 1）+ `scripts/design-check.ts`（LD-1~5）+ npm scripts（self-check/design-check）+ **巡检 schedule v2**（`bots-plus-window-check-v2`，引用 05 用例 ID+结构化输出；旧巡检 6c5d98a7 不在可管理清单——v2 并行期内双跑无害，窗口结束旧者自然失效）。验证=对 Day 3 真实数据全跑一遍 + 全量门禁。

### R 批（调试修复，2026-11-12 用户拍板；自测试/自验收发现 → 调试修复 → 审查）—— ✅ 完成（`3e2260c` R1 + `b6e5379` R2；advisor-2 复审通过，LV-11 视觉复验=发布前条件）

**范围**（自测试/自验收暴露的代码级发现；性能优化与语义拍板项不入）：
1. 写队列 no-op 检测——LV-4 实证：browser_fill 触发同值 patch 提交（revision+1 内容不变），mutate 结果与 current 全等时跳过 update
2. crew-state 错误通道拆分（feedError/dirError）——advisor 双通道 P2：feed open 成功清掉目录加载错误
3. model catalog waitForReady+加载态空 chip——advisor-2 P2：懒发现未完成时空 chip 行/零 model 锁死已修但加载态仍空白
4. Avatar 深色适配（dark 传入）+ PixelSprite memo + imageUrl onError 回退——advisor-2 P2
5. mode/providerOptions clamp 对齐——design §3.9 ② 实现要求"只呈现允许值"未落地：mode 选项按 policy-gate safe 语义过滤、providerOptions 增删限定允许键
6. office i18n 全量（office-panel/office-view 文案进 t()）—— ✅ **残余 #17 已清零**（2026-11-30 AST 独立审计 0 处用户可见硬编码；check-i18n 补带插值模板字面量盲区）
7. **office 注册时序缺陷**（LV-11 实测 FAIL，2026-11-12）：registerOffice 在 contribute 同步期调 flagsListRpc——RPC 通道未就绪→失败→「不注册」**静默吞掉**，F24 开启后面板永不出现（影子实测：client 已载/F24 生效/刷新两次/面板缺席）。修：异步注册+有限重试，或 register-then-verify（先注册后按 flags 收起）
**不入批（记录）**：PNG 重编码分批（性能非缺陷，红线③保持降级声明）；DeskCell 命中区重叠（advisor P3 判可接受）；flags.set 入 history（语义拍板项）；iron laws daily weekdays（需迁移设计）。
**收尾验收**：修复含 office/client 文件 → 影子装载 → **LV-11 办公室面板验收补跑**（F24/F33 临时开）→ 生产 reload。
**审查**：完成后按惯例送双 advisor（代码归 advisor-2 通道）。

### V 批（UI 全面设计与优化，独立专项）——V1 模型选择器 C+A ✅（`7057584` 生产 running；两轮 advisor-2 审查通过；LV 视觉验收=发布前条件）；清单余项待 11-17 复盘定排期

**定位**：UI 整体质量的专项批——不是功能新增，是设计/一致性/可用性的全面收口。**11-17 复盘时定排期**（P4 前独立跑，或与 P4 合并）。
**已登记项**（来源标注）：
1. **模型选择器 C+A 落地**（design §3.9.1：收敛触发器+搜索式选择面板；前置=catalog 去重+family 分组；估 0.5 人日）——用户实机截图驱动
2. office i18n 全量（`t()` 接线+check:i18n 代码覆盖率扫描扩展；design §3.9 残余 #17）—— ✅ 已清零（同上；AST 扫描扩展=带插值模板字面量 CJK 检查，负向探针验证）
3. 44pt 触控/a11y 全量校验（office 已做，编辑器族与 4 屏复核）—— ✅ 2026-11-30（app.paseo.sh 390×844 compact：插件面全部交互控件 ≥44，35 switch 均 44×44；豁免=SearchField 32px 容器（上游几何照抄+hitSlop）与宿主壳 tabs/info 字形；记录 p0-log）
4. controls 缺口恢复评估（Tooltip DOM 桥、Menu Escape 捕获——随 web.ts 桥）
5. 深浅主题全量校验（avatar dark 传入、PixelSprite memo、imageUrl onError——U 批 advisor-2 P2 清单）
6. 移动端 compact 布局全量走查（4 屏+办公室+面板）
7. 实机视觉验收问题清单归集（用户 App 验收反馈统一入口）
**预估**：2-4 人日（清单级联合并后定）。**红线九条+⑩ 全程适用。**

### P3（v1.6 拆分 P3a/P3b；来源：proposals-p3.md 排期节，advisor 裁定）——智能环（全部默认关）—— **P3a ✅ 三线闭环+编辑卡（`662d050`/`32593e6`/`b977ddd`/`e18e260`）+设置页 UX §3.12（`8dfe34d`+`0240d00`）；P3b 前置件批 ✅（`428b53f`）；**P2b ✅ 两步全交付**（第一步 outbox 通知 `67a5da9`/第二步 decisions 远程审批 `f8cfef3`+paseo-im `5ad3318`+第 24 RPC `2368518`+pairing paseo-im `857be33`——TG 端到端实收+审计三行实锤）；**P2c ✅ v2+v3 交付在产**（回滚 `267cb32` 后重做：v2 `e0f8403` 24h TTL+resume、v3 `1172285` native 反解+归因；§3.14 全程在档；全量审查 P1-1 发现 paseo-im 正则不含冒号=聊天通道 permission 代批死路，修复派 im 侧线）；P3b 余量=dream 量化/晨报等数据门控项（11-17 复盘：F26 0/8、F22 0 试点——等样本/试点决策）**

**P3a（7-10 人日，无数据前置，可先做）**：F33 relay 子系统（streamable HTTP MCP server+每 chat HMAC token+端口持久化，2-3d）+ 三 provider 真实工具调用 spike + OMP ask 档审批语义 spike（go/no-go）→ F24（teams 存储/RPC/roster + F24 team room 办公室映射——**新设计项**，bot 级办公室已于加速计划落地；design §3.9.2 修正记录）→ F25（ask_bot/check_chat 工具+toolPolicy 预批+显式分类表+运行期归属 Map+多轮续聊+office role 扩展；设计=design §3.10）+ 稿二方案 A（道具状态扩展 0.5d，前置 `routines.status`）。
**P3b（6-8 人日，数据门控=等 11-17 复盘 F15/F26 样本）**：dream（4 阶段+90 天+量化对比：固化前后 15 任务对照，沿 opendreams eval 方法）→ proactive（triage+晨报，跨设备去重）→ router → 团队包 → 跨 host → **F34 /nightmare（手动）**+ 稿二方案 C（公告板 1-2d，前置 `runs.tail`=第 17 RPC）。**F26 按 D-1 选项 1 检查 F15 手动样本（≥8 次）后晋级默认开**。
（拆分后合计 13-18，较 §6.1 原 P3 9-13 增 relay 子系统与 spike 计价——v1.6 归并。）
**验收**：每 flag 开→关→开演练无残留；doctor 全量报告；F22 晨报连跑一周人工评分（信噪比），作为晋级依据；**F34 产出 pitfall 文件且相似模式提示至少命中一次**；**F26 晋级 = F15 手动样本（≥8，必要）+「固化前后 15 任务对照」通过（充分）**；**F25：delegated chat 写工具审计 botId=target+writeOccurred 置位；三 provider 各一次 ask_bot 全链路（design §3.10）**。

**数据门控表与推荐顺序（v1.6 归并；proposals-p3.md 排期节）**：

| 项 | 数据门控 | 结论 |
|---|---|---|
| F24 / F25 | 无 | 可先做 |
| P2b | 无数据门控；实现门控=B1 扩权用户确认+两仓发版协调 | 授权确认后可先做 |
| 稿二 A | 无；实现前置=`routines.status` | 可先做 |
| 稿二 C | 无；实现前置=`runs.tail`（第 17 RPC） | 可先做 |
| F26 dream 量化晋级 | F15 手动样本 ≥8 + 15 任务对照 | 11-17 复盘后 |
| F27 proactive | F15/窗口数据 | 11-17 复盘后 |

**推荐顺序**：F33 spike（OMP 审批语义 go/no-go + relay 三 provider 实证）→ F24 → F25 → 稿二 A → P2b（授权设计先行）→ 稿二 C。
**批注待办（v1.6）→ ✅ 已落**：`docs/flags.md` 随 F25 `32593e6` 更新——F25 行 metrics=askbot_requested/answered/timeout/perm-wait；F24/F25/F33 关闭后行为列在位（2026-11-12 验收轮 grep 核验）。

### P4（3–5 人日）——固化—— **进行中：F15 周评审 ✅（2026-11-30，第 25 RPC `usage.weekly` + 设置页 `bots-plus-usage` + 评审提案卡 + bot 详情占位替换；design §3.16）；i18n 硬编码扫描门禁 ✅ + `form-logic.ts` 纯函数测试 ✅（2026-11-30 第二批）；daemon 0.18.1 本机实装 + app.paseo.sh 验收 ✅（四设置页/Bots+ surface 全渲染，RPC 8/8；design §3.13）；44pt/compact 走查 ✅ + LV 视觉 ✅（2026-11-30 第四批：五屏 390×844 截图无破版，插件控件全部 ≥44，豁免=SearchField 上游几何/宿主壳 tabs+info 字形）；全量代码审查修复批 ✅（2H/9M/8L → 2H+8M+7L 修复入库，3 项接受残余入 p0-log）**，余项=发布候选（v0.1.0-rc.2：CHANGELOG + 隔离 PASEO_HOME 全新安装演练 ✅ 2026-12-11，待推送/tag）；前置「weeklyStats 剔除 baseline」✅ 已实现（11-17 复盘复算按该口径跑通——execution 本注记原过时已修）；**timeline 路线已实测 NO-GO 关闭（2026-11-11 spike，design §3.9 v1.5.2）——不再占 P4 工时**；UI 吸收已拆 U 批（不在此批）

用量数据（F15）周汇总 → 晋级/降级/裁剪清单提案卡 → 文档（OVERVIEW.md 按 paseo 插件发布契约）→ i18n 完整性 → v0.1 发布候选（npm + registry，requirements 按 §3.7 的 `paseo-plugin.json`）。
**验收**：TOP 高频特性清单 + 裁剪清单成形；`npm run typecheck && npm test && paseo plugin ls` 全绿。**当前进度**：周评审面与「清单成形」已落地（宿主级设置页，含 F15 门控与提案卡）；逐条 flag 的晋级/降级应用仍为人工 `flags.set`；发布候选与实机验收未做。

### 接线批（候选；2026-11-30 用户授权下拍板——不摘矩阵、接线待排期）

F12/F13/F14（library RPC 族 + `/learn` 入口）与 F19（Interrupted 显式重试）立为独立接线批——**均已于 2026-12-09 接线完成**（连同 F31 团队包、F34 nightmare；RPC 37 法）；F22/F27/F28/F30/F32 维持未实现标注（F22/F27 等数据/试点，F28 等上游切模型 API，F30/F32 等外部条件）。理由：摘除破坏 34-flag 矩阵不变量（LD-1/LD-2）与文档面；接线是新 RPC 族（LD-4 集合+契约+client 面），应走独立"实施→审查"循环，不并入收口批。

**2026-12-09 前置拍板（F12/F13 接线形态；依据 `docs/research/landscape-2026-12.md`）**：① F12 存储格式采用 **SKILL.md 目录约定**（AAIF 标准：frontmatter name/description 必填、name 匹配 `^[a-z0-9]+(-[a-z0-9]+)*$` 且等于目录名、description ≤1024）；② 定位改为「**技能库管理 + 评审门**」——安装/选择复用宿主（Paseo 0.20 已有 `agent.skills.*` RPC 与 `config.skills.selection`，但**插件 SDK 未暴露 skills API**），v1 注入按宿主同款目录约定写 bot workspace `.claude/skills/`，宿主暴露 API 后再切；③ 评审门 = SHA-256 内容哈希 + **description 单独哈希**（变更即回待审，防 rug-pull）+ 自然语言注入扫描（VirusTotal：恶意技能 18.5%，其中 62% 不含代码）+ 导入默认关；④ F13 按 MCP 安全清单实现（pin 版本/内容哈希、工具描述快照与变更重审、出站白名单、结构化审计）。

### E 批（计划外插补，2026-11-11，commit `55be461`）——插件 UI 面 ✅

原计划 P0-P4 无任何 client UI 交付步骤（侧边栏入口全文档零规划）；用户质询后补。四阶段 pipeline：实施→自审查→顾问审查（驳回 5 项：dream apply 缺口/聊天入口缺失/设置页 ScrollView/写路径无确认/轮询残值）→复核全量采纳。交付：UI1-UI4 四屏 + sidebar header item + ⌘K + Settings 面 + memory-write 卡批准→dream.apply 接线（契约下沉 shared，零行为变化）。验证：typecheck 0 / 114/114 / daemon 注册面 19 法实锤 / 审计链完好。详见 p0-log「E 批」节。

---

## 附录 A：自审查记录（两轮复查，2026-11-10）

| 检查项 | 第一轮 | 第二轮 |
|---|---|---|
| Flag ID F01–F33 唯一且各文档一致 | ✅ 发现并修复：§3.1 示例键 `proactive`→`F22`；requires 对齐 | ✅ grep 残留扫描通过 |
| D1–D10 与路线 C 无冲突 | ✅ 发现并修复：D3 补 label 前缀 `bots-plus.bot=`（与上游并存迁移） | ✅ |
| mermaid 语法与正文条目一一对应 | ⚠️ 发现并修复：stateDiagram 节点写法 `s0["…"]` 非标准 → 改 `state "…" as sN`；三图节点/边与正文层表、RPC、里程碑逐一对得上 | ✅ |
| 依赖闭环：无循环、requires 可满足、版本要求有据 | ⚠️ 发现并修复：F29/F30/F32 的 requires 混入非 flag 项 → 改由 doctor 环境检查；requires 链 F25→F24→F33 传递闭环；版本表述统一以 `>=0.15.0` 为准（**v1.3 更新为 `>=0.15.2 <0.16.0`**） | ✅ |
| P0 步骤覆盖骨架全部交付物、每阶段有验收 | ⚠️ 发现并修复：P0 步骤 3 补 `audit.ts`（doctor 依赖审计尾部）；RPC 计数 "8 个"→"6 族 12 法"（**v1.3 再更正为 11**）并联动标题与步骤 2；`learn.capture` 归 P1、`dream.run` 留 P3 | ✅ |
| 路径/命令本机可执行（daemon 0.15.3/node v24） | ⚠️ 发现并修复：vendor 命令原写 `--branch v0.2.0` 与"上游无 Releases/tags"自相矛盾 → 改为 clone→按 npm 0.2.0 元数据定位 commit→checkout 的程序；路径补全绝对路径 | ✅ |
| 许可证边界与 attribution 完整 | ✅（§4.4：MIT 快照保留声明、GPL 只学机制、自有资产不动内部——**v1.2 起更新为"允许加版本化契约，不改核心逻辑"，见 §4.4/B-2**） | ✅ |
| 存储布局与 D5/§3.1 一致 | ✅（bots/<id>/ 目录树与 schema 字段、审计/用量路径与 §3.2/§3.4 一致。**v1.4 布局已再更新：registry/journal/runs 移控制面、workspace/ 子目录为 bot cwd**，见 design §3.1/附录 B-4） | ✅ |

**第一轮修正共 14 处**（1 拼写、1 mermaid 语法、1 命令矛盾、1 步骤遗漏、2 计数/归属、5 框架一致性、2 引用/措辞、1 事实性补充）。**第二轮**为全文残留扫描 + 修正处回归核对，全部通过，无新问题。

> **目录重组（本文件拆分）后的检查**：编号文档内部保留原 § 号，跨文件引用已改为〈01/02/03/execution §N〉形式；原 README 单文件版经两轮审查的全部修正已逐字带入对应文件，未引入新差异。

---

## 附录 B：v1.1 变更记录（2026-11-10）

- **来源**：DeepSeek v4.1 Flash 备选方案全面评估（评估对象原文存档 `sources/deepseek-v4.1-flash-proposal.md`；核查依据：paseo.sh/docs/plugins/hooks.md 官方钩子表 + web 查证 + 本地插件清单 + sources/scout-1~4）。
- **用户决策**：采纳范围 = 全按推荐执行；D-1 = 选项 1（P2 手动 → P3 默认开）。

**采纳落地**：
- A1 敏感级三级（safe/moderate/sensitive）+ `(tool, 参数模式, botId)` 策略粒度 → F10 细化（design §3.4）；
- A2 diff 预览强制写回（F26 硬闸门）；A3 `dreamModel` 廉价专用模型（schema 增字段）；A4 触发语义（>24h 且空闲 >30min，`agent.close.after` 标记）→ design §3.8；
- A5 固化管线改四档量化规则（阈值按单用户修正：晋级需 ≥8 样本且 7 天留存 >60%；30 天首评、60 天复评）→ 03；
- A6 矩阵增「30 天核心指标」列（03）；
- B1 auto-deny 可选默认关（`respondToPermission` 自动应答路径，design §3.4）；
- B2 **timeline 恒空勘误**：hook payload 的 `timeline` 已废弃，取历史走 SDK（上游 issue #7 根因）→ design §3.4/§3.8；
- C2 替代：`providerOptions` 透传（原生沙盒档位，F03，schema 增字段）；
- E 注记：钩子名勘误（0.14 `server.addHook` 现行名 `agent.turn.before/after`、`agent.permission.before/after`）；`toolPolicy`/`systemPrompt`/`metadata` 原生能力注记（design §3.4）；
- 新增 **F34 Nightmare**（手动 `/nightmare`，默认关，P3；与 F18 分工：F18 出修复脚本提案、F34 出经验教训记忆）；矩阵 33→34；RPC 增 `nightmare.run`。

**不采纳（含理由）**：
- C1 长命令超时转后台（harness 已内建后台任务；插件 fork 进程在 Paseo 视野外不可观测；来源数值无出处）；
- C2 原案外部沙盒 env 重定向（技术不成立：env 注入不能把 CLI 执行搬进容器）；
- C3 静默模式（observatory 重叠；soul 提示词约定等效；transformer 仅渲染层）；
- C4 任务板/自适应汇报（observatory+原生 tasks 三重重叠；无量化依据）；
- C5 Bot Room/Router 独立特性（其 A/B 评估框架与"权限前置硬编码"原则吸收进 F24/F25 设计约束，机制不引入）；
- B3 `relay`/`daemonId` 字段预留（YAGNI；hostId 已覆盖；mesh 成熟后走 schema v2）。

**估算**：P2 5–7、P3 9–13，总计 26–39 人日；风险表增 R11（LLM 固化错改）。

**待验证声明存档**（来自 DeepSeek 方案，未采信）：引用来源 `agentlobbies`/`OpenLobby`/`lau-agent-dream` 未能核实（web 搜索仅命中无关游戏项目）；dsh-superagent "5s 转后台/30min 上限、router/worker 双包" 未在我们证据中找到出处。

**v1.1 自审查**（同日，全局扫描 + 语义抽查两轮）：估算加法（26=3+6+5+9+3，39=5+9+7+13+5）、F34 五处分布、F26 晋级四处口径、mermaid 四块、34/33 分布均通过；发现并修正 5 项——① FlagDef 缺 `metrics` 字段（与矩阵指标列闭环）；② §3.2 固化管线旧口径与 03 四档规则漂移 → 收敛为引用 03 单一事实源；③ §3.8 Prune 行漏"90 天无引用归档"；④ execution §4.1 F33 行残留旧名 `session_open` → 改 `agent.open.before`（版本要求随 addHook API 修正为 ≥0.14，仍被 requirements ≥0.15.0 覆盖）；⑤ 01 §3.1 上游旧钩子名补"现行名见 design §3.4"指引。复扫干净：★RPC 6 族、34 行 metrics 列无空缺、旧口径 0 残留（01 上游历史事实描述保留旧名并注记；附录 A 为 v1.0 历史记录，F01–F33 表头按当时事实保留）。

---

## 附录 B-2：v1.2 变更记录（2026-11-10，advisor 审查驱动）

- **来源**：`/paseo-advisor` 全面审查——advisor agent `e58ed4fb-8b1f-4c91-8070-d9520689f1bd`（codebuddy-code/deepseek-v4.1-flash，max，fullAccess）；其审查报告全文存档 `sources/advisor-deepseek-v41-review.md`。**我方对四个承重论断做了实证复核（4/4 通过）**：① paseo-bots 0.2.0 本地源码完整在盘（更正 local-baseline"空目录"误判——系我方 find 过滤器错误）；② paseo-im design.md:184"Target 去掉 bots profile｜首版不集成外部插件"；③ observatory 私有数据目录自述+`server/schedules.ts:21`"The plugin SDK has no schedules API"；④ SDK contracts 无插件间调用面。
- **用户决策**：B1=改自有资产加版本化契约；B2=daemon client 直连；v1.2=全量修订。

**阻断修正**：B1 → §3.5 三桥表重写（paseo-im 版本化 target + observatory 版本化只读导出 RPC，双向契约测试，P0 spike 定稿，fail 降级手动 target）；B2 → §3.3 铁律 5 启动模型（daemon client 直连，验收=重启且 App 未开 routine 照触发；**PaseoApi 无 schedules 命名空间**，§4.1 F05 行同日更正）；B3 → §3.1 存储布局重写（控制面/数据面分离、bot cwd=Paseo workspace、audit 哈希链、**明示逻辑隔离非安全隔离**）；B4 → §3.4 v1.2 注记（唯一拦截点+三绕过面 clamp+per-bot 投影点=自建 agents.create+fail 语义诚实化+open.before 死锁坑+F33 注入名 `bots-plus`）。

**D3/数据模型修正**：bot=配置记录（非 agent）；bot→workspace→N chats+primaryChatId；schema 拆 provider/model、增 schemaVersion/workspaceId/primaryChatId；journal 拆分（memory/.journal.ndjson KEEP=200 与 logs/chats/ 分离，沿上游 server/journal.ts）；settings 镜像删除（避免双真相）；memory/pitfalls/ 补入 §3.1；D10 改 golden fixture 口径。

**规则冲突消解**：F18 拆"副作用前自动重试/副作用后人工"（状态机+铁律 3 同步）；webhook 限流补齐（10/min、≤3 并发、256KB、48k）；F26 触发改 turn.after+空闲计时（弃 close.after）；F34 requires=F04+F17+注入点明确；F23 拦截点移交 paseo-im（requires=F20）。

**安全/矩阵修正**：F08→F11、F09→F11 审计依赖边；F23→F20 联动；F03 关闭行为="回退默认模型"；F10 开启时 clamp 放宽审批的 providerOptions。

**计划修正**：RPC 6 族=**11** 法（原 12 系误计）；DAG 同步 5–7/9–13（原未随 v1.1 更新）；P0 重定义为 **5 spike+walking skeleton**（原 gate 测了 P1 的 F05、且聊天往返是最不危险路径）；回退="fork+0.15 移植（另估 3–5 人日）"，并记录 fork 拒绝的真实理由是产品/架构而非兼容（上游旧钩子 alias 存续至 2027-04-30）；requirements 改 `>=0.15.2 <0.16.0`（>= 接受未来 breaking+对齐 paseo-im）；vendor 改 `npm pack`；估算 P0 3–5→5–8、合计 28–42、**建议 +30–50% buffer（36–63）或 MVP=P0–P1（11–17）**；风险表增 **R12–R17**（桥契约漂移/事件丢失/逻辑隔离/审批疲劳/数据丢失/旧数据迁移），R18（指标不可计算）标记已关闭；R3 缓解改 observatory provider usage。

**成本注记**：上游测试 vitest→node:test 转换、i18n Unreleased API、`build` 字段（沿 paseo-im npm ci 模式）已记入 §3.7。

**v1.2 补充决策（同日，用户拍板）**：插件落盘**独立 repo** `$BOTS_PLUS_DIR`=~/paseo/paseo-bots-plus（非 paseo-plugins 单仓子目录）。理由：独立 git 历史/发布/回滚（顺带回应 advisor"实验分支无策略"欠设计点）；工程约定仍沿 paseo-plugins 系（node:test、i18n、双 tsconfig）。P0 步骤 1 改为 `git init` 建仓；授权边界与 README D9/下一步同步更新。

---

## 附录 B-3：v1.3 变更记录（2026-11-10，advisor 第二轮复核驱动）

- **来源**：同一 advisor（`e58ed4fb`）对 v1.2 的复核报告（存档 `sources/advisor-deepseek-v41-review.md` 复核节）。verdict：**修 5 项后可开工（P0），不需重设计**；原始目标六项满足。
- **用户决策**：v1.3=全修（P0×5+P1×4）；P1-1=选项 a（bot workspace=数据目录）。

**P0 修正**：P0-1 三处 B1 旧口径（execution §4.4"不改内部"/README D6"零新建"/01 §3.4"直接复用"→ 改"复用+版本化契约"）+ spike① 前置（两 repo 授权/契约版本 `bots-contract/v1`/发布协调/不动运行渠道）；P0-2 架构图 `schedules/heartbeats` 节点 → `daemon client 直连`；P0-3 时序图重画（**插件只应答权限、不执行工具**，permission.after/turn.after 对账）+ 旧"create.before=soul 注入点"注记改写 + clamp 三条规则（modeId/preapproved/approval_policy）；P0-4 README/DAG 回退口径统一为"spike①/② fail → fork+0.15 移植"；P0-5 bot.json 增 `revision`（乐观锁）+ §4.1 F01 行版本改 ≥0.15.2 + `agents.list` label 过滤能力补入。

**P1 修正**：P1-1 选项 a（bot cwd=`bots/<id>/` 数据面，F04/F26 文件可达性恢复；控制面分离保留；隔离声明按选项 a 精确化+哈希链威胁模型明示）；P1-2 undo 统一 KEEP=200；P1-3 §3.2 事件口径对齐 03 + `effective` 闭包；P1-4 run record 增 `writeOccurred`（F18 判定机制）+ P1 验收补"先写后失败"用例。

**其他**：spike④ 加静默丢 turn.after 注入测试；spike① 前置授权；P0 人日 5–8→**8–12**（合计 **31–46**；计划口径 40–69 或 MVP 14–21）；R18 改"采集器待实现"；P3 验收补 15 任务对照；F23 target 携带 `sensitiveCheck`；F26 90 天补 `lastReferencedAt` 采集；01/README 三处 stale 清理；README 版本 bullets 合并；文档卫生（02 引用约定 v1.2、门禁 CI 措辞、fail-closed 注记、附录 A 注记）。

** advisor 报告采纳中的澄清**：其"v1.1 估算没变"不完全准确（v1.1 已 24–37→26–39），但日历门与 client 骨架论点成立，已按其建议加 buffer 口径；附录 A 历史数字按当时事实保留并加"后续更正"注记。

---

## 附录 B-4：v1.4 变更记录（2026-11-10，advisor 第三轮复核驱动）

- **来源**：同一 advisor 对 v1.3 的第三轮复核（报告全文追加存档 `sources/advisor-deepseek-v41-review.md` 复核三节）。verdict：**修 1 项 P0 阻断后可开工；另有 1 项 P1 阻断**；9 项主项 7 OK / 2 部分；其余为文档卫生。
- **P0 阻断（存储边界）修复**：v1.3 选项 a 把 `bot.json`/`memory/.journal.ndjson`/`logs/routines` 留在 bot cwd 内——bot 文件工具可改 flags/alwaysAllow/providerOptions/soul（绕过 F08/F10/clamp）、可重写 writeOccurred/undo（advisor 指出上游特意把 journal 放 bot 目录外，v1.3 属回归）。**v1.4 布局**：`registry/<botId>.json`、`journal/<botId>.ndjson`、`runs/<botId>/...` 移入控制面；`bots/<botId>/workspace/` 为 bot cwd，仅含 memory（可编辑=设计意图）、pitfalls、`.refs.json`（lastReferencedAt 载体，v1.4 定）、聊天日志。
- **P1 阻断（writeOccurred 盲区）修复**：F09 预批写工具不经 permission.before，原"policyGate 置位"漏记。改为**三层置位**：permission.before 应答置位 + permission.after 对账核销 + turn.after 从 SDK history 扫描写类工具兜底；P1 验收加"预批写工具"变体用例。
- **文档卫生（advisor 第 3–9 条）**：v1.2 clamp 旧句标"已被 v1.3 三条取代"；README 标题/版本 label 改 v1.3（演进史追加第三轮）；README 导航 R18 行同步"采集器待实现"；TL;DR P0 措辞改"5 spike+skeleton"；下一步授权补 paseo-im/observatory 两仓；`bots.update`/R8 乐观锁字段名统一 `revision`；execution §4.1 F17/F20 行同步版本化措辞；附录 A:147 加契约注记；附录 A:148 加 v1.4 布局注记；01:65 区分上游 settings history 与 undo journal；02 身份模型括注路径随 v1.4 更新；03 标题区加"v1.3 沿用本表"注记。

**终审（同日，advisor）**：**可开工**——v1.4 可作为 P0 基线。两处非阻断残留已入文档待办（`.refs.json` P3 前移控制面——**✅ 已销账（2026-11-19）：refs/<botId>.json 控制面在产，design §3.1/§3.8 同步**；02:124"不可达"措辞已改"不在 cwd 内"）；P1 两条实现约束已写入 §7 P1 范围（分类表同源/全 turn 扫描/R13 同扫）+ 验收第三变体（丢 turn.after）。P0 已开工：步骤 0 vendor 完成（npm pack @oliexe/paseo-bots@0.2.0 → reference/，127 TS 文件），步骤 1 建仓进行中。

## 冻结待触发清单（2026-12-09）

| Flag | 冻结原因 | 触发条件（何时解冻） |
|---|---|---|
| **F28 路由器** | **本体未实现 + 部分宿主限制（2026-12-27 窄化修正）**：路由器逻辑未写（在 `UNIMPLEMENTED_FLAGS`、默认关）；切模型/档位在**低层 `DaemonClient`** 其实已有（`setAgentModel`/`applyAgentConfig`，上游 `daemon-control.ts` 已用，带 `features.agentConfigApply` 门控），早前「宿主无切模型 API」系只查了高层 `PaseoApi`；但 `systemPrompt` 仍不可运行中改，且 ACP 系 `mcpServers` 运行中不可改 | 拍板「仅切 model/档位（随下次 session open 生效）」路由语义并落地路由器本体（+L1/L2 测试）；若要同步改 systemPrompt 仍需上游 API 或新建 chat |
| F22 晨报 | 需真实信噪比样本（分诊准确率/误报率）才能定阈值 | F15 固化管线首评（≥30 天 usage）+ 分诊人工标注 ≥20 条 |
| F27 主动触发器 | 触发源未定（文件变化 / observatory 停因 / agent 在线状态）——先选源再实现 | 产品拍板触发源；observatory 停因桥（F17）稳定产出 ≥2 周 |
| F30 Composio | 外部 SaaS 凭据与 relay 账号模型 | 有可用 Composio key + 账号绑定方案 |
| F32 跨 host | 需第二台已注册 host | 多 host 环境就绪（≥2 host 且 relay 互通） |

> 依赖面核验（2026-12-09）：本插件在 daemon **0.20.3** 实机全量跑通（reload/smoke/自验收）；0.20.3 的 30 个命名导入全部存在，`PaseoAgentCreateOptions`/`PaseoWorkspaceAgentCreateOptions`/`PaseoAgentConfig`/`ref()/send()/respondToPermission` 与 0.18.1 **逐字一致**。devDep 保持 0.18.1（下界），requirements `>=0.18.0` 维持。全量 tsc 对 0.20.3 类型未执行（symlink 复制 react-native 类型图致 OOM），以「符号存在 + 关键签名 diff + 实机运行」替代。
