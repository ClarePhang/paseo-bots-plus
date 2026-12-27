# Changelog

格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)；版本遵循语义化版本（预发布阶段）。

## [Unreleased]

### Changed

- **Bot 详情改上游式两级设置导航（批 D，参考 `BotPanel`）**：不再把 17 个分区以折叠卡平铺——默认展示「分组行卡片列表」（Lucide 图标 + 标题 + 右侧 chevron + 基础信息副标题），顶部保留头像/名称/保存为预设/problems 提示与搜索框；搜索按分区标题、关键词（含英文）与 id 过滤并展示所属组。点击行进入**二级详情页**（顶部「← 返回设置列表」+ 图标 + 分区名），**一次只挂载当前单个分区的内容**（未打开的分区不挂载、不发起轮询与文件读取）；支持 `params.section` 直接指定打开分区。移除已无引用的 4 个折叠按钮文案键，新增 `bots.section.backToList`。经真实无头 Chromium 截图走查（1440×900）：确认列表卡片、二级详情、侧栏弹窗、设置 Hub 渲染正常，并修正截图发现的详情页「标题重复」瑕疵；同时实测侧栏弹窗勾选置顶 bot 后左侧栏即时出现带状态点的置顶行（`useSettings` device 存储读写生效）。

### Added

- **F13 二期 secrets（`envKeys` stdio env 与 `headerKeys` http headers 值存储/注入/探测，`library.mcp.secret.set`，46 法）**：MCP 条目的秘密**值**只写入本机 `secrets/mcp/<id>.json`（0600 原子写），与库存配置 JSON 分目录存放。`library.mcp.secret.set` 是 write-only（返回和 `library.mcp.list` 新增的 `secretConfigured` 字段都**只回已配置键名**，绝不回值）；键必须在条目 `envKeys`/`headerKeys` 白名单内（白名单外拒绝写入），空串值表示清除该单键，值拒绝 NUL 与 CRLF 换行注入。审计只记键名。chat 注入只传白名单键对应的 `env`/`headers`，**声明了键但值未配齐则 fail-closed 跳过（`secret-missing`）**；`library.mcp.probe` 也支持携带已配齐秘密值探测，且错误文本与 stderr 摘要会先经 `maskSecretValues` 把实际秘密值替换为 `[redacted]`（防非 token 形态密码泄进审计/报错）。`mcpFingerprint` 仅在 `headerKeys` 非空时纳入——**旧条目指纹逐字节不变、原评审基线继续有效**。UI：MCP 添加表单支持声明 envKeys/headerKeys；列表新增「密钥」按钮弹窗（`secureTextEntry` 密码框输入，显示已设置/未设置，支持单键清除），值配齐才可点「探测工具快照」。

### Added

- **设置页收敛与新建默认值（批 M，参考上游单设置入口）**：宿主 Settings → Plugins 下原先的 5 个 Bots+ 条目（同图标难分）收敛为**唯一的「Bots+」设置入口**，内部以顶部分段 Tab 承载「常规 / Flags / 库 / 预设 / 兼容 / 用量」，按当前 Tab 条件挂载子面板。旧 5 个 id 兼容为 `addScreen` 路由壳（不占 Settings 菜单，旧跳转直达对应 Tab），`openSettings` 内部跳转改为带 `tab` 参数的 `bots-plus-settings-screen`。「常规」页可配侧栏快捷入口/点击方式与**新建 bot 默认 Provider / 默认预设**（存 `bots-plus-ui` 的向后兼容默认字段；`NewBotSheet` 在两份本地设置就绪后播种一次，脏检查基准同步改为播种值，不自动创建 bot）。命令中心补「审批」「Doctor」入口；办公室 F24 跳转改走 `openScreen` 直达 Flags Tab。

- **左侧栏入口增强与入口设置（批 S，参考上游 `PaseoBotsSidebar`）**：左侧栏 `Bots+` 主行尾部新增齿轮按钮打开「左侧栏入口设置」弹窗；下方可显示**审批**（带待批数 warning 角标）与 **Doctor** 快捷子行（可关），以及**置顶 bot 行**（最多 8 个，行尾实时状态点按 `needs-input > failed > working > ready > idle` 优先级汇总）。点击置顶 bot 可配置打开「Bot 详情页」或「原生主聊天」（`paseo://` deep link）。设置存 `defineSettings({ id: "bots-plus-ui", scope: "device" })` + `useSettings`（宿主设备本地存储 CAS 写，**不新增插件 RPC，LD-4 仍 45 法**）；Bot 详情基本信息区同步新增「在左侧栏固定此 bot」开关。同时修掉：审批/Doctor 页打开时侧栏对应行不高亮、bot 详情宿主顶栏显示 `Bot <id>` 而非 bot 名（`bot-detail` 支持 `params.title`）。
- **右侧栏办公室快修（批 S，参考 `lobby`）**：
  - **窄面板不再锁死列表**：移除 `layout.compact` 强制 `mode="list"` 与隐藏切换按钮的逻辑，右侧栏可直接看像素办公室；「办公室 / 列表」分段按钮、Auto/−/＋ 缩放控件改为带按压反馈的 `Button` 组件，模式持久化记忆。
  - **F24 未开空态不再死胡同**：直接显示 `requiresUnmet` 依赖原因（如 F33 未开）并提供「前往 Flags 设置开启」按钮（`client.openSettings`）。
  - **状态 chips 可点筛选 + 搜索**：点状态计数 chip 过滤列表（并在像素场景中将其余角色调暗高亮，复用既有 `highlighted` 投影），新增角色/模型搜索框与一键清除筛选；行副标题补当前状态文案，模块级冻结中文改为动态 `t("crew.state.*")`。
  - 例行公告板 `Board` 仅在办公室模式渲染（不再挤压列表首屏）；清理过时的「F24 关闭时不注册」注释。

 + 按条目撤销 + 写乐观锁（B1）**：turn.before/after 对 F04 生效 bot 比对控制面快照（持久化在 `journal/<botId>.snapshot.json`，重启不丢），把 bot 用文件工具直接修改/新建 topic 或改 MEMORY.md 的变化写入 undo journal（区分 `source: chat / disk / manual / undo`），并同步 UI/dream 写入到快照避免重复记账。`memory.list` 增最近变更摘要列表、`memory.read` 增 `revision`、`memory.write` 支持 `expectedSha256` 乐观锁（冲突零落盘零 journal）、`memory.undo` 支持 `entryId` 按条目撤销——回滚前校验当前内容仍是该条 `afterSha256`（此后有新改动则拒绝覆盖，提示从新到旧撤），且回滚本身写反向 journal 可再撤。记忆详情页新增最近 8 条变更与「撤销此条」按钮（不新增 RPC，仍 45 法）。

：在库设置页对 MCP 条目显式点击「探测工具快照」，按 MCP 协议执行 `initialize` → `tools/list`（stdio 无 shell、http 限 https/回环且复验 SSRF、支持 JSON 与 SSE 响应与 `Mcp-Session-Id`），将每个工具**完整 description 的 sha256** 写回库快照——让评审门真正核对工具描述变更（此前 `tools` 靠手填默认空，描述哈希门形同虚设）。超时 15s、2MB/200 工具上限、进程组清理、错误信息经 `redactSecrets`。写回后指纹变化自动回到「已变更待重审」，须点「评审」后才恢复注入；审计走 `auditMutation`（intent 先于 spawn/联网）。

### Fixed

- **左侧栏收敛为单行角标范式 + 审批/Doctor 页重做（Q38 A）**：左侧栏撤掉常驻的「Bots+ 审批」「Bots+ Doctor」子行（同屏 `Follow-up`/`Agent 观测台` 式：**`Bots+` 只占一行，有待批提案时挂黄色数量角标，齿轮设置保留**；同步移除 settings 与 Hub 里控制子行的 `showShortcuts` 开关）。
  - **审批页**：顶部注明「此处为 Bots+ 插件提案，与宿主工具权限审批相互独立」；空态改为居中空态卡（图标+说明+「返回 Bots」按钮）；卡片元信息裸 `botId` 改为 bot 名称；轮询 4s 降为 10s。
  - **Doctor 页**：**进页自动体检一次**（保留「重新体检」按钮，删掉 `doctor.idle` 空白提示）；删掉暴露内部方法名的 `doctor.run` 标题（改「系统自检」/「System check」）；补 **F16 门控**（F16 off 显示 FlagOffNote 不自动跑）；新增结论摘要卡（修正旧版把 `done`/`skipped` run 与出厂默认关 flag 涂红的问题——现在区分「生效绿 / 未开启灰 / 依赖未满足黄 / 异常警示」）；「需要关注」区只列真异常并置顶；34 个 Flag 明细、桥与例行明细、审计日志尾各自**默认折叠**；例行 `botId` 映射 bot 名称。


- **Bots+ 主页面改版（参考上游 `BotSidebar` 密度与交互，不引入自绘聊天面）**：去掉「待审批 · 无 / Doctor 自检 / 新建 bot」三张全宽大行与 bot 卡上的 `flags 22/34` 计数噪音。新布局：第一行搜索框 + 右侧「新建 bot」主按钮与库设置齿轮入口，第二行紧凑按钮（审批带待批计数、Doctor、已归档开关）；Teams 区改为默认收起的折叠行（点开才挂载轮询）；bot 行压缩为单行卡（头像、标题、id/缺依赖副标题或团队名、右箭头），右侧兄弟节点放「固定到左侧栏」pin 按钮和 `⋮` 菜单（固定/取消固定、保存为预设——走 `bots.get` + `presetFromBot` 复用详情同一写路径）；主点击 Pressable 与按钮为兄弟节点，杜绝 RN-web 嵌套点击冒泡（上游 `BotRow` 同口径）。已归档 bot 默认隐藏（搜索时可搜到），点「显示已归档 (N)」淡化查看。
- **侧栏审批快捷行前缀统一**：`Bots+` 下两行统一为「Bots+ 审批」「Bots+ Doctor」（复用 `screen.approvals.title`）。


- **办公室点角色先开摘要卡（不再一点跳出）**：像素场景 `onSelect` 与列表行点击改为选中角色（像素场景同步高亮该角色边框），底部弹出摘要卡显示角色状态点/名称/状态文案、所属 bot/模型/最近活跃时间，提供「打开聊天」「查看 bot」「关闭」按钮；仅点「打开聊天」才调用 `navigation.openAgent` 跳转。目标角色不在目录中时自动收起卡片。


- **例行等待权限审批超时判转人工（吸收 failUnattended，权限超时对账）**：此前非 question 型权限请求卡在等审批时，例行会挂到 30min 租约超时才转 `lease-expired` 并占住单飞位。现在 `permission.before`（非 question 的 tool 请求）登记 `openPermissionWaits`（`permission.after` 核销），tick 对**持本 run 有效内存占位且权限等待持续超阈值**（`permissionWaitTimeoutMs` 默认 5min，<=0 禁用）的 run 提前转 `interrupted`（`stopReason=permission-wait-timeout:<sec>s`）、释放单飞占位、写审计 `scheduler.permission-wait-timeout` 并触发 F04 终态日志。不计熔断失败、不自动重试；晚到的 `turn.after` 自动忽略；无权限请求的长思考 turn 与插件 reload 后无内存占位的 run 均不误杀。


- **收尾门控提示**：审批页在 F08 关闭时显示 FlagOffNote 并禁用批准/拒绝按钮（不再点击后才报错）；`FlagOffNote` 标题改用 `flags.title.*` 双语键；Flags 设置页关闭被依赖 flag（如 F33）时，确认弹窗提前列出将因传递依赖失效的已开启项（`cascadeIfTurnedOff`，设置值本身保留）。

：bot 详情 17 个分区支持折叠（标题行 trailing 切换按钮 + 全部展开/收起），**收起时不挂载子组件**——未展开的记忆/日志等区不再后台空读文件与轮询；默认仅展开「基本信息」与「模型」两区，选中分组 chip 或输入搜索词时自动展开过滤结果。`flags.title.F01..F34` 双语键落地，Flags 设置页（含搜索、确认弹窗）与 Doctor 页的 flag 标题改用 i18n（此前英文界面直接显示中文 `def.title`）。

：`createHostClient` 透传环境变量 `PASEO_PASSWORD`（非空去空白）并开启 `reconnect`，密码保护的 daemon（close 4401）下 F26/调度直连可认证；`resolveLocalListen` 在 `paseo.pid` 不可用时回落 `paseo daemon status --json --home`（含 socket），仍受 `assertLocalListen` 回环/本地 socket 门控。
- **文件读写防符号链接与超限（吸收批 2）**：新增 `server/file-guard.ts`（`O_NOFOLLOW` 读取、有界循环读防 stat 后增长、`O_APPEND|O_NOFOLLOW` 追加并收紧 0600）。日志追加/读取与 `listSkillsDetailed` 技能正文读取接入——日志文件若是符号链接则拒绝写入、读取返回空，不触碰链接目标。
- **F12 关闭清理已注入技能副本**：`materializeSkills` 增加 `onlyCleanup` 模式（无历史清单不建目录；仅删 sha 与清单一致、未经 bot 改动的副本）；`flags.set`（host/bot F12）与 `bots.update` 及 provision 在 F12 双生效不成立时执行清理，审计 `library.skills.cleanup`。

### Security

：此前 `logs/chats/` 只在 routine 终态写一行；现在 `agent.turn.after` 对归属本插件的聊天（主/例行/delegated，按 chat id 或 workspace cwd 归属）在 bot 生效 F04 时异步写一行摘要（回复截 200 字 + 工具名前 6 个 + 失败原因），写入前统一 `redactSecrets` 脱敏、文件权限 0600，并修正按 UTC 分日/计时为**本地时区**（避免 UTC+8 早 8 点前日志落进昨天文件）。
- **命令分词反斜杠修复（吸收 A2）**：`parseCommandLine` 对齐严格转义规则——反斜杠仅在空白/引号/反斜杠前转义，`C:\tools\mcp.exe` 不再被吞反斜杠；拒绝控制字符与换行；尾反斜杠按字面保留。

：`bot.mcpServerIds` 授权生效——库条目须已启用且评审指纹一致；一期限无秘密子集（stdio 无 `envKeys` / http 无 headers，含 `envKeys` 的条目跳过并记 skip reason）。主聊天/例行 provision 与 delegated chat 创建时注入，`bots.update`（改 `mcpServerIds`）及 `library.mcp.review/enable` 后对存量主聊天尝试 `setOptions` 热同步（审计 `library.mcp.sync`；**ACP 限制**：运行中会话拒改 `mcpServers`，此类 provider 需新聊天/重开会话生效）。relay 名保留不可占用。
- **F26 dream 触发入口**：bot 详情新增「记忆固化（F26）」节——「运行 dream」按钮调用 `dream.run`，展示 reason / diff 预览 / 归档建议，并提示写回需在审批面确认（此前只有 `dream.apply` 的审批面，无触发入口）。

### Fixed

- **库评审闭环（批 B）**：MCP 库补新增表单（此前 UI 只能查看不能添加）；技能行支持展开阅读 `body` 正文再评审（不再盲审）；状态改为四态（未评审/已变更待重审/已评审/已启用）并基于服务端 `reviewCurrent` 实时比对——修复「启用后改内容仍显示已启用、但实际注入被拒」的假状态；已启用但内容漂移时允许直接点「评审」恢复；新增技能输入改为带 label 的 `InputField` 并即时校验 id 规范；MCP 区补充 `mcpServerIds` 绑定提示。
- **轮询刷新被吞（U1-1）**：新增 `PollCoordinator`——手动 `refresh()` 若在 in-flight 期间触发，在途完成后立即用最新 task 补跑一次（不再最长等满 30s 显示旧徽标）；interval 触发保持不叠加空跑。
- **未实现 flag 误开误导**：Flags 设置页行标题显示「未实现」徽标、确认弹窗提示无运行时效果（此前只在 Doctor 页标注）；确认弹窗正文 scope 改用冻结的 `pendingConfirm.scopeKey`（防显示作用域与实际写入不一致）。
- **非记忆审批卡误导文案**：非 `memory-write` 卡按钮改「记录确认」、附「仅记录决定不自动执行」说明与诚实 toast（原先批准 `fix-script`/`routine-disabled`/`flag-promotion` 无任何下游执行，但文案让用户以为已生效）。
- **错误提示清洗**：9 个展示层文件统一使用 `errorText()` 剥离 `Request failed:` / `requestType=` / `code=` 包装；`SheetActions` 支持窄屏换行。

## [0.1.0-rc.2] - 2026-12-11

基线：`v0.1.0-rc.1`（2026-12-01）。本版累计 27 个 commit、63 个文件。

### Added

- **F04 记忆面**：`memory.list/read/write/undo`——`MEMORY.md` 与 `topics/*.md` 查看/编辑，写路径 journal 先于写，undo 保留最近 200 条；bot 详情「记忆」节（保存二次确认 + 撤销）；`buildBotChatConfig` 追加恒定记忆协议段（不注入内容）。
- **F04 日志面**：`memory.logs.list/read/delete`——`logs/chats/YYYY-MM-DD.md` 按日浏览与删除（删除走审计）；写入只走调度终态 `appendLog`（done/failed/interrupted），RPC 不提供写，避免日志成为第二套记忆写路径；bot 详情「日志」节。
- **F12/F13/F14 共享库**：`library.skills.{list,add,review,enable,learn}` + `library.mcp.{list,add,review,enable}`——SKILL.md 目录/评审/启用、双哈希评审门、注入扫描、bot workspace `.claude/skills/` 注入；设置页「技能与 MCP 库」+ 新增技能表单。F13 v1 范围=目录/评审/启用状态（MCP 条目注入 chat config 留待 v2）。
- **F19 显式重试**：`routines.retry`——仅 interrupted run 可人工重放一次，审计 `scheduler.manual-retry`；运行明细卡重试按钮。
- **F31 团队包**：`teams.import`——单文件团队包全量预校验后一次性创建；bot flags 全关、channels 剥离、运行态清空；Teams 区导入卡。
- **F34 Nightmare**：`nightmare.run`——手动聚合 failed/interrupted run → 模型复盘 → `memory/pitfalls/*.md`，审计 + F34 usage 事件。
- **品牌资产**：`assets/icon.svg` 矢量母版 + `assets/icon.png`，9 个插件 UI 图标位统一应用。
- **宿主兼容**：daemon 直连改为宿主加载（`server/daemon-client.ts`），`requirements` 取下界 `>=0.18.0`，不再绑定单一宿主版本；类型全部派生自宿主注入的插件 SDK。

### Fixed

- **记忆并发**：journal/refs 写入串行化 + CAS 应用；修正 prune 语义（此前并发读改写可能互相覆盖）。
- **全量审查 19 项**：重试槽位保留、F31 授权字段剥离、F24 依赖闭包、回环地址拒绝、宿主加载加固、导入扫描放宽、PATH 锚 realpath 还原、图标黑角与合成检查。
- **web 确认框**：`confirmDialog` 在无桌面桥（app.paseo.sh）时直接返回 false，导致记忆保存、团队归档等确认动作静默失效——改为 `globalThis.confirm` 回退（桌面桥优先，行为不变）。
- **pre-push hook**：改用 `PASEO_PUSH_CONFIRM` 环境变量确认（原交互路径不可达，推送被误判拒绝）。

### Docs

- `docs/design.md` §3.6「RPC 全集」锚行 41 → 44 法（新增 `memory.logs.*`），LD-4 同源校验持续生效。
- `docs/flags.md`：F04 行去掉「日志面未接」；`docs/execution.md` 新增「冻结待触发清单」（F22/F27/F28/F30/F32 解冻条件）。
- `docs/research/p0-log.md`：F04 记忆面/日志面、app.paseo.sh 自验收、依赖面核验、隔离安装演练记录。

### 门禁

typecheck 0（双 tsconfig）· 438 tests · i18n 622 键（未翻译 0）· design-check LD-1..5 PASS · redaction 0 命中。
