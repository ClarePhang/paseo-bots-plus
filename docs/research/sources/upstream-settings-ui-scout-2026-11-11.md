# 上游 paseo-bots@0.2.0 客户端/设置页 UI 侦察报告

> 采集：2026-11-11，只读 scout（本会话内 agent `UpstreamSettingsUI`，med effort，3m33s）。
> 证据源：`reference/paseo-bots@0.2.0/`（vendor 快照，127 TS 文件，MIT）。
> 结论消费方：02-design §3.9（UI 吸收评估）。

## 一、入口与通信总览

**入口 `index.client.tsx`（插件客户端贡献点，8 类）**：

| 贡献点 | 上游 | bots-plus E 批 |
|---|---|---|
| `addSurface("bots")` | 三栏完整工作面（列表+聊天+设置面板） | ❌ 无（用 addScreen×4 替代） |
| `addSidebarItem` | "Bots" 打开 surface | ✅ 等价（addSidebarHeaderItem→bots screen） |
| `addSettingsScreen` | BotsSettings（defaults/presets/team file） | ✅ 等价形态（flags-settings） |
| `addCommandCenterItem` ×2 | Open Bots + New bot（`requestIntent` 跨面通信） | ✅ 1 个（缺 New bot 直达） |
| `addSlashCommand` | `/learn`（agent 聊天内注入 skill） | ❌ |
| `addTimelineTransformer/Renderer` ×3 | proposal 卡、app sign-in 卡、routine run 卡渲染进 Paseo 原生聊天时间线 | ❌（approvals 用自建 screen 而非 timeline 卡——设计差异） |

**通信方式**：客户端 `useRpc(rpc)`/`client.rpc()` → `index.server.ts` 的 `server.handle`（与 bots-plus 同一 SDK RPC 机制）；**状态不在 daemon registry，而在 SDK settings 单文档**：`useSettings(botSettings)`（host 作用域，`{status, values, revision, save(values, revision), reload(), reset()}` 乐观锁 CAS）。轮询用 react-query（routine 15s / memory 20s / log 30s）。

**settings 单文档读写（`client/useBotSettings.ts` 关键模式）**：`commit(mutate)` 把每次写串入 Promise 队列；每次写读最新 revision→save→失败则 `reload()`+50ms 重试 ×3→toast 报错。`BotsSurface` 再叠一层 **drafts+600ms 防抖 autosave**（`patchBot` 改 draft，`flush()` 合并写回并 `pushHistory`），surface 卸载时 flush。文档结构（`shared/bot.ts:285`）：`{bots[], history[], ui?: BotListUi, library?, defaults?, presets?, groups?}`，version 3 带 migrate。bots-plus 是 registry/<botId>.json 每_bot 文件 + `expectedRevision`（v1.4 存储边界）——**单文档聚合模式不建议吸收**，但 commit 队列 + 冲突重试模式可直接映射到 botsUpdateRpc。

## 二、组件树（settings 面部分）

```
index.client
├─ BotsSurface（三栏：BotSidebar | ChatPane | BotPanel/TeamMap/LibraryView）
│  ├─ BotSidebar（bot 卡、团队 tab、聊天列表、菜单）
│  ├─ BotDialogs（NewBotDialog / RenameDialog / ExportDialog / botMenuEntries）
│  └─ BotPanel（12 区块，list+detail，settings 搜索，problems Alert）
│     ├─ OverviewSection（+HistorySection +UsageSection）
│     ├─ IdentitySection → AvatarEditor → AvatarSheet（AI 生成）
│     ├─ SoulSection / SkillsSection / PlaybooksSection / MemorySection
│     │   └─ MemoryActivity（ChangesSheet / LogSheet）
│     ├─ RoutinesSection（RoutineForm / WebhookRows / Runs modal）
│     ├─ AgentSections（AccessSection→AppsPicker/AppAccessSheet/FolderSection/GrantsSection；
│     │                ModelSection；PermissionsSection→AllowedCommands）
├─ BotsSettings（settings screen：DefaultsSection / Presets / TeamSection）
└─ library/（Skills & Tools：SkillPage/McpPage/AppsPage）
```

## 三、逐区块：字段 → 交互 → 缺口分级

图例：① 已有等价 ② 纯 UI 缺口（RPC/schema 已支撑）③ schema/RPC 缺口 ④ 与 bots-plus 设计冲突、不建议吸收

### 1. BotsSurface（列表/创建/管理）`client/BotsSurface.tsx`, `BotSidebar.tsx`

| 字段/交互 | 上游实现 | 分级 |
|---|---|---|
| bot 卡片（头像+名称+团队 tab+pin+归档过滤） | Avatar 组件 + BotListUi（pins/collapsed/tab/列宽，存 settings doc.ui） | ② 头像/pin（schema 已有 `avatar/pinned/archived`）；ListUi 持久化 ②（bots-update 可带，或 ③ 需 host 级存储） |
| New bot 对话框（空白/模板/预设/导入 JSON） | `BOT_TEMPLATES`（shared/templates.ts 预置 persona）+ presets + importTeamRpc | 模板列表 ②（纯共享数据+UI）；预设 ③；团队导入 ③ |
| bot 菜单（设置/pin/移动/重命名/**Duplicate**/Save as preset/Export/Copy ID/归档/删除） | Duplicate=exportBot→importBot→addBot | duplicate/export/copy-id ②（compat.exportUpstream 已可顶替 export；duplicate 需组合 RPC）；preset ③ |
| 列表 UI 持久化、Android Back 栈、resize handle | settings doc.ui | ④ 单文档 host 级 UI 态与 per-bot registry 设计不符，不建议照搬 |
| ChatPane（内嵌聊天） | SDK useChat + timeline | ④ bots-plus 已定 navigation.openAgent 路线，勿收 |

### 2. BotPanel 骨架 `client/panel/BotPanel.tsx`

- 12 区块分组（Bot/Knowledge/Automation/Agent/Activity）、**settings 关键词搜索**（每区块带 rows/keywords）、`botProblems()` "Needs attention" 警告、modal 区块（history/usage）。
- **分级**：② 分区导航+搜索纯 UI；problems 检查 ②（可由 doctor.run 输出映射）；modal/detail 结构 ②。

### 3. Overview `OverviewSections.tsx`

| 项 | 分级 |
|---|---|
| "Set up with the bot"（引导面谈聊天，SETUP_PROMPT 常量） | ② 组合 bots.send 即可 |
| Summary sheet（Does/Team/Can reach/Runs/Won't） | ②（工具清单由 bot+mcpServerIds+apps 推导；"Won't"=limits 推导） |
| **System prompt 实时预览**（`systemPromptRpc` 分节返回+KB/token 估算，600ms 防抖 live recompose） | ③ RPC 缺口（server/prompt.ts 已 vendored，补 RPC 即可；对审计/透明度高价值，建议吸收） |

### 4. Identity `IdentitySection.tsx`

| 字段 | 上游交互 | 分级 |
|---|---|---|
| Avatar 编辑器（modal）：Reroll seed / 上传（square crop 192px）/ AI 生成 / ColourRow 色板（radiogroup swatch）/ Shape 三选 / Image URL（正则校验 + data: Remove） | schema 完全同 bots-plus `avatarSchema` | **② 纯 UI 缺口（最典型）**；其中 "Generate" 子块 ③（avatar.* 4 个 RPC + key 存储） |
| Name（100 限长+空名校验）/Title（200）/Blurb（4000 限长+计数错误） | onPatch 防抖 | ② |
| Voice（设备 voice 下拉+缺失提示+"Hear it" 试听+readReplies 开关） | client/speech.ts Web Speech | ②（voiceSchema 已有；试听纯前端） |

### 5. Soul `KnowledgeSections.tsx`

- "Standing instructions" 编辑 sheet：draft/Reset/Save、**字节预算表（24KB，>80% 变黄）**、超限 error。
- **② 纯 UI 缺口**（soul 字段已有，botsUpdateRpc 可写；注：上游 SOUL_MAX_BYTES 是前端约束，bots-plus 服务端是否强制需另行确认）。

### 6. Skills `SkillsSection` + `LibraryPicker`

- 库内 skill 开关列表（disabled 态="Needs review"），跳转 Skills & Tools。
- **③**：bots-plus skillIds 已有，但无 library.* RPC（skillImport/Read/Write/Delete）与 library 存储 UI（server/library.ts 已有实现，缺契约面）。

### 7. Playbooks

- 列表（触发词提示"no triggers→不会命中"）+ sheet 表单（Name 80/Trigger words 逗号解析/Steps markdown 240 行）；删除确认。
- **② 纯 UI 缺口**（playbookSchema 完整、botsUpdateRpc 可写）。

### 8. Memory `MemorySection` + `MemoryActivity.tsx`

| 项 | 分级 |
|---|---|
| 文件列表（MEMORY.md 注入预算 200 行/24KB 超限警告）+ topic 新建（文件名校验）+ 编辑器（**保存前 re-read 防覆盖 bot 自改**）+ folder copy | ③ RPC 缺口（memory.list/read/write/delete；server/memory.ts 已 vendored） |
| Changes（journal 列表→unified diff→**Undo**）/ Daily log（14 天列表→日文本→删除） | ③ RPC 缺口（journal/log/undo）；⚠️ 与 bots-plus audit.tail 职责有重叠——journal 是 per-bot 可撤销文件 diff，audit 是全局审计线，二者可共存但需在设计里划界 |

### 9. Routines `RoutinesSection.tsx`（最丰富区块）

| 项 | 上游 | 分级 |
|---|---|---|
| 列表行：名称+状态 Badge（Active/Paused/Finished）+meta（cadence·上次结果·下次倒计时）+Kebab 菜单（Edit/Pause/Resume/Run now/Copy webhook/Delete） | 15s 轮询 routineStatusRpc | 列表展示 ②（bots.list 已含 routines）；Pause/Resume/Delete ②（bots.update 可写）；**Run now ③**（routine.run-now RPC 缺）；webhook copy/rotate ③（server/webhook.ts 已有，缺 RPC 面） |
| Runs activity modal：Upcoming（6 条/7 天，upcomingRuns 枚举）+ Recent（10 条，状态/trigger/输出，drill 进 run 聊天） | | ③（run 记录读取 RPC）+②（UI） |
| RoutineForm modal：Name/Prompt/**Cadence 预设下拉→once→webhook→custom cron**（实时 describeCron 提示+validateCron 错误+preset 重写 cron 字段的 key-remount 技巧）/Results chat 下拉 | | ② 表单本身（bots.create/update 已支撑）；cron 校验前端可移植 shared/routines.ts。⚠️ bots-plus schema 更严（circuitBreaker/lease/铁律 2 全年枚举），表单需暴露熔断阈值字段——上游无此字段，属 bots-plus 超集，照抄表单时要加 |

### 10. Access `AgentSections.tsx`

| 项 | 分级 |
|---|---|
| Paseo tools host 级开关（usePaseoTools SDK hook） | ④ host 级工具开关属 Paseo 自身配置域，勿吸收 |
| MCP servers 开关列表（LibraryPicker kind=mcp，"Needs a test" 禁用态） | ②（mcpServerIds 已有）+③（library 面缺） |
| Connected apps：开关+AppAccessSheet（tools all/read/具体清单 + 账号 pin），ruleHint 文案 | appRules schema 已有→**②**；但 apps catalog/accounts 数据 ③（apps.* 9 个 RPC，依赖 Composio——bots-plus 是否走 Composio 未定，建议缓） |
| Working folder：workspace 下选+Path 手填（绝对路径校验，select 重写 path 的 key-remount 技巧） | ②（cwd 已有；workspace 列表走 SDK useHostWorkspaces） |
| Always-allowed textarea：按活跃 server 过滤、valid/ignored 计数徽标 | ②（alwaysAllow 已有；过滤逻辑 shared/bot.ts toolGrants） |

### 11. Model / Permissions

| 项 | 分级 |
|---|---|
| Provider/Model/Thinking 级联下拉（provider 状态后缀、切换即清 model） | **② 纯 UI**（字段全在 schema，bots.update 已支撑；provider 列表来自 SDK `useProviders(host)`，插件可用） |
| Advanced：Host 下选（离线提示）+Agent profile 一键填充 | ②（hostId 已有；profiles 走 SDK hook） |
| Approval mode 下选（mode description hint） | ② |
| Contact other bots（ask/allow/off + 后果 hint） | ② |
| Allowed commands（审批卡攒下的精确命令规则，list/remove） | ③（botSchema 无该字段；且 bots-plus policy-gate/审批设计不同——先由 policy-gate 评审是否引入） |

### 12. History / Usage

| 项 | 上游 | 分级 |
|---|---|---|
| **History**：per-bot 版本快照（settings doc.history，20 条/bot，60s 合并成一步），条目="Version from X"+**变更字段汇总**（summarize 对比 18 个字段 JSON diff）+Restore（恢复也入 history） | ③ schema 缺口（botSchema 无 history；且快照存客户端单文档与 bots-plus 审计/registry 设计有张力）。建议方案：由 server 在 bots.update 时落快照（audit 旁路）而非客户端 doc——即 ③+设计改造，勿直接照搬 ④ 的客户端实现 |
| Usage：Chats（open/working）/Tokens in·out/Cost，按 chat lastUsage 聚合 | ③ RPC 缺口（server/usage.ts 已 vendored；bots-plus usage 数据已有服务端，缺查询 RPC；audit.tail 不含用量） |

### 13. BotsSettings（插件 settings screen）

| 区块 | 分级 |
|---|---|
| Defaults for new bots（provider/model/mode/contactBots 预设） | ③（无存储位置；可作 host-flags 或新 host 级文档）+② |
| Presets 管理（列表+删除确认） | ③（PresetSchema 不存在） |
| Team file（export 多 bot+teams、include memory 开关、粘贴导入） | ③（compat.* 仅单 bot；团队/groups bots-plus 无 schema） |

### 14. 通用组件库 `client/panel/controls.tsx`（514 行）

- 对 SDK 未下发的 Paseo 原语的手工复刻：Button(4 变体/loading)、FormTextArea/TextAreaField/InputField(label+hint+error+monospace+compact 44px)、SearchField、Alert、StatusBadge、Switch、KebabButton、PressableRow/DrillRow、Menu（anchor 测量）、Tooltip、useCompact(720px 断点)。**② 可整体移植**——bots-plus E 批目前只有原生 View/Text 手搓，这是补齐 UI 质量的最快路径。

## 四、缺口汇总（按优先级建议）

**② 纯 UI（RPC/schema 均已支撑，收益最大）**：
1. controls.tsx 组件库整套
2. Identity 编辑器（avatar 编辑 modal+色板+shape、name/title/blurb、voice 试听）
3. Soul 编辑 sheet（字节预算）
4. Playbooks 表单/列表
5. Model/Permissions 级联下拉（bots.update 全覆盖）
6. Access：cwd/alwaysAllow/mcpServerIds/apps 开关
7. Routine 列表 pause/resume/delete + 表单（注意补 circuitBreaker 字段、尊重铁律 2）
8. bot 卡片（Avatar 渲染器 shared/pixel+avatar 可直接 vendor）

**③ RPC/schema 缺口（server 多半已 vendored，缺契约面）**：
- `system-prompt`（透明度高，优先）；`routines.status/run-now/webhook`；`memory.list/read/write/delete/journal/log/undo`；`usage` 查询；library skill.*+mcp probe；avatar generate 4 法+key 存储；export/import team（现仅单 bot）；BotDefaults/Preset 存储（需新 host 级文档）；bot history 快照（建议服务端落盘而非客户端 doc）；command rules（先过 policy-gate 评审）。

**④ 不建议吸收**：
- settings **单文档**聚合存储与客户端 commit 队列持文档态（与 registry 每_bot 文件+revision 设计冲突；仅借其重试/串行化思路，落到 botsUpdateRpc 的 expectedRevision）
- 内嵌 ChatPane/聊天列表/ListUi 持久化（bots-plus 走 openAgent 路线）
- Timeline transformer 卡片（approvals 卡走 bots-plus 自有 screen+RPC 面；**注：`DaemonClient.appendAgentTimelineItem` 实存后，P4 应重评此路线**）
- Paseo tools host 级开关（Paseo 自身配置域）
- Composio apps 全家桶（待 bots-plus 渠道策略定夺）
