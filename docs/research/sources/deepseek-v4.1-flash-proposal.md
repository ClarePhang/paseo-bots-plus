# [source] DeepSeek v4.1 Flash 备选方案（评估对象原文）

- 采集：2026-11-10，用户经 Paseo 上传（`~/.paseo/uploads/upload_f5be06b6-36c9-45f6-a6f8-6b5707ad750e/deepseek-v4.1-flash-web-doc.md`，21,622 字节）
- 性质：DeepSeek v4.1 Flash（web）独立撰写的 paseo bots+ 备选方案，**逐字保留、未改动**
- 评估结论与采纳决策：见 `../04-execution.md` 附录 B（v1.1 变更记录）

---

# Paseo Bots+ 完整可执行方案

**文档版本**: v1.0
**目标宿主**: Paseo ≥ 0.14（依赖 `server.addHook` 稳定 API）
**核心策略**: 全量播种，数据收敛，默认分级


## 1. 设计哲学与总体策略

Paseo Bots+ 的目标不是做一个“功能更多的 Bots 插件”，而是把多 Agent 编排领域已经验证有效的模式——**安全前置、注意力最小化、记忆代谢、显式协作**——全部实现为可独立开关的模块，用**真实使用数据**而非设计时的直觉来决定什么值得留下。

三条不可妥协的原则：

**安全前置**。所有工具的调用在到达执行层之前，必须经过一次策略判断。nanoMuse 的 Sentinel 设计是这里的基准：Agent 从不直接执行工具，而是把调用交给 `Sentinel.guard()`，由策略引擎按 `allow / ask / deny` 做出决策，审批只发生在“ask”路径上。Paseo Bots+ 在插件层复现这一判断链，但由于 Paseo 的 `agent.permission.before` 是 notification 而非等待钩子，Sentinel 的“deny”无法直接阻断，只能通过**风险标注**和**推荐意见**影响审批结果。这一点必须在文档中诚实标注，避免用户产生“插件能强制拦截”的错误预期。

**注意力最小化**。dsh-superagent 的运营原则是：Agent 只在被请求或书面团队规则允许时行动，健康的工作应当保持“不挡路”，而不是持续产生状态消息。Paseo Bots+ 把这一原则落为两个可开关的行为：静默模式（抑制中间过程消息）和任务板（把长任务从对话流中移出，只在需要人类决策时出现）。

**默认分级**。原型阶段全量实现，但默认状态不是“一刀切全开”。安全基座类（Sentinel、审批卡片、超时转后台）默认开启，因为它们不改变底层权限逻辑、不引入新状态、只降低认知负担或防止阻塞。状态管理和高消耗类（静默模式、任务板、Bot Room、Router Bot）默认关闭，用户按需探索。实验性特性（自适应汇报、Replay、跨 Lobby）标记为实验性，不进入默认配置。


## 2. 架构：四层与 Paseo API 的映射

```
┌──────────────────────────────────────────────────────────────┐
│ Layer 4: 协作与分发   Bot Room / Router Bot / Cross-Lobby    │
├──────────────────────────────────────────────────────────────┤
│ Layer 3: 记忆与经验   Dream / Nightmare / Replay             │
├──────────────────────────────────────────────────────────────┤
│ Layer 2: 注意力治理   Quiet Mode / Task Board / Approval Card │
├──────────────────────────────────────────────────────────────┤
│ Layer 1: 安全与执行   Sentinel / Sandbox / Timeout-Background │
└──────────────────────────────────────────────────────────────┘
```

每一层的实现都依赖 Paseo 的特定钩子或能力，边界必须提前明确：

- **`agent.open.before`**（等待钩子）：可以修改 launch-only 的 `env`、`tools`、`mcpServers`，用于注入外部沙盒的执行后端、Dream 的专用工具、Lobby 的通信工具。
- **`agent.permission.before`**（notification）：在权限请求到达用户之前触发，用于附加 Sentinel 评级和审批卡片信息，但**不阻塞**流程。
- **`agent.turn.after`**（notification）：在每一轮结束后触发，包含 `outcome` 和 `timeline`，用于静默模式的消息抑制、任务板状态更新、遥测埋点。
- **`agent.session_open`**：可以为特定 Agent 注入插件侧 MCP 工具，用于 Lobby 通信和 Dream 的 diff 预览入口。
- **`agent.respondToPermission()`**：从插件侧回答待处理的权限请求，用于审批卡片的按钮绑定（后续阶段）。

**硬边界**：插件代码以 daemon 用户权限运行，不受沙盒限制。真正的 OS 级隔离（如 Docker、bubblewrap）必须通过 `agent.open.before` 将执行环境**外置**，而不是在 Paseo 进程内实现。


## 3. 特性矩阵与默认状态

| 特性 | 层级 | 默认状态 | 吸收来源 | 30 天核心指标 |
| :--- | :--- | :--- | :--- | :--- |
| **Sentinel 动作闸门** | L1 | **默认开** | nanoMuse | 审批决策耗时；误批率 |
| **交互式审批卡片** | L1 | **默认开** | OpenMausBot / OpenLobby | 卡片展开率；审批耗时 |
| **长命令超时转后台** | L1 | **默认开** | dsh-superagent | 后台作业比例；Bot 空转时间 |
| **外部沙盒运行时** | L1 | **默认关** | OpenMausBot | 启用率；破坏性操作误报率 |
| **静默模式（Quiet）** | L2 | **默认关** | dsh-superagent | 手动打断频率；任务完成率 |
| **任务板 + 阶段模型** | L2 | **默认关** | OpenMuse / dsh-superagent | 长任务完成率；任务板打开频率 |
| **自适应汇报频率** | L2 | **默认关（实验）** | dsh-superagent / lau-agent-dream | 汇报密度与满意度相关性 |
| **Dream 巩固流水线** | L3 | **默认开** | dream-skill | `MEMORY.md` 行数下降比；重复询问次数 |
| **Nightmare 失败复盘** | L3 | **默认关（手动）** | lau-agent-dream | `/nightmare` 触发频率；Pitfall Map 被引用次数 |
| **Replay 成功重演** | L3 | **默认关（实验）** | lau-agent-dream | 技能模板被复用次数 |
| **Bot Room** | L4 | **默认关** | agentlobbies / OpenDuet | Room 响应命中率；token 成本 |
| **Router Bot** | L4 | **默认关** | OpenLobby / dsh-superagent | 路由准确率；手动重新 @ 比率 |
| **跨 Lobby / 跨 daemon** | L4 | **默认关（长线）** | agentlobbies / Paseo Mesh | — |


## 4. 各层详细设计

### 4.1 Layer 1：安全与执行基座

#### 4.1.1 Sentinel 动作闸门（默认开）

**设计目标**：在审批请求到达用户之前，按风险等级和策略规则附加判断信息，降低审批认知负担，同时对明确的破坏性操作发出警示。

**Paseo 落地**：插件 server 端维护 `sentinel-policy.json`。`agent.permission.before` 触发时，Sentinel 读取策略，计算风险评级（`safe / moderate / sensitive`），并将结果附加到即将展示的审批请求中。nanoMuse 的风险分级可以直接映射：`safe`（工作区内文件读取、搜索）、`moderate`（网络抓取、Python 计算）、`sensitive`（shell、发送邮件、删除）。

**关键边界**：由于 `agent.permission.before` 是 notification，Sentinel 的“deny”**不能**阻止操作，只能阻止操作通过审批。因此策略文件中的 `deny` 规则应表述为“强烈不建议，需用户明确覆盖”，而非“系统已阻止”。真正的强制阻断需要在后续阶段通过 `agent.respondToPermission()` 或 Paseo 平台层面的等待钩子来实现。

**原型实现**：策略文件支持按 `(toolName, 参数模式, botId)` 分级；默认策略为“只读放行、写入询问、删除/发送强制询问并标记敏感”。

#### 4.1.2 交互式审批卡片（默认开）

**设计目标**：把审批从原生权限请求升级为时间线中的显式卡片，包含操作摘要、Sentinel 评级和推荐决策。

**吸收来源**：OpenMausBot 的 ApprovalCard 设计——显示“Bot 想要做什么”，用人类可读的标签替代工具名噪音（`Bash` → “run a command”），并提供 Allow/Deny 选项。OpenLobby 的交互式卡片进一步把按钮直接绑定到审批 resolution。

**Paseo 落地**：利用 Paseo 的自定义时间线渲染能力。原型阶段实现**只读渲染**：卡片显示操作摘要、Sentinel 风险评级和推荐决策，按钮操作仍走 Paseo 原生审批流。后续通过 `agent.respondToPermission()` 将卡片按钮直接绑定到 resolution。

**默认开理由**：纯 UI 增强，不改变任何底层权限逻辑，且直接降低审批认知负担。

#### 4.1.3 长命令超时转后台（默认开）

**设计目标**：防止 Bot 被单个长命令阻塞，保持响应性。

**吸收来源**：dsh-superagent 的 Executor 将超过 5 秒的 shell 命令转入后台，后台作业上限 30 分钟。

**Paseo 落地**：在 Bot 可用的 shell 工具外层包裹 `backgrounding-wrapper`。命令执行超过阈值（默认 5s）时 fork 到后台进程，立即向 Bot 返回 `jobId` 和占位结果。通过 `defineAgentTool` 注入 `check_job` 工具，Bot 可轮询状态或在完成时被通知。

**默认开理由**：直接解决编码场景中“Bot 卡在一个长命令上无法响应新消息”的高频痛点，且不引入新的状态管理层。

#### 4.1.4 外部沙盒运行时（默认关）

**设计目标**：为高风险任务提供 OS 级隔离，防止 Bot 的破坏性命令触及宿主机其他目录。

**吸收来源**：OpenMausBot 的每 Bot 独立“电脑”/容器沙盒。

**Paseo 落地**：Bot 配置增加 `runtime: { type: "docker" | "local", image?, mounts? }`。`agent.open.before` 将 `env` 中的 shell 执行后端指向外部容器管理服务，MCP 服务器配置也注入到该容器中。Paseo 文档确认 `agent.open.before` 可以修改 launch-only 的 `env` 和 `mcpServers`，这是可行路径。

**默认关理由**：需要用户维护 Docker/Podman 运行时，增加环境复杂度。适合高级用户在处理高风险任务时手动开启。


### 4.2 Layer 2：注意力治理

#### 4.2.1 静默模式（默认关）

**设计目标**：Bot 仅在任务完成、需要用户决策或不可恢复错误时向对话流发送消息，中间过程写入 `progress.log`，用户按需查看。

**吸收来源**：dsh-superagent 的“静默执行”原则——健康的工作应当保持“不挡路”，而不是持续产生状态消息。

**Paseo 落地**：Bot 配置增加 `attentionMode: "chatty" | "quiet" | "adaptive"`。`agent.turn.after` 钩子拦截 Bot 的回复，根据模式和任务阶段决定是否抑制中间消息。抑制的消息写入 `progress.log`，在时间线中插入一个可展开的“过程记录”入口。

**默认关理由**：用户对“看不到过程”的不安需要适应期。30 天评估指标为手动打断频率下降且任务完成率不降。

#### 4.2.2 任务板与阶段模型（默认关）

**设计目标**：把长任务从主对话中移出，以显式阶段追踪状态，主对话只显示摘要卡片。

**吸收来源**：OpenMuse 的“topic”设计（长任务拥有独立对话和笔记），以及 dsh-superagent 的 Ticket 生命周期（`person/delivery`、`person/answer`、`person/review`、`working`）。

**Paseo 落地**：任务板是插件侧的数据结构（JSON 存储）。每个任务对应一个后台 Agent session，通过 `agent.create.after` 创建，通过 `agent.turn.after` 更新状态。生命周期建模为 `queued → working → awaiting_review → done / blocked / failed`。Bot 主对话只显示摘要卡片，点击卡片打开任务详情。

**默认关理由**：引入新的状态管理层，需要用户主动选择使用。30 天评估指标为长任务（>5min）完成率和任务板打开频率。

#### 4.2.3 自适应汇报频率（默认关，实验性）

**设计目标**：根据历史交互数据自动调整 Bot 的汇报密度，而非固定为 chatty 或 quiet。

**Paseo 落地**：在 `adaptive` 模式下，从 `agent.turn.before` / `agent.turn.after` 的时间戳和用户消息频率中推导信号。如果用户在过去 N 次任务中从未查看中间进度，降低汇报密度；如果用户频繁打断询问进度，提高密度。

**默认关理由**：调参空间较大，需要真实使用数据来校准阈值。


### 4.3 Layer 3：记忆与经验

#### 4.3.1 Dream 巩固流水线（默认开）

**设计目标**：解决长期使用后 `MEMORY.md` 的噪音累积问题——重复条目、过时事实、相互矛盾的记录。

**吸收来源**：`dream-skill` 的四阶段巩固（Orient → Gather Signal → Consolidate → Prune & Index），24 小时自动触发，`MEMORY.md` 重建为精简索引（默认 < 200 行）。核心红线：不静默破坏原始证据、不编造事实。

**Paseo 落地**：
- **触发**：距上次 Dream 超过 24 小时，且 Bot 空闲超过 30 分钟。在 `agent.close.after`（notification）中做轻量检查，标记“待 Dream”。
- **阶段**：Orient（读取清单 + shasum 快照）→ Gather（`grep` 定向提取用户纠正、偏好变更、重复模式）→ Consolidate（合并重复、相对日期转绝对日期、标记矛盾但不自动删除）→ Prune/Index（重建精简索引）。
- **写回安全**：结果以 **diff 预览**呈现，用户确认后才写回。
- **专用模型**：`dreamModel` 配置，使用廉价模型，避免与主 Bot 争抢配额。

**默认开理由**：Dream 类巩固在有余地的任务上可带来显著提升且零回归（前提是严格限定在 Bot 自己的会话历史内）。用户可在 Bot 级关闭。

#### 4.3.2 Nightmare 失败复盘（默认关，手动触发）

**设计目标**：从失败会话中提取可操作的“雷区地图”，弥补 `/learn` 只沉淀成功经验的缺口。

**Paseo 落地**：`/nightmare` 命令手动触发，扫描失败或卡住的会话记录，提取：Bot 在什么条件下反复尝试相同错误路径、哪些工具调用产生了误导性结果、用户最终如何纠正。输出存储于 `memory/pitfalls/`，后续通过 MCP 工具在遇到相似模式时主动提示。

**默认关理由**：输出质量需要真实失败样本验证；手动触发避免自动扫描产生噪音。

#### 4.3.3 Replay 成功重演（默认关，实验性）

**设计目标**：对高显著性的成功任务“重演”决策路径，提炼可复用的技能模板。

**Paseo 落地**：与 Dream 共用后台调度器，但使用不同的分析提示词。输出写入技能库，与现有 `/learn` 机制对接。

**默认关理由**：收益高度依赖会话数据的质量和数量，早期阶段难以评估有效性。


### 4.4 Layer 4：协作与分发

#### 4.4.1 Bot Room（默认关）

**设计目标**：多个 Bot 在共享时间线中通过结构化 MCP 工具主动通信，而非被动监听群聊。

**吸收来源**：`agentlobbies` 的设计——Agent 通过 `lobby_ask`、`lobby_reply`、`lobby_post`、`lobby_inbox` 等普通 MCP 工具通信，hooks 在工具调用后投递消息，**空闲 Agent 会被唤醒**来响应。

**Paseo 落地**：Bot Room 是共享对话时间线，通过 `agent.session_open` 为 Room 内的 Bot 注入 Lobby 通信工具。路由采用“显式 @ + 隐式专长匹配”混合模式。Paseo 本身已有持久化 Agent 聊天房间，Bot Room 在此基础上增强通信工具层。

**默认关理由**：多 Bot 同时订阅 Room 增加 token 消耗，原型阶段限制 Room 内 Bot 数量 ≤3。30 天评估指标为响应命中率和 token 成本。

#### 4.4.2 Router Bot（默认关）

**设计目标**：元 Agent 只做准入和路由，不执行编码任务，确保上下文隔离和权限前置。

**吸收来源**：OpenLobby 的 LobbyManager（从不接触代码或回答用户问题，只负责会话路由）；dsh-superagent 的 Router-Executor 分离——Router 使用 `dsh-superagent-router` 较小工具集，Worker 使用 `dsh-superagent-worker` 完整工具集，**授权是前置的、结构化的，消息内容不能绕过权限规则**。

**Paseo 落地**：Router Bot 作为 Team 中的特殊 Bot，工具集最小化。准入闸门检查发送者白名单和触发条件（是否 @、是否来自已订阅来源）。消息内容不能改变权限规则。

**默认关理由**：引入新的消息路径，适合 Team 规模较大后启用。30 天评估指标为路由准确率和用户手动重新 @ 的比率。

#### 4.4.3 跨 Lobby / 跨 daemon 通信（默认关，长线）

**Paseo 落地**：原型阶段不实现，但**数据模型预留** `relay` 和 `daemonId` 字段，避免后续破坏性迁移。`agentlobbies` 支持通过中继实现跨机器 Lobby，Paseo Mesh 提供跨 daemon 通信基础。


## 5. 遥测与优胜劣汰机制

从第一天起，所有特性在插件 server 端记录**本地匿名遥测**（用户可导出、可关闭）：

| 指标 | 用途 |
| :--- | :--- |
| **启用率** | 有多少 Bot/用户打开了该特性 |
| **持续启用率** | 打开后 7 天内未关闭的比例 |
| **核心行为指标** | 每个特性 1–2 个专属成功指标（见第 3 节矩阵） |
| **手动覆盖** | 用户是否手动调整了该特性的默认配置 |

**30 天存活评估规则**：

1. **升级为默认开**：持续启用率 > 60%，且核心指标未劣化。
2. **保持默认关但保留**：启用率 20%–60%，或指标有改善但样本不足。
3. **降级为实验性**：启用率 < 20%，或用户频繁关闭，或核心指标无改善。
4. **移出主发布**：连续两个评估周期未达标，移入实验性仓库分支。

**关键原则**：淘汰决策由数据驱动，而非设计时的直觉。每个特性在启用 30 天后进行第一次评估，之后每 60 天复评。


## 6. 分阶段执行路线图

### 阶段一：基座与观测（第 1–3 周）

**交付**：可安装的 Paseo Bots+ 插件，默认开的 L1 特性全部可用，遥测数据开始积累。

- Sentinel 动作闸门（策略文件 + `agent.permission.before` 信息增强）。
- 交互式审批卡片只读渲染。
- 长命令超时转后台（`backgrounding-wrapper` + `check_job` 工具）。
- 遥测埋点（所有特性的启用率、关闭率、核心指标）。

### 阶段二：注意力与记忆（第 4–7 周）

**交付**：默认关的特性均可通过配置开启；Dream 可手动触发并在写回前审查；任务板可追踪长任务。

- 静默模式（`quiet` 硬编码行为 + 折叠过程记录入口）。
- 任务板 MVP（后台任务创建、状态追踪、摘要卡片）。
- Dream 巩固流水线 MVP（确定性规则 + diff 预览写回）。
- Nightmare 手动触发（`/nightmare` 命令）。

### 阶段三：协作与智能（第 8–12 周）

**交付**：多 Bot 协作有两条可对比路径（Router vs. Room）；Dream 可在无人值守下运行；自适应逻辑开始收集校准数据。

- Router Bot（作为 Team 的特殊成员）。
- Bot Room MVP（≤3 Bot，MCP 通信工具 + 显式 @ 路由）。
- Dream 自动调度（基于空闲条件和 24h 阈值）。
- 自适应汇报频率实验性原型。

### 阶段四：分化与固化（第 13 周起）

- 第一次 30 天存活评估，按规则调整默认状态。
- 对留存特性进行深度打磨。
- 评估外部沙盒、跨 Lobby 通信等长线特性的可行性。


## 7. 关键权衡与风险声明

**特性过载的风险**。全量实现意味着代码复杂度和用户认知负担上升。缓解措施：默认状态经过分级（安全类开、状态管理类关、实验性标记）、每个特性独立可开关、30 天强制收敛。

**Paseo API 边界的风险**。`agent.permission.before` 是 notification，Sentinel 无法真正“阻断”操作，只能“建议”；静默模式的“抑制”依赖于 `agent.turn.after` 中插件能否丢弃或折叠 Bot 的中间消息，如果 Paseo 不允许，静默模式需退化为“标记 + 折叠”而非“不产生”。这些边界应在阶段一通过最小原型验证。

**Dream 零回归的前提**。巩固必须严格限定在 Bot **自己的**会话历史内，不引入外部记忆。写回前的 diff 预览是最后一道安全闸。

**Router Bot 的权限前置原则**。消息内容本身不能绕过权限规则，权限是结构化的、前置的。这一原则必须在 Router Bot 的实现中硬编码，而非依赖提示词软约束。

**跨 Lobby 的不可用风险**。原型阶段不实现跨 daemon 通信，数据模型预留字段，但实际可用性取决于 Paseo Mesh 或 agentlobbies 中继的成熟度，不应作为早期承诺。


## 8. 总结

Paseo Bots+ 的方案可以概括为一句话：**用四层架构把所有已验证的编排模式变成可开关的模块，用安全基座默认开降低信任门槛，用遥测数据而非直觉决定特性的最终去留。**

Layer 1 的 Sentinel、审批卡片和超时转后台是“不给自己挖坑”的基础设施；Layer 2 的静默模式和任务板直接回应 dsh-superagent 的注意力原则；Layer 3 的 Dream 解决长期记忆退化，Nightmare 补上失败复盘的缺口；Layer 4 的 Bot Room 和 Router Bot 提供两条可对比的协作路径。最需要守住的底线是：**默认开必须是安全且低认知负担的，默认关必须是用户可主动探索的，淘汰决策必须由数据驱动**。
