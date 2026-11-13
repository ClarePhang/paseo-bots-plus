# [source] ScoutTrio2 — dream-skill / opendreams / agent-lobby

- 采集：2026-11-10，只读 scout
- 背景观察：三个仓库全部围绕 Anthropic 2026-05-06 发布的 *Dreaming*（Managed Agents research preview）生态——记忆固化正在成为 agent 平台的标准层。
- 证据方式：GitHub REST API 403（未认证限流）→ github.com HTML + raw + commits 页三重途径。**agent-lobby 首次读取成功后，调研期间仓库与作者账号（github.com/linmh8）整体消失**（同刻 dream-skill raw 200，排除本侧网络因素；paseo.sh 官方插件页现 404，搜索索引缓存仍显示 250 installs）——外部依赖必须本地资产化的实证。

## grandamenium/dream-skill

- **存在性**: CONFIRMED；证据：仓库页 HTML 200，raw 文件（SKILL.md/install.sh/should-dream.sh）均 200
- **元数据**: 163 stars / 21 forks / 1 commit（2026-03-24，由 grandamenium 与 "claude" 联合提交）/ Shell+Markdown / MIT / main / 未 archived / 首 commit=唯一 commit=2026-03-24
- **定位**: 单技能复刻 Anthropic 未发布的 Claude Code "auto-dream" 记忆固化功能，4 阶段整理 + 24h 自动触发
- **架构（skill 结构）**:
  - `SKILL.md` frontmatter 仅 `name`/`description`/`tags`（`[memory, maintenance, consolidation, autonomous, hook]`）——Claude Code 标准 Agent Skill 最小格式，无 JSON manifest、无版本号、无依赖声明
  - 技能体=纯 prompt：4 阶段（ORIENT→GATHER SIGNAL→CONSOLIDATE→PRUNE & INDEX）每阶段内嵌 bash/grep 命令模板，由 LLM 自己执行；固化逻辑本身是 prompt 工程，非程序代码
  - 自带 **ONBOARDING 自删除段落**：安装后首次运行按步骤①探测记忆系统（`native`/`openclaw`/`project-root` 三种，写 `.dream-config`）②python 改 `~/.claude/settings.json` 装 Stop hook ③往全局 CLAUDE.md 追加 Auto Dream 指令 ④完成后指示模型把 ONBOARDING 段落从文件中删掉
  - 外围 3 个 shell：`should-dream.sh`（24h 条件判断，exit code 协议）、`dream-hook.sh`、`test-dream.sh`
  - 触发链：Stop hook → 24h 检查 → touch `~/.claude/.dream-pending` 旗标 → 下个会话 CLAUDE.md 指令见旗标 → 后台 subagent 跑 `/dream` → 写 `.last-dream` 时间戳
- **特性清单**: 4 阶段固化；会话 JSONL 定向 grep（纠错/偏好/决策/重复模式四类信号，不全量读）；相对日期转绝对；矛盾消解带 `(Updated YYYY-MM-DD, previously: ...)` 溯源；MEMORY.md≤200 行纯索引 + 5 类主题文件；90 天无引用归档；安全规则（首次备份、禁裸删、dry-run）
- **分发方式**: 无 registry、无版本、无更新通道。三种：①`git clone` 直达 `~/.claude/skills/dream/` ②`install.sh [--auto|--uninstall]` 拷贝文件+内嵌 python 改宿主 settings.json ③手动拷 2 个文件。**install.sh 有实 bug**：第一段 heredoc python 的 `"SETTINGS_FILE_PATH"` 占位符从未被替换（死代码），靠第二段重复实现补救——单 commit 无 review 的痕迹
- **开关与默认值**: `DREAM_MEMORY_TYPE` 默认 `native`；`--auto` 才装 hook（默认纯手动 `/dream`）；24h 阈值硬编码
- **优点/缺点/风险**: 极简 6 文件、零依赖、安全规则完备（+）；单人单 commit 无维护、英文关键词 grep 噪音大、绑定 Claude Code 路径约定（−）
- **可借鉴**:
  1. frontmatter(name/description/tags)+自包含目录（指令+脚本+配置）是技能清单的最低公分母格式，可作为 bots+ 技能包兼容层
  2. 「ONBOARDING 段落自删除」：技能自带一次性引导，完成后自我收敛不长期占 token
  3. 条件触发做成独立可测 shell（exit code 协议）+ 旗标文件，「调度」与「技能体」解耦；bots+ 有原生 schedule/heartbeat，可直接替换 24h 旗标机制
  4. 4 阶段固化 + 索引≤200 行 + 90 天清理 + 日期绝对化：整套记忆维护策略可复用

## vincx2000/opendreams

- **存在性**: CONFIRMED；证据：仓库页 HTML 200，raw `pyproject.toml` 200，commits 页 200
- **元数据**: 8 stars / 1 fork / 10 commits（2026-05-07 initial → 2026-05-10 最新）/ Python 3.11–3.12 / MIT / main / 11 个 topics / CI badge
- **定位**: 跨框架 agent 记忆固化管线：读任意 LLM 会话历史→两阶段 LLM 提炼→写进 `AGENTS.md` 供任何 agent 下次会话原生读取。作者自述对标 Anthropic Dreaming，差异化在跨框架+公开 eval+BYO-LLM
- **架构**:
  - 四段管线 `TRACE→REFLECT(S1 LLM)→CONSOLIDATE(S2 LLM)→MEMORY`；typer CLI 入口 `opendream.cli:app`（hatchling 构建）
  - 3 个 adapter：`claude_code`（`~/.claude/projects/*.jsonl`）、`aider`、`generic_jsonl` 逃生舱；自定义=子类 `Adapter` + `@register_adapter`，约 50 行
  - 依赖锁 6 个（SPEC §5）：pydantic/openai/anthropic/sqlite-vec/typer/rich；存储 `~/.opendream/db.sqlite`；导出 `AGENTS.md` 的 `<!-- OPENDREAM:BEGIN/END -->` 幂等标记段
  - 双后端 LLM 客户端（OpenAI 兼容+Anthropic 原生），S1/S2 分开选模型（haiku/gpt-4o-mini 逐会话 vs sonnet/gpt-4o 逐周期）
  - 工程化：SPEC.md 锁定决策、eval harness（15 任务 FastAPI fixture，two-pass 域匹配法）、CI(ruff+mypy+pytest×2 版本)、CHANGELOG/CONTRIBUTING/SECURITY 齐
- **特性清单**: ingest/reflect/dream/memory export 子命令；`--dry-run`/`--import-json` 提示词调优环（免烧 token 迭代 reflect.md/consolidate.md）；`--max-message-chars` 压缩大 prompt；记忆版本化、每次 dream 产出 diff；v0.0.2 公开 eval：+4.0pp 聚合、3 任务 +20pp、零回归（并诚实说明 12/15 任务天花板效应，未达 SPEC ≥5pp 目标）
- **开关与默认值**: `OPENDREAM_LLM_PROVIDER` 默认 `openai`；reflect/dream 模型各有默认；无 PyPI 包（source 安装），计划 v0.0.3 上 PyPI
- **优点/缺点/风险**: 敢发 v0.0.1 的 −20pp 回归并定位根因「跨项目记忆污染」再修复，eval 文化罕见（+）；极年轻（4 天 10 commits 单人）、无检索只静态注入、社区小（−）
- **可借鉴**:
  1. `Adapter` 基类 + `@register_adapter` 注册表模式：接各家 CLI 会话历史可直接套用，50 行/adapter
  2. AGENTS.md 幂等标记段导出：宿主文件其余内容不动只重写标记间——注入上下文的低破坏性范式
  3. 两阶段模型分级（便宜模型逐会话 + 强模型跨会话）的成本结构
  4. **核心教训**：固化记忆必须域匹配——跨项目记忆池导致过 −20pp 实测回归；记忆层应按项目/workspace 隔离
  5. 发布固化类功能必须带 two-pass 量化对比，不能只讲故事

## linmh8/agent-lobby（**调研期间上游删库**，以下基于删除前快照 + 本地源码）

- **存在性**: 曾 CONFIRMED，**当前 NOT_ACCESSIBLE**；证据链:
  1. 首次 read 仓库页 200，完整快照：description "A plugin that shows your agents as a small pixel-art office"、5 stars、2 forks、95 commits、README 全文（336 行）、文件树含 `paseo-plugin.json`/`index.client.tsx`/`client/` 等
  2. 随后 `paseo-plugin.json` 与 `package.json` 在 raw 与 blob 均 404；`tree/main`、`branches`、仓库根页、**作者账号页 `github.com/linmh8`** 全部 404
  3. 同刻 dream-skill 的 raw 200 → 排除我方网络/限流
  4. `paseo.sh/plugins/linmh8/agent-lobby` 官方插件页现 404，但搜索索引缓存仍显示（250 installs、Orchestration 分类）；`paseo.sh/plugins/all` 为客户端渲染无法直接确认现状
  5. 搜索未发现改名/迁移新 owner 的迹象
  - 结论：仓库或整个账号已被删除/私有化。**本地完整源码在盘**（`~/.paseo/plugins/lobby/…/checkout`，16,612 行 TS，插件本地仍在运行），证据无损。
- **元数据（快照）**: 5 stars / 2 forks / 95 commits / TypeScript(React) / MIT（package.json 声明）/ main / 未 archived / 要求 Paseo ≥0.11.2
- **定位**: Paseo 平台插件：把全部 agent 渲染成像素风办公室平面图，每 workspace 一间房、每 agent 一张桌，角色姿态编码六态（Working/Needs you/Failed/Ready/Idle/Closed）
- **架构**:
  - `paseo-plugin.json` 清单注册进 Paseo 插件系统；`paseo plugin install "$PWD"` 本地装 / `paseo plugin add owner/repo` 走官方 registry；无构建步骤，Paseo 供给运行时模块
  - 入口 `index.client.tsx`；高度分层纯函数：`model.ts`（状态+「谁启动谁」森林+过滤器）、`office-model.ts`（房/桌/座位/休息区）、`exchanges`/`feed-plan`/`feed-hub`（消息 bubble+订阅预算）、`chat-model`、`scene`/`motion`/`wake`、`pixel/`（代码画 sprite、像素字体、自带 PNG encoder，零第三方资源）
- **多 bot 协作/注册/发现机制**:
  - **发现**: `agents.list` 一次页走查 + 单一 list 订阅按 `agent_update` 事件就地更新；断线全量重拉（订阅不重放）；5 分钟兜底重拉。workspace 侧 `workspaces.list` + `workspace_update`（插件须自持一条订阅）
  - **协作**: daemon 中转的 agent-to-agent 消息带**验证发送者**（Paseo 0.11.2 起）；插件只信 daemon 记录，用户手打输入绝不当 bot 间消息——防伪造是平台不变量
  - **组织拓扑**: 「谁启动了谁」森林运行时推导 teams（同启动者同楼层就座）；跨 workspace 的启动者以"访客"站在该房间 lounge——组织结构来自运行时数据而非配置
  - **角色**: 可选 `ghostline/role` 标签（overseer/nexus/meow）只改渲染不改权限——展示层与权限层显式分离
  - 资源治理：timeline 订阅每连接上限 8 个、多视图共享注册表、超限降级 30 秒重试、隐藏页完全让出（无定时器/订阅/请求）
- **优点/缺点/风险**: 分层纯函数+全面测试、性能工程出色（共享计时器只于可见帧唤醒、CSS transition 替代 CSS animation）、reduced-motion 无障碍（+）；仓库已消失、单人项目、仅桌面 web 渲染器实测、移动端路径未验证（−）
- **可借鉴**:
  1. **Bot 发现标准面** = 一次全量 list + 单一增量订阅流，断线全量重拉 + 定时兜底——简单且自愈
  2. Bot 间消息必须经平台中转并带验证发送者，客户端不可伪造；"用户输入 ≠ bot 消息"作为平台不变量
  3. 运行时推导组织结构（启动者森林）优于静态团队配置；跨域启动者用"访客"表达
  4. 订阅预算制（每连接上限、多视图共享、超限降级重试）可直接抄到 UI/监控层
  5. `paseo-plugin.json` 清单 + 本地 `plugin install <dir>` + 官方 registry 是插件分发三层结构的现成模板
  6. 角色标签只影响展示不影响权限——角色系统复用此分离
