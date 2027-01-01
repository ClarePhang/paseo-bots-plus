# Bots+ 全量代码审查与规划对齐复核报告（2027-01-02）

- 审查基线：HEAD `ffec06b`（`docs(roadmap): 记录 v0.1.0-rc.5 演练与官方 Registry 上架申请提交`），审查时工作树干净。
- 范围：`server/`、`client/`、`shared/`、`scripts/`、`tests/` 全量实现（约 3.05 万行实现 + 1.22 万行测试）对照 `AGENTS.md`、`docs/design.md`、`docs/flags.md`、`docs/self-test.md`、`docs/roadmap.md`、`OVERVIEW.md`（双语）、`README.md`（双语）。
- 方法：Review SPD Large/high-risk 层级，Correctness（执行/数据-RPC/客户端）、Regression/Compatibility、Tests/Verification、Security/Data Safety、Performance/Concurrency 与 Spec/Standards 双轴并行；主线对全部高危与代表性中危项独立代码核对与临时目录 runtime PoC 复现。
- 改前基线门禁（2027-01-02 复跑）：`npm run typecheck`（双 tsconfig）0 错、`npm test` 599/599、`check-i18n.mjs` 864 键一致、`design-check` LD-1..5 PASS、`check-redaction.mjs` 0 命中（注：M21 揭示其本地真实值规则已退化为通用形态，0 命中属降级通过）。

## 1. 分级 Findings（复核确认）

### Critical

- **[C1] `shared/contracts.ts:49-53` `bots.update` 的 `botSchema.partial()` 填充全部默认值，窄 patch 清空 bot 配置**
  - 影响：只改 `name` 会把 `model` 冲成 `null`（随后 provision 失败）、`routines` 清空、`flags`/`channels` 清成 `{}`、`alwaysAllow`/`mcpServerIds` 清空、`pinned` 变 `false`。
  - 证据：`server/rpc/bots.ts` 将契约解析后的 patch 直接传给 `server/registry.ts` 的 `{...current, ...patch}`；`client/editors/write-queue.ts` 只发 patch。实测窄 patch `{id,name}` 经 input schema 解析后变成 31 个键，落盘 `model:null, pinned:false, flags:{}, channels:{}`。
  - 修复：patch schema 使用剥离 default 的字段 schema + `.strict()`；补契约解析→handler→registry 回归测试。

### High

- **[H1] `server/policy-gate.ts` / `shared/policy-gate.ts` Codex `never`/`granular` 绕过 F10 clamp**：`LOOSE_MODES` 漏列 `never`/`granular`，`safeModeId` 原样放行、`assertModeIdSafe` 不抛错；`design.md` 明确要求拒绝 Codex `never`。修复：双侧危险档表补齐并补拒绝测试。
- **[H2] `scripts/sync-shadow.sh` 与契约目录硬拼接隔离破口**：① Python 单引号 heredoc 内 `~/...` 不展开，先 `rm -rf` 目标目录后抛 `FileNotFoundError` 中止，留下未隔离副本；② `server/decisions.ts`、`server/outbox.ts` 用 `path.join(dataRoot,"..","bots-contract")` 而非 `contractDir`（`decisions-notified.json` 还在 paseo-im 不读的私有文件上越出 D5），影子下解析回生产 `bots-contract`；③ `design-check.ts` LD-5 只 grep 字符串故误报 PASS。修复：脚本参数化路径、先预检/临时目录完整 patch 校验后再切换、Python 用 `os.path.expanduser`/argv 并加负向测试；代码统一走 `paths.ts` 的 `contractDir`，私有 `decisions-notified.json` 移入 `dataRoot`。
- **[H3] `server/scheduler.ts` 手动、webhook、重试、tick 四套锁互斥失效**：`runNow`/`tick`/retry/`manualTriggerChains` 各自独立，`runCycle` 先 `await beforeRun` 后 persist 才登记 `pendingByAgent`，fresh 模式每次 `beforeRun` 新建 agentId，重叠触发产生并发双跑、泄漏 fresh chat 或覆盖 running 快照。修复：单一 per-`botId/routineId` 互斥锁覆盖状态复查→`beforeRun`→初始 persist→单飞登记，并清理 chain map。
- **[H4] `server/compat.ts` strict schema 拒绝上游 ≥0.11 真实导出**：上游 0.11.0–0.15.2 `exportBot` 恒含 `bot.options`、`routines[].archiveRunChat`、0.15.x `schedule.timeZone`，导入直接报 `Unrecognized key`；golden fixture 仍为 0.2.0 形状。修复：按上游 0.15.x `ExportV2Schema` 接收/映射或显式告警丢弃这些字段，并用真实上游导出形状补 fixture 测试。
- **[H5] `server/team-pack.ts` F31「导入默认全关」只写 `flags={}`**：`flags={}` 表示继承默认（实测默认开启 19 个 flag 含 F05），且保留 `routines[].enabled:true` 会被排程执行模型。修复：导入强制非锁定 flag 显式 `false` 覆盖（锁定项除外）+ `routines` 强制 `enabled:false`。

### Medium

- **[M1] SSRF 与凭据明文落库**：`server/mcp-probe.ts` HTTP 探测未禁重定向（302 可跳内网/回环）且非 `Authorization` 自定义秘密头跨源重发；`server/library-mcp.ts` 允许 URL userinfo 携带账密绕过 secret store 并返回客户端。修复：`redirect:"error"`、拒绝 `username/password`。
- **[M2] `server/library.ts` `materializeSkills` 跟随目标符号链接**：bot 可在自己 workspace 预置 `.claude/skills/<id>/SKILL.md` 符号链接指向外部文件，provision 覆写外部文件。修复：目标 `lstat`/`realpath` 校验、拒符号链接或先 unlink、`O_NOFOLLOW` 写入。
- **[M3] `server/teams.ts` 与 `shared/contracts.ts` `memberIds`/`leadId` 未过 `SAFE_ID`**：可传 `'../bots/b1/workspace/poc'` 越目录读 `.json` 并持久化。修复：schema 与 roster 校验双层 `assertSafeId`。
- **[M4] 策略与 MCP egress 承诺未接运行时**：`paramPattern` 匹配工具名而非参数、`decision()` 硬编码 `{rules:[]}`、`loadPolicyFile`/`autoDenySensitive` 生产零调用；`library-mcp.ts` 的 `egress` 参与指纹但注入不校验。修复：参数匹配 + 运行时策略文件加载与 `deny-annotate` 处理 + HTTP MCP `url` host 对照 `egress`（非空时强制白名单）。
- **[M5] F06/F07 off 语义未接调度器**：`flags.md` 写 F06 off 不跳过、F07 off 不熔断，代码无条件 skip/熔断。修复：`RoutineRef` 投影 F06/F07 生效值并在 skip/熔断分支判断。
- **[M6] Steer 投递并入 `preTurnId` 结果被忽略**：例行 turn 复用已有进行中 turn 时，`turn.after` 对 `preTurnId` 只清标记返回，run 卡 running 至租约过期或误认后续无关 turn。修复：例行投递用新 turn/queue 语义或正确归属已确认 turn。
- **[M7] 调度回报失真**：`runNow` 只看 `skipped===0`，执行两次同步失败落盘 `failed` 仍回 `{ok:true,triggered:true}`（webhook 200）；fresh `prepareError` 在 dispatchLoop 原样重抛致一次准备失败 `cf`+2 触发熔断。修复：按投递终态回报；`prepareError` 不重复计 cf。
- **[M8] 审批/dream 部分失败恢复断点**：① `memory-write` 写回失败后 UI 可重试，但 `decide` 对非 pending 恒 `already-decided`；崩溃发生在 approved 落盘与 `recordApplyResult` 之间时 `applyState` 缺失连重试列表也进不去；② `decisions.ts` IM 回执只看 `result.status==="applied"` 忽略 `result.applied`（sha 冲突失败仍报「已执行」）；③ `applyDream` 先 CAS 写索引后 `pruneArchive`，prune 失败后重试恒 `conflict`，且 `rpc/dream.ts` 异常未落 `applyState:"failed"`。修复：幂等重放写回与 prune 断点续跑 + 补全状态记录与回执判断。
- **[M9] 存储与调度并发 RMW 丢更新**：`updateBot` 乐观锁读-比-写无 per-file 锁、tmp 文件名只到毫秒（50 并发实测大量丢写/报错）；`flags.set` 不串行；`markWriteOccurredByBot` 陈旧快照可把已完成 run 覆写回 `running`。修复：per-file `withFileLock` + UUID tmp 名 + 锁内重读复查。
- **[M10] `library-mcp.ts` RMW 无锁**：`reviewMcp`/`setMcpEnabled`/`setMcpToolsSnapshot` 并发丢 `enabled` 与 reject。修复：`withFileLock` 内重读合并。
- **[M11] 审计误报健康与误报失败**：`verifyChain` 对 readdir/readFile 的 `EACCES` 等错误返回 `null`/`continue` → LR-2 与 Doctor 报健康；`index.server.ts` `auditMutation` 在业务成功后将 result 审计写在 `try` 内，审计盘 I/O 失败追加 `ok:false` 并抛错诱导重试。修复：区分 `ENOENT`（尚无审计）与真实 I/O 错误（抛错/报不健康）；result 审计失败不回滚/不伪造业务 `ok:false`，单独告警。
- **[M12] 性能与关闭阻塞**：① `tailLines` 全量读所有历史日文件并 `unshift(...spread)`（>13 万行 `RangeError`），详情页折叠态也 5s 轮询；② 进详情页挂载即 `doctor.run` 全量 `verifyChain` 同步哈希不 yield 阻塞事件循环；③ `Relay.close()` 只 `closeIdleConnections()`，活跃挂起连接使 F33 关闭/插件 unload 永久卡住。修复：反向限量读最新日文件、增量/限量校验且详情页不每次全链哈希、close 加宽限期后销毁全部连接。
- **[M13] 记忆 undo 与 MCP 热同步状态不一致**：① `undoLast` 回滚磁盘不调 `updateSnapshotUnlocked` 且直接写未按白名单 `name` 重解析的 `entry.file`；② `mcp-inject.ts` 向 `setOptions` 传 `{mcpServers}`，宿主 0.23.x `setAgentOptions` 只走 `applyAgentConfig` 到 provider options、不更新 session `mcpServers`，却返回 `{synced:true}`。修复：undo 同步 snapshot 且按 `resolveMemoryFile(name)` 写；MCP 变更对存量会话如实返回需重 provision/新会话（不假报热同步成功）。
- **[M14] 出厂默认即误报「缺依赖」**：`shared/flags.ts` 对 `requestedOn=false` 的默认关 flag（F23/F24/F25/F31）也算 `requiresUnmet` 非空（默认 4 项），导致 Doctor 默认 `hasIssues:true`、所有活跃 bot 计入 `unmetBotCount`。修复：仅对 `requested===true`（或 effective 请求态）计算缺失依赖并同步测试。
- **[M15] 详情 problems 与审计过滤**：`bots-screen.tsx` 用 `doctor?.circuitStates?.[botId]` 取不到 `${botId}/${routineId}` 键 → 熔断从不进 problems；`line.includes(botId)` 把 `bot-1` 串到 `bot-10`。修复：按 `${botId}/` 前缀过滤并解析 JSON 精确比 botId。
- **[M16] 办公室面板三处**：`useFeed` `enabled` 漏 `active`（F24 off 仍实时订阅）；办公室搜索传 `() => null` 搜不出且全暗；重试只刷新一次停在旧 `interrupted`/`running` 且 reason 未本地化。修复：补 `active`、传房间/bot 名关键词、轮询至终态并本地化错误。
- **[M17] handler 测试缺口**：`memory.undo`、`routines.retry`（F19 门+审计）、`routines.status` 过滤、`compat.import`（F10 clamp）、`server/doctor.ts` 缺直接 handler 测试。
- **[M18] 审计先于动作违规**：`bots.send` 先 provision 后审计且无结果行/空 text 零审计；F12 清理与 `flags.set` 子步骤审计在父 `ok:true` 之后；webhook secret 签发/start/stop 先执行后审计；`dream.apply` 只有无 `phase` 单行。修复：外部 mutation RPC 统一 `auditMutation`（intent 在前 result 在后），子步骤审计在父 result 前完成；内部审批状态机细粒度行作为补充记录保留并在文档写明。
- **[M19] `scripts/self-check.ts` LR-5 误判与恒退 0**：按当日 `running` runId 去重数 >1 判双发（正常跑两次即误报，未看 slotKey）；LR-5/LR-6 FAIL 仍 `exit 0`；`JSON.parse` 无 try。修复：按 slotKey 判同槽双发、失败非零退出、坏行捕获报告。
- **[M20] 冒烟/验收脚本双向失真**：`rpc-smoke.mts`/`self-test-accept.mts` 传 client 0.23 不识别的 `localCredential` 函数、硬编码 `/ws` 与 `appVersion`；`expectError` 把连接失败等任意异常当 PASS；`flags.length>=30` 与 28 矩阵确定性不符；ST-5 算了 `well` 不断言；`e2e/run.mjs` 默认打生产 `127.0.0.1:6767`；`.mts` 不在 typecheck/CI 内。修复：复用 `connectLocalDaemon`、断言具体业务错误码、动态 flag 数、断言 `well`、e2e 强制隔离地址、tsconfig 纳入 `.mts`。
- **[M21] `check-redaction.mjs` 守卫假完整**：本地规则退化为仅通用形态组不告警；`git ls-files` 非 ASCII 路径 C-quote 致 `catch{continue}` 漏扫；`pattern.test` 不重置 `lastIndex`；内置路径漏 `~/` 与 `/Users/`。修复：`-z`、去 `g` 或每次重置、`~/`/`/Users/`/`/home/` 全形态、本地规则仅通用形态时明确打印降级告警（commit-msg 保持本地文件缺失 fail-closed，见裁定 Q2）。
- **[M22] 静态门禁漏检**：LD-4 全文件 `/name:/` 扫描而非限定 `defineRpc`；LD-5 漏 `client/pixel/bubble.ts` `tag()`；`check-i18n.mjs` 漏模板字符串动态键域完整性。修复：限定 `defineRpc`、补 `tag()` 检查、模板键前缀域校验。

### Low

- **[L1] `outbox.ts`**：权限通知 `ref` 截断 `requestId` 64 字符但去重/反查用完整 id（>64 字符远程代批恒失败）；`permissionNotified` check-then-add 非原子。修复：完整 ref 或可逆编码/映射 + `withFileLock` 原子去重。
- **[L2] 无界内存增长**：`scheduler.ts` `turnStarts` 只 set 不 delete；`askbot.ts` `misses`/`byAgent` 永不淘汰。修复：turn 终态清理 + 容量/TTL 上限。
- **[L3] 死代码与一致性**：`upstreamRoutineSchema`/`upstreamBotSchema` 零调用且 schema 形态误导；`shared/policy-gate.ts` 与 `server/policy-gate.ts` parity 测试漏 `opencode`/`write`；`archiveTeam(true)` 不增 revision。修复：清理/替换死导出、补 parity 维度、archive 状态变化递增 revision（核对文档既有幂等语义）。
- **[L4] F21 按 bot 开关无效与 secret 找回/轮换缺失**：`f21On` 只读 host flag；secret 只在首次写 `.display` 文件，删后无找回、无轮换入口（尽管存储层已有 `rotate`）。修复：webhook handler 校验 bot 级 F21 生效值；新增 `webhook.rotate-secret` RPC + 详情 UI 轮换入口（一次性返回新 secret 给已认证客户端，审计不含 secret 值，不写 `.display` 明文文件）。

## 2. 规划文档与代码偏差清单

1. RPC 法数漂移：权威为 `shared/contracts.ts` + LD-4。`README.zh-CN.md`（46）、`design.md` LD-4 标题（「实测 45 法」）、`server/rpc/context.ts` 与 `index.server.ts` 注释（46）滞后；本次新增 `webhook.rotate-secret` 后统一以契约实际数（49）为准并同步全部现行文档。
2. `docs/flags.md`：F01 off 实际只门控 Identity/Soul/Playbooks 编辑器（非 `bots.create/update`）；F08 off 实际 `approvals.propose/decide` 抛 `E_F08_OFF` fail-closed（非「直改配置标红」）；散文 requires 漏 F08→F02/F09→F10；usage 事件枚举漏 `cleared`、多列不存在的 `opportunityId?`；「30 天核心指标」多数未采集且不参与 `verdict`（判定只看 failures 与 7 天 `retained7d`），改称候选观察指标；MCP 热同步表述改为「新建/重新 provision 会话可靠注入，存量主聊天需新会话」。
3. 入口与 F15/F26/F34：`OVERVIEW.md` F14 `/learn` 斜杠命令与「由 approvals 门控」不实——实际是详情技能区表单按钮调 `library.skills.learn`、走库评审+enable 门不建审批卡；`/nightmare` 同理为详情页按钮非斜杠命令；F26 晋级 `MIN_SAMPLES=8` 统计的是 F26 开关 `enabled` 事件而非 dream 运行次数；F34 pitfall 文件写入后无消费路径且无引用计数埋点。修复：pitfall 摘要/索引指针回流到 bot 可发现的记忆入口（或 executor 记忆协议显式指引读取 `memory/pitfalls/` 与索引），`flags.md` 指标改为实际采集口径。
4. 存储与 D5：`design.md` 布局树 `library.json` 实际在 `library/library.json`，补列 `approvals/`、`history/`、`relay.json`、`decisions-consumed.json`、`policy.json`（可选）；`AGENTS.md` D5 补跨插件共享 `bots-contract/`（契约设计内）与瞬时 `os.tmpdir()` 导入克隆（finally 清理）例外说明，私有文件不留 `bots-contract/`；`design.md` `skillIds` 改为上游兼容保留字段，明确现行 F12 为库级 enabled+评审通过全局注入。
5. `docs/self-test.md` 基线与 LR-3/LR-5 描述对齐当前实现（修复后实现满足 slotKey 双发判据；LR-3 revision 单调核对 history 实现后写准）；`design.md` webhook「多实例并发豁免铁律 1」与现行 H2 `agent-busy` 单飞冲突，统一为现行单飞安全语义。
6. 历史快照横幅：`docs/research/full-roadmap-2026-12-30.md`、`flags-default-review-2026-12.md`、`absorb-2026-12.md` 头部加「历史快照（非现行契约），现行矩阵/基线见 `docs/flags.md`、`docs/roadmap.md`」横幅；`design.md` 批次验证日志（46 RPC/575 tests 等）作为历史记录不回改。
7. `OVERVIEW.md:51`、`OVERVIEW.zh-CN.md` 与 `README.md:22` 安全承诺失真：声称「never answers host tool-permission prompts on your behalf」，但 F10 开且命中 `server/tool` 白名单 read 会自动 `respondToPermission` allow，F33 开时支持 IM owner 远程代批。修复：改为准确披露（默认不自动应答；仅在 F10 开启且工具命中 bot 显式 `server/tool` alwaysAllow 白名单时自动放行，以及 F33 开启时响应已绑定 owner 的远程批准指令）。

## 3. 审查悬置 Questions 的默认裁定（本次执行依据）

- **Q1 审批审计口径**：外部 mutation RPC（`approvals.propose/decide`、`dream.apply`、`memory.undo` 等）统一经 `auditMutation` 写 `phase:"intent"`→`phase:"result"` 双行；`approvals.ts` 内部状态迁移已有的细粒度审计行作为补充记录保留（先写审计后改卡），文档（`AGENTS.md`/`design.md`）写明「入口双行 + 内部状态迁移单行补充」双层口径，避免破坏现有审批审计消费方。
- **Q2 本地脱敏真实规则**：不编造用户雇主/chatId/真人姓名填入本地文件。代码修复 `check-redaction.mjs` 全部扫描缺陷并在本地规则缺失或仅含通用形态组时输出显著降级告警；遵守 `AGENTS.md`「本地文件缺失时告警降级（普通扫描）+ commit-msg 缺失 fail-closed」。本地真实标识值补充列为留给用户的本地运维动作（不入仓、不入报告）。
- **Q3 F21 按 bot 开关**：与 Flags UI 可设 bot scope 一致——host F21 为总闸（off 不监听端口），bot 级 F21=false 时该 bot 的 webhook 请求返回 403 且不触发；文档同步写明两级语义。
- **Q4 daemon 重启重连**：保留 fail-closed 凭据边界但允许跨实例恢复——`localCredential` 每次读取当前 `paseo.pid`/`local-credential` 实时值而非用启动时旧 pid 永久拒绝新实例；`sharedConnection` 在底层连接断开/关闭时清理缓存 promise，下次调用自动重解析 listen 并重连。插件主动 `closeSharedConnection()` 行为不变。

## 4. 修复验收与门禁要求

- 所有修复须配可捕获回归的测试（窄 patch 保字段、Codex never/granular 拒绝、上游 0.15 导出导入、团队包导入全关、调度互斥/steer/prepareError/runNow 终态、并发 RMW 零丢写、symlink 拒绝、MCP 重定向/userinfo、审批/dream 断点重试、LR-5 同例行 run 生命周期重叠双发判据、脱敏 `-z`/lastIndex/路径形态、默认 requiresUnmet 等）。
- 完成后全门禁：`npm run typecheck && npm test`、`node scripts/check-i18n.mjs`、`npm run design-check`、`node scripts/check-redaction.mjs`、`npm run self-check`（在可运行口径下核对）；`shared/bots-contract.ts` 不动则核对确认无需 paseo-im 同步，否则双侧 typecheck。
- 提交前 `check-redaction` 必过，使用 `commit` eval 命名空间仅提交本次相关文件，不 push（除非另行确认）。

## 5. 修复闭环记录（2027-01-02）

本报告全部 Findings（C1、H1–H5、M1–M22 组内分项、L1–L4）、规划文档偏差 1–7 与 Q1–Q4 裁定已按第 4 节口径实施落地（其中 LR-5 因 `RunRecord` 实际无 `slotKey` 字段，实现与文档统一为按 `runId` 未闭合生命周期重叠判双发；超 64 字符权限 `requestId` 因契约 `ref.max(64)` 与 IM 4–64 位命令正则约束，采用 `permissionRefOf` 确定性短 ref + 本地原始 `requestId` 映射）。

- 验证结果：`npm run typecheck` 双 tsc 0 错（`tsconfig` 已纳入 `rpc-smoke.mts`、`self-test-accept.mts`）；`npm test` **669/669 通过**（较基线 599 净增 70）；`check-i18n.mjs` **870 键**一致、716 字面引用 + 9 模板前缀域全命中；`design-check` LD-1..5 PASS（LD-4 **49 RPC**）；`check-redaction.mjs` 文件与 `--message` 均 0 命中（本机本地规则仅通用形态组，按 Q2 打印降级告警，exit 0）；`self-check` 全 PASS 且临时坏链 PoC 验证非零退出；`paseo-im` 双 tsc 0 错（`shared/bots-contract.ts` 零改动）。
- 未做外部动作：未 push、未 reload 生产插件、未触碰生产 daemon 数据。
- 遗留本地运维动作（不属代码缺陷）：在本机 `.redaction-identity-rules.json` 中填入用户自己的真实 chatId/内部网关/姓名 pattern 后，脱敏守卫的真实标识值层才恢复完整防护。
