# Bots+ — Overview

> 插件发布契约：Bots+ 是什么、如何工作、环境与依赖、读写与运行面、安全边界与已知限制。
> 用户上手见 [README.md](README.md)（[中文](README.zh-CN.md)）；flag 矩阵见 [docs/flags.md](docs/flags.md)。

## 是什么

Bots+（插件 id `bots-plus`）是 Paseo 的个人 bot 自治与安全护栏插件。它把「bot 注册表 + 专属 workspace/主聊天 + 定时例行调度 + 记忆与技能沉淀 + 工具权限与提案审批 + 防篡改技能/MCP 库 + 哈希链审计」组合成一套完整的原生插件体验，内置简体中文与英文。

**单独安装 Bots+ 即可使用全部核心功能。** 两个兄弟插件仅作可选桥接：
- **`paseo-im`（可选）**：开启 IM 渠道 flag（`F20`/`F23`）后，经本地文件契约交换 bot targets 与审批转发；未安装或未启用时桥状态为 off，Doctor 标注非故障。
- **Agent Observatory（可选）**：开启 `F17` 后只读读取停因导出文件，用于停因归因与无副作用前自动重试判断（`F18` 依赖 `F05` + `F17`）；未安装 Observatory 时桥显示未就绪，其余例行与审批照常工作。

## 环境与启用

- **Paseo daemon**：`>=0.23.0`（manifest `requirements.paseo`；已在宿主 `0.23.0` 实测）。
- **Node.js**：`>=22.18.0`（测试与脚本直接运行 `.ts`，依赖 Node 内置 type stripping）。
- **生产构建与依赖**：manifest 的 build 为 `npm ci --omit=dev --ignore-scripts`。运行时第三方包中，`zod` 与 `@getpaseo/plugin` 属于宿主 esbuild 编译时的 external 模块（由宿主 `bundle-evaluator` 注入）；除此之外插件仅使用 Node 内置模块（仓库测试 `tests/release-guard.test.ts` 强制守护该约束，新增第三方运行时依赖必须先写入 `package.json` `dependencies`）。
- **安装方式**：支持 Git 源（`paseo plugin add git:ClarePhang/paseo-bots-plus --ref <tag>`）或本地目录（`paseo plugin install <dir>`）。桌面窗口已有旧前端缓存时按 `Ctrl+R` 刷新。

## 工作方式

- **Bot 模型与初始化**：每个 bot 一份注册表 JSON（含 `revision` 乐观锁与每 bot 快照历史），一个专属 workspace、一个主聊天与独立例行聊天。初始化幂等（`bots.create` 时自动尝试；UI 提供「初始化并打开主聊天」按钮调 `bots.send` 纯初始化形态（`text` 可选，不传不发消息）；定时例行首次开环前由调度器 `beforeRun` 自动补齐初始化）。例行投递不依赖 Paseo App 窗口常开。
- **分栏工作台**：左侧栏单行 `Bots+`（带待批数角标与入口设置齿轮）打开主页面；宽屏为左 300px 可折叠列表列（可收成 56px 头像轨）+ 右栏（概览 Dashboard / 嵌入 bot 详情 / 独立团队视图）；窄屏保持单栏跳 `bot-detail` 页面。聊天统一使用 `navigation.openAgent` 跳转宿主原生聊天，不内嵌自绘聊天流。
- **可逆归档**：bot 和 team 支持归档与恢复（`bots.archive` / `teams.archive` 的 `archived` 参数默认 `true` 向后兼容）。归档不删除文件、审计或宿主聊天记录；team 恢复时重校成员存在性与跨团队唯一性，冲突则 fail-closed 拒绝落盘。当前不提供物理硬删除 RPC。
- **例行与调度**：daily / interval / once / cron；bot 详情「例行」分区内置「最近运行记录」面板（最近 8 次 run 状态、脱敏截断摘要、interrupted 重试按钮与对话直达，复用 `runs.tail`/`routines.retry` 不增 RPC 法数），工作台左列行显示例行异常计数；`runs.tail` 按 `runId` 去重只保留最新状态快照。上轮未完自动跳过（F06）、连败熔断（F07）、权限等待超时转 `interrupted`（仅对有内存占位的本 run 权限等待收敛，不误杀长思考或 reload 后任务）；`permission.before` hook 追踪权限请求。
- **记忆与学习**：记忆文件读写、磁盘快照 diff 写 journal（`memory.logs.*` 读取、写入 SHA 乐观锁）、按条目 CAS 撤销（反向 undo 记录）；`/learn` 技能沉淀（F14）与 dream 记忆固化提案（F26，默认关）经审批写回。
- **审批与原子执行**：Bots+ 审批页管理插件提案卡。`memory-write` 卡的批准与写回收拢在**服务端单次协调流程**（`server/approval-coordinator.ts`）完成——UI「批准并写回」与 IM 代批（`consumeDecisions`）共用同一入口，批准后由服务端执行 `applyDream` 并把 `applyState`/`applyError` 持久化到卡文件。若写回失败（如 MEMORY 漂移 `conflict` 或执行异常），该卡以「已批准 · 应用失败」继续出现在审批页（`approvals.pending` 传 `includeFailedApplies: true`），刷新或重启不丢失，可幂等重试（`dream.apply` 重试成功同步清除 `applyState`）。其余 kind 为通知/建议卡，按钮明示「知悉确认」（仅归档不执行动作），`routine-disabled` 卡附「去启用例行」直达该 bot 例行分区。F08 命名已对齐为「提案审批（记忆写回）」（不做“改配置必批”虚假承诺）。与宿主原生工具权限审批相互独立（页面顶部常驻说明）。

## 能力、Flags 与设置

- **设置中心（`Bots+ 设置`）**：仅 1 个宿主 Settings 入口；一级导航为常规 / Flags / 技能与 MCP 库 / 预设 / 上游兼容导入导出 5 个分类（宽屏左竖导航双栏，窄屏顶部 Tab）；用量评审收纳在 Flags 页底部默认折叠卡中（旧 `tab=usage` 深链与命令中心入口自动落 Flags 并展开该卡）。设备本地 UI 偏好（侧栏置顶、工作台折叠态、新建默认值）通过宿主 `defineSettings({ scope: "device" })` 存设备本地，不发插件 RPC。
- **Flag 开关与作用域**：34 项 flag（F01–F34），默认开启 19 项、默认关闭 15 项；支持 host 全局默认与 bot 级覆盖，开关显示 `requested` 值和来源，`requires` 依赖未满足时只允许向「关」操作并给出依赖提示。审计（`F11`）为铁律不可关闭。面向用户的开关列表只展示 **28 项已实现 flag**（名称在前、`Fxx` 编号括注在后）；**6 项未接入运行时的占位 flag（`F22` 晨报分诊、`F27` 主动触发器、`F28` 小模型路由、`F29` 语音配置、`F30` Composio 互联、`F32` 跨 host 分派）统一收在底部默认折叠的「路线图预览」卡中**，开启它们不会产生运行时效果。访问控制页的 `apps`（属 F30）与上游 `cwd`（当前仅存储不消费）同样收进默认折叠的「上游兼容与未接入字段」卡。
- **仅全局生效的 flag**：`F11`（审计，锁定开）、`F15`（本地遥测）、`F17`（Observatory 桥）、`F21`（webhook 监听端口）——bot 作用域覆盖它们无运行时效果。
- **技能与 MCP 库**：技能条目带 SHA 指纹评审（`F12`），外部改盘后评审失效拒绝挂载；关闭 `F12` 时清理 bot 工作区内失效技能副本。MCP 库（`F13`）支持 stdio/http 条目、命令行严格分词、`headerKeys` 声明与 `secrets/mcp/<id>.json` 只写秘密注入；MCP `mcpServers` 在会话打开时生效（ACP 运行中会话不支持热改 `mcpServers`，新聊天/重开会话生效）。
- **Doctor 自检**：`F16` 开启时进入页面自动运行一次，输出结论摘要（生效数、依赖未满足项、桥状态、审计哈希链校验）、「需要关注」异常置顶与默认折叠的明细区。

## 读取、写入与运行面（安全审计清单）

- **读取**：宿主 agent/workspace 信息、provider 模型目录、`bots.*`/`approvals.*`/`flags.*` 等自有 RPC 入参；可选读取 `$PASEO_HOME` 下 Observatory 导出文件（F17）；bot 工作区内的记忆/技能文件（`O_NOFOLLOW` 防符号链接读取）。MCP 探测（`library.mcp.probe` 显式触发）会按库条目配置向目标 stdio 子进程或 HTTP endpoint 发起连接。
- **写入**：全部运行时数据仅写入 `$PASEO_HOME/plugin-data/bots-plus/`（registry、runs、audit 哈希链、journal、logs、usage JSONL、secrets（`0600`）、relay 状态与桥交换 JSON），以及 bot 专属 workspace 内的记忆/技能副本。绝不向插件源码仓库写运行时数据。
- **网络与子进程**：可选开启 `F21` webhook 监听端口（默认关）或 `F33` 插件工具 relay（默认关，关闭 F33 时同时关闭监听端口）；例行任务通过宿主 agent 会话执行模型调用（消耗对应 provider 配额）；MCP stdio 服务器按用户显式配置的 command/args/env 启动子进程；探测 HTTP MCP 会向配置的 URL 发请求。
- **审计**：所有写 mutation 先经 `server/audit.ts` 写审计行（哈希链串行化）再执行；审计日志不可在 UI 清除。

## 已声明限制

1. **未实现 flag**：`F22`、`F27`、`F28`、`F29`（仅语音朗读部分，头像已去 F29 门控常开可用、语音分区不再在主列表挂载）、`F30`、`F32` 仅有配置占位，无运行时执行逻辑（UI 已折叠隔离并明示）。F03 为模型编辑器权限开关（关闭锁编辑但已保存模型配置继续生效）。F25 跨 bot 委派直接依赖 `F33` 工具注入，不再强制要求先开 `F24` 团队面。
2. **物理删除未提供**：归档可逆且永久保留数据与审计链；同名 id 通过恢复复用而非删除重建。
3. **ACP 会话 MCP 热更新受限**：库内 MCP 配置在创建新聊天或重开 ACP 会话时注入，运行中的 ACP 会话不会因 `setOptions` 变更 MCP（宿主/ACP 限制，服务端 best-effort 尝试并记审计）。
4. **语音配置无试听与设备枚举**：语音编辑器仅提供自由文本语音名称与朗读回复开关（宿主 SDK 未提供音色枚举/试听 RPC），不做伪下拉。
5. **聊天 timeline 不镜像提案卡**：审批卡通过插件 RPC + screen 呈现，不写入 agent 聊天 timeline（宿主插件身份门控限制）。
6. **工具权限审批边界**：Bots+ 审批页只处理插件提案；宿主工具权限请求由 Paseo 自身权限系统处理。
7. **用量评审统计性质**：用量数据仅用于本地 flag 默认值评估参考（单用户分母、样本不足 8 显示 `insufficient`），不自动晋级或降级任何 flag。
