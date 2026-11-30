# paseo-bots-plus

Bots Plus 是 Paseo 的个人 bot 插件：为每个助理 bot 提供专属 workspace 与聊天，按日程执行例行任务，bot 修改配置需要人审批，动作全部落审计日志。34 项特性组织为可独立开关的 flag：默认开的核心环与守护环覆盖 bot 清单、工作区、记忆、例行、审批与审计；默认关的渠道环与智能环覆盖 IM、webhook、团队协作与记忆固化。插件同时桥接 paseo-im（IM 渠道收发）与 Agent Observatory（停因只读归因与遥测）。

## 工作方式

**flag 体系**：34 项 flag（F01 至 F34）分四环。核心环 16 项与守护环 3 项默认开：bot 清单与导入导出、专属聊天工作区、per-bot 模型与档位、记忆、routines、上轮未完自动跳过、连败熔断、提案卡、工具白名单、读写二分审批、审计日志、技能库与 MCP 库、用量遥测、doctor 自检、observatory 停因桥、失败重试固化与 Interrupted 显式重试。渠道环 4 项与智能环 11 项默认关：IM 渠道、webhook 入站、晨报分诊、出站敏感检查；团队、ask_bot 委派、dream 记忆固化、主动触发器、小模型路由、语音头像、Composio 互联、团队包导入、跨 host 分派、Paseo 工具注入、Nightmare 复盘。flag 带 requires 依赖闭包，依赖未满足不自动级联开启（fail-closed），doctor 与 UI 会标注未满足项。生效值为 host 全局默认叠加 bot 级覆盖，bot 覆盖优先。

**bot 模型**：一个 bot 对应一个专属 workspace，provision 后生成主聊天；例行投递使用独立例行聊天，未迁移时回落主聊天。插件以 label 将 workspace 与聊天映射回 bot 注册表。per-bot 可覆盖模型、档位与思考等级；providerOptions 仅按 provider 白名单透传，危险值剥离并留审计。

**routine**：daily、interval、once、cron 四态 schedule，由插件自建 tick 驱动，不要求 Paseo App 保持开启。上轮未完自动跳过；routine 连续失败达到阈值即熔断自动停用；run 按 turn 生命周期收敛为完成、中断或跳过，中断与失败分别走显式重试与仅副作用前的自动重试。

**审批**：bot 修改配置必须出提案卡。审批页展示 pending 全量（含正文），按 kind 区分动作：memory-write 卡批准后由服务端绑定 dream.apply 写回记忆，其余 kind 为确认或关闭。批准不等于已应用，写回结果按 reason 如实提示（含记忆已漂移、仅归档、失败可重试）。工具侧为读写二分审批：白名单读类自动放行，写类与 sensitive 分级需人批准。

**审计**：审计行先于动作落盘，按日哈希链，可回放校验。flags.set、compat.import 等写动作全部留痕，越权与 clamp 拒绝同样留痕。

## 环境与启用

- Paseo daemon 0.18.0 及以上（0.19.0 以下，见插件 manifest requirements）；Node 22.18 及以上。
- 在 Paseo 的插件入口加载本仓库并启用；Paseo 按 manifest 的 build 步骤安装生产依赖，reload 后侧边栏出现 Bots+ 入口。
- 最小实机样例为 scripts/seed-window-bot.ts（窗口 bot）：创建 bot_window_probe，provision 专属 workspace 与主聊天，挂一条 daily 08:50 例行，prompt 只要求回复 OK 加当前时间，不调用任何工具；脚本幂等可重跑。验收窗口内该 bot 每日例行运行，作为 scheduler 到 executor 全链的探针，至 2026-11-17 复盘。

## 能力与设置

- **flag 设置页**：Settings 中的 Bots+ Flags 页。顶部选择作用域（全局 host 默认，或任一 bot 覆盖）；开关按四环分组，显示生效值与来源（默认、全局、bot 覆盖），依赖未满足的开关禁用并提示原因。host 作用域下非 low 风险 flag 改档需二次确认，弹窗明示安全边界影响（关闭 F10 移除全局读写审批网关，开启 F21 创建 webhook 监听端口）。
- **侧边栏与命令面板**：侧边栏 Bots+ 进入 bot 列表，命令面板（⌘K）可直达面板。列表显示头像（确定性像素渲染）、归档态、开启 flag 数与未满足依赖数；bot 详情含基本信息（id、provider、model、档位、workspace、主聊天、例行聊天、revision）、例行清单（schedule 与熔断阈值）、主与例行聊天入口、per-bot flag 开关。
- **bot 编辑器族**（bot 详情分区面板）：身份（name/title）、头像（seed 重摇/色板/形状/图片链接）、语音（名称+朗读回复）、灵魂设定（24KB 预算提示、64KiB 禁存）、剧本（触发词+步骤，编辑/删除带确认）、模型级联（provider→model→思考档位与会话模式选项来自 provider 目录，未发现时退回自由文本）、例行（四态 schedule、cron 铁律预检、连败熔断阈值）与访问控制（cwd、alwaysAllow、MCP 服务器、应用）。全部写路径经 per-bot 串行写队列（乐观锁冲突自动重试），服务端 clamp 拒绝就地回显。每个分区受对应 flag 门控（flag-first）：对应 flag 关闭时编辑区禁用并提示（F01 身份/灵魂/剧本、F03 模型、F05 例行、F09 alwaysAllow、F13 MCP、F29 头像/语音、F30 应用）。
- **审批卡**：Bots 面板顶部常驻待审批入口（带计数）。memory-write 卡支持批准并应用与拒绝；应用失败保留幂等重试入口。
- **Doctor 自检**：手动触发，报告 flag 生效与依赖、routine 熔断态、桥健康（paseo-im、observatory）与审计尾。
- **审计红线**：一切写动作先审计后执行；UI 暴露的写路径为 flags.set、approvals.decide 与 bots.update（bot 编辑器族——服务端审计+clamp 后落盘），不提供绕过审计的操作；bot 配置变更另留 update 前快照（每 bot 20 条、60s 合并窗口，恢复=走同样的 bots.update 审计路径）。
- 已知仅全局生效的 flag：F11 审计（铁律锁死，显式关闭被拒绝）、F15 遥测（off=不写 JSONL）、F17 observatory（off=不读停因桥）、F21 webhook（off=不建端口）；bot 作用域切换这些无运行时效果。F12–F14、F19、F22、F27–F32、F34 在矩阵在册但尚无运行时实现（doctor 标注「未实现」，开启无效果）。

## 已声明限制

- **UI 实机验收缺口**：client 视觉与交互未在 App 实机完整验收（当前环境无 UI 自动化面），已验证到双 tsconfig typecheck、SDK 用法对照、服务注册面与移动端 DOM 审计。审批结果卡、手动 dream.run 入口、44pt 触控目标等随 P4 收口。
- **语音下拉与试听不提供**（如实降级）：SDK 0.15.2 无 speech 枚举面（无语音设备/音色枚举 RPC），也无试听播放面——语音编辑器只提供自由文本语音名与朗读回复开关，不做假下拉/假试听；待上游补枚举/播放面再收敛。
- **timeline 路线已关闭**（实测 NO-GO）：daemon 的插件 websocket 身份门控仅接受 daemon 亲自 spawn 的 socket，第二连接以 plugin: 身份握手被拒，SDK PaseoApi 层亦无服务端 append 面。审批卡与结果卡因此维持 RPC + screen 路线，不做 timeline 镜像；重开条件为 SDK 暴露 append 面或 daemon 放宽门控。
- **单用户分母告示**：flag 留存统计以单用户启用记录为分母，周样本不足 8 时判定 insufficient 不下结论；插件启动快照（value.baseline 为 true 的启用记录）不计入分母。**留存/晋级（promote）仅对显式启用样本成立；失败证据（outcome=fail）独立于样本直接触发降级观察（demote）**。该统计仅用于 flag 默认值取舍，不是产品级指标。
- **遥测仅本地**：F15 为本地 JSONL 采集，无外发。
- **外部条件型 flag**：F20、F23 依赖 paseo-im 与外部凭据；F29、F30、F32 依赖 TTS 凭据、Composio key、多 host 注册。这些条件不进 requires 闭包，由 doctor 环境检查与 UI 提示承担。
