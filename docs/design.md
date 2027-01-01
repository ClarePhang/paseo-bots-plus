# 02 · 架构与设计细节（design）

> 引用约定：本文保留方案 v1.0 的 §2–§3 原节号；文内 "01/03/04" 指本目录其他编号文档；"sources/" 指原始证据存档。配套：flags.md（28 项矩阵，v1.2 + D1-A 退役）、execution（依赖/工作量/执行）。

## 2. 分层架构

```mermaid
graph TB
  subgraph CLIENT["client/ — App 界面（RN 原语，桌面+移动+主题色）"]
    UI1["Bots 面板 / 详情 / 聊天"]
    UI2["Flag 设置（全局 + bot 级）"]
    UI3["提案卡 / 审批卡 / 结果卡"]
    UI4["Doctor 页（flag 状态/依赖/审计尾/熔断）"]
  end
  subgraph SERVER["server/ — daemon 子进程（唯一写者，D5/D8）"]
    S1["registry：bot CRUD / 导入导出（上游兼容）"]
    S2["flagEngine：解析 / 用量计数（F15）"]
    S3["scheduler：routines（F05–F07）"]
    S4["executor：label 会话（F02/F03）"]
    S5["memory：MEMORY.md + 日志 + undo（F04）"]
    S6["policyGate + approvals：分类→审计→动作（F08–F11）"]
    S7["bridges：paseo-im / observatory / webhook（F17/F20/F21）"]
    S8["library：技能/MCP + SHA 评审门（F12/F13）"]
    S9["doctor：自检（F16）"]
  end
  subgraph SHARED["shared/ — zod 契约（client+server 共用）"]
    Z1["BotSchema v1 / FlagDef / RPC 契约 / 事件"]
  end
  subgraph PLAT["Paseo 平台（实测 daemon 0.15.3=历史快照；生产 0.16.1 见 §3.13）"]
    P1["agents + labels"]
    P2["daemon client 直连<br/>(paseo.pid + local-credential)"]
    P3["workspaces / terminals"]
    P4["MCP 注入（Paseo 工具）"]
    P5["插件 SDK：defineSettings / RPC / 生命周期钩子"]
  end
  subgraph OWN["自有资产（桥层隔离 + 契约测试，D6）"]
    O1["paseo-im：12 渠道"]
    O2["agent-observatory：停因 / 需要处理"]
    O3["ai-memory：显式读写"]
  end
  CLIENT -->|"RPC（zod 双端校验）"| SERVER
  SHARED -.-> CLIENT
  SHARED -.-> SERVER
  S3 --> P2
  S4 --> P1
  S4 --> P3
  S6 --> P4
  SERVER --> P5
  S7 --> O1
  S7 --> O2
  S5 --> O3
```

**层职责与边界**：

| 层 | 职责 | 禁止事项 |
|---|---|---|
| client/ | 界面渲染、flag 设置 UI、审批交互 | 不直接碰文件/凭据；不跑调度逻辑 |
| server/ | 全部状态写路径（唯一写者）、调度、审计、桥接 | 不绕过 policyGate 执行任何动作 |
| shared/ | zod 契约与纯值 | 不 import Node/React 运行时 API（平台 SDK 边界规则） |
| bridges/ | 对自有资产与外部面的适配 | 桥层故障不得拖垮核心环（异常吞掉+doctor 上报） |

---

## 3. 设计细节

### 3.1 数据模型与存储布局

**bot 数据模型 v1（YAML 示例；`=` 标注与上游 0.2.0 字段对齐，`←` 标注新增）**：

```yaml
id: bot_trend
name: Trend Scout
title: 每日情报采集              # = 上游 title
description: 长简介，进 agent prompt   # = 上游
avatar: { seed: trend, palette: 3, shape: rounded, imageUrl: null }  # = 上游
hostId: null                    # = 上游（多 host 时 bot 跑在哪台 daemon）
provider: custom-gateway            # = 上游 provider（与 model 分离，D10 一一对应）
model: glm-5.3-flash              # = 上游 model
schemaVersion: 1                  # ← v1.2：bot.json 结构版本（迁移依据）
revision: 0                       # ← v1.3：乐观锁写版本（bots.update 校验用；与结构版本 schemaVersion 分离）
workspaceId: null                 # ← v1.2（D3）：bot 专属 workspace（每 bot 一个）
primaryChatId: null               # ← v1.2（D3）：主聊天 id（chat=带 label 的 agent；多聊天见下）
modeId: null                    # = 上游（审批档位）
thinkingOptionId: null          # = 上游
soul: |                         # = 上游 soul；bots+ 追加工作区纪律条款：
  …                             #   报告先落盘 / 数值程序化读取禁凭记忆 /
                                #   同因失败第二次即固化脚本 / 承重声明同轮验证
mcpServerIds: [fetch]           # = 上游（从共享库授权）
alwaysAllow: ["fetch/get"]      # = 上游（精确到 "server/tool" 的免批表）
skillIds: [poster-audit]        # 上游兼容保留字段（现行 F12 注入以库级 entry.enabled + 评审通过为准，不按 skillIds 过滤）
apps: []                        # = 上游 Composio toolkit slugs（F30 开时生效）
appRules: {}                    # = 上游（tools: "all"|"read"|[]，account）
voice: { name: null, readReplies: false }  # = 上游（F29 开时生效）
providerOptions: {}             # ← v1.1（F03）：透传 provider 原生档位（Codex sandbox_mode / approval_policy 等）
contactBots: ask                # = 上游（"ask"|"allow"|"off"，F25 用）
dreamModel: null                # ← v1.1（F26）：记忆固化专用廉价模型（与主模型成本隔离）
routines:                       # = 上游 discriminated union，新增两字段
  - id: daily-digest
    name: 日报采集
    prompt: …
    enabled: true
    schedule: { daily: { time: "08:30", weekdays: [1,2,3,4,5] } }
    # schedule 五态：daily{time,weekdays} | interval{minutes:15-1440} | once{at} | cron{五字段} | webhook{}
    resultsChatId: chat_x       # = 上游（结果卡投递目标）
    circuitBreaker: { maxConsecutiveFailures: 10 }   # ← OpenBot（F07）
    lease: { interruptPolicy: manualRetry }          # ← openmuse/OpenDots（F19）
playbooks: []                   # = 上游（triggers + instructions）
cwd: null                       # = 上游
pinned: false                   # = 上游
archived: false                 # = 上游
createdAt: …                    # = 上游
updatedAt: …                    # = 上游
flags: { F22: true }            # ← bot 级覆盖（键=FlagDef.id，F01…F34；仅允许覆盖，不允许新造 flag）
channels: { telegram: { target: "@example" } }  # ← F20 开时生效
```

**身份模型（v1.2，修正 D3 表述；v1.4 路径随存储边界更新）**：**bot = 配置记录**（`registry/<botId>.json`），不是 agent；每 bot 一个**专属 workspace**；每个 **chat = 一个带 `bots-plus.bot=<id>` label 的 agent**；`primaryChatId` 指向主聊天，多聊天（如 routine 结果线程）并存。~~README/01 中"bot=agent"为简写~~（**v1.3 起已废弃**：README D3 行与 01 证据表均已同步修正为"bot=配置记录"）。此模型支撑 F02（工作区）、F25（委派找 chat）、F26/F34（history 归属）。

> **低危扫尾评估批注（2026-11-18，C 批收尾）——provision 孤儿无自动清理**：现状=正常路径不产孤儿（provision 幂等键 `bots-plus-<role>-<id>-<revision>` 同 revision 重复 create 得同一 agentId，不换新 UUID）；孤儿仅来自人工清 `primaryChatId` 重 provision 等非正常路径（11-11 审查「孤儿实锤」已被 advisor 修正口径：清理机制缺位为真、「实锤」标签不成立）。**评估**：自动删除=破坏性动作，须走审批面（铁律 3/审计先于动作），成本≈doctor 孤儿清点+审批卡清理流 0.5-1 人日；收益=agent 列表/磁盘卫生（当前孤儿=个位数实验残留，7 天窗口零实际影响）。**触发条件**：doctor 增孤儿清点且报告非零、用户显式要求清理时立项；未触发前保持现状。

**存储布局（D5：每 bot 一目录；`$PASEO_HOME` = `~/.paseo`）**：

```text
$PASEO_HOME/plugin-data/bots-plus/
  # —— 控制面（服务端专属；**不在 bot cwd 内**——同 UID 下非 OS 级隔离，见 §3.4/下方声明；v1.4 边界修正）——
  settings.json            # defineSettings({id:"bots-plus", scope:"host", version:1}) 托管（botDefaults 等；**SDK 只暴露 read/subscribe，host flag 覆盖不在此**）
  flags.json               # v1.4：host 级 flag 覆盖（控制面自有文件；SDK settings 无写方法）
  registry/<botId>.json    # v1.4：bot 配置记录移入控制面（原 bots/<id>/bot.json；乐观锁 revision + schemaVersion）
  journal/<botId>.ndjson   # v1.4：undo before 快照移入控制面（KEEP=200，沿上游 server/journal.ts——上游特意放 bot 目录外）
  runs/<botId>/<routineId>/YYYY-MM-DD.jsonl  # v1.4：运行记录移入控制面（停因 + writeOccurred；对接 F17/F18/F19）
  library/                 # 技能与 MCP 共享库根目录（技能索引 library/library.json + skills/<id>/，含 reviewedSha 评审门）
  approvals/<botId>/<cardId>.json  # F08 提案卡持久化（含 applyState 幂等重试状态）
  history/<botId>/         # bot 配置 revision 历史快照
  relay.json               # F33 relay 状态 {port, secret}（0600）
  policy.json              # 可选：F10 参数模式/敏感策略规则（不存在=仅默认分类；损坏时 fail-closed 禁自动 allow）
  teams.json               # F24 团队（logo/leadId/memberIds/instructions，沿上游 TeamFile）
  secrets/<id>.json        # 0600；write-only（UI 只见 configured 布尔）
  audit/YYYYMMDD/YYYYMMDD.jsonl   # F11 审计：append-only + 哈希链（prev-hash，防意外/局部篡改；不对抗同 UID 恶意 agent），审计行先于动作
  refs/<botId>.json        # F26 lastReferencedAt（终审决策：控制面，防 bot 改写归档信号；memory 注入/读取时更新）
  usage/YYYY-Www.jsonl     # F15 用量事件（v1.2 扩展 schema，见 03 固化管线）
  decisions-consumed.json  # 审批决策 consumed 去重集（私有，留 dataRoot）
  decisions-notified.json  # 已通知 ref 防线③白名单（私有，修复后留 dataRoot）
  # 跨插件共享契约文件位于 $PASEO_HOME/plugin-data/bots-contract/（契约内共享，非私有数据）：
  #   paseo-im-targets.json（→paseo-im）、bots-plus-outbox.json（→paseo-im 通知）、
  #   paseo-im-decisions.json（paseo-im→ 决策回写）、observatory-export.json（observatory→ 停因只读导出）
  # —— 数据面 = bot workspace cwd（P1-1 选项 a；仅 bot 可编辑内容）——
  bots/<botId>/workspace/
    memory/MEMORY.md       # F04/F26：索引 ≤200 行（dream-skill 策略；bot 可编辑=设计意图）
    memory/topics/*.md     # 主题文件（5 类：纠错/偏好/决策/模式/事实）
    memory/pitfalls/*.md   # F34：雷区地图
    logs/chats/YYYY-MM-DD.md                     # F04 每日聊天日志（bot 侧，可重建）
```

**隔离声明（v1.4，存储边界修正后）**：bot 的 cwd = `bots/<botId>/workspace/`——**只有 memory（F04/F26 设计意图：bot 可编辑）与聊天日志在此**；**registry（`registry/<botId>.json`）、undo journal、run records 为服务端专属，bot 文件工具不可达**（v1.4 修复 advisor P0 阻断：否则 bot 可改 flags/alwaysAllow/providerOptions/soul 绕过 F08/F10/clamp，可重写 writeOccurred/undo）。同 UID 下仍是**逻辑隔离，非 OS 级安全隔离**（带 shell 的 agent 理论上可读 daemon 用户任意文件）——防误读靠边界+护栏，防恶意需后续容器/独立 UID；audit 哈希链不对抗同 UID 恶意 agent（链头可选锚独立 sink/签名，增强项）。

**F12/F13 接线设计（2026-12-09 拍板；实施归接线批，依据 `research/landscape-2026-12.md`）**：
- 技能存储：`library/skills/<id>/SKILL.md`（frontmatter `name`/`description` 必填；name=目录名=id，匹配 `^[a-z0-9]+(-[a-z0-9]+)*$`；description ≤1024）+ 附文件；`meta.json` 在现有 `sha256/reviewedSha/enabled` 上增 `descriptionSha` 与 `origin: manual|import|learn`。
- 评审门：内容 sha 或 descriptionSha 任一与 reviewed 不一致 → 回 pending（防 rug-pull：描述变更即行为变更）；自然语言注入扫描（指令性模式命中**仅告警进评审面、不自动拒**，避免误杀正常技能）；import/learn 产出默认 pending，review 一致后才可 enable。
- 注入（v1）：enabled 且评审门复验通过的技能在 provision（create/send 路径）时同步到 bot workspace `.claude/skills/<id>/`（与宿主 `npx skills add` 同款目录约定；清单 `.bots-plus.json` 只删本插件写入且未被改动的副本；宿主 0.20 已有 `agent.skills.*` RPC 但插件 SDK 未暴露，待其开放后切换）。
- MCP 库（F13）：`library/mcp/<id>.json`（command/url/env 白名单/egress allowlist + pin 版本或内容哈希）+ tools 快照（工具名 + description sha）；任何字段变化 → fingerprint 变 → 回 pending。**v2 一期已接线（2026-12-27）**：按 `bot.mcpServerIds` 授权注入 chat config——库条目须 `enabled` 且评审指纹复核一致；范围限**无秘密子集**（stdio 需 `envKeys` 为空；http 只注入 url、无 headers）。三入口同源：`buildBotChatConfig` 合并进 `mcpServers`（relay 名 `bots-plus` 恒优先、不可被库占用），主聊天与例行在 provision 时带入、delegated chat 每次创建时按 target 授权带入；存量主聊天在 `bots.update`（改 `mcpServerIds`）与 `library.mcp.review/enable` 后经 `agents.ref().setOptions({mcpServers})` 尝试热同步（审计 `library.mcp.sync` intent/result，失败不阻断配置编辑）。**实测限制（2026-12-27，宿主 0.20.3）**：ACP（`codebuddy-code`）的 `mcpServers` 属「会话打开时生效」参数，运行中会话拒绝 `setOptions`（报 `providerOptions.mcpServers: cannot change on a running session; it applies when the agent is opened`）——即 ACP 下**既有主聊天需重建会话/新聊天才生效**，热同步仅对支持运行中改 `mcpServers` 的 provider 有效。创建时注入已在宿主侧落盘实证（`config.mcpServers` 与 `persistence.metadata.mcpServers`）。宿主协议核实 `mcpServers` 支持 stdio/http/sse（旧注「http-only」过时）。**仍待后续**：`envKeys`/http 秘密头接 secrets store（当前含 envKeys 的条目跳过，skip reason `secret-env-unsupported`）。
- RPC/门控：`library.skills.list/add/review/enable/learn`（enable 带 `enabled:boolean` 兼作禁用）、`library.mcp.list/add/review/enable`；全部走 `auditMutation` 双行；F12/F13/F14 off → RPC fail-closed 拒绝（与 M2 flag-off 口径一致）。

**与上游 0.2.0 的导入导出映射（D10，v1.2 修正）**：字段一一对应（provider/model 拆分后与上游 schema 对齐）；上游 `routines[].schedule` 五态 union 原样兼容；导入时新增字段取默认值（circuitBreaker=10、lease=manualRetry、flags={}、channels={}）；导出时丢弃 bots+ 专有字段。兼容层放 `server/compat.ts`，**以上游真实导出样例做 golden fixture**（vendor 后从其源码/设置结构提取，不只自造往返）等值测试。

### 3.2 特性开关框架（D4，F15，F16）

```ts
// shared/flags.ts
const FlagDef = z.object({
  id: z.string(),            // "F01" … "F34"
  title: z.string(),
  ring: z.enum(["core", "guard", "channel", "smart"]),  // 核心/守护/渠道/智能
  default: z.enum(["on", "off"]),
  requires: z.array(z.string()).default([]),  // 依赖的其他 flag（仅 flag id）
  riskLevel: z.enum(["low", "medium", "high"]),
  metrics: z.array(z.string()).default([]),   // v1.1：30 天核心行为指标（取数：usage/audit 事件；清单=03 矩阵末列）
});
```

- **解析序与生效闭包（v1.3）**：`effective = requested && all(requires 的 effective)`——requires 未满足时，即使被显式置 on 该 flag **也不生效**，doctor 报 requiresUnmet（杜绝"关 F11 仍跑 F08/F09"）。
- **requires 语义**：启用带未满足依赖的 flag 时**不自动级联开启**（fail-closed），doctor 报告缺口 + UI 提案卡提示，由用户显式开启依赖。
- **kill-switch 语义**：OFF = 代码路径完全不启动（不建定时器/订阅/端口，不注册桥），数据保留。
- **flag off 语义落地（2026-11-30 M2/M3；2027-01-02 复核更新）**：F11 **锁死**（显式 off 被 flags.set 拒绝——审计先于动作铁律优先于矩阵 off 语义）；F15 off 不写 usage JSONL、F17 off 不读 observatory 停因桥；F01 off 锁定身份/Soul/Playbook 编辑器、F08 off 使提案卡 propose/decide fail-closed（`E_F08_OFF`）；6 个未实现占位 flag（F22/F27/F28/F30/F32 及语音项）已于 2026-12-30 退役出矩阵（`doctor.unimplementedFlags` 现恒为 `[]`）。
- **用量事件（F15，v1.3 对齐 03 schema）**：按 03「固化管线」的事件 schema 写 `usage/`（`event: enabled|triggered|disabled|metric` 等）；**判定规则以 03 固化管线为单一事实源**（30 天首评/60 天复评；四档量化；F26 预排晋级含 15 任务对照）。
- **doctor（F16）**：`doctor.run` RPC 返回 `{ flags: [{id, effective, source, requiresUnmet}], auditTail, circuitStates, bridgeHealth }`；UI 呈现 + JSON 导出。
  - **低危扫尾评估批注（2026-11-18；11-18 advisor 事实更正）——doctor.run 的 `botFlags` 固定传 `{}`**：doctor 的 flags 视图只反映 host 级 effective，bot 级覆盖不进报告（advisor 11-11 低危；同条「bridgeHealth 只看 flag 不看桥实际状态」已随 `9a8a92a` mtime 新鲜度闭合）。**评估**：完整修复=doctor.run 增可选 `botId` 输入+doctor 屏消费（0.5 人日，RPC 契约加性变更）；收益=bot 级覆盖生效时的诊断保真。**现状（生产只读实测更正）**：9 bot 中 8 个已有 bot 级 flags 覆盖（F19/F24/F25/F33），但覆盖值与 host 生效值恰好一致→「报告零偏差」今天仍成立；**触发条件**：首个产生**实际差异**的 bot 级覆盖（覆盖值≠host 生效值）即触发修复。

### 3.3 调度与生命周期（F05–F07，F19）

```mermaid
stateDiagram-v2
  state "Idle 空闲" as s0
  state "Queued 排队" as s1
  state "Running 执行" as s2
  state "Skipped 跳过" as s3
  state "Done 完成" as s4
  state "Failed 失败" as s5
  state "CircuitOpen 熔断" as s6
  state "Disabled 停用" as s7
  state "Interrupted 中断" as s8
  s0 --> s1: 到达触发时刻
  s1 --> s2: 上一轮已结束
  s1 --> s3: skipIfRunning 且上轮未完（F06）
  s3 --> s0: 记 skipped 计数
  s2 --> s4: 正常结束
  s2 --> s5: 出错（停因写运行记录，F17 消费）
  s5 --> s1: 副作用前的失败→F18 自动重试（同因第二次→固化提案卡）
  s5 --> s8: 副作用已发生→转人工（无隐式重试）
  s5 --> s6: 连续失败达 10 次（F07）
  s6 --> s7: 自动停用 + 提案卡通知
  s2 --> s8: worker/daemon 崩溃，租约失效（F19）
  s8 --> s1: 人工 Review 后显式 Retry（无隐式重试）
  s4 --> s0
```

**五条铁律**（来源标注）：
1. **skip-if-running（单飞）**：所有触发源（scheduled / manual `runNow` / webhook / retry）对同一 `(botId, routineId)` 共享互斥与单飞占位——上轮未结束时跳过（F06 skip 或 `agent-busy`），webhook 不豁免单飞（并发受 webhook 入口限流 ≤3 约束，但不并发跑同一 routine）。F06 关闭时关闭 F06 跳过语义，互斥/单飞安全占位仍防同一运行态并发写。
2. **熔断**：连败 10 次自动停用 + 提案卡；频率下限 15 分钟、每 bot 上限 20 个 routine（OpenBot 三参数，F07）。
3. **无隐式重试**：不确定结果的外部写入后绝不自动补写；崩溃 → Interrupted，人工审阅副作用后显式 Retry（openmuse/OpenDots，F19）。**F18 自动重试仅适用于未产生副作用的失败**（v1.2 消解与铁律 3 的冲突）；**判定机制（v1.4 三层设计；11-19 全量审查收敛口径：现行=①②两层，③条件性）**：① policyGate 在 permission.before 应答写请求时置位；② `permission.after` 对账逐条核销；③ `turn.after` 从 SDK history 扫描本回合写类工具兜底——**仅 grants 投影 provider（claude/codex/opencode，executor supportsToolGrants）+F09 写白名单组合需要**；生产 fleet 全 omp（不投影 grants，写类必经 permission 事件→①②覆盖），③未实装、实装排期见 p0-log 11-19 节。F18 仅在 `writeOccurred=false` 时自动重试，否则转 Interrupted/人工。
4. **租约**：每次运行持租约（executor 内存 + 运行记录落盘）；daemon 重启后从运行记录恢复状态判定，孤儿运行标 Interrupted。**权限等待超时（2026-12-27）**：除 30min 租约兜底外，若本 run 持有效内存占位且 run 开始后有未完结权限请求持续超 `permissionWaitTimeoutMs`（默认 5min，<=0 禁用）→ tick 将其提前对账为 `interrupted`（`permission-wait-timeout`），回收 `pendingByAgent` 单飞占位、写审计 `scheduler.permission-wait-timeout`；不计熔断失败、不自动重试，晚到的 `turn.after` 因状态已非 running 被忽略。无权限请求的长思考 turn 与插件 reload 后无内存占位的 run 均不受此项影响（交 30min 租约）。
5. **启动模型（v1.2，B2 决策）**：scheduler **不依赖 App 连接**——插件加载即以 daemon client 直连（读 `paseo.pid` + `local-credential` 建长连，沿 paseo-im `server/daemon.ts` 先例；PaseoApi 无 schedules 命名空间，F05 为插件自建 tick）。**验收基准：daemon 重启且 App 未打开，routine 到点照触发**。

> **低危扫尾评估批注（2026-11-18）——pending 归属 per-agent 残余**：B 批 `turnStarts`+`preTurnId` 归属判定已大幅收敛（advisor 二轮放行口径），残余窗口=**用户 turn 恰在 dispatch 后立刻结束**的极窄竞态；`primaryChat` 复用架构（bot 主聊天同时承载用户对话与例行）下**不可根除**。**根治**=例行专用 chat 迁移（`routineChatId` 已实装、增量迁移路径在——C 批③「已有主聊天只补例行」）。**成本**=窗口 bot 补 `routineChatId` 一次操作+回归验证（半天级）；**收益**=F15 归因口径精确化+竞态消除；**触发条件**=11-17 复盘已排「P4 固化前完成」（迁移改变 F15 归因口径，必须在采集口径固化前落地）。本批不迁移（迁移本身归主线排期，非低危扫尾）。**2026-11-19 更新**：迁移工具已实装 `scripts/migrate-routine-chat.mts`（候选条件=!archived && primaryChatId && !routineChatId && 有 enabled routine；dry-run 缺省/--apply 显式；审计 `routine-chat.migrated` intent/result 双行；F33 on 时复刻 relay per-chat 注入）；lv 实验 bot 全链验证通过，生产 bot_window_probe 迁移命令与回滚落 p0-log（待主线执行）。

### 3.4 安全与治理（D8，F08–F11，F23）

```mermaid
sequenceDiagram
  participant B as Bot 工具调用（经平台）
  participant P as Paseo 平台
  participant G as policyGate（bots+ 插件）
  participant A as 审计 JSONL
  participant U as 用户（审批卡 / 平台审批 UI）
  B->>P: 工具调用需审批
  P->>G: agent.permission.before（notification）
  G->>G: 读写分类+敏感级（未分类一律按 write）
  G->>A: 先落审计行（应答前）
  alt read 且在 alwaysAllow 白名单
    G->>P: respondToPermission(allow)
  else write / sensitive / 未知工具
    G->>U: 审批卡（Allow once / Always allow 到 server/tool / Refuse）
    U->>G: 决定（Always allow 写入 F09 白名单）
    G->>P: respondToPermission(用户决定)
  end
  P->>P: 平台执行动作（**插件不执行工具**）
  P->>G: agent.permission.after / turn.after（对账信号）
  G-->>A: 结果回写审计
  G-->>B: 结果进入回合（结果卡走 resultsChatId）
```

> v1.3 重画：插件**只应答权限、不执行工具**——唯一拦截点= `agent.permission.before` + `respondToPermission`；执行与回执都是平台行为，bots+ 经 `permission.after`/`turn.after` 对账。旧"run 级 policyGate 直接执行"图作废。

- **fail-closed（策略判定层）**：缺配置/缺策略/规则报错一律拒绝（OpenBot 语义）；**执行层例外见下方 v1.2/v1.3 注记**——插件关闭/报错时请求留 UI 人工处理，预批工具照常执行。
- **提案卡（F08）**：bot 在聊天中提出修改 bot/团队/routine/技能/MCP 时，生成提案卡，**批准前不生效**；批准/驳回本身写审计并回执到聊天（上游 issue #5 的修复）。
- **secret write-only**：token/secret 存控制面 `plugin-data/bots-plus/secrets/<id>.json`（0600），UI 只见 configured 布尔；值**永不写入 prompt/agent 上下文**、不进审计（审计自动脱敏）。同 UID 文件系统可达性见 §3.1 隔离声明（逻辑隔离）。
- **记忆域隔离（设计意图 + 逻辑隔离）**：记忆文件严格 per-bot + per-workspace（opendreams 跨项目污染 −20pp 实测教训）；v1.3 选项 a 后 memory 即 bot workspace 内文件（bot 可编辑，F04/F26 依赖）；跨 bot 读取靠目录分离——逻辑隔离，非 OS 级边界。
- **F23 出站敏感信息检查**（默认关；**v1.2 移交 paseo-im 发送侧承载，v1.3 删旧扫描表述**）：bots+ 经版本化 target 下发 `sensitiveCheck` 开关与规则（密钥形态/内网地址正则+熵扫描），paseo-im 发送前执行并回执拦截事件（拦为提案卡）；观察误报率后再默认开。

**v1.1 注记（吸收 DeepSeek 备选方案，评估结论见 execution 附录 B）**：

- **风险三级与策略文件**：读写二分上叠加 `sensitive` 档；可选策略文件 `$PASEO_HOME/plugin-data/bots-plus/policy.json`（`policyFileSchema` 校验，strict）格式：`{ rules: [{ tool, paramPattern?, botId?, cls: "read"|"write"|"sensitive", respond: "allow"|"ask"|"deny-annotate" }], autoDenySensitive?: boolean }`。规则按数组顺序首条命中：`rule.tool` 匹配工具名或 `server/tool`（精确或 `*` 通配），`paramPattern` 在提供工具入参时匹配序列化后的 `request.input` JSON（≤32KB，不入审计/日志），未提供入参时回落匹配工具名/`server/tool`。文件不存在=仅默认分类表；文件损坏/校验失败 fail-closed 关闭自动放行（全落人工 `ask`）并写 `policy.load-error` 审计。
- **auto-deny（可选，默认关）**：策略规则 `respond: "deny-annotate"` 或 `autoDenySensitive: true` 命中 sensitive 规则时，插件经 `respondToPermission({behavior:"deny"})` 自动拒绝（先写审计再应答，不推远程代批、不中断 turn）。即使规则声明 `respond:"allow"`，自动放行也仍仅限 `F10` 开启 + `cls==="read"` + bot `alwaysAllow` 含 `server/tool` 白名单（显式 `respond:"ask"` 可压过白名单自动放行，规则永不放大写/敏感工具自动放行权）。
- **钩子名勘误（P1 实现依据）**：以 paseo.sh/docs/plugins/hooks（0.14 起 `server.addHook` API）为准——现行名 `agent.turn.before / agent.turn.after / agent.permission.before / agent.permission.after`；上游 paseo-bots 用的 `turn_started/turn_ended/permission_requested` 是 0.9.2 旧名。**`agent.turn.after` 的 `timeline` 字段已废弃恒空**，取历史一律走 SDK——上游 issue #7（routine 卡正文恒空）即此根因。
- **平台原生能力注记（v1.3 改写）**：`agent.create.before` 只能改**调用方提供**的全局 config（payload 拿不到 bot 身份），**不能按 bot 区分**；per-bot 的 systemPrompt（=soul）/toolPolicy/mcpServers/labels 由 bots+ 自己调 `agents.create` 写入；`agent.open.before` 的 labels 只读、只能改 env/tools/mcpServers；agent/workspace `metadata`（插件前缀键）可冗余存 `bots-plus.bot` 便于诊断。
- **clamp 三条规则（v1.3，F10 开启时全部生效）**：① `modeId`：只允许审批类档位（ask 系），拒绝 auto-allow 类；② `toolPolicy.preapproved`：只允许由 F09 `alwaysAllow` 白名单派生的集合，拒绝任意预批；③ `providerOptions.approval_policy`：拒绝比当前更宽松的值（如 Codex `never`）。三条在创建/更新 bot 的白名单校验中强制执行，spike③ 按此矩阵测试。

**v1.2 注记（advisor 审查后修正，证据见 execution 附录 B）**：

- **唯一拦截点** = `agent.permission.before` + `respondToPermission`。已识别绕过面：`modeId` 预批档位、`toolPolicy.preapproved`、`providerOptions.approval_policy`。**clamp**：F10 开启时，创建/更新 bot 的白名单校验**拒绝放宽审批的 providerOptions**（防"配置关闭网关"）；用 mode×toolPolicy×providerOptions 矩阵测试绕过。
- **per-bot 投影点 = bots+ 自己调 `agents.create`**（写入 systemPrompt/toolPolicy/mcpServers/labels/metadata）。**hook 不是投影点**：`agent.create.before` 拿不到 bot 身份（payload 无 labels）；`agent.open.before` 的 labels 只读、只能改 env/tools/mcpServers。此前"hook 即注入点"的表述以此为准。
- **fail 语义诚实化**：插件关闭/报错时，权限请求留在用户 UI 人工处理（对人 fail-safe）；已被 `toolPolicy` 预批的工具照常执行——"fail-closed"仅指策略判定层。
- **`agent.open.before` 死锁坑**：对正打开的 agent 的写操作（setMetadata/setLabels 等）必须 fire-and-forget + `.catch()`，await 会 30s 超时并使 open 失败。
- **F33 MCP 注入名**：插件注入的 MCP server 不得与内部 `paseo` server 同名（session open 会失败）；`toolPolicy` 的 grant 必须指向已注入存在的 server——注入名定为 `bots-plus`，P0 spike 验证。

**v1.6 归并增补（2026-11-12；来源：proposals-p3.md 稿一/稿三 v2，advisor 裁决）**：

- **clamp ② 修订（F10）**：`toolPolicy.preapproved` 允许来源扩为两类——① F09 `alwaysAllow` 白名单派生集；② bots-plus 只读工具（`bots-plus/list_bots`、`bots-plus/check_chat`）+ `contactBots="allow"` 的 `bots-plus/ask_bot`（审计 `source:"f25-quiet"`）。其余任意预批仍拒绝；仅 supportsToolGrants provider（claude/codex/opencode）投影 grants。**不做 permission 钩子内自动应答**（OMP question kind 无法区分；写类 hook 自动应答=危险路径）。详见 §3.10。
- **clamp ② 复核修订（v1.7，2026-11-13；advisor-2 F25 复核）**：**question-kind 自动应答=合理扩展但三重限定**——① 仅 F09 显式白名单命中（`server/tool` 形态 alwaysAllow，显式意图）；② 仅 **read** 分类（sensitive/write 永不 hook 自动应答，ask_bot 强制询问不变）；③ 应答**必须带 answers 载荷**（OMP select 裸 allow=cancelled；options 不含 Approve → 不自动应答落人工）。工具身份反解限 **title 首行 `Allow tool: <bridgeName>` 精确等值**（禁扫 input/metadata 全文——正文内嵌桥名会误判成 read+F09 放行）。
- **远程审批通道（P2b）威胁模型**：Telegram 侧账号被盗 = **主机工具审批权**（可代批 bot 的写/敏感操作）——防线：① 决策者=paseo-im `ownerPairing.ownerId` only；② 仅私聊/决策专用会话产生决策（群聊忽略）；③ **notified-ref-only**：decisions 只对 outbox 实际发过通知的 ref 生效（bots+ 维护 notifiedRefs，TTL 同卡；未通知 ref 一律拒绝+审计）；④ decisionId/ts/watermark 去重（防重放/乱序）；⑤ 通知带 expiresAt（TTL，建议 24h [INFERENCE]），过期决策拒绝；⑥ 每条决策（含被拒）审计行带 channelUser（脱敏同 F11）；⑦ 通知 allowlist（仅元数据，禁 input/正文/命令文本/工具输出；title 脱敏，红线⑥同源）。落地=§3.5 v1.6 双文件契约 + execution §7 P2b（B1 扩权待用户显式确认）。

### 3.5 渠道与观测集成（D6，F17–F21）

| 桥 | 方向 | 契约（**v1.2：B1 决策=改自有资产加版本化契约**，P0 spike 定稿） | 运维纪律（OpenTag 教训） |
|---|---|---|---|
| paseo-im（F20） | bots+ ↔ paseo-im 双向契约 | **paseo-im 增加版本化 target**（绑定 bots+ 暴露的 chat/agent id，或新增 target kind；**target 携带 `sensitiveCheck` 标志=F23 开关状态**）；bots+ 只注册 bot 会话路由到该 target；**F23 出站检查由 paseo-im 发送侧承载**（bots+ 不自建拦截，F23 机制来源改为 paseo-im） | 多实例同 channel 名 → **启动即报错**（不静默竞速）；生命周期 breadcrumb 日志默认级别可见；双方契约测试入库 |
| agent-observatory（F17） | observatory → bots+（**版本化只读导出（文件契约 bots-contract/）**） | 停因/需要处理事件经版本化只读导出（文件契约）订阅；routine 失败卡带停因（额度/空轮/未收尾/打转/卡住）；**不读其私有 plugin-data 文件** | 桥断开时 routine 照跑，失败原因标记"停因不可得"（降级不阻塞）；契约测试入库 |
| webhook（F21） | 外部 → 127.0.0.1 随机高位端口 → routine | 只暴露 `/health` + `/hooks/<id>`；secret 首次写 0600 `.display` 文件（或经 `webhook.rotate-secret` RPC 轮换一次性返回，审计不含 secret）；**限流沿上游：10 次/分钟、并发未完成 ≤3、body ≤256KB、文本 ≤48k**；HMAC 签名 + 日志脱敏；host F21=监听总开关，bot F21=false 在 HMAC 通过后返回 403 不触发 | 同一 routine 走铁律 1 单飞（不允许多实例并发，重复触发返回 skipped `agent-busy`） |

> **F17 传输勘误（p0-log 11-11 勘误，实证）**：SDK 无插件间 RPC 面——上表「导出 RPC」为 v1.2 原措辞，实际落地=**版本化只读导出（文件契约 `bots-contract/`**，observatory 原子写导出、bots+ 容错读、契约测试入库）；本表措辞已按此收敛。

> **webhook payload 透传（2026-11-18 C⑩ 低危收尾，实装）**：body 文本（HMAC 验证后、≤48k）以 `[UNTRUSTED WEBHOOK EVENT DATA]` 标注块**跟随指令进 prompt**（`scheduler.runPrompt`，上游 0.2.0 `scheduler.ts` runPrompt 同构——OpenMausBot eventPrompt 先例：事件数据标注为不可信、不作为指令执行；截断标注 `[cut at N characters]`；防指令跟随尾注在位）。空 body 不透传（prompt 原样）。**事件不进 `scheduleSignature`**（熔断闩键只含 routine 配置，外部内容不污染闩语义，测试锚定）；正文永不进 breadcrumb/审计（脱敏红线）。

> **低危扫尾评估批注（2026-11-18）——paseo-im 契约回退固定 `targets[0]`（advisor 11-11 L9，跨仓）**：paseo-im `server/routing.ts` `resolveTarget` 第三级=无显式去向的 IM 会话落入 `contractTargets[0]`（排序=registry pinned/name——生产 targets[0]=bot_window_probe 探针）。**守卫点在 paseo-im 消费侧，bots+ 单侧不可修**。**评估**：修=契约条目带显式路由元数据或兜底改「显式绑定必填」（paseo-im 侧 0.5-1 人日，属契约面变更需双仓协调）；风险=新增未绑定会话进首注册 bot。**缓解现状**：审批会话按 P2b 设计走显式绑定（优先级高于兜底）；全部生产 bot 已绑定；兜底仅新渠道未配置时触达。**触发条件**=paseo-im 下一开发窗口纳入；bots+ 侧不动。

> **B1 决策依据**（advisor 审查实证）：插件 SDK 无插件间 RPC/事件 API（`contracts.d.ts`）；paseo-im `Target` 仅 `agent|workspace` 且 design.md 明写"首版不集成外部插件"；observatory 数据私有。两个资产所有权在我方，**加版本化契约是改动最小且不破坏 D6 目标的路径**；spike 失败则降级为"MVP 手动 target + 只读导出文件"。详见 execution 附录 B。

**v1.6 归并增补（P2b 审批闭环双文件契约；来源：proposals-p3.md 稿三 v2）**：contractDir 新增两文件，**各自独立 version 字面量**（不复用 `bots-contract/v1`）：`bots-plus-outbox.json`（`bots-plus-outbox/v1`；bots+→paseo-im：`approval-notify`/`decision-receipt`/`routine-failure`，seq 单调+有界保留 200 条/7 天）与 `paseo-im-decisions.json`（`paseo-im-decisions/v1`；paseo-im→bots+：用户决策，mtime 读取+size 上限，watermark 去重）。**权限（2026-11-13 B1 评估收口）**：两文件 **0600**（decisions=审批权本体；targets/export 现状 644 靠目录 700 兜底可接受，决策文件不得依赖目录兜底）。**发布顺序**：先 schema（bots+ 读方容错，旧 paseo-im 不可见）→ paseo-im 消费发版 → bots+ 开写；paseo-im 回滚不破坏旧两文件。**通知 allowlist**：仅 bot 名/tool/server/risk/ref 短码/命令格式/expiresAt；禁 input 参数/消息正文/命令文本/工具输出；title 脱敏（红线⑥同源）。**审批会话不参与 paseo-im `targets[0]` 兜底路由**（防审批消息误投主聊）。授权面与威胁模型见 §3.4 v1.6 小节。**B1 范围扩展（第三、四契约文件）需用户显式确认，确认前设计先行不动码。**

**P2b 第二步·decisions 回写设计先行（2026-11-13；第一阶段端到端已验证，实收确认；实现待用户发令——触发条件改为「首个真实审批卡通知产生」而非固定一周：窗口 bot 例行 done 不产卡，固定观察期可能 0 样本）**：
- **decisions 契约（`paseo-im-decisions/v1`）**：`{ version, watermark（已消费 decisionId 单调）, decisions: [{ decisionId（ts36+nonce）, ref（审批卡 cardId 短码）, behavior: "allow"|"deny", channel: "telegram", channelUser: 脱敏 sender（hash 前 16）, ts }] }`——**size 上限 32KiB**（超限 paseo-im 拒写新条目并自修剪最旧）；bots+ 读方逐条 `safeParse` 容错（同 outbox）。
- **七防线落点（实现面）**：①决策者=paseo-im 写侧校验 `ownerPairing.ownerId===sender`（不匹配不写文件+breadcrumb）；②私聊 only（chatId===ownerChatId 才写）；③**notified-ref-only**：bots+ 读方校验 ref ∈ notifiedRefs（**bots+ 侧持久化**：outbox 投递成功（watermark 推进的那批）记 notifiedRefs=<cardId, expiresAt>；未通知/过期 ref → 拒+审计 `decision.rejected{reason:notified-ref}`）；④decisionId+watermark 去重（bots+ 读方跳过 seq≤watermark 与已知 decisionId）；⑤expiresAt 过期拒（outbox 条目自带 TTL）；⑥每条决策（含被拒）审计行 `decision.received{ref,behavior,channelUser=hash16}`；⑦通知 allowlist 已在第一步实装。
- **命令语法（paseo-im 写侧）**：owner 私聊回复审批通知消息：`批 <ref>` / `拒 <ref>`（拒需带理由可选尾参，理由不回写文件——仅 Telegram 侧展示）；解析→校验 owner/私聊/ref 形态→append decisions（mtime 写+fsync）。
- **bots+ 读方消费**：30s 轮询 decisions（mtime 变化才 parse）→ 逐条：watermark/去重/notified-ref/expiresAt 四检 → 全过 → `approvals.decideRpc` 代批（**行为=用户本人在场等效**，审计 actor="paseo-im-owner"）→ decision-receipt 回写 outbox（第一步契约已有该类型）→ paseo-im 侧对 ref 回执「已批准/已拒绝」编辑原通知消息。
- **配对 RPC 实装（登记项）**：`im.pairing.start {channel}` → 生成 attempt（nonce hash 64+5min TTL）→ bot 在渠道发配对码；owner 回复配对码 → 校验 → 写 ownerPairing（替换手动 state.json 编辑——P2b 第一步的临时手段退役）；`im.pairing.poll` 供 client UI 轮询渲染。

F18（重试固化）实现：routine 失败 → F17 桥取停因 → 同因（错误签名相同）第二次失败 → 生成"固化脚本提案卡"（把手工修复步骤沉淀为可重跑脚本/技能），沿工作区纪律"同因失败第二次即固化脚本"。

### 3.6 server RPC 契约清单（P0 只实现标 ★ 的 6 族，共 11 个方法）

| RPC | 阶段 | 说明 |
|---|---|---|
| ★ `bots.list/get` | P0 | 列表/详情（含 effective flags） |
| ★ `bots.create/update/archive` | P0 | CRUD（update 带乐观锁 revision） |
| ★ `flags.list/set` | P0 | 全局/bot 级覆盖设置 |
| ★ `doctor.run` | P0 | 自检（§3.2） |
| ★ `compat.importUpstream/exportUpstream` | P0 | 与 0.2.0 冻结快照互通（D10） |
| ★ `audit.tail` | P0 | 审计尾部读取（doctor 用） |
| `routines.runNow/status/webhookUrl` | P1 | 手动运行/状态/webhook 注册 |
| `memory.list/read/write/undo` | P1 ✅（2026-12-09 F04 批；B1 2026-12-27 增强） | 记忆查看/编辑（journal 先于写）/撤销；不加新 RPC：`memory.list` 增 `journal` 摘要列表、`memory.read` 增 `revision`（sha256）、`memory.write` 支持可选 `expectedSha256` 乐观锁、`memory.undo` 支持可选 `entryId` 按条目 CAS 撤销；turn.before/after 对 F04 生效 bot 做磁盘快照 diff 捕获 bot 直接改盘 |
| `memory.logs.list/read/delete` | P1 ✅（2026-12-11 F04 日志面） | 聊天日志 `logs/chats/YYYY-MM-DD.md` 只读浏览 + 按日删除（删除走审计）；写入=调度终态 `appendLog`（RPC 不提供写，避免日志成为第二套记忆写路径） |
| `library.skills.list/add/review/enable/learn`、`library.mcp.list/add/review/enable` | P1 ✅（2026-12-09 接线批） | 共享库 + 双哈希评审门（F12/F13/F14）；`list` 输出附 `reviewCurrent`（当前磁盘/配置是否对得上评审基线，skills 另附 `body` 供评审前阅读正文）；`library.mcp.test` 不设独立 RPC，手动探测见下行 |
| `library.mcp.probe` | P1 ✅（2026-12-27） | 显式手动探测 MCP `tools/list` 工具快照写回库（F13 门控 + 审计；stdio 无 shell、http 限 https/回环，超时/2MB/200 工具上限；写回后指纹变化须重新评审才恢复注入；含 envKeys 的条目暂不探测） |
| `webhook.rotate-secret` | 2027-01-02 审查修复批 | F21 webhook secret 轮换（校验目标为未归档 bot 的 webhook routine；存储层 `ensure`+`rotate`；新 secret 仅一次性返回给已认证客户端，审计载荷仅 `{botId, routineId}` 且不含 secret；配合 bot 详情例行分区轮换按钮） |
| `approvals.decide` | P1 | 提案卡/审批卡处置 |
| `learn.capture` | P1 | F14（`/learn` 入口在聊天侧） |
| `dream.run` | P2 手动 → P3 自动 | F26（D-1 选项 1 路线） |
| `nightmare.run` | P3 ✅（2026-12-09 接线批） | F34（UI：bot 详情「失败复盘」节） |
| `teams.*` | P3a | 团队 CRUD 与 roster（F24；**`bots.askBot` RPC 已撤销**——bot 间委派唯一入口=MCP 工具，见 §3.10） |
| `routines.status` | **P3a 前置** | 例行状态查询（最近 run 结果/consecutiveFailures/circuit；P1 规划项转正，§3.9.2 方案 A 数据源） |
| `runs.tail` | **P3b 前置（第 17 RPC）** | run 历史尾部只读（§3.9.2 方案 C 数据源；实现后进下方全集锚） |
| `usage.weekly` | **P4（第 25 RPC）** | F15 宿主级周聚合 + 评审建议（§3.16） |

**RPC 全集（LD-4 校验锚，2027-01-02 实测 49 法；T 批起 design-check 按此行校验代码↔文档同源）**：`bots.list` `bots.get` `bots.create` `bots.update` `bots.archive` `bots.send` `flags.list` `flags.set` `doctor.run` `compat.import-upstream` `compat.export-upstream` `audit.tail` `approvals.pending` `approvals.decide` `approvals.propose` `dream.run` `dream.apply` `teams.create` `teams.list` `teams.get` `teams.update` `teams.archive` `routines.status` `runs.tail` `usage.weekly` `library.skills.list` `library.skills.add` `library.skills.review` `library.skills.enable` `library.skills.learn` `library.mcp.list` `library.mcp.add` `library.mcp.review` `library.mcp.enable` `routines.retry` `teams.import` `nightmare.run` `memory.list` `memory.read` `memory.write` `memory.undo` `memory.logs.list` `memory.logs.read` `memory.logs.delete` `library.mcp.probe` `library.mcp.secret.set` `library.skills.import` `routines.trigger` `webhook.rotate-secret`（C 批 +approvals.{pending,decide}、E 批 +dream.{run,apply}、F24 批 +teams.*×5、P3b 前置件批 +routines.status/runs.tail、P2b 批 +approvals.propose（管理面发卡）、P4 批 +usage.weekly（F15 周评审）、接线批 +library.skills.*×5 + library.mcp.*×4（F12/F13/F14）、F19 批 +routines.retry、F31 批 +teams.import、F34 批 +nightmare.run、F04 批 +memory.*×4 +memory.logs.*×3、F13 探测批 +library.mcp.probe；2027-01-02 审查修复批 +webhook.rotate-secret（F21 secret 轮换）；`nightmare.run` 已接线（F34 批，2026-12-09））。

### 3.7 工程结构与规范（D9）

> **落盘位置（v1.2 补充决策）：独立 repo**，下文以 `$BOTS_PLUS_DIR` 指代：
> `BOTS_PLUS_DIR=~/paseo/paseo-bots-plus`
> 独立 repo 自带 git 历史/发布/回滚（回应 advisor"实验分支无策略"的欠设计点）；工程约定沿用 paseo-plugins 系（不是其子目录）。

```text
$BOTS_PLUS_DIR/
  paseo-plugin.json        # { "id": "bots-plus", "requirements": { "paseo": ">=0.23.0" }, "icon": "assets/icon.png" }
                           # v1.2：>= 加上界（官方 >= 会接受未来 breaking release）；下限对齐 paseo-im 的 >=0.15.2；
                           # 2026-12-05 起去上界（沿 paseo-im 0.19.1 实证：高下载量插件全部只写下界；直连改宿主加载
                           # server/daemon-client.ts——握手永远匹配运行中 daemon，兼容由门禁 tests/install-shape.test.ts 守护）
                           # 无 build：仅用宿主注入库，安装期不执行 npm ci（见 §3.26）
  package.json / tsconfig.json / tsconfig.client.json   # 双 tsconfig，沿 paseo-im 模式
  index.client.tsx / index.server.ts                    # 双入口，default export contribute + cleanup
  shared/                  # contracts.ts / flags.ts / bot-schema.ts / events.ts
  server/                  # registry.ts / flag-engine.ts / scheduler.ts / executor.ts
                           # memory.ts / policy-gate.ts / approvals.ts / audit.ts
                           # bridges/paseo-im.ts / bridges/observatory.ts / bridges/webhook.ts
                           # library.ts / teams.ts / doctor.ts / compat.ts / storage.ts(原子写+锁)
                           # dream.ts / nightmare.ts（v1.1：F26/F34）
  client/                  # bots-screen.tsx（Bots 面板+Bot 详情）/ approvals-screen.tsx / doctor-screen.tsx
                           # flags-settings.tsx（Settings 面）/ use-rpc-poll.ts（E 批实落命名；原规划 bots-panel/bot-detail/doctor-page 已合并整理）
  tests/                   # 顶层 tests/ 目录：*.test.ts（node --test，假传输注入，沿 paseo-im 门禁）
  locales/                 # en.json / zh-CN.json（i18n 完整性检查入门禁：键集/引用/AST 硬编码扫描）
  docs/flags.md            # 28 项实装 flag 矩阵（早期 34 项与退役方向见 docs/roadmap.md）
```

**门禁**（沿 paseo-plugins 系约定；独立 repo 先跑**本地门禁脚本**，远端 CI 可选）：`npm run typecheck`（双 tsconfig）→ `npm test`（node --test）→ `npm run check:i18n` → `paseo plugin install $BOTS_PLUS_DIR && paseo plugin ls`（要求 running 无 error）→ 冒烟（doctor JSON + 一次聊天往返）。

**v1.2 移植成本注记**：① 上游 21 个测试文件是 **vitest**，D9 要求 node:test——移植需转换（估算已含在 P1）；② 插件**运行时翻译**（defineTranslations）在官方文档标 "Unreleased API"——`npm run check:i18n` 先用自管 locales 方案（沿 paseo-im/observatory 的 `shared/locales` 模式），0.15.3 实测通过后才考虑平台翻译 API；③ 上游测试栈与自家门禁差异在 P1 排期。

**环境前置**（已实测存在；daemon 0.15.3 为历史快照——生产 0.16.1，见 §3.13）：daemon 0.15.3（`paseo daemon status`）、node v24.14.1、paseo CLI、`paseo plugin ls` 可用。
**授权边界（v1.2 更新）**：实施落在独立 repo `$BOTS_PLUS_DIR`（=`~/paseo/paseo-bots-plus`，本 workspace 之外；P0 步骤 1 `git init` 创建），P0 启动前需用户授权在该路径创建仓库；运行期数据只写 `$PASEO_HOME/plugin-data/bots-plus/`（D5 白名单）。

**上游快照 vendor（R9 教训；v1.2 改 npm pack）**：上游无 Releases/tags（landscape §2 / sources/scout-1），**放弃 git clone+找 commit**。程序：`npm pack @oliexe/paseo-bots@0.2.0`（tarball 带完整性哈希，可复现）→ 快照现入库于 `third_party/paseo-bots@0.2.0/`（2026-11-13 自研究仓迁入；MIT，保留 LICENSE 与版权声明；原始解包位置=研究仓 `reference/`，已退役）。旁证：本机已装副本源码完整在盘（`~/.paseo/plugins/paseo-bots/…/node_modules/@oliexe/paseo-bots`，advisor 审查已核实——更正 local-baseline 此前"安装目录为空"的误判）。

### 3.8 记忆固化与失败复盘（F26/F34，v1.1 新增）

- **触发（F26，v1.2 修正）**：`turn.after` 后置**空闲计时**（bot 空闲 >30min）且距上次固化 >24h，由 scheduler 扫描标记"待 Dream"（**弃用 `agent.close.after`**——长驻 chat 可能永不触发）。
- **四阶段流水线（F26，沿 dream-skill）**：Orient（读清单 + shasum 快照）→ Gather（定向 grep：用户纠正/偏好变更/重复模式四类信号，不全量读）→ Consolidate（合并重复、相对日期转绝对、矛盾标注不自动删）→ Prune/Index（重建 ≤200 行索引；**90 天无引用条目归档——`lastReferencedAt` 存控制面 `refs/<botId>.json`（v1.4 曾定 `memory/.refs.json`；前移控制面已完成——B-4 非阻断待办销账），memory 注入/读取时更新**）。
- **写回安全（硬闸门）**：产出 **diff 预览 → 用户确认才写回**；红线：不静默破坏原始证据、不编造事实；模型用 `dreamModel`（廉价专用，成本隔离）。
- **默认值路线（D-1 选项 1，用户已拍板；v1.2 闸门修正）**：P2 仅手动触发：bot 详情「记忆固化（F26）」节的「运行 dream」按钮（`dream.run`；F15 记录触发样本）→ P3 晋级默认开（bot 级可关）：**≥8 次手动样本为必要条件，「固化前后 15 任务对照」为充分条件**（03 固化管线第 4 条；单用户样本不作统计检验声称）。
- **Nightmare（F34，手动 `/nightmare`，requires F04+F17）**：失败/卡住会话的发现走 **F17 observatory 导出或 daemon agents 历史**（SDK 拉 history，勿用 hook timeline）→ 提取雷区地图（反复错误路径 / 误导性工具结果 / 用户纠正方式）→ 写 `memory/pitfalls/*.md`；相似模式再现时的**注入点 = bot 创建时的 systemPrompt 附加段或 MCP 工具**（`turn.before` 不能改上下文）。与 F18 分工：**F18 出"修复脚本提案"，F34 出"经验教训记忆"**。
- **域隔离铁律不变**：固化严格限定 bot 自己的会话历史（opendreams 跨域 −20pp 教训）。

### 3.9 UI 吸收评估：上游设置页 + agent-lobby 像素办公室（2026-11-11，v1.5 新增；v1.5.1 按 advisor 设计审查全量修订）

> 背景：landscape 对 lobby 仅"远期可视化参照"占位（01:105），上游设置页 UI 无吸收规划。两路并行 scout 详评 + advisor 源码抽查后定案。证据：`sources/upstream-settings-ui-scout-2026-11-11.md`、`sources/lobby-pixel-office-scout-2026-11-11.md`（经 advisor 抽查修正 6 处，见文内标注）。**不改既有架构**——E 批的 screen/settings/RPC 门即落点。**本节升级为执行基线的条件：v1.5.1 的 P0 修正已落；排期数字在 11-17 复盘按 F15/窗口数据重估。**

**事实修正（advisor 抽查，v1.5 错误不再沿用）**：
- `useProviders` **不是 SDK hook**——是 vendor 本地 hook（`client/data.ts:58`，基于 `usePaseo()` + `providers.snapshot()`）；吸收=移植 vendor hook。
- avatarSchema **字段同构但非完全同形**：vendor 默认 `"circle"` 且无 `.strict()`；bots-plus 默认 `"rounded"` + `.strict()`——编辑器不依赖上游默认值。
- **bot 有 `workspaceId`**（bot-schema.ts:71，每 bot 专属 workspace）——"bot 无 workspaceId 需退化单房间"前提作废。
- lobby client 直接 `usePaseo()` 订阅（`agents.ref(id).timeline.subscribe` + 订阅型 `agents.list`）；bots-plus client context 同有 `paseo: PaseoApi`——**办公室数据面不需要 server 事件 RPC**， FeedHub 从"建通道"降为"写客户端预算调度器"。
- **timeline append：API 存在但受 plugin session 身份门控**——daemon handler 要求 `clientId` 前缀 `plugin:`（0.15.4 `session.js:6066`），F05 直连用 `clientId:"paseo-bots-plus"`（daemon-client.ts:37）会被拒，且 `DaemonConnection` 不暴露 raw client。README/p0-log 此前"实存→注释修正"措辞已改"**身份门控待验证**"。

**上游设置页吸收结论**：

| 级 | 清单 | 排期 |
|---|---|---|
| ② 纯 UI 直接收（RPC/schema 已支撑） | `controls.tsx` 组件族（**注意：本体 514 行 + 依赖 native/theme/typography/Menu/Tooltip 合计 ≈1286 行**）→ **面板骨架：12 区块分区导航 + settings 搜索 + problems 警告**（缺它则详情页长滚动退化）→ avatar 编辑器 + **voice 下拉/试听** → soul 编辑 sheet（**UI 警告 24KB 预算；服务端上限已落 `max(65536)`**）→ playbooks 表单 → model/permissions 级联（**已落地：useModelCatalog=providers.snapshot 四级级联**）→ routine 表单+pause/resume（**补 circuitBreaker/lease 字段；.strict() 表单须保留完整 routine 对象**；surface cron 守卫错误不静默）→ **Access 组（cwd/alwaysAllow/mcpServerIds/apps 开关；alwaysAllow 编辑器须校验 `server/tool` 形态**——F09 白名单语义）→ bot 卡片渲染器（Avatar 89+shared/avatar 567+shared/pixel 151 行） | **U 批**（见下） |
| ③ 缺契约面 | `system-prompt` 预览（**前提：预览必须与实际组装同源**——bots-plus 当前 systemPrompt=bot.soul（executor.ts:61,78），vendor prompt.ts 依赖 library/paseoTools/Composio/playbooks；先定义组装事实源，否则展示不存在的 prompt）；routine **run-now**（**现 scheduler.runNow 仅 webhook 型（scheduler.ts:325）——先扩展手动触发语义：任何 schedule 手动一次+审计+不消费槽位，或 UI 仅 webhook 型显示**）；runs 历史；memory CRUD+journal/undo（**与 audit.tail 划界**：per-bot 可撤销 diff ≠ 全局审计线）；usage 查询；library 面；History 快照（**server 落盘**：路径=控制面 `history/`、20 条/bot、60s 合并、恢复走 `bots.update`（clamp+审计）、provision 写入不计入） | U 批后分批 |
| ③ 未定清单（**未列项=未吸收**总注） | avatar generate 4 RPC+key 存储 · export/import team（现仅单 bot）· BotDefaults/Presets 存储（需 host 级文档）· command rules（先过 policy-gate 评审） | 待拍板 |
| ④ 不吸收 | settings **单文档聚合存储** · 内嵌 ChatPane · Paseo tools host 开关 · Composio 全家桶 | — |
| **② 实现要求** | **所有编辑器共用 per-bot 写队列**（commit 串行 + `expectedRevision` 冲突重试——否则 12 个编辑器各自撞 409）；modeId/providerOptions 编辑面只呈现 clamp 允许值并回显拒绝错误（F10/F03 语义） | U 批 |

**Timeline 路线（v1.5.1 → **v1.5.2 实测关闭**）**：**go/no-go spike 已于 2026-11-11 实测，裁决 NO-GO**——`websocket-server.js:1216-1223`：`plugin:` 前缀 clientId 只接受于 **daemon 亲自 spawn 的插件子进程 socket**（`pluginSocketIds` 按 ws 内部映射，外部连接恒为 null → 声明 plugin: 即拒"Invalid plugin clientId"；探针实测 hello 被拒）。SDK PaseoApi 层不暴露 append → **timeline 镜像路线关闭**（重开条件：SDK 暴露 append 面或 daemon 放宽外部 plugin 身份）。P4 不再留 spike 工时；**审批卡/结果卡维持 E 批 RPC+screen 路线**。

**agent-lobby 吸收结论**（渲染=纯 RN 原语+代码生成位图+自写 PNG 编码器，零 canvas/零资产；数据=座位只从不变事实分配+presence 确定性 hash；订阅=全量+单订阅+断线全量重拉+预算制）：

| # | 能力 | 分级 | 排期 |
|---|---|---|---|
| 1 | keepKnown 恒等共享（列表深比较零渲染） | 🟢 低 | **U 批**（0.5-1d） |
| 2 | `client/pixel/` 自包含渲染底座（状态图标 6 态+呼吸点） | 🟢 直接搬 | 随 P3 teams |
| 3 | motion 基建（全局单时钟/MotionPaused/wake 经济） | 🟢 直接搬（需 scheduler 补 nextRunAt RPC） | 随 P3 teams |
| 4 | `addWorkspacePanel({locations:["explorer"]})` + per-workspace `addHeaderButton` | 🟢 直接搬（SDK 0.15.2 实证） | 随 P3 teams |
| 5 | 办公室/拓扑（office-model 1200 行纯函数+测试全可搬） | 🟠 中高 | **P3 teams 展示面，仅 bot 级**（映射见下；树状映射待拍板后另批） |
| 6 | 审批事件进气泡/asking 姿态 | 🟡 中（**中文必走 RN `Text` 覆盖层**——foldText 仅 ASCII（pixel/text.ts:54），中文折 fallback 块） | 远期 |
| 7 | FeedHub 订阅预算制（FEED_CAP=8（feed-plan.ts:17）/公平份额/rank 抢占/30s 冷却） | 🟡 中（**客户端 usePaseo() 订阅已可用**，只需写预算调度器） | P3 teams 前置（纯客户端） |

**办公室数据映射（v1.5.1 拍板，advisor 建议）**：**room = bot（或 F24 team group）**；**character = bot 的 primary/routine chat agent**；**routine = 桌上状态道具/badge（不做 fake 节点）**；**sub-agent = visitor**（`paseo.parent-agent-id` 免费）。**废除"环=room"**（bot 横跨四环会同时出现在四个房间）。座位不变量（只由 createdAt/parent 决定）保留。**panel 门控 = host 级 F24 effective（继承 F33）**；数据域 = `labels["bots-plus.bot"]` 过滤 + 其子 agent（不画非 bots-plus agent，避免与 observatory 职责重叠）。

**治理映射（v1.5.1 拆 per-section flag）**：soul/playbooks/avatar 基本字段/name/title → **F01**；avatar/voice **展示与编辑** → **F29**（默认关）；model/mode/thinking/providerOptions → **F03**（关闭回退 host 默认）；routine 表单/暂停/run-now → **F05**（含 F06/F07/F18 字段）；alwaysAllow → **F09**（requires F10+F11）；mcpServerIds → **F13**；skills → **F12/F14**；usage → **F15**；dreamModel → **F26**；apps → **F30**。flag 关闭时对应编辑区禁用并提示（flag-first：编辑面不得在 flag off 时可用）。办公室**纯客户端只读**（角色标签只改展示不改权限）；可视化不单独开新环（维持 landscape 远期定位）。

**许可证/署名（v1.5.1 新增，R20）**：agent-lobby 快照 `package.json` 声明 **MIT 但 checkout 无 LICENSE 文件、上游仓库已删**（版权人按 git author `linmhq` 记录）。处置：① execution §4.4 增 agent-lobby 行；② repo 建 `THIRD_PARTY_NOTICES`（vendor MIT 全文 + lobby MIT 声明+快照来源注记）；③ lobby 快照 vendor 冻结进 `third_party/agent-lobby@<ver>/`（同 P0-0 程序，不从 ~/.paseo 直接拷）；④ 若对无 LICENSE 文件有法律顾虑 → 降级"**只学机制禁拷码**"（nanoMuse 模式）直到取得明确许可。**实施 U/P3 拷码前必须先走此程序。** pixel 零独立资产（代码生成位图），无额外素材许可。

**排期（v1.5.1 修正 DAG 冲突；数字 11-17 复盘重估）**：
- **U 批（UI 吸收）——✅ 已提前完成（加速计划，窗口期内并行实施+双 advisor 审查修正；详见 p0-log「加速计划」节）**：② 级清单全落地（controls/editors/面板骨架/Avatar/History/weeklyStats 剔除/OVERVIEW/i18n 254 键）+ soul 上限实际取 64KiB（65536，防大 soul 僵尸）+ teams 展示面（bot 级办公室+订阅层）随批完成；影子实例机制（红线⑩）为本次加速的承重设施。
- **P3 teams 部分**：**仅 bot 级办公室**（pixel 底座+office-model 搬运+映射+panel/header）——**+3-5 人日**；树状映射（routine 树）待数据映射二次拍板后另批。FeedHub 预算调度器为 teams 前置（纯客户端）。
- **P4**：timeline spike 已实测 NO-GO 关闭（2026-11-11，红线⑦）——P4 仅剩固化本业（i18n 完整性/纯函数测试/44pt/发布候选）。
- 风险表增 **R19-R23**（吸收范围蔓延/第三方许可署名/像素渲染移动端性能/timeline 身份门控/办公室数据映射）。

**红线（v1.5.2 修订）**：①像素渲染一切尺度过 `crispScale`（k/PixelRatio）、非整 tile 偏移必须 `snap`；②**中文文本永不进位图字体路径**（走 RN Text 覆盖层）；③缓存键必须含 palette+主题明暗+PixelRatio；主题/scale 切换的同帧同步重编码 CPU 尖峰=**已知接受项**（sprite.tsx 注释声明；分批/空闲调度排 P4）；④**loop 动画必须停帧**（单时钟+MotionPaused+视口/后台；禁 per-sprite timer）——一次性位移（Mover）在 pane 隐藏时允许继续（秒级非循环）；⑤a11y：全部文本进 accessibilityLabel、气泡文本不随场景缩放、44pt 触控、`useReducedMotion`→帧 0/snap；⑥数据域只读 bots-plus label agent（含 `includeBackground:true`）；断线/过期显示 stale 标记不冒充 live；气泡只展示审批元数据（kind/title/状态）**不含消息正文/工具输出**；⑦timeline 路线已 NO-GO 关闭（保留条目供重开条件参考）；⑧吸收的 controls/表单中文硬编码文案进 P4 i18n 清单；⑨拷码前许可证程序（见上）。移动端内存沿 lobby LRU 设界（roomArt 32 张/8M px、sprite 1024 条/6M 字符）。**⑩（加速计划新增）影子实例隔离必须覆盖全部写路径**（dataRoot+contractDir+clientId——共享契约目录是数据面， lesson 见 p0-log 事故节）。

### 3.9.1 模型选择器评估（2026-11-12，v1.5.3；用户实机截图驱动，只评估后拍板）

> 触发：实机截图显示 model 字段用 ChipSelect 平铺 20+ 模型（含重复项与 error 项）——穷举+点选被用户判为坏设计。评估不动码，结论如下；**专项落地归 V 批（execution §7 V 批）**。

**根因（四层）**：
1. **数据层**：`useModelCatalog` 用原始 `providers.snapshot()`——跨 provider 聚合并集，无去重（截图重复项实证：Gemini 3.5 Flash Lite ×2、Claude Opus 4.6 ×2）、无 family 分组、无元数据（上下文/能力/成本档）；用户看到的是"目录 dump"。
2. **组件层**：ChipSelect（flexWrap chip 流）适用域=可枚举小集合（≤10）；模型是开放增长集合（20-50+）——扫视 O(n)、移动端长墙、全量进 a11y 树、轮询全量重渲。
3. **交互层**：选择心智只有三种（用默认/我要那个→搜索/浏览有什么→需分组才可扫）；平铺 chips 只服务第三种且服务最差。**区块头 SearchField 过滤的是区块、不是区块内选项——"我知道要什么"的用户最需要的能力缺席**。
4. **语义层**：error/不可用 provider 平铺同权（"DeepSeek Harness (error)"）；重复项无正身标注。

**结论：C+A 组合（收敛触发器 + 搜索式选择面板）**：
- **触发器**：默认只露 当前值 chip + "provider 默认" + 最近用过的 2-3 个（本地记录）+「更多模型…」——Pareto 场景零搜索零滚动。
- **搜索面板**（Modal 承载，compact 自动原生 sheet）：搜索框=第一公民；**匹配=token 化 AND 子串（"opus 4"命中 Claude Opus 4.6），label 与 id 双字段**（`claude-opus-4-6` 是第二查询入口）；分组头（family 前缀 Claude/Gemini/GPT…）=一键过滤锚点；FlatList 虚拟化；排序=默认/当前置顶→前缀→子串；**无结果兜底="使用自定义 model id"直填**（既有 InputField 降级路径保留，不堵死长尾）。
- **自适应**：`SearchPicker` 泛型组件，≤10 选项自动回退 ChipSelect（thinking/mode 少集合不受影响）；provider 选择器保 chips（4-6 个），error 项改禁用样式（去掉文案后缀同权平铺）。
- **配套（E，数据层前置）**：catalog 去重——**口径修订（V 批复审）**：`bot.model` 是 per-provider 级联，**同 provider 内去重**；`dedupeModels` 的跨 provider 合并/provider 次行标注=**入口预留**（服务 dreamModel 类跨 provider 选择场景，纯函数+测试已锚定）；provider error 项=**去状态后缀+disabled 样式+统一不可用提示行**（信息走提示，不同权平铺）

**弃案**：D（chips 折叠）——展开后仍是不可扫平铺且无搜索，长尾成本不变。B（Command-Palette 强搜索）并入 A 的桌面形态（Modal+聚焦输入+方向键导航），不单列。

**修订**：§3.9 ② 级清单"model/permissions 级联"→"级联语义保留（换 provider 清 model+defaultModeId），**选择器形态升级为级联+搜索式选择器，归 V 批**"；catalog 去重+family 分组为 V 批数据层前置。估 **0.5 人日**（model-editor 字段替换+新 model-picker.tsx+catalog 加工；controls/Modal/FlatList/降级路径全部复用）。

**R 批实测修订（2026-11-12）**：office panel 门控=「**register-then-verify**」——contribute 同步期**无条件注册**（LV-11 实测：异步 .then 注册被 App 吞，SDK 面板注册面只认贡献期），F24 门控移入面板组件（30s flags 轮询：off=未启用空态/开启后 ≤30s 自动出现）。**产品偏差（advisor-2 接受）**：F24 off 时面板仍出现在 explorer（空态）——与上文「panel 门控=host F24 effective 不注册」字面不同，以此为准。

### 3.9.2 办公室树状映射二次拍板（v1.6 归并采纳，2026-11-12；来源：proposals-p3.md 稿二 v2，advisor 裁定）

> 拍板结论：**方案 A+C 组合采纳；方案 B 弃案**。数据前置均为实现项非数据门控；排期见 execution §7 P3a/P3b 与推荐顺序。

- **方案 A · 道具状态语义扩展（≈0.5 人日）**：数据源=`routines.status` RPC（P1 规划项转正，**非 doctor**；design §3.6 已登记）；道具呼吸点/贴图=最近 run 结果（done 绿/failed 红/circuit-open 灰+盖布+OFF 牌+problems 行联动）；**贴图过滤 skipped/queued 噪声**（仅 done/failed/circuit-open 驱动变化）；**熔断态置顶表达**；连续失败分级贴图（1-3 轻/4-9 重/10 熔断）；re-enable=摘布一次性位移（红线④允许）。
- **方案 C · 房间公告板（≈1-2 人日）**：数据源=`runs.tail` 只读 RPC（**第 17 RPC**，§3.6 已登记）；**状态板（每 routine 最新终态，来源 routines.status）+点击贴条=run 明细卡（按需 runs.tail，非 FeedHub）**（R4 口径修订，2026-11-13：贴条 key=botId/routineId 唯一性由状态板语义保证）；熔断=红底置顶公告+连续失败计数；复用 FeedHub slot/refetch 语义与 FEED_CAP 预算制；零新 sprite 族。
- **方案 B（桌上 run 树）弃案**：每 bot 20 routine 上限（铁律 2）下桌面不可持续；新 sprite 族+44pt 命中区+中文 Text 覆盖层成本中高（R21）；折叠后树形退化。
- **修正记录**：早期草案"team 层树状=TeamMap 已有"失实——lobby Team 是布局树，非 F24 团队；**F24 team room=新设计项**（随 P3a teams 展示面）。
- **R23 改"收窄"（非"消解"）**：办公室数据映射不成立风险收窄为纯展示语义；**关闭条件=office-model 映射测试（用例族扩展 circuit/delegated 分支）+ 真机验收**。

### 3.10 F33 工具注入与 F24/F25 委派（v1.6 归并，2026-11-12；来源：proposals-p3.md 稿一 v2，advisor 裁定）

> 机制来源：上游 0.2.0 **有** ask_bot——MCP 工具族（锚点：`BOT_TOOLS`/`askBot`/`checkChat`/常量 `ASKED_BY_LABEL`/`ASK_WAIT_MS=50s`/`REPLY_MAX=8000`/`askPrompt()` peer framing/`mayAsk()` 防循环/quiet grant，详见 proposals-p3.md §1.1）；**上游无多轮续聊**（每次 ask 恒新 chat），续聊为 bots+ 增量（04 P3"上游 #3/#4 的完整解"）。本节为归并要点，实现细节以 proposals-p3.md 稿一 v2 为准。

**工具集与注入（F33 relay 子系统）**：
- 最小工具集=`{list_bots, ask_bot, check_chat}`（propose_*/search_chats/get_setup 不进 F25 范围——避免与 F08 双通道）。
- 交付物：**streamable HTTP MCP server**（`Relay.start`：127.0.0.1 绑定、端口持久化控制面、路由 `/bots/<botId>/<agentId>`、**每 chat HMAC bearer token**），≈2-3 人日 + **三 provider（claude/codex/opencode）真实工具调用 spike**。
- executor 投影增：`mcpServers:{bots-plus:{type:http,url,headers}}` + `toolPolicy.preapproved=["bots-plus/list_bots","bots-plus/check_chat"] ∪ (contactBots="allow"?["bots-plus/ask_bot"]:∅) ∪ F09 alwaysAllow 派生集`；仅 supportsToolGrants provider 投影 grants（上游组装注释：不支持精确 grants 时整体拒绝；mcpServers 仍可注入）。**注入生效面拍板（复核 P2.5）**：mcpServers/toolPolicy 变更**仅对新 chat 生效**（既有 chat 的 config 已固化，改 flag/配置不回写存量 chat——LV 验收用新 chat）。**agentId 派生拍板（复核 P2.4）**：注入 chat 的 agentId 由 idempotencyKey 确定性派生（sha256→UUID 形态），create 返回 id 不等即抛（旧 daemon 静默另发 id=token 失配）。

**delegated chat 归属（运行期 Map）**：hook payload 无 labels（PluginHookAgent 仅 id/workspaceId/parentAgentId/provider/cwd/title）+ 现有归属映射只查 primary/routine chat → **运行期 `Map<agentId,botId>`**：① 创建时登记；② plugin.load 经 `agents.list` 按 asked-by/bot label 过滤重建；③ 未命中 `agents.ref().refresh()` 按需回填（每 permission 事件 ≤1 次额外 RPC，负结果缓存）。`interruptPendingByQuestion` 对 delegated chat 无 pending→无害（实现处注释）。**验收=delegated 写工具审计 `botId=target` + writeOccurred 置位**。

**quiet grant 与 clamp ② 修订**：contactBots="allow" 的放行**完全走 toolPolicy 预批**（平台层 quiet，不产生 permission 事件）；**不做 permission 钩子内自动应答**（OMP question kind 无法区分；写类 hook 自动应答=危险路径）；审计 `source:"f25-quiet"`；clamp ② 允许来源扩为两类（见 §3.4 v1.6 注记）。

**clamp ② 复核拍板（v1.7，2026-11-13；advisor-2 F25 复核；细则见 §3.4 v1.7 注记）**：
- **question-kind 自动应答=合理扩展但三重限定**：① 仅 F09 显式白名单命中；② 仅 read 分类（sensitive/write 永不 hook 自动应答——ask_bot=sensitive 强制询问不变，f25-quiet 走 toolPolicy）；③ 必须带 answers 载荷（options 不含 Approve → 不自动应答落人工）。
- **F09 派生集可含 sensitive=接受的例外**（显式 `alwaysAllow` 条目=用户明示预批，与分类表 sensitive 的强制询问并存不矛盾——上游 `bot.ts:596` 把 alwaysAllow 直通 preapproved 同构）。实现沿此：derivePreapproved 不按 cls 过滤 F09 派生项。
- 工具身份反解限 **title 首行精确等值 + name=OMP select 门**，禁扫 request.input/metadata 全文（防正文内嵌桥名误判）。

**显式工具分类表**（server=`bots-plus` 不走前缀启发式——`check_chat`/`ask_bot` 会被判 write，与上游 quiet 语义相反）：`bots-plus/list_bots=read`、`bots-plus/check_chat=read`、`bots-plus/ask_bot=sensitive`（强制询问，ask 档）。policy 文件显式规则仍可先匹配（首条匹配），无规则时内置表兜底。

**三态门拆表**：

| 门 | 效果 |
|---|---|
| F33 off | **整个 bots-plus server 不注入**（list_bots/ask_bot/check_chat 全不可见；kill-switch） |
| F25 off（F33 on） | 隐藏 ask_bot+check_chat；list_bots 保留（F25 管"委派"不管"名单"） |
| contactBots=off（F25 on） | **只隐藏 ask_bot**（check_chat/list_bots 保留——上游 mayAsk 只门 askBot） |

**OMP 审批语义（如实）+ F33 spike（go/no-go）**：contactBots="allow" 在 OMP **只保证工具可见**（full=yolo/ask=question，无 per-tool 预批面；toolPolicy 预批仅对 supportsToolGrants provider 生效）。**F33 前置 spike**：OMP ask 档 MCP 工具调用是否产生 `agent.permission.before`、kind 为何——决定 ask 档在 OMP 的审批可达性；不产生→OMP 上 ask 档不可用（降级 ask/off 二态）。

**多轮续聊**：`ask_bot({chat_id})`——chat 属本 asker（asked-by label）且 state=idle→`ref.send` 追加同一 delegated chat；否则报错提示（忙碌→check_chat；非本人发起→不可续）。每轮续问**都过 asker 侧审批面**（ask 档每轮询问，不做时间窗放行——R15 缓解=切 allow）。

**失败语义表**：target 不存在/archived→error+可用名单（id 精确、name 大小写不敏感）；每 target 并发 delegated chat ≤3（沿 webhook 并发口径）不排队；频控每 asker→target ≤20 次/小时；wait 50s 超时→running+chat_id；permission 未决→permission 态（target 侧审批照常 policyGate，归属经运行期 Map）；reply>8000 截断标注；插件故障→MCP error 交 asker 自行决定（无隐式重试，铁律 3）。**target 侧无拒收语义**（上游事实，v1 不加；target 写操作已有 policyGate 兜底）。

**呈现与治理细节**：title=`"<asker> → <target>"`（**不含消息片段**，红线⑥；上游"消息前 60 字"title 作废）；频控状态=进程内计数+审计事件（数值窗口后校准）；office role=扩 `botRoleOf`/spriteRole 识别 delegated（复用 visitor 位，防渲染成第二 overseer）；UI 文案="允许主动联系其他 bot"；审计/usage 增 `askbot_*` 事件（**docs/flags.md F25 行待随实现更新——登记于 execution §7 批注**）。

### 3.12 设置页 UX 优化（2026-11-16；来源：Vercel Web Interface Guidelines 全量审查+上游 settings UI scout 对标+实机导航；用户拍板「文档-执行-审查」惯例执行）

> 范围：client/flags-settings.tsx（Settings → Bots+ Flags）+flags.* i18n+shared/flags.ts FlagDef——**不涉及其它面**。参考：Vercel WIG 反模式清单、上游 paseo-bots@0.2.0 BotsSettings（sources/upstream-settings-ui-scout）。

**审查发现（13 项）与方案（三批）**：

| 级 | ID | 问题（file:line） | 方案 |
|---|---|---|---|
| 🔴 | H1 | 确认弹窗按钮=`<Text onPress>`（:115-130）——无键盘/disabled，连点重复 flags.set | 改 Button/SettingsAction+busy disabled+Enter/Esc |
| 🔴 | H2 | 依赖未满足开关=交互死区（locked disabled 无反馈，:88-95） | 锁定开关保持可点→toast「已记录：依赖 X 开启后生效」+行内「待依赖」徽标；**不写 flags.set**（UI 反馈路径） |
| 🔴 | H3 | 写期间全页 34 开关 disabled（:44 setBusy 布尔） | `busyIds: Set<string>` per-flag 禁用；确认弹窗提交纳入 |
| 🟡 | M1 | bot 作用域切高风险无二次确认（:48 isHost 限定） | 确认条件 `riskLevel!=="low"` 不限作用域；body 加 {scope} |
| 🟡 | M2 | flag 无功能描述（label 仅短 title） | FlagDef 加 `description`（34 条中文，源=docs/flags.md+design）拼 hint 首段 |
| 🟡 | M3 | 34 项无搜索/过滤 | 顶部搜索框（前端过滤 id/title/description；空态文案） |
| 🟡 | M4 | unmet 时 hint+error 同义重复 | error 保留 requiresUnmet；hint 让位 description |
| 🟡 | M5 | confirm.serverNote 硬编码仅 F10/F21 | 按 pendingConfirm.id 表驱动专属副作用说明 |
| 🟡 | M6 | confirm.body 只显示 raw id | `{title}（{id}）` |
| 🟡 | M7 | 锁定行无依赖分区指引 | error 标注依赖所在环（「F24（smart 区）」） |
| 🟢 | L1 | scope.empty 无 CTA | 补「可在 Bots 屏创建 bot」指引 |
| 🟢 | L2 | Loading 无文字 | 宿主组件统一渲染——登记不修 |
| 🟢 | L3 | 错误双显（inline+toast） | 写错误仅 toast；inline 保留加载错误 |

**验收标准**：typecheck 0+320 tests 全绿；i18n 双文件键集一致；flags.set 语义/审计/RPC 契约零变化（FlagDef 仅加 description 字段，LD-2 F-id 集合不受影响）；实机设置页断言（confirm 弹窗按钮态/锁定行反馈/搜索过滤/描述渲染）。
**宿主面登记（不修）**：SettingsSwitch 的 focus-visible/aria/键盘支持由宿主 ui 组件统一渲染，插件侧不可控。

### 3.13 daemon 0.16.0 适配（2026-11-16；daemon 正式版升级为默认 runtime，用户拍板顺带适配）

> 背景：daemon 已升级 0.16.0（正式版/默认 runtime）——bots+ requirements 上界 `<0.16.0`（v1.2 防 breaking 判据此刻兑现）阻断装载（bots-plus failed；paseo-im 无上界仍在跑但未验证 0.16 运行时兼容）。已实锤 breaking 1 处：插件进程消息 schema——旧 SDK 0.15.2 组装的进程消息（含顶层 subscriptions 形态）被 0.16 daemon 严格 schema 拒（unrecognized_keys，`plugin-process-protocol.js:164-194` 对照）。
>
> **requirements 策略**：`>=0.16.0 <0.17.0`（沿 v1.2 上界惯例——防下一 major；SDK 双包同步 `@getpaseo/client@0.16.0`+`@getpaseo/plugin@0.16.0`）。
> **适配范围**：bots+ 与 paseo-im 双仓（同 SDK）。
> **破坏面清单**：spike 填充（npm i 0.16.0 → typecheck → API diff → 逐项修）。
> **验收**：双仓 typecheck 0+测试全绿+daemon 0.16.0 下双插件 reload running+RPC 冒烟（rpc-smoke 6 条）。

**适配实装记录（2026-11-16 spike→实装）**：SDK 双包 0.15.2→**0.16.0**（bots+/paseo-im）；requirements 双仓 `>=0.16.0 <0.17.0`；**type 层零 breaking**（typecheck 0——0.16 的插件进程消息 schema 变化是**运行时形态**：SDK 0.16 组装的进程消息过 0.16 daemon 严格 schema——0.15.2 SDK 组装的旧形态被拒=本次 failed 根因）；双插件 reload running+RPC 冒烟 6/6+320/443 测试全绿。

**0.18.1 适配与本机实装（2026-11-30）**：daemon 升级 0.18.1 后沿用同一程序——SDK 双包 0.16.0→**0.18.1**（与 daemon 内置版本一致），requirements `>=0.18.0 <0.19.0`；**type 层零 breaking**（双 tsconfig typecheck 0；0.18 的 d.ts 差异为新增 API——worktree/notification/process/usage 字段与 AgentMessageReceipt，未改既有签名）。本机 `paseo plugin install <dir>` → `running`；app.paseo.sh 经 relay 配对后 **Bots+ surface + 四个设置页（Flags/Compat/Presets/Usage）全部渲染**；RPC 冒烟 **8/8**（新增 `usage.weekly` 形状 + 非法 week 拒绝）；测试 387/387。**实装暴露并修复 1 处 L3 缺陷**：presets 只在 client `defineSettings`，server 未 `registerSettings` → 预设页恒「预设文档不可用，更改未保存」；`index.server.ts` 补注册（schema 单源 `shared/settings-presets.ts`）。另增第二个 command center 项「用量评审」→ `openSettings("bots-plus-usage")`：目录源插件在 web 端无 registry 详情页，设置屏需要显式入口（settings tab 组同屏可用）。

### 3.14 P2c：permission question 远程批准（2026-11-16 立项；用户拍板）

> **范围**：F10 审批面挂起的 permission question（omp delegated/chat 写与敏感工具）转发 Telegram 远程批准——复用 P2b outbox/decisions 机制（kind 枚举扩展+读方 permission 分支）。**与 ProposalCard 审批的关键差异**：permission 是**实时挂起**（agent turn 阻塞等待），TTL 必须短（**5 分钟**，超时=维持挂起转人工，决策到达即作废），且关联键=**daemon requestId**（非 cardId）。

**契约扩展（outbox/decisions 同文件加性）**：
- outbox 增 kind `permission-notify`：字段={seq, kind, botId, botName, agentId, requestId（daemon permission request id）, tool, server, cls（read/write/sensitive）, title（脱敏：`Allow tool: X`）, expiresAt（**now+5min**）, ts}
- decisions 增条目形态：behavior 同 allow|deny，**ref=permission requestId**（与 cardId 短码命名空间隔离——前缀判别：`card-`=ProposalCard，其余=requestId）
- **events 不变更既有三 kind 语义**（approval-notify/routine-failure/decision-receipt 原样）

**防线（七条沿 §3.4 v1.6+permission 特化）**：①owner only（paseo-im 写侧校验）②私聊 only ③**requestId 存活校验**（bots+ 读方：requestId 必须仍在 `agent.pendingPermissions` 挂起中——已应答/已超时/agent 关闭→拒+审计 `decision.rejected{reason:not-pending}`）④decisionId 去重（同 P2b）⑤**expiresAt=5min 短 TTL**（实时审批不可长挂）⑥审计 `permission.decision{requestId,behavior,channelUser}`（含被拒）⑦通知 allowlist（tool/server/cls/bot 名——**禁 input 参数**）
- **触发面**：permission hook 中 `question` kind 且非自动应答路径（respond=ask 挂起）→ `permission-notify` 写 outbox（**频控**：同 agentId+requestId 只发一次——hook 可能多次触发同一 request）
- **代批执行**：读方四检全过 → `respondToPermission({requestId, response: allow?批准载荷:deny})` → scheduler.resolvePermissionOutcome 联动（writeOccurred 链不变）→ receipt 通知（「已批准 tool（已应答）」）
- **非目标**：read 类自动应答路径不受影响（clamp ② v1.7 三重限定不变）；delegated chat 无 UI 应答面问题由本特性正面解决（远程=应答面）

**验收**：delegated/chat 写工具挂起 → TG 通知（5min TTL 倒计时语义）→ owner「批 <requestId>」→ 工具执行完成 → writeOccurred 置位+审计链完整；拒绝路径同构。**安全声明**：本特性=把「守电脑批」改「手机批」——审批权外移风险由短 TTL+owner 校验+requestId 存活三重收紧；**上线前 advisor 安全面全量审**。

**P2c v2 设计增补（2026-11-17 立项；端到端实测驱动——5min TTL 与人类延迟断裂+批准后无 resume）**：
1. **TTL 语义重设计**：permission-notify `expiresAt=now+24h`（通知长效）——**与 turn 挂起解耦**：通知到达后 owner 任意时刻回批；**批准到达时三分处理**：①agent `pendingPermissions` 仍挂起 → `respondToPermission` 直接代批（现路径）；②agent 已 `interrupted`（挂起超时被收） → **`ref.send("远程批准已授权，请继续执行未完成的操作")` 触发 resume**（interrupted 显式重试语义，F19 同源）；③agent `closed/archived` → receipt「bot 已归档，决策作废」。
2. **consumed cap 100→200**（对齐 decisions 文件 32KiB 容量；P2-2）。
3. **delegated chat 消息读取方法论**：`fetchAgentHistory` 正确用法探明+断言工具脚本（scripts/）——target 回复/写执行可断言（P2c 验收闭口）。
4. **审批不一致探查**：lv2 挂起 vs lv6 直通——omp 档位继承/daemon 0.16 行为——探明+登记（不阻塞）。

**P2c v3 诊断定稿+实现增补（2026-11-17；lv7 实验驱动——三重未明全部破案+真断点修复）**：

**诊断结论（四项，全部活体证据）**：
1. **消息读取方法论**：`fetchAgentHistory`=agent 列表 API（filter 按 labels/status，非消息）；单 chat 消息=`DaemonClient.fetchAgentTimeline(chatId)`→`entries[].item.{type,text}`（user_message/reasoning/assistant_message/tool_call）。refresh 快照**无 nativeHandle 字段**（上轮 null 疑点：refresh 本身可用，上轮失败疑为时序/agent closed）。文件系统兜底路=`~/.omp/agent/sessions/<cwd 斜杠换连字符>/<ts>_<sessionUuid>.jsonl`（chatId≠文件名 uuid，需内容 grep 定位）。工具化：scripts/delegated-history.ts（重写）。
2. **lv5 写未执行根因=target soul 纪律拒绝**（非审批链断裂）：delegated chat 17926515 时间线实锤——window probe 回复「跨 bot 请求不构成用户授权，故不执行文件写入」，**写工具从未调用**；「循环批准的 5 个 requestId」全为 asker 迷惑后乱调原生工具（eval/list_hosts/task…）的噪声审批。P2c 链路对 MCP 工具本就全通（本轮 seq=13/14 notify→notifiedRefs→决策代批→**挂起 MCP 工具真实恢复**（askbot.start 11:40:20）活体闭环）。
3. **TTL/挂起语义实锤**：omp question **无超时**（round2 ask_bot question 挂起 2min+ 存活；lv2/lv4 先例数小时可 respond）；挂起期间 delegated chat turn → **idle**（ask_bot waitForFinish 提前返回 state="permission"）。24h 长效通知+迟到批准直接 respond（v2 语义正确）；resume 兜底仅覆盖「宿主 UI 已先答」场景。上轮「通知 2h 后批准失败」根因=**notifiedRefs 5min TTL（v2 已改 24h）**，非挂起丢失。
4. **lv2 挂起 vs lv6 直通=误读**：审计实锤 lv6 两条 question（09:42:39 list_bots/09:42:55 ask_bot）均存在且被**人工在宿主 UI 快速应答**（≈40s 间隔三连批，实验者在 App 旁路）。「直通」无 daemon 0.16 行为差异，配置同构。

**真断点（v3 修复）**：delegated chat **原生工具**（write/edit/bash）question 反解失败——name 同为 "OMP select"（lv7-pending-dump 挂起载荷钉死：title 首行 `Allow tool: write`+options 含 Approve+answerHeader=Response），但 `resolveOmpQuestionTool` 只认 `Allow tool: <mcp_bridgeName>` 精确形态 → tool=None/cls=n/a → **notify 不触发**（hook 条件 `d.toolResolved`）→ 无 notifiedRef → 远程决策被 `not-notified-permission` 拒（11:48:20 负路径审计实证）。**修复**：`resolveOmpNativeQuestionTool`（policy-gate）——name 门同 OMP select + title 首行 `/^Allow tool: ([a-z_-]+)$/` 锚定 + **显式 allowlist {write,edit,bash}**（read 类原生不收：cls=read 不过通知面）；native 路径 **autoAllow 恒 false/respond 恒 ask**（server 未限定=F09 不可达+显式不依赖）；分类走既有 `decision(bot, undefined, tool)` 前缀启发式。`permissionAllowResponse` 零改动（Approve 选项在位）。
- **writeOccurred 归因补口**：permission.after allow 且 cls∈{write,sensitive}（requestId→cls 进程内 Map 登记）且 agent 带 `bots-plus.asked-by` label → `markWriteOccurredByBot(asker)`——例行内委派写的副作用归因到 asker run（禁 auto-retry）；非例行 run=无 running 快照 no-op；Map 重启丢失=不置位（bookkeeping fail-open）。
- **审计观测面**：permission.before 增 `qName/qTitle`（question 未反解时记原始 name+title 首行，120 截断，禁 input/metadata 正文）——原生形态漂移的上线验证锚。
- **验收脚本**：scripts/delegated-assert.ts（文件落盘+审计归属+时间线 write completed+应答，退出码消费）；复现链 scripts/lv7-run.ts→delegated-assert.ts（**lv7-round2.ts 已删（advisor M1：含真实 owner channelUser+decisions 注入=提权工具不得入仓）**——决策注入一律走 paseo-im 正路（TG owner 回批），实验注入仅限会话内临时脚本不入仓）。
- **红线遵从**：全部验证在 lv 实验 bot（bot-lv-verify7 新建+lv-verify6 asker）；bot_window_probe 只读其数据；零 commit/零 reload。**端到端活体证据**：ask_bot 三环 respond 全生效（12:02/12:08/12:13 决策代批→挂起逐环解除）+ lv-write-test3.txt 落盘烟测 ASSERT PASS（write 批→写执行→审计归属全链）——native notify 的机制面闭环实锤；not-notified-permission 负路径（12:14）=防线③ fail-closed 正确拒（notify 未及的早到决策）。

### 3.15 Presets 预设系统（2026-11-22；上游 paseo-bots@0.2.0 Preset 对齐实装）

> **范围**：上游 bot 卡菜单「Save as preset」→ 设置文档持久化 → 设置页管理 → 新建 bot 从预设起步，四环照抄形态、存储换宿主插件级 settings 文档。预设是模板非生产 bot——**无 server RPC、无审计**（区别于 registry bots.*）。

**存储（shared/settings-presets.ts）**：`defineSettings({ id: "bots-plus-presets", scope: "host", version: 1 })` 宿主插件级 settings 文档（client 本地持久化，上游 botSettings.presets 同位）。单条 `preset = { id, name, createdAt, draft }`，id 沿上游 `newPresetId`（`pr-` + ts36 + rand）。**draft 字段集=botSchema 可投影的「身份+教学」字段**（宁少勿多）：`name/title/description/avatar/soul/playbooks/voice`——不含 provider/skillIds/routines/flags 等运行面（provider 由创建者选；技能走 F12 评审面不随模板带过；routines 属调度非人格）。

**入口（bot 详情）**：详情头部 kebab（MenuProvider 已挂载）加「存为预设」——`presetFromBot(bot)` 投影 → commit 追加 → toast（上游 BotsSurface onSaveAsPreset 同构，无确认弹窗）。

**应用（新建 bot）**：Bots 屏新增「新建 bot」面板（Modal，沿 teams-editor 表单形态）：预设 chips 单选起步（选中预填 draft 字段；用户手填的 name/id/provider 优先，preset draft 仅补其余）+ id（SAFE_ID 前置校验，同 server assertSafeId）/name/provider 三必填；`bots.create` input 其余字段走 botSchema 默认（服务端 botSchemaWithIronLaws 把关）。

**管理（设置页）**：`client/presets-settings.tsx` 注册 addSettingsScreen `bots-plus-presets`——照抄上游 Presets 节形态：SettingsSection（组级 info）+ SettingsCard + 空态 CardNote + SettingsAction（label=preset.name / hint=title‖description / actionLabel=删除 / confirmDialog destructive）。**删除语义**：删预设只删模板，已由它创建的 bot 不受影响（上游同款文案语义）。

**写路径**：`usePresetsSettings` 串行 commit 队列——上游 useBotSettings.commit 同构（写前读 latest revision，冲突 reload 重试 3 次，toast error fail-visible）；bot 详情存预设与设置页删除两个写入面共用同一队列语义，settings revision 乐观锁防互踩。

**i18n**：`presets.*` 键域追加（zh/en 同步，不改既有行）。

### 3.16 F15 周评审面（P4，2026-11-30；用量周汇总 → 评审提案卡）

> **范围**：`server/usage.ts` 既有的 `readWeek/weeklyStats/verdict/currentWeek` 首次获得用户可见出口——宿主级设置页「用量评审」+ 第 25 个 RPC `usage.weekly`。评审是**只读聚合 + 人工结论**，不改 flag、不自动应用。

**为何在设置页而非 bot 详情**：`weeklyStats` 的分母是宿主级 `enabled/disabled` 样本（插件启动基线已剔除）；按 bot 过滤后绝大多数 flag 恒为 `insufficient`。P4 验收的「TOP 高频特性清单 + 裁剪清单」是宿主口径，故设置页为唯一评审面。bot 详情 audit 节只保留一行提示（`bots.usage.settingsHint`），不再承诺「随 ③ 批提供」。

**契约（`usage.weekly`）**：input `{ week?: /^\d{4}-W\d{2}$/ }`（缺省 `currentWeek()`），output `{ week, stats[], verdicts[] }`。`verdicts` 只带稳定机器码 `code`（`failures` / `insufficient-samples` / `insufficient-window` / `promote-retention` / `keep-retention` / `demote-retention`），中文 `reason` 留在服务端供测试/自检，不进契约——文案由 client i18n 渲染。`server/usage.ts` 的 `verdict()` 在同一分支产出 `verdict`、`code`、`reason` 三件套（单源，不二次推导）。

**UI（`client/usage-review.tsx`，addSettingsScreen `bots-plus-usage`）**：
- 本周概览：`rankByTriggered(stats, 5)`（triggered 降序、flag 升序、零触发剔除），行 hint=判定 + 理由（含留存百分比/失败次数）。
- 调整建议：`splitVerdicts` 的 promote/demote（`retire` 并入 demote；当前一周期口径不可达），空态 CardNote。
- 生成评审提案卡：`SettingsSelect` 选真实 bot 作锚点 + `SettingsAction`；F15 关闭、无锚点、无可执行建议或无数据时禁用。正文=晋级/降级 flag 列表 + 样本不足计数 + 「批准仅记录结论，不自动改 flag」注记。

**卡语义**：复用 `approvals.propose`（`kind: "flag-promotion"`）——审计由 propose 内部先写（§5 审计先于动作）；`decide()` 只改卡状态，**不会调用 `flags.set`**。锚点 bot 仅决定卡片的存储归属（`approvals/<botId>/`），避免非法伪 id（`SAFE_ID` 不允许 `__host__` 形态），也不扩 `SAFE_ID`/decisions 契约。

**已知边界**：仅当前 ISO 周（无周切换）；`retire` 需跨两周期，当前不可达；评审不自动晋级/降级——应用动作仍走 `flags.set`（人工）。

### 3.17 Bots 主页双栏工作台与设置中心左竖导航（2026-12-29）

> 参考 `paseo-bots` v0.15.1 `BotsSurface` 的页面内 master-detail 布局（普通 `addScreen` 自绘左列，非宿主侧栏专用 API），保留 Bots+ 原生聊天跳转与详情路由，不自绘聊天、不嵌 `AgentChat`。

- **`bots` 主页（`BotsScreen`）**：外层按实测宽度与 `layout.compact` 经纯函数 `isSplitWorkspace(compact, width)`（阈值 `WORKSPACE_SPLIT_MIN_WIDTH = 640`，未测量时宽屏乐观分栏避免首帧闪列表）决定分栏。
  - **分栏态**：左列固定 `WORKSPACE_LIST_WIDTH = 300px`（`surfaceSidebar` 背景 + 右边框），顶部搜索 + `ChevronsLeft` 收起按钮，次行仅「概览」「团队」视图切换（不折行），归档显示开关放在 bot 滚动列表底部，底部固定操作栏（`+ 新建 bot` 主入口 + 审批/Doctor/设置图标按钮）。收起后变 56px 图标轨（`WORKSPACE_RAIL_WIDTH`：`»` 展开、`LayoutGrid` 概览（含选中态）、`+` 新建、bot 头像选 bot、底部审批与设置）；折叠态持久化在设备设置 `bots-plus-ui.workspaceListCollapsed`（`scope: "device"`，zod default 补旧文档，不发 RPC，LD-4 不变）。
  - **右栏三态**（纯函数 `resolveWorkspaceRightPane(selectedBotId, paneTab)`）：`bot`（嵌入态 `<BotDetailScreen key={selectedBotId} embedded>`，按 key 切换 bot 重置状态并**默认直达 `basic` 分区**；有 `primaryChatId` 时头部附「打开主聊天」主按钮，kebab 靠 `space-between` 右对齐；返回分区目录后，嵌入态右栏宽 ≥720px 时目录以 2 列卡片网格渲染）、`teams`（独立团队视图：F24 effective 时以 `<TeamsSection pageMode>` 渲染——自带中文页头「团队」与右上主按钮「新建 team」、空态居中提示、导入团队包默认折叠、列表卡内不重复底部新建行；F24/F33 未生效时显示引导卡并跳设置 Flags Tab——**团队入口恒显示**）、`overview`（概览 Dashboard：未归档/待审批/未归档缺依赖三统计卡——**`summarizeBotsOverview` 的 `unmetBotCount` 只算未归档 bot，与左列默认可见集合一致；审批与缺依赖卡均可点击分别跳审批/Doctor**——+ 快捷入口 + 前 6 bot 快速选择，不放重复的新建 bot 主按钮）。
  - **新建 bot 入口与建后承接**：固定主入口在左列 Footer（窄屏顶部/窄轨 `+`）；跨屏触发走 `client/workspace-layout.ts` 的一次性 intent（`requestNewBotIntent` + `subscribeNewBotIntent`/`consumeNewBotIntent`），命令中心 `bots-plus-new-bot` 与侧栏齿轮弹窗均可触发，已在 `bots` 页时订阅即时弹窗不依赖路由重挂载。`NewBotSheet` 新增 `onCreated(botId, title)`：分栏态清空搜索词并自动选中新 bot 打开右栏详情，窄屏跳 `bot-detail`。
  - **选中与路由**：分栏内点击 bot 只本地 `setSelectedBotId`（不进路由历史）；`bot-detail` 独立 screen 保留（侧栏置顶「打开详情」、办公室摘要卡等外部跳转不受影响）。`bots` screen 支持 `params.botId` 初值，列表刷新经 `retainSelectedBot` 剔除已删除 bot 回概览。窄屏（`layout.compact` 或实测宽 < 640px）保持原单栏列表跳 `bot-detail`。
- **新建 bot 表单（`NewBotSheet`）**：`seeded` 后再挂载表单字段（`InputField` 非受控 `defaultValue` 仅在挂载时读取，先挂载后异步播种会丢预填值）；name 输入框 `key` 绑定 `draft.presetId` 使切换预设即重置名称显示；`seedNewBotDraft` 命中默认预设时同步预填 `preset.draft.name`；必填校验按字段 `onBlur` 标记 `touched`（未触碰不红字、触碰后实时更新）；provider 用裸 `SettingsSelect`（外层不再叠 `paddingHorizontal` 双缩进），`options` 首项加 `value: ""` 占位「请选择 Provider…」避免空 trigger 胶囊。
- **设置中心（`BotsPlusSettingsHub`）**：标题单源 `settings.hub.title`（`Bots+ 设置` / `Bots+ Settings`，宿主 Settings 菜单、`bots-plus-settings-screen` 顶部标题与各处齿轮按钮 label 统一；左竖导航内**不再重复渲染一行标题**，导航首项 `paddingTop: 16` 与右侧内容首行顶对齐）。`isVerticalHubNav`（阈值 600px）为真时改左侧竖排导航列（176px，6 个带图标 Tab 行）+ 右内容区；「常规」Tab 为「新建 bot 默认值」分组标题 + provider/preset 卡片 + 圆角说明卡。命令中心有 `bots-plus-open-settings` 直达常规 Tab。
- **侧栏齿轮弹窗职责**：`pinnedOpen`（「侧栏置顶 bot 点击打开」）只在侧栏齿轮弹窗编辑；pin 列表用 `SettingsCard` + `SettingsSwitch` 开关行（label「已固定到左侧栏 (n/8)」），底部仅保留一个「Bots+ 设置」outline 出口按钮（**不放新建 bot 主按钮**，避免喧宾夺主）。
- **共享 `KebabButton`（`client/controls/controls.tsx`）**：固定 `minWidth: 32, minHeight: 32` + `hitSlop={6}`（视觉 32px、热区 44px），图标 `size={16}`，避免原 22px 小按钮在标题旁像标点冒号且与 pin 热区过近；5 处调用方（bot 行、bot 详情、例行行、剧本行、team 行）props 契约不变。

### 3.18 Bot / Team 可逆归档（2026-12-29）

> 不做物理硬删除：审计哈希链、记忆日志与宿主聊天 agent 全部保留；归档恢复后 bot/team id 可继续原样使用（解决旧单向归档永久占死同名 id、归档 team 僵尸行点不开的问题）。

- **契约（法数不变 46，向后兼容）**：`bots.archive` 与 `teams.archive` 入参由 `idInput` 扩为 `z.object({ id, archived: z.boolean().default(true) }).strict()`——旧调用方只传 `{ id }` 行为与默认值完全不变，仍为插件自身 RPC（非 `bots-contract.ts` 跨插件文件契约，无需 paseo-im 联动）。
- **服务端状态机**：
  - `archiveBot(registryDir, id, archived = true)`：`archived=true` 置 `archived` 与 `pinned=false`；`archived=false` 清 `archived`（不走 `updateBot` 的「已归档拒改」限制）；仅当目标态未成立时写盘并递增 `revision`，幂等返回 `true` 不空涨 revision。handler 经 `auditMutation("bots.archive", { botId, archived }, ...)` 审计先行并调 `syncImTargetsSafe`。
  - `archiveTeam(dataRoot, id, archived = true)`：状态真实迁移时返回 `true` 并 `revision+1`，幂等无变化时返回 `false` 不涨 revision（归档与恢复同一口径）。归档分支写 `archivedAt`；恢复分支（`archived=false`）在已未归档时幂等返回 `false`，否则在串行锁内**先跑 `assertRosterAgainstRegistry`（成员 SAFE_ID 合法、仍存在且未归档）与 `assertMemberUniqueness`（成员未被其它活跃 team 占用）**，通过后才写 `archivedAt=null`（失败零落盘）。F24 门控保持两向均生效。
- **UI 入口与收尾**：
  - Bot 归档/恢复：左列 `BotRowCard` kebab（窄屏/分栏共用 `rowMenu`）与详情头部 kebab 均有「归档 bot / 恢复 bot」（已归档行菜单隐藏 pin 项）；归档弹 destructive 确认（文案明示可恢复与聊天保留），恢复无需确认；成功后刷新列表/详情、清理 device `pinnedBots` 中该 id、若当前选中行被隐藏则切回概览。
  - **菜单上下文（关键）**：`bots` 与 `bot-detail` 的 `MenuProvider` 挂在 `index.client.tsx` 的 screen 注册外层，组件内部不再自包 `MenuProvider`——保证屏幕本体的 `useMenu()` 与子行读同一 context（否则本体读到 `createContext` 默认空函数导致 kebab 点击无响应）。
  - 侧栏自清理：`BotsPlusSidebarItem` 在 `bots.list` 已成功拉取后自动从 device `pinnedBots` 剔除已归档/不存在的 id（防其它入口归档导致 `n/8` 名额被死 id 占用；冷启动未拉到时不清）。
  - Team 列表：默认只渲染未归档 team，底部放「显示已归档团队 (n) / 隐藏已归档团队」开关；已归档 team 菜单只给「恢复团队」（编辑仍服务端拒改故不提供），恢复失败由 toast 显示服务端冲突原因。

### 3.19 字段门控归属、开关请求态与库子 Tab（2026-12-29，UX 二轮 S2 批）

- **开关值语义（`flags.list` 补 `requested`）**：契约 item 增 `requested: z.boolean().default(false)`（`default` 兼容旧解析，**法数仍 46 不变**），服务端按解析序 `botFlags[id] ?? hostFlags[id] ?? 出厂默认` 填充（不叠 `requires` 闭包）。全局 `FlagsSettingsScreen` 与 bot 详情 `FlagSwitches` 的 `SettingsSwitch.value` 统一改绑 `requested`：`onValueChange(next)` 只在 `next === true && requiresUnmet.length > 0` 时拦截并 toast 依赖原因，**向「关」方向永远可点**（修掉显式请求开但依赖未满足时显示为关且点不动的问题）。详情 `FlagSwitches` 改用宿主 `SettingsSection`/`SettingsCard`/`SettingsSwitch`（右侧标准开关），顶部加 `SearchField` 过滤，label 附 `UNIMPLEMENTED_FLAGS` 后缀、error 行提示未实现无运行时效果。
- **字段级门控提示归属**：`access-editor.tsx` 删除在 children 上方插浮动文字的 `FieldGate`；纯模块 `client/field-gate-note.ts` 的 `fieldGateNote(flagId, enabled)` 计算文案（对 `UNIMPLEMENTED_FLAGS` 成员无论开关都如实注明「尚未接入运行时」），经 `StringListField` 新增 `gateNote` 属性渲染为紧随本字段 `RowText` 下方的琥珀色提示；`cwd` 输入框去掉外层多余 `paddingHorizontal` 与下列字段对齐，`access.cwd.hint` 去掉「F32 开启即有运行语义」误导表述。
- **下拉占位与 hint 诚实**：`compat-settings` 与 `usage-review` 的 bot `SettingsSelect` 首项补 `value: ""` 占位 label；compat 导出 hint 分 `shareable.length === 0`（真无可导出 bot）/ 未选中（提示先选 bot）/ 已选（显示 bot 名）三态，导入区文本框与「添加 bot」按钮收进同一 `SettingsCard`。新建弹窗 provider 已于前批修复，全仓其余 `SettingsSelect` 均已核查 `value` 在 `options` 内。
- **库页子 Tab 与新增折叠（`LibrarySettingsScreen`）**：顶部 `技能` / `MCP` 本地子 Tab（仅挂载当前 Tab 的 JSX，隐藏分支 flag-off 提示归属对应 Tab）；各 Tab 内工具行右侧放 `+ 新增…` 切换按钮，新增表单默认收起为独立 `SettingsCard`（点击展开），列表卡只渲染列表；MCP id label 改用新键 `library.mcp.form.id`（`MCP id`），不再误用值为「技能 id」的 `library.add.id`。
- **设置右屏页头与文案/边框一致性**：`BotsPlusSettingsHub` 在 `panels` 前统一渲染当前 Tab 的 20px 标题 + `settings.tabSub.*` 副标页头；`presets.empty` 补「存为预设」入口引导；`bots.skills.note` / `bots.runs.later` 去掉「随后续批次 / 随 ③ 批」过期话术改为指向库评审与 Doctor 的诚实说明；`soul-editor` 文本域 label 改 `soul.field`（`正文（Markdown）`）消除与页头标题重复；记忆 chip 改 `bots.memory.linesChip` 标明行数；`multilineStyle`、`InputField`、`StringListField` 输入框默认边框由 `transparent` 改为 `colors.border`（`fieldStateStyle` hover/focus 覆盖不变）；`model.provider`/`model.model` zh 值统一为 `Provider`/`模型`。

### 3.20 开源化门面与开关收纳（2026-12-30，开源 P0 批）

- **SDK 与运行环境声明对齐**：`@getpaseo/plugin` 与 `@getpaseo/client` devDependency 从 `0.18.1` 升至精确的 `0.23.0`（与实测宿主一致）。SDK 0.23.0 中 `PluginScreenProps` 新增必填 `openScreen(input)`，工作台嵌入 `<BotDetailScreen embedded>` 时显式传 `openScreen={(input) => client.openScreen(input)}`。`paseo-plugin.json` 的 `requirements.paseo` 收敛为 `">=0.23.0"`（移除 README/OVERVIEW 过期的 `<0.19.0` 上限），并声明 `name: "Bots+"`、英文安全自治定位 description 与 `translations["zh-CN"]`。`package.json` description 同步。
- **未实现 flag 与未生效字段隔离**：
  - 全局 `FlagsSettingsScreen` 与详情 `FlagSwitches` 的四环主列表都过滤掉 `UNIMPLEMENTED_FLAGS`（F22/F27/F28/F30/F32，共 5 项），主列表计数按已实现项计算；底部新增独立的「路线图预览（未接入运行时）」折叠卡（`previewOpen` 默认 `false`），展开后附「占位无运行时效果」说明并复用原 `renderRow`/`renderSwitch`（允许关闭已误开的项，确认弹窗等原有规则不变）。若用户正在搜索框输入关键词，主列表过滤与底部预览独立（预览卡不因搜索自动展开）。
  - 详情 `bots.section.flags` 分区标题由 `Flags` 改为「高级特性开关 / Advanced flags」；开关 label 由 `Fxx 名称` 改为 `名称（Fxx）`（中文/人话在前，编号括注在后）；`FlagSwitches` 的 `requiresUnmet` error/toast 文案把依赖 id 映射为 `flags.title.<dep>` 名称展示。
  - 访问控制编辑器 `AccessEditor` 主卡只保留生效字段 `alwaysAllow`（F09）与 `mcpServerIds`（F13）；`cwd`（仅存储不消费）与 `apps`（F30 未实现）移入卡片底部默认折叠的「上游兼容与未接入字段」区（`compatOpen` 默认 `false`），底部 `CommitError` 保持在折叠区外可见。
- **CI 与发布门面守卫**：
  - 新增 `.github/workflows/ci.yml`（GitHub Actions，Node 24）：`verify` job 在 `npm ci` 后跑 `typecheck`、`npm test`、`check-i18n.mjs`、`design-check`、`check-redaction.mjs`；独立 `manifest-build` job 按 `paseo-plugin.json` 的 `build` 命令实际执行生产构建验证。
  - 新增 `tests/release-guard.test.ts` 四类守卫：① 扫描 `server/`、`shared/`、`index.server.ts` 的非相对裸包 import，断言只能是宿主 external（`zod`、`@getpaseo/plugin`）或 `package.json dependencies` 声明项；② `manifest.requirements.paseo` 在 `README.md`、`README.zh-CN.md`、`OVERVIEW.md` 一致声明且无 `<0.19.0` 残留；manifest `icon`/`media` 引用文件真实存在；③ CI workflow 覆盖全部门禁命令；README 中的本地相对链接目标文件存在；④ 源码门禁断言未实现 flag 隔离与访问控制字段默认折叠。
  - **门面文档重写**：`README.md` 改为英文主文档（含 CI/License/Paseo badges、价值主张、与上游对比及兼容导入迁移表、实机裁剪截图 `assets/screenshots/workspace.png` 与 `flags.png`、`paseo plugin add git:...` 安装与 60 秒上手、安全模型、开发命令），`README.zh-CN.md` 为完整中文对应版；`OVERVIEW.md` 重写发布契约（纠正旧的「F12–F14 未实现」「UI 未实机验收」「<0.19.0」错误声明，写清可选桥接、读写/子进程/网络运行面清单与真实限制）。README 截图在生成时裁掉宿主侧栏，不含本机路径。

### 3.21 建 bot→开聊→跑例行→看结果主闭环（2026-12-30，功能诊断 F1 批）

- **诊断根因修复**：旧代码 `enabledRoutines` 用 `!r.bot.archived && r.bot.primaryChatId` 过滤，导致创建时 provision 失败的 bot 的例行被调度器**静默丢弃从不触发**；UI 又因 `primaryChatId` 为空不渲染聊天入口，只提示调用 RPC `bots.send`，形成死结。
- **统一幂等初始化**：`index.server.ts` 抽取 `provisionForBot(botId, api)`（per-bot Promise 串行链防并发 revision 冲突，每次重读最新 bot，统一装配 F10/F33/F25/F09/F12、libraryMcp、relay mountTools 与 materializeSkills，写 `askbot.auto-allow` 审计），供 `bots.create`、`bots.send` 共用（`bots.create` 失败不回滚 bot 语义保留）。`bots.send` 契约 `text` 改可选（`min(1).optional()`，向后兼容）：不传 `text` 仅初始化并返回 `{ workspaceId, primaryChatId }`（零模型调用），传 `text` 才审计 `bots.send` 并投递消息。
- **调度器前置初始化**：`SchedulerDeps` 新增可选 `beforeRun(ref)`，在 `runCycle` 开环生成 `extras` 与 `dispatch`（登记 `pendingByAgent` 键）之前执行，回填真实 `agentId`（`routineChatId ?? primaryChatId`），保证 pending key、`preTurnId` 与后续 `reportTurnOutcome` 的 `agentId` 完全一致；`beforeRun` 抛错回退原 ref 走 `execute` 失败分支正常计失败/熔断。`enabledRoutines` 移除 `primaryChatId` 过滤（保留 `!archived`）。
- **Run 摘要与历史去重**：
  - `RunRecord` 与契约 `routineStatusSchema` 新增可选/默认字段 `summary`（默认 null）与 `agentId`（默认 null，handler 投影时按 bot 当前 `routineChatId ?? primaryChatId` 填充），**RPC 法数仍为 46 不变**。
  - 纯模块 `server/turn-text.ts` 的 `extractLastReplyText` / `foldRunSummary` 负责从 timeline entries 提取目标 turn 最后助手回复并折叠截断（600 字）；`agent.turn.after` hook 仅在 `scheduler.isRoutineTurnPending` 为真时拉一次 timeline，经 `redactSecrets` 脱敏后作为第 4 参传给 `reportTurnOutcome` 写入 `rec.summary` 随 run JSONL 落盘；失败/interrupted 无摘要时回退填 `stopReason`。
  - **`tailRuns` 按 `runId` 去重修复**：原实现逐行倒序 push，同一 run 的多次状态快照会让 `limit>1` 结果重复出现；现按倒序首见 `runId` 去重只保留最新状态。
- **UI 主闭环接线**：
  - `BotDetailScreen` 统一动作行 `renderChatActions()`（嵌入目录态与二级分区态都显示）：未初始化且未归档显示主按钮「初始化并打开主聊天」（调 `bots.send` 纯初始化 → `detail.refresh()` → `navigation.openAgent`）；已初始化显示「打开主聊天」与「打开例行聊天」（若有 `routineChatId`）。提示文案去掉 `bots.send` RPC 黑话。
  - 新建 `client/run-history.tsx` 的 `RunHistorySection` 挂在 bot 详情「例行」分区下方（F05 开启时）：routine 选择 chips（多条时）+ `runs.tail` 10s 轮询展示最近 8 次 run 状态色点、本地时间、连败数、`summary`（4 行）、`interrupted` 重试（调既有 `routines.retry`）与「查看对话」（`onOpenAgent` 跳宿主聊天）。纯映射逻辑在 `client/run-history-model.ts`。
  - 工作台与列表 `BotsScreen` 增加 `routines.status` 30s 轮询，`BotRowCard` 副标题展示 `例行异常 N`（failed/circuit-open/interrupted 计数）警告色提示。

### 3.22 审批服务端原子执行与持久化重试（2026-12-30，功能诊断 F2 批）

- **旧问题**：`ApprovalService.decide` 仅改卡 `status` 不执行动作，`dream.apply` 写回在浏览器端串两次 RPC 编排；IM 代批（`consumeDecisions` 回调）只调 `approvals.decide` 导致「IM 批了记忆没写回」；UI 第二步失败时重试入口存在 React 内存 `failedApplies`，刷新/重启后卡已从 pending 消失形成永久幽灵单。
- **契约扩展（法数仍 46 不变）**：`approvals.pending` input 增 `includeFailedApplies`（default `false` 兼容旧调用与侧栏角标），output item 增 `status`（default `"pending"`）与 `applyError`（default `null`）；`approvals.decide` output 增 `applyState`（`"applied" | "failed" | "none"`，default `"none"`）与 `applyReason`（default `null`），`status` 枚举保持不变。
- **服务端持久化状态**：`PendingCard` 增可选 `applyState`/`applyError`/`appliedAt`；`ApprovalService.decide` 原签名与返回结构不变（旧单测零影响），新增 `recordApplyResult`（串行链内先写 `approvals.apply.result` 审计再原子写卡）与 `pendingWithRetryableApplies`（含 `status==="pending"` 或 `status==="approved" && applyState==="failed"`）。
- **协调器 `server/approval-coordinator.ts`**：`decideAndApplyApproval` 先 `approvals.decide`，批准且 `kind === "memory-write"` 时服务端直接调用 `applyMemory`（轻量 `dreamMemoryPort` + 卡 data，零模型调用、零额外 daemon 连接）执行写回，捕获所有异常并以 `recordApplyResult` 持久化结果（成功 `applyState="applied"`，失败 `"failed"`）；非 memory-write 返回 `applyState="none"` 只归档。`approvals.decide` RPC 与 IM `consumeDecisions` 的 `decide` 回调都接同一协调器（IM 回调映射回 `{ applied, status }` 满足 receipt 结构）。`dream.apply` RPC 执行后也调用 `recordApplyResult`，故重试成功会自动将卡从待重试列表移除。
- **审批页重写**：轮询 `approvals.pending`（`includeFailedApplies: true`），彻底删除浏览器两次 RPC 串联与 React 内存 `failedApplies`；已批准失败卡以警告边框持久显示卡名、失败原因、服务端持久说明与「重试应用（幂等）」按钮（调 `dream.apply`）；待批 `memory-write` 单次点击「批准并写回」直接按服务端返回 `applyState` 给成功/失败 toast；非记忆卡按钮改为「知悉确认」并保留仅记录提示，`routine-disabled` 额外提供「去启用例行」跳 `bot-detail` `section:"routines"` 直达设置。F08 title 统一改「提案审批（记忆写回）」（`shared/flags.ts`、`docs/flags.md`、i18n 同步，LD-2 通过），清理 README/OVERVIEW 残留「bot 改配置必出提案卡」表述。

### 3.23 F3 语义一致性与产品聚焦（2026-12-30）

- **F25 委派解耦团队**：`F25.requires` 从 `["F24"]` 改为 `["F33"]`（跨 bot 委派本就经 relay 工具注入运行，`relayVisibleTools` 三态门只查 F33/F25/contactBots，不查 F24；`list_bots` 列全部非归档 bot，`team` 字段仅附加信息）。`docs/flags.md` 依赖表与说明同步；LD-3 边数仍 32 闭包。bot 无需建团队即可用 `ask_bot`。
- **F29 语音标未实现、头像去 F29 门控**：`UNIMPLEMENTED_FLAGS` 纳入 `F29`（现为 6 项：F22/F27/F28/F29/F30/F32），F29 title 改「语音配置（未接入运行时）」；详情 `avatar` 分区去掉 F29 `FlagOffNote` 与 disabled 门控（基础外观常开可编辑）；`voice` 分区从详情 `sections` 列表移除（bot schema 字段与已存值保留不丢，UI 不再提供无运行时效果的表单）。主开关列表展示 28 项已实现 flag。
- **F03 诚实命名对齐**：F03 title 改「per-bot 模型/档位（控制模型编辑权限）」，description 与 `docs/flags.md` off 行为列明确「关闭锁定模型编辑器 UI，已保存模型配置仍按其配置运行」（不假装回退 host 默认模型，也不冒称关闭即运行时失效）。
- **用量评审收纳一级 Tab**：`HUB_TABS` 收敛为 5 项（`general`/`flags`/`library`/`presets`/`compat`）；`hub-tabs.ts` 新增纯函数 `resolveHubInitial(input)` 返回 `{ tab, openUsage }`（`"usage"` 映射为 `{ tab: "flags", openUsage: true }`）。`BotsPlusSettingsHub` 的 `initialTab` 改为接收原始字符串并在组件内调 `resolveHubInitial`（`index.client.tsx` 直传 `params.tab` 原串，不再提前 `parseHubTab` 丢信号）；Flags Tab 在开关列表下方渲染默认折叠的「用量评审」卡（`usageOpen` 默认 false 懒挂载 `UsageReviewScreen`），命令中心用量评审入口、旧 `tab=usage` 与旧 `bots-plus-usage` screen id 均自动落 Flags 并展开该卡。

### 3.24 商店宣传图与文档归档（2026-12-30，开源化第二批）

- **商店卡片宣传图**：新增 `assets/promo/` 5 张 1600×900（16:9）英文宣传图与 `assets/promo/zh-CN/` 5 张中文对应图（主题依次为双栏工作台、定时例行可见可控、审批真执行不丢单、自动体检与哈希链审计、上游兼容迁移）。视觉为深墨绿网格渐变 + 左侧大标题与青绿高亮副标 + 右侧 macOS 窗口框，内容混用无路径泄露的真实界面截图与严格按真实组件字段/按钮文案绘制的界面卡（不虚构未实现动作）。全部文案与已实现能力一致（不沿用上游“改配置必批”等夸大话术）。
- **manifest 接入**：`paseo-plugin.json` 默认 `media` 为纯英文界面图——首位为英文实拍工作台 `assets/workspace-en.png`（Language=English、隔离示例数据），后接内嵌英文界面的 `assets/promo/02-routines.png` 与 `03-approvals.png`（01/04/05 内嵌中文界面，不进默认英文 `media`）；`translations["zh-CN"].media` 为 5 张中文宣传图（`release-guard.test.ts` 校验全部路径存在）。`README.md` 与 `README.zh-CN.md` 首屏主视觉仍用对应语言的英雄宣传图。
- **文档分层与仓库元数据**：新建 `docs/README.md` 明确区分「用户与发布契约文档」和「历史研发档案」，并在 `docs/research/README.md` 顶部补档案说明；无代码/测试引用的 `docs/execution.md` 用 `git mv` 移至 `docs/history/execution.md`，同步更新 README 引用。新增 `.gitattributes`：标记 `third_party/**` 为 `linguist-vendored` 且 `export-ignore`（不计入 GitHub 语言占比、不进源码归档），`docs/research/**` 标记为 `linguist-documentation`。

### 3.25 界面语言：跟随宿主与手动覆盖（2026-12-30）

- **语言来源与优先级**：`shared/locales.ts` 维护当前 `activeLocale`（初值 `zh-CN`），`t(key)` 默认读它。有效语言由 `resolveLocale(hostLocale, preference)` 合成：偏好来自设备级 `botsPlusUiSettings.language`（`z.enum(["auto","zh-CN","en"]).default("auto").catch("auto")`，不占 RPC 名额、向后兼容旧文档），`hostLocale` 来自宿主 `client.i18n.locale`（宿主 `i18n.resolvedLanguage ?? i18n.language` 的实时 getter）。`preference !== "auto"` 时直接固定该语言；`auto` 时 `zh*` → `zh-CN`，其余非空宿主语言 → `en`（仅发布中英双语，日语/西语等回落英文，与 `paseo-bots` 一致），宿主语言为空时回落 `zh-CN` 保持纯 Node 测试默认行为。
- **响应式切换与重挂载**：`client/locale-store.ts`（纯 TS 可单测）订阅宿主 `client.i18n.subscribe`（运行时即 `PluginTranslationRuntime`，`contribute` 内 `connectHostI18n` 连接、清理函数中解绑），宿主切语言即同步 `activeLocale` 并通知订阅者。`client/locale-gate.tsx` 的 `LocaleGate` 读 `useSettings` 偏好并在渲染期 `syncPreference` 同步 `activeLocale`（只写变量不通知，避免渲染期触发他组件更新），挂在 `index.client.tsx` 每个 screen / 侧栏入口 / `addSettingsScreen` / 办公室面板 `Component` 根上（在 `MenuProvider` 外层），以 `<Fragment key={locale}>` 在有效语言变化时重挂载整棵子树——既重算全部渲染期 `t()`，也绕过 `React.memo` 与本地缓存标签，同时关闭残留菜单。
- **模块顶层快照治理**：`STATE_LABEL`（导出）改为 `crewStateLabel(state)` 函数并迁移 `office-view.tsx`/`office-panel.tsx` 全部调用点；`PALETTE_OPTIONS`/`SHAPE_OPTIONS`/`RUN_STATE_LABEL`/`ROUTINE_PROP_A11Y` 同理改为调用期函数。`tests/locale.test.ts` 加 AST 断言禁止函数体外出现 `t()` 调用。屏幕 `title` 支持函数处统一用 `() => t(...)`。
- **协议哨兵与字典解耦**：Doctor `bridgeHealth` 的未启用哨兵值 `"未启用"` 是服务端协议字符串（`index.server.ts` 产出、客户端 `bridgeStatusKind` 比对），原先放在字典键 `doctor.bridge.offState` 里导致 `en` 值不得不含中文。现抽出共享常量 `BRIDGE_OFF_SENTINEL`（`shared/contracts.ts`）双侧共用，从两个字典移除该键。`check-i18n.mjs` 新增 `en` 值零 CJK 检查（语言本名固定为 `LOCALE_NATIVE_NAMES` 代码常量，不入字典）。新增 `common.listSeparator`（`"、"` / `", "`）替代本地化标签拼接里的写死顿号。现双语键集 **822 键**。
- **入口与已知边界**：设置中心「常规」首行新增「界面语言」下拉（`跟随 Paseo 语言` / `简体中文` / `English`），保存后经共享 react-query 缓存即时重渲 `LocaleGate`。服务端报错/Doctor 明细字符串、命令中心静态注册标题与已打开窗口的宿主缓存标题不在本次客户端界面语言范围（窗口标题重开或宿主切语言后刷新）。

### 3.26 上架说明页合规与安装构建清理（2026-12-30，R0 发布卫生批）

- **上架 overview 合规**：按官方 publishing 指南重写 `OVERVIEW.md` 为英文默认说明页并新建 `OVERVIEW.zh-CN.md` 中文翻译（精确规范语言标签命名）；正文任意位置不含 `paseo plugin add` / `npm install` / `npm i` 字面量（官方 publication validator 会直接拒收，安装命令只保留在 README）；按「做什么 → 工作方式 → 环境 → 能力与设置 → 数据/网络/子进程 → 权限与安全边界 → 已知限制」平实句式重排，移除内部批次口径与过时语音编辑器限制，并明示 46 个插件 RPC 均为宿主默认 Owner-only（`daemon.manage`）。
- **安装构建步骤清理**：`package.json` 无运行时 `dependencies`（`zod`/`@getpaseo/plugin` 由宿主编译与运行时注入），按官方「只用宿主库无需 preparation command」移除 `paseo-plugin.json` 的 `build`（`npm ci --omit=dev --ignore-scripts`）；CI 的 `manifest-build` 改为契约校验（有 `build` 则执行；无 `build` 且无运行时依赖通过；有运行时依赖却缺 `build` 失败），`tests/release-guard.test.ts` 增加 overview 契约与 manifest build 契约两条守护测试。
- **清理与变更记录**：删除未挂载的 `client/editors/voice-editor.tsx` 与 `client/editors/index.ts` 桶导出，修正导入编辑器注释与门控映射中过时的 F29 表述；`CHANGELOG.md` `[Unreleased]` 重写为准确的分类发布条目（去除内部批号/问题编号与被后续推翻的历史描述，保留 `[0.1.0-rc.2]` 及更早历史）。

### 3.27 D4 小防御批：compactSnapshot 兼容与 Doctor daemon 暴露告警（2026-12-30）

- **provider snapshot 紧凑形态兼容**：新增纯函数 `client/provider-snapshot.ts` 的 `expandProviderSnapshotEntries(snapshot)`——仅在完整 `entries` 为空且存在 `compactSnapshot` 时按 `thinkingSets[index]` 展开模型（还原 `provider`、`thinkingOptions`、`defaultThinkingOptionId`，去除 `thinkingSet` 索引；索引越界不崩不加选项），再合并顶层 `fetchedAt[provider]`；两者并存时保留完整 `entries`（不无条件优先 compact，避免丢非 compact 字段）。`client/bots-screen.tsx` 的 `useModelCatalog` 在初始 snapshot、`waitForReady` 刷新与 loading 判定三处统一走该展开函数。
- **Doctor daemon 暴露检查**：新增 `shared/daemon-exposure.ts`（纯字符串判定 `isLoopbackListen` / `daemonExposureWarning`）与 `server/daemon-exposure.ts`（`collectDaemonExposure` 读 `<PASEO_HOME>/paseo.pid` 的 `listen` 与密码配置状态：仅判定 `PASEO_PASSWORD` 或 `config.json` 的 `daemon.auth.password` 是否存在，不读取/返回密码内容，config 损坏记为 `null` 不误报）。`0.0.0.0` / `[::]` 通配绑定在连接守卫中作为本地目标放行，但在暴露告警里按非回环处理。`doctor.run` 输出新增 `environment: { listen, passwordConfigured }`（带默认值向后兼容）；`summarizeDoctor` 增 `daemonExposureWarn` 并计入 `hasIssues`；Doctor「需要关注」卡渲染 `doctor.daemon.exposure` 提示（含监听地址与 `PASEO_PASSWORD`/127.0.0.1 建议）。双语新增 1 键（现 **823 键**）。
- **验证**：新增 `tests/d4-defenses.test.ts` 6 例（compact 展开/并存保真/越界/fetchedAt、监听判定与告警真值表、Doctor 汇总、`collectDaemonExposure` 文件与 env 兼容）→ 全量 **555 tests**、双 tsconfig 0 错、i18n 823 键、LD-1..5 PASS（46 RPC）、脱敏 0；生产 reload 后无头实机 Doctor 页在真实 `0.0.0.0:6767` 无密码 daemon 上正确显示暴露告警（`pageerror=0`）。

### 3.28 D3 例行成功 opt-in 通知（2026-12-30）

- **Schema 与编辑器**：`shared/bot-schema.ts` 的 `routineSchema` 新增 `notifyOnSuccess: z.boolean().default(false)`（strict 字段；旧 bot JSON 无此键解析为 false，上游 `upstreamRoutineSchema`/compat 导出不包含该字段）。`client/editors/form-logic.ts` 的 `RoutineDraft` / `toRoutineDraft` / `blankRoutineDraft` 同步；`RoutineEditor` 表单在熔断阈值后新增 `SettingsSwitch`「成功时发送 Paseo 通知」及说明，新建与编辑保存都回写字段。双语新增 2 键（`routine.notifyOnSuccess` / `.hint`，现 **825 键**）。
- **调度与发送**：`SchedulerDeps.notifyRoutineSuccess` 仅在 `reportTurnOutcome` 的 `outcome.kind === "completed"` 分支、persist+logRun 之后触发，且要求 `ref.routine.notifyOnSuccess === true`；入参 `{ botId, routineId, runId, summary }`（summary 为 F1 `agent.turn.after` 已 `redactSecrets` + `foldRunSummary` 的脱敏摘要）。pending 在 finalize 前清除，重复/晚到 `turn.after` 不会重发；失败/取消分支不调用成功通知；通知实现抛错以 `.catch(() => {})` 吞掉，不影响 run 终态 `done` 落盘。`enabledRoutines` 两处 ref 映射补 `notifyOnSuccess`。
- **原生通知载荷**：新增 `server/routine-notify.ts`（纯函数）：`formatRoutineSuccessNotification` 折叠空白、标题限 120 字（`例行完成 · bot / 例行`）、正文限 240 字或兜底「例行运行已完成。」；`buildRoutineSuccessNotification` 生成去重 key `bots-plus:routine-success:<botId>:<routineId>:<runId>` 与 `open: { type: "screen", screenId: "bot-detail", params: { botId, section: "routines" } }`。`index.server.ts` 经宿主 SDK 0.23 的 `server.notifications.send` 发送（属性/方法缺失时静默跳过）；通知只在本机由宿主展示，不向第三方发送数据。
- **验证**：新增 `tests/d3-success-notify.test.ts` 7 例（schema 默认/兼容、草稿投影、文案折叠截断兜底、key/open 载荷、开关关不通知、开关开发送一次且重复 turn 不重发、失败不通知与通知异常不影响 done 落盘）+ 更新 `form-logic.test.ts` 空白草稿默认值 → 全量 **562 tests**、双 tsconfig 0 错、i18n 825 键、LD-1..5 PASS（46 RPC）、脱敏 0；生产 reload 后无头只读实机（未点保存，`bot_test_1.json` sha256 前后一致）确认新例行弹窗渲染开关与说明、`pageerror=0`（截图 `plugin-data/bots-plus/ui-review-d3/`）。

### 3.29 D2 例行 fresh-per-run 上下文隔离（2026-12-30）

- **Schema 与编辑器**：`routineSchema` 新增 `deliveryMode: z.enum(["reuse", "fresh"]).default("reuse")`（旧数据兼容；上游 schema/compat 导出不包含该字段）。`RoutineDraft` 增 `deliveryMode` 字段，`RoutineEditor` 用 `SettingsSwitch`「每次运行使用独立会话」映射 `fresh`/`reuse`（默认关=复用），新建与编辑保存均回写；双语新增 2 键（现 **827 键**）。
- **调度器**：`RoutineRef.routine.deliveryMode` 与运行期 `prepareError`；`runCycle` 中 fresh 模式的 `beforeRun` 失败**不得回落到共享例行聊天**，改为带 `prepareError` 的 ref 走同一 `finalizeSendFailure` 失败收尾；`dispatchLoop` 遇 `prepareError` 直接抛错进入失败路径；`agentKey` 用 `ref.agentId || ref.botId`。`RunRecord` 新增可选 `chatId`（fresh 运行专属聊天 id；reuse/旧记录为 null；`toRecord`/persist/state.json 持久化），`runs.tail` 的 `agentId` 优先取该 run 的 `chatId`（旧 run 回落当前例行聊天映射），运行历史「打开聊天」按钮据此直达本次 fresh 会话。终态经 `SchedulerDeps.archiveRunChat` 归档：done / canceled / failed-after-write / 最终 failed / 熔断 disabled / 权限等待超时 interrupted / 孤儿 lease-expired interrupted 各路径均调用 `archiveFreshChat(rec)`（仅 `chatId` 非空时）；F18 自动重试不归档并复用同一 fresh 会话；归档失败吞掉不影响终态；重复/晚到 `turn.after` 因 pending 提前清理不会二次归档。
- **服务端接线**：`server/executor.ts` 新增 `createFreshRoutineChat`（配置投影与 `provisionPrimaryChat` 同源 `buildBotChatConfig`，注入 `bots-plus.bot` / `bots-plus.role=routine` / `bots-plus.routine-id` 三个 label，`idempotencyKey` 与 `agentId` 断言一致）；`index.server.ts` 的 `beforeRun` 对 fresh 例行每次运行先幂等 `provisionForBot` 再创建独立例行会话（`f25Quiet` 仍写审计 `askbot.auto-allow`）；运行期 `freshChats` Map + `plugin.load` 用 `agents.list` 的 label 重建（跳过已归档）供 permission hook 归属（防止 fresh 会话绕过 F10/F09 策略门）与 `recordTurnChatLogSafe` 的 `scope=routine` 判定；`archiveRunChat` 经 `auditMutation("scheduler.fresh-chat-archive", ...)` 先写审计再调用 `agents.ref(agentId).archive()`，并清理 Map。
- **验证与边界**：新增 `tests/d2-fresh-routine.test.ts` 9 例（schema/draft、fresh chat 创建与 label/id mismatch/缺 workspace、fresh 成功归档与 chatId、canceled/重复 turn、reuse 不归档、beforeRun 失败回落护栏、归档抛错不影响终态、lease-expired 按 chatId 归档）+ 更新 `form-logic.test.ts` 草稿默认值 → 全量 **571 tests**、双 tsconfig 0 错、i18n 827 键、LD-1..5 PASS（46 RPC）、脱敏 0；生产 reload 后无头只读实机确认新例行弹窗两个开关渲染正常（`pageerror=0`，`bot_test_1.json` sha256 前后一致，截图 `plugin-data/bots-plus/ui-review-d2/`）。未执行真实模型驱动的 fresh 例行端到端运行（涉及真实模型调用需单独授权），宿主 `agents.create`/`archive` 调用形状由 mock API 单测与类型检查覆盖。

### 3.30 D1-A 占位 flag 退役（2026-12-30）

- **矩阵收敛 34→28**：`shared/flags.ts` 移除 `F22`/`F27`/`F28`/`F29`/`F30`/`F32` 六个从未接入运行时的占位 def 与 `UNIMPLEMENTED_FLAGS` 导出；`server/doctor.ts` 的 `unimplementedFlags` 契约字段保留但恒为 `[]`（历史客户端兼容）。历史配置 JSON 中的残留 flag key 由 `computeFlags` 按 def 集合解析时自然忽略。
- **UI 收口**：全局 Flags 页与详情 Flags 分区移除「路线图预览」折叠卡与确认弹窗的占位提示；访问控制编辑器移除 `cwd`/`apps`（F30 已退役）死字段编辑面（schema/导入导出仍保留存储）；`fieldGateNote` 去掉未实现分支。Doctor 页移除未实现注记。i18n 同步移除 28 个失效键（预览卡/未实现提示/退役 flag title+description/access 兼容字段与 apps 标签），现 **802 键**。
- **文档承接**：新增 `docs/roadmap.md` 非承诺规划（6 个退役方向的重启前置 + 其他候选方向）；`docs/flags.md` 矩阵 34→28 并清除退役 id 全部引用（LD-2 同源校验通过）；README/OVERVIEW 双语与 `docs/README.md` 导航同步。
- **门禁更新**：`tests/flag-matrix.test.ts`（环计数 3/6 + 退役守护）、`tests/flag-engine.test.ts`（残留 key 忽略）、`tests/field-gate-note.test.ts`、`tests/ui-polish-gates.test.ts`（负向门禁）、`tests/release-guard.test.ts`（退役守护 + roadmap 承接断言）、`tests/flags-description.test.ts`（28 项）。

### 3.31 验证记录（D1-A）

全量 **571 tests**、双 tsconfig 0 错、i18n **802 键**、LD-1 **28 flags** / LD-2 matrix==code / LD-3 28 edges / LD-4 46 RPC / LD-5 PASS、脱敏 0；生产 `paseo plugin reload bots-plus` running。无头只读实机（见下批记录）确认 Flags 页无「路线图预览」卡、访问控制无死字段卡。

### 3.32 协作者友好权限空态（2027-01-01）

- **背景**：宿主对插件 RPC 默认要求 `daemon.manage`（Owner 专属），协作者账号打开 Bots+ 时 46 个 RPC 全部以 `PluginAccessDeniedError`（message=`Session is not authorized for plugin RPC <pluginId>.<method>`，code=access_denied）拒绝，各 surface 原先把该字符串当普通错误渲染，满屏红字。
- **实现**：新增 `client/owner-gate-model.ts`（纯匹配器 `isOwnerGateError` 类型守卫，大小写不敏感识别宿主拒绝消息、容忍 `errorText` 前后传输包装残片；未命中 fail-open 走既有错误呈现）与 `client/owner-gate.tsx`（`OwnerGate` 居中说明卡：标题/正文/指引双语 + `AlertTriangle` 图标 + 等宽诊断行保留原始错误）。接线 8 处：Bots 工作台（`bots.error`）、Bot 详情（`detail.error`，嵌入与独立页同源）、审批页（`pending.error`）、Doctor（doctor.run 错误态）、办公室面板（`bots.error`）、设置四 Tab 的列表错误位（Flags / 库 skills+mcp / 兼容导入导出）。匹配器组件分离是为了 Node 单测只能载入 `.ts`（`.tsx` 含 JSX 不可 strip-types 载入）。
- **门禁**：新增 `tests/owner-gate.test.ts` 4 例（宿主原始/剥壳/带 code 变体命中、普通错误与空值不误判、双语键齐备且 en 无中文、8 文件接线锚点）→ 全量 **575 tests**、双 tsconfig 0 错、i18n **805 键**、LD-1..5 PASS（46 RPC）、脱敏 0。
- **边界**：真实协作者会话下的门卡 E2E 未跑（需要真实 daemon 的协作者账号与配对流程，避免改动真实访问控制配置）；匹配正确性由宿主 runtime.js 源码的拒绝消息原文与单测变体覆盖。Owner 路径回归通过（无头只读冒烟：工作台/审批正常渲染、无误判门卡、pageerror 0）。

### 3.33 A2 可重复隔离 E2E 回归集（2027-01-01）

- **形态**：`scripts/e2e/run.mjs`（编排）+ `scripts/e2e/browser.mjs`（浏览器断言），`npm run e2e` 手动跑，**不进默认 `npm test` 与 CI**。两层：
  1. **daemon 层（任何机器可跑）**：临时目录独立 PASEO_HOME（随机空闲端口 + `$schema`/`version` 从真实 home 只投影这两项 + `pluginsEnabled: true`）→ `paseo daemon run` 子进程（stdio 必须保留可写管道，全 ignore 会立即退出）→ `paseo plugin add <本仓目录>`（真实信任/安装路径，目录源安装即加载 running，无需重启）→ `plugin ls` 断言 running → 清理（子进程 kill + `daemon stop` 兜底 supervisor worker + 删 home）。
  2. **浏览器层（可选，`E2E_PLAYWRIGHT_CORE` + `E2E_CHROMIUM` 齐备才跑，缺失退出码 0）**：对本机运行中 daemon（默认 `http://127.0.0.1:6767/`，可 `E2E_BASE_URL` 覆盖）做**只读冒烟**——全新浏览器 profile，按 p0-log 踩坑规则清弹窗（role=dialog 内精确 允许/Allow、What's new 按右上角几何关闭）、断言侧栏入口可见/工作台渲染/无误判 Owner 权限门卡/`pageerror=0`。
- **隔离边界（如实）**：daemon 层完全隔离（独立 home+端口，零真实数据）；浏览器层无法对隔离 daemon 做（全新 home 的 Web UI 无配对会话，页面空白），故沿历次验收脚本形态对本机 daemon 只读断言、零改动。
- **排障记录**：隔离 daemon UI 空白是配对会话缺失，不是插件问题；`paseo daemon run` 以 spawn 起跑时 stdio 全 ignore 会立即退出（需可写管道落日志）；子进程 kill 只杀 CLI 包装，worker 由 supervisor 托管须 `daemon stop` 兜底。
- **验证**：本机全链路通过（daemon 层 running + 浏览器层四断言 + 清理，退出码 0）；无浏览器环境降级为 daemon 层并通过。

### 3.34 A1 服务端领域拆分（2027-01-01）

- **形态**：`index.server.ts` 1595→1006 行（纯装配面：settings 注册、relay/scheduler/approvals/webhook/bridges/decisions 定时器/turn 与 permission hooks/共享闭包/生命周期清理）；46 个 `server.handle` 按领域迁至 `server/rpc/` 九模块——`bots.ts`（6：list/get/create/update/archive/send）、`teams.ts`（6：CRUD + F31 导入包）、`routines.ts`（3：status/tail/retry + `projectRun`/`routineAgentMap` 随迁）、`flags.ts`（2：list/set + F21/F33/F12 kill-switch 联动）、`library.ts`（11：skills 5 + mcp 6 + `resyncBotsUsingMcp`）、`memory.ts`（7 + `memoryGate` 随迁）、`dream.ts`（3：dream 2 + nightmare 1 + `dreamDepsFor`/`f26On` 随迁）、`approvals.ts`（3）、`system.ts`（5：doctor/compat×2/auditTail/usageWeekly）。共享依赖收敛为 `server/rpc/context.ts` 的显式 `RpcHandlerDeps` 契约（路径/服务/闭包/flag 门/webhook 开关），各模块 `registerXxxRpc(server, deps)` 纯函数注册。
- **不变量**：契约（46 RPC 法不变）、审计先于动作、per-bot provision 串行链、decisions 30s 轮询与 unload 清理顺序、hooks 归属语义全部原样保持；handler 体逐字搬运（仅 `context` 形参经 `deps` 取共享闭包）。
- **门禁更新**：两处源码锚测试随代码迁移——`flag-matrix` 的 flags.set 锚改读 `server/rpc/flags.ts`；`history` 的 capture 接线锚改读 `server/rpc/bots.ts` 并新增「index.server.ts 不再含 captureBotSnapshot」负向断言。
- **验证**：全量 **575 tests**、双 tsconfig 0 错、i18n 805 键、LD-1..5 PASS（46 RPC 不变）、脱敏 0；生产 reload `running`；`npm run e2e` 全链路通过（隔离安装 + 工作台渲染 + pageerror 0）。

### 3.35 C2 技能来源 URL 导入（2027-01-01）

- **契约（46→47 法）**：新增 `librarySkillsImportRpc`（`library.skills.import`，input `{ source, selected? }`，output `{ imported, skipped, revision }`）。handler 挂 `server/rpc/library.ts`（沿 A1 拆分后的领域模块，不回流 index.server.ts）。LD-4 全集锚行、`README.md`（47 RPCs）与双语 `OVERVIEW` 的 RPC 计数/网络披露同步更新；契约双侧 typecheck（本仓 + `paseo-im`）通过。
- **来源与拉取安全（`server/skill-import.ts`）**：`parseSkillSource` 严格白名单（https、无 user/pass/port、段匹配 `^[\w.-]+$` 非 `.`/`..`；支持 `github.com/<owner>/<repo>`、`/tree|blob/<ref>/<path>[/SKILL.md]`、`skills.sh/<owner>/<repo>/<name>`）；`fetchSkillSource` 在 `os.tmpdir()` 独立目录用 `execCommand("git", …)` 浅拉（`--depth=1 --no-tags --no-recurse-submodules` + 空 `GIT_CONFIG_GLOBAL` 0600 + `GIT_CONFIG_NOSYSTEM` + `GIT_TERMINAL_PROMPT=0` + 空 `credential.helper` + `http.followRedirects=false` + 空 `core.hooksPath` + `protocol.ext/file.allow=never` + `--` 分隔 + 15s/45s/25s/10s 超时），`finally` 强制删临时目录。`exec` 注入 seam 供单测离线模拟。
- **解析与落库**：`discoverSkillDirs`（深度 ≤6、跳过隐藏目录与 `node_modules`、lstat 非普通文件跳过、单批上限 30）+ `realpath` 包含性校验（防 link.path 越界）+ `readRegularFileSafe`（O_NOFOLLOW ≤256KB）+ 自写轻量 frontmatter 解析（**服务端不 import `yaml`**——非宿主 external）；解析得 `{ id: frontmatter.name, description, body }`，`origin: "import"` 走既有 `addSkill` → 落库 `enabled=false, reviewedSha=null` 且 `scanSkillText` 记入 `scanHits`；重复 id 跳过不覆盖，选中子集 `selected` 校验存在性。审计：拉取前后写 `library.skills.fetch` intent/result 行，每条导入各走一次 `auditMutation("library.skills.import")` 双行。
- **UI 与边界**：技能库标题行右侧新增 outline「从 URL 导入」次按钮（与绿色「+ 新增技能」并列），展开默认折叠的导入卡（URL 输入 + 格式/待评审/单文件边界说明 + 拉取导入按钮 + 结果汇总「导入 N 待评审 / 跳过 M：原因」）。**边界**：本库模型为单文件 SKILL.md，附带脚本/模板资源不复制，UI 与 OVERVIEW 已明示。
- **验证**：新增 `tests/skill-import.test.ts` 6 例（URL 白名单正反例、frontmatter 变体、mock git 的目录发现/同名去重/符号链接跳过/临时目录清理、未评审不可 enable/materialize、review 后可启用、契约 strict）→ 全量 **581 tests**、双 tsconfig 0 错、paseo-im 双 tsconfig 0 错、i18n **812 键**、LD-1..5 PASS（LD-4 **47 RPC**）、脱敏 0。真实 git 拉取实测通过（`skills.sh/anthropics/skills/pdf` 浅拉解析出 `pdf` 技能、revision 正常、临时目录清理，未写入用户技能库）；生产 reload `running` 后无头只读冒烟确认导入卡渲染正常（`pageerror=0`，未向用户库执行导入）。

### 3.36 服务端 i18n 精选子集（2027-01-01）

- **范围（精选子集）**：① 用户最常触发的 25 个业务报错码（bot/team 不存在或重复、归档 bot 编辑/初始化拒绝、乐观锁冲突、未知 flag、F11 强关拒绝、F24/F31/F12-F13-F14/F04/F19/F34/F26/F08 flag 门关闭、技能/MCP 不存在与重复、MCP 秘密值未配齐/键超白名单、记忆非法文件名/CAS 冲突、nightmare 缺模型）；② Doctor `bridgeHealth`/`audit` 诊断明细（stale/missing/审计哈希链损坏）在展示层英文化。通知推送文案（OS 弹窗/Telegram 代批）**不纳入**：接收者语言上下文不在服务端且无统一接收者，作为后续可选项（需 host 级通知语言设置）。`stopReason`、审计 action、状态 JSON 等持久/协议字段不随语言变化。
- **机制（`shared/biz-error.ts` + `client/srv-error-i18n.ts`）**：宿主跨进程只传 `error.message`（自定义 Error 属性被丢弃，已核实 runtime.js/session.js），故编码内嵌于消息尾部 ` [BPE:<CODE>:<encodeURIComponent(JSON params)>]`（无 params 时 `[BPE:<CODE>]`）。**原有中文前缀原样保留**：服务端测试的中文正则/子串断言与客户端 `isRevisionConflict`（「乐观锁冲突」指纹）全部不受影响。客户端统一错误出口 `errorText`（`client/controls/native.ts`，39 处调用点全汇聚）剥壳后调用 `localizeServerError`：zh 界面直接剥标记回原中文；en 界面查显式 `t("srvErr.*")` 模板表插值；未知 code/解析失败 fail-open 回原中文。词典新增 25 键（`zh-CN` + `en` 均含，en 无中文；总 **837 键**）。
- **变更落点**：`shared/biz-error.ts`（编码/解码纯函数）；`client/srv-error-i18n.ts`（模板映射）；服务端打标文件 `server/registry.ts`（含 `RevisionConflictError`）、`server/library.ts`、`server/memory.ts`、`index.server.ts` 与 `server/rpc/{bots,teams,flags,library,memory,dream,approvals,routines}.ts`。
- **Doctor 明细（`client/doctor-model` → `localizeDoctorDetail`）**：先以原值判状态（`bridgeStatusKind` 逻辑不变），仅展示文本在英文界面翻译 `stale`/`missing`/`哈希` 损坏文案，不改动桥接健康状态判定。
- **验证**：新增 `tests/srv-error-i18n.test.ts` 4 例（tag 往返含特殊字符、zh/en/未知码 fallback、Doctor 明细翻译、静态完整性守卫：扫描全部 server 文件的 `bizError` 码确保中英词典与 switch 映射齐全且 `errorText` 已接线）→ 全量 **585 tests**、双 tsconfig 0、i18n 837 键、LD-1..5 PASS（**47 RPC 不变，无契约变更**）、脱敏 0。

### 3.37 C2 多文件技能资源跟随与评审（2027-01-01）

- **范围**：消除 C2 v1「仅导入 SKILL.md、不附带脚本资源」限制。GitHub/skills.sh 导入时经 `collectSkillResources` 一并采集技能目录内的脚本/模板/参考文档/二进制资源（排除 `SKILL.md`、点开头的隐藏文件/目录、`node_modules`、符号链接项；上限 `IMPORT_MAX_RESOURCE_FILES=24` 个、单文件 `IMPORT_MAX_RESOURCE_BYTES=256KB`、单技能总量 2MB；超限不静默截断而是跳过该技能并在 `skipped` 给原因）。
- **存储与契约**：`SkillEntry` 增 `resources: { path, sha256 }[]`（posix 相对路径；`isSafeResourcePath` 拒绝对路径/`..` 段/反斜杠/隐藏段）与 `reviewedResourcesSha`；资源字节存 `$PASEO_HOME/plugin-data/bots-plus/library/skills/<id>/files/<rel>`。`skillEntrySchema` 两字段均 `.default`（旧数据兼容），契约双侧 typecheck 通过；RPC 法数不变（47）。
- **全链路评审门（三处同口径）**：`reviewSkill` 核磁盘资源字节 sha 与登记一致并登记 `resourceManifestSha`；`enableSkill` 核清单哈希 + 各文件磁盘 sha；`materialize`/`materializeSkills` 每次注入前同样核验，**任一资源文件改动或 meta 清单被篡改（增删条目）即整技能拒绝注入**；`listSkillsDetailed` 的 `reviewCurrent` 也做磁盘字节级复验（本批修掉了只比清单哈希导致的「UI 显示评审有效但物化拒绝」不一致）。
- **物化与清理**：`.bots-plus.json` 清单值升级 `{ sha, resources: { [rel]: sha } }`（读取兼容旧字符串形态）。写入时复制 `SKILL.md` + 全部登记资源；失效/停用技能清理附属文件时只删「磁盘 sha 仍等于上次写入」的文件（用户改过保留），并自底向上 `rmdir` 空目录。
- **文案与测试**：`library.import.source.hint` 双语更新为多文件+全量评审语义；新增 `tests/skill-resources.test.ts` 4 例（路径安全真值表、全链路字节级物化/篡改撤下/拒审/disable 清理、篡改清单哈希拦截、mock 资源采集+fetchSkillSource+契约解析）→ 全量 **589 tests**、双 tsconfig 0、i18n 837 键、LD-1..5 PASS（47 RPC）、脱敏 0；生产 reload `running`；真实拉取 `skills.sh/anthropics/skills/pdf` 实测返回 11 个附属资源文件（临时目录已清理，未落用户库）。

### 3.38 例行手动「立即运行一次」（2027-01-01）

- **需求缺口**：此前时间型例行只能等到点或 HTTP webhook，手动入口只有 interrupted 重试（`routines.retry`）；`Scheduler.runNow` 内部已有但被限定仅 webhook schedule。
- **调度语义（`Scheduler.triggerManual` + `findRoutine`）**：走同一 `runCycle` / `beforeRun`（含 D2 fresh 会话模式与未初始化 provision 补齐）/ `dispatch` 单飞闭环。`findRoutine` 让 `rt.enabled=false`（停用自动排程）的例行也能手动试跑（`rt.enabled=false` 仅停自动排程，不禁试跑）；**不消费槽位**——slotKey 取 `st?.lastSlotKey`（无历史则 `manual:<uuid>` 非时间槽格式），因此不会覆盖吞掉尚未触发的当日槽位，也不会重开已消费槽位（运行中 `tick` 由原有 `running` 单飞跳过）。拒绝情形返回结构化 `reason`：`not-found`（或 bot 不存在走 `E_BOT_NOT_FOUND`）/ `f05-off`（F05 关/ paused）/ `circuit-open`（熔断停用闩未清）/ `agent-busy`（运行中或单飞跳过）。per-key `manualTriggerChains` 串行链防双击并发覆盖；handler 经 `auditMutation("routines.trigger", ...)` 先 intent 后 result 双行审计。
- **契约（47→48 法）**：新增 `routinesTriggerRpc`（`routines.trigger`，input `{ botId, routineId }` SAFE_ID，output `{ ok, triggered, reason }`）。LD-4 全集行、README（48 RPCs）、双语 OVERVIEW RPC 计数同步，paseo-im 双侧 typecheck 通过。handler 位于 `server/rpc/routines.ts`。
- **UI**：两处入口共用 `runs.trigger.*` 文案（双语 +6 键，现 **843 键**）——① 例行列表行 kebab 菜单新增首项「立即运行」（`RoutineEditor` 接收 `client`，点击调 RPC 并按 reason 弹本地化 toast，无需展开运行历史）；② `RunHistorySection` 头部右侧「立即运行」按钮（带 running 加载态，触发后刷新运行列表）。注意非 Owner 协作者已被 `daemon.manage` 门拒（协作者权限空态），Owner 手动触发是有意动作。
- **验证**：`tests/manual-trigger.test.ts` 5 例（manual 立即投递到例行聊天且运行中 tick 单飞不并发、完成后当日未跑 scheduled 槽仍可触发；已消费槽不被手动试跑重开；`rt.enabled=false` 可试跑且 tick 不触发；F05/busy/not-found 拒绝原因；契约 SAFE_ID）→ 全量 **594 tests**、双 tsconfig 0、i18n 843 键、LD-1..5 PASS（LD-4 **48 RPC**）、脱敏 0；paseo-im 双 tsconfig 0；生产 reload `running`。实机无头验收：`bot_test_1` 临时置 1 条停用例行 → 运行历史卡「立即运行」按钮渲染、行 kebab 菜单展开含「立即运行」（截图 `plugin-data/bots-plus/ui-review-trigger/`），**全程未点触发零模型调用**，结束后 `updateBot` 恢复原空例列表（`routines.length===0` 已核验）。

### 3.39 待开发盘点纠偏与技能导入 i18n/审计收口（2027-01-01）

- **盘点纠偏**：`docs/roadmap.md` 重写剩余事项清单（区分上架收口、可选开发候选、长期样本/特殊环境验证、跨仓与上游依赖，剔除已完成的 C2 多文件资源、A1 拆分、A2 E2E 等陈旧条目）；`OVERVIEW.md`/`OVERVIEW.zh-CN.md` 修正网络与子进程段「只读取 SKILL.md」的过时表述（§3.37 已改为导入附属资源文件到待评审草稿）；清理 `docs/design.md` 重复的 §3.36 段及 §3.7 中 `build`/`34 行矩阵` 陈旧注释；修正 `server/skill-import.ts` 头注「只导入正文不复制脚本」的过时边界说明。
- **技能导入 i18n（无契约变更，仍 48 RPC）**：`server/skill-import.ts` 与 `server/rpc/library.ts` 的 URL 白名单、frontmatter、批量/资源上限、路径、git 拉取失败与 `skipped` 跳过原因共新增 **21 个 `E_SKILL_*` 错误码**（词典 843→**864 键**）。git 拉取失败包装为 `E_SKILL_IMPORT_FETCH`，detail 剥离临时目录绝对路径并截断 120 字。`skipped` 不经 `errorText` 出口，故在 `client/library-settings.tsx` 导入汇总展示处直接调 `localizeServerError`。
- **截断保标签与审计闭环**：新增 `clipBizMessage`（`shared/biz-error.ts`）在 160 字截断 `skipped` reason 时保留尾部 `[BPE:...]` 标签（原 `.slice(0,160)` 会把参数编码切坏）。`library.skills.import` 原先手动写 `library.skills.fetch` intent 后若拉取抛错会漏写 result 行；现补 try/catch，失败写 `phase:"result", ok:false` 后原样抛出，成功 result payload 字段（`importedCount`/`skippedCount`/`revision`）保持不变。
- **验证**：`tests/skill-import.test.ts` 增补 git 拉取失败编码与临时目录清理、截断保标签用例，新增 `tests/skill-import-rpc.test.ts` 验证失败 intent/result 审计配对与 `localizeServerError` 翻译；门禁与测试数见 `docs/research/p0-log.md` 对应条目。
