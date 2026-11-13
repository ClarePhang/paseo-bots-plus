# bots-plus P0/P1/P2 全量审查报告（main agent 产出，待 advisor 复核）

> 审查时间 2026-11-11 ~08:0x-09:00 CST。方法：3 路只读 reviewer（R-P0/R-P1/R-P2）按 phase 逐项 + main agent 独立深读全部 16 个 server 模块/三仓 diff/活体状态；所有承重发现经主线对照源码与 vendor 参照二次证实。覆盖：P0 16/16、P1 11/11（+疑点 S1-S3）、P2 13/13（+疑点 S1-S7），共 40 项 + 10 疑点。全程只读。

## 对象与路径

- 代码：`/home/clare/clare_oss/paseo/paseo-bots-plus`（P2 commit 423dc22；P0/P1 在先期 commits cb0aa98/0f3fde6/71ddd62）
- paseo-im：`/home/clare/clare_oss/paseo/paseo-im`（契约 commit 75462d7）
- agent-observatory：`/home/clare/clare_oss/paseo/paseo-plugins/agent-observatory`（契约 commit c613d0e）
- 设计文档（权威）：`/home/clare/workspace/clare_workspace/research/paseo-bots-plus/`（02-design §3.1-3.8 / 03-flags-matrix / 04-execution §7 / p0-log）
- 上游 vendor 参照：`/home/clare/workspace/clare_workspace/research/paseo-bots-plus/reference/paseo-bots@0.2.0/`
- 活体状态：`~/.paseo/plugin-data/bots-plus/`、`~/.paseo/plugin-data/bots-contract/`
- 约束背景：P1 7 天验收窗口运行中（11-10 启动），插件带生产流量，11-11 08:50 首跑已 done

## P0 逐项（16/16）

| # | 设计→状态 | 结论 |
|---|---|---|
| 1 | repo 骨架 vs §3.7 | ✅；locales/ 空且无 check:i18n 门禁（P4 项） |
| 2 | BotSchema v1 vs §3.1 | ✅ 全字段 strict；upstream schema 独立 |
| 3 | FlagDef×34 requires/metrics | ✅ 全对齐；riskLevel 03 无列可比 |
| 4 | RPC ★11 法+bots.send | ✅ 命名合规；envelope 未 strict（低） |
| 5 | storage 原子写 | ✅；writeFile 抛错时 tmp 残留（无 try/finally） |
| 6 | audit 哈希链 | ❌ 缺陷：跨日假阳性 |
| 7 | flag-engine 解析序/闭包 | ✅ bot>host>default；usage 事件缺 opportunityId、event 不校验枚举 |
| 8 | host-flags | ✅；saveHostFlag 并发读改写无锁 |
| 9 | registry 乐观锁 | ⚠️ updateBot 并发读改写窗口；archiveBot 不递增 revision；listBots 不过滤 archived（口径） |
| 10 | compat D10 | ❌ 缺陷（最重）：与上游 0.2.0 双向不互通 |
| 11 | doctor | ⚠️ circuitStates 恒空（scheduler.states() 未接入 doctor.run） |
| 12 | daemon-client | ❌ 缺陷：daemon 重启后 shared 连接永久失效 |
| 13 | executor provision | ⚠️ 清 primaryChatId 重建→孤儿 workspace（活体实锤 wks_674f93…被弃）；idempotencyKey 含 revision |
| 14 | index.server 接线 | ❌ 缺陷：执行点全部 computeFlags({}, host)——bot 级 flag 覆盖失效；clamp 仅规则③且仅字面 never |
| 15 | spike①-⑤ | ②⑤①实机 ✅；③绕过矩阵（modeId/preapproved）无代码无测试；④静默丢 turn.after 对账无实现 |
| 16 | P0 测试 | 行为级为主；无并发/跨日审计链用例 |

### P0 承重缺陷（main agent 已逐条亲验）

- **F-1 compat 伪兼容**：上游 `shared/bot.ts:97-105` 实为 discriminatedUnion("kind") + routine 必填 createdAt（:84）+ cron 键 expression + interval min5；bots+ 的 upstreamRoutineSchema（shared/bot-schema.ts）单键 union/无 createdAt/expr/min15 → 真实上游导出 parse 即败，export 产物上游无法解析；golden fixture 系自造形状（违反 D10"不只自造往返"）。证据：reference/paseo-bots@0.2.0/shared/bot.ts
- **F-2 审计链跨日必断**：appendAudit prev 按日文件重置（server/audit.ts:36 lastHash(file)），verifyChain prev 跨日连续（:109 `parsed.prev !== prev`）→ 第 2 天首行必报"链损坏"；测试全用同日时间戳恰好漏掉
- **F-3 bot 级 flag 失效**：F05/F10/F26 执行点 `computeFlags({}, host)` 忽略 bot.flags（index.server.ts:102,127,165,277,344）→ bot 级关 F05 照跑、开 F10 不收紧
- **F-4 daemon 重启不可恢复**：shared promise 永驻（仅 reject 置空，daemon-client.ts:68-77）+ localCredential 比对启动时 lock.pid（:43-44）→ 重启后"实例已更换"永久失败，需 reload 插件；铁律5 长连路径不成立

## P1 逐项（11/11）

| # | 设计→状态 | 结论 |
|---|---|---|
| 1 | scheduler 铁律 1-5/熔断/对账 | ✅ 模块级一致（槽位 lastSlotKey 消费/闩 latchCleared+signature/重入让位/双审计熔断卡/孤儿对账 30min） |
| 2 | 时间处理 | ⚠️ dayPath UTC 日（:533 toISOString）vs slotKey 本地日（:116-121）→ 00:00-07:59 CST 运行落前一日文件；once 跨日补跑与"跨日不追"注释矛盾 |
| 3 | memory | ✅ KEEP=200/真实 undo（before 全文+sha）/90 天/diff 零落盘；❌ ensureMemory/touchRefs 生产零调用（grep 实锤，仅 tests 引用）→ F04 数据面永不初始化，pruneArchive 将归档全部 topics；聊天日志无代码 |
| 4 | policy-gate | ✅ 模块级；❌ 生产不可达：decision() 固定空策略（policy-gate.ts:84；index.server.ts:173）→ sensitive 三级死路；paramPattern 匹配工具名而非工具参数（:56）——"(tool,参数模式,botId)"语义未实现（hook 未提取参数） |
| 5 | approvals | ✅ 模块级（幂等/审计先于落盘/同毫秒单调 cardId）；❌ 无任何生产决审入口（见跨相 F-A） |
| 6 | library+/learn | ✅ SHA 门/默认关/SAFE_ID；❌ 生产零接线（无 RPC 无调用） |
| 7 | usage 四档 | ✅ 坏行跳过/分母<8→null/ISO 周；⚠️ 任一 fail 即 demote 过武断；跨周 disabled 不可见→留存率高估；retained7d===null 分支死代码 |
| 8 | doctor | ⚠️ 同 P0-11 |
| 9 | F10 clamp | ❌ 规则①modeId 缺（executor.ts:38 原样透传 agents.create）、②toolPolicy 无校验；③仅字面 approval_policy==="never"（index.server.ts:56-62），非"拒绝更宽松值"比较 |
| 10 | 测试 79 | 计数吻合 p0-log；三变体"先写后失败"行为用例不存在（scheduler.test.ts:220-238 仅测试直改 state.json 模拟置位） |
| 11 | S1-S3 | S1 证实：writeOccurred 三层实际 **0 层**（无 permission.after/turn.after 钩子，execute 恒 false index.server.ts:317 自认）；S2 证实：F18 同因固化未实现（catch 吞错误无签名 scheduler.ts:377-379；auto-retry 不受 F18 门控 :443-449）；S3：R18 采集器 15/19 默认开 flag 缺失、无 enabled/disabled 事件→verdict 恒 insufficient（固化四档管线死路） |

### P1 新增承重缺陷

- **execute 无超时 + tick 单飞**：单 routine execute 挂起→ticking=true 永久阻塞全部 routine 触发与孤儿对账（scheduler.ts:276-279,374-379），仅重启可解
- **webhook 过宽（F21 kill-switch 违反）**：index.server.ts:326-337 无 F21 门无条件 start；secret 对全部 enabled routines 签发（含 daily，活体 secrets/hooks/d2430bb5ad5d60eb.json 属 routine_daily_ok）；runNow 不校验 schedule 类型（scheduler.ts:299-307）。缓解：127.0.0.1+HMAC+0600
- **铁律 2 上限未强制**：routines 数组无 ≤20 约束（bot-schema.ts:84）
- **F19 Interrupted 显式重试无入口**；**F13 MCP 库未实现**（§3.6 P1 列有 library.mcp.add/test）
- **§3.6 P1 五族 RPC 全未接线**（routines/memory/library/approvals/learn）：服务在、契约无；client/ 空目录（§3.7 client 文件无 phase 认领）

## P2 逐项（13/13）

| # | 设计→状态 | 结论 |
|---|---|---|
| 1 | 契约 schema 三副本 | ⚠️ paseoImTargetsV1 内层 bots+ 侧无 .strict()（shared/bots-contract.ts:41-46）、paseo-im 侧有（server/bots-contract.ts:28-36）→ 写方未来加字段→读方整文件拒绝→路由+F23 静默全失效；observatoryExportV1 双仓逐字段一致；patterns 逐字一致；CONTRACT_VERSION 无硬编码残留 |
| 2 | paseo-im 桥写侧 | ✅ 过滤/原子写/F23 语义 |
| 3 | observatory 桥读侧 | ✅ mtime 缓存/坏 JSON 三态容错（stat 失败 cachedMtime 残留为极低概率边缘） |
| 4 | F17 接线 | ✅ agentId 链完整（enabledRoutines→RoutineRef→runCycle→JSONL）；熔断卡含"停因（F17）"；ISO ts 先 parse |
| 5 | syncImTargets 六触发点 | ⚠️ create 的 sync 先于 provision（index.server.ts:107 vs :110）→新 bot 暂缺 targets；仅 host 级 flag（bot 级 F20/F23 覆盖被忽略）；Safe 失败仅 console.warn 无审计行 |
| 6 | webhook 安全面 | ✅ HMAC timingSafeEqual/限流固定窗/并发≤3/256KB 边收边断/48k/hookIdOf 不泄露 botId/日志脱敏/close（9 用例） |
| 7 | dream 四阶段+四闸门 | ✅ Orient 零写盘/Gather ≤12/Consolidate 红线+结构校验/Prune 建议；applyDream 四闸门（dream-failed→cardId 同源→approved→shasum conflict）逐门测试；写回走 undo journal；临时会话 finally archive；F15 latencyMs 匹配 schema |
| 8 | dream 接线 | ✅ F26 门禁拒双入口；loadCard 路径与 approvals.ts:79 逐层一致；❌ approved 生产不可达（同跨相 F-A）；⚠️ apply 信任客户端回传 run 载荷（cardId 合法可换内容）+cardId 未消毒拼路径（同 UID 威胁模型内，P3） |
| 9 | paseo-im 75462d7 | ✅ loader 锁三态（O_EXCL+pidAlive EPERM=活）/watch 去抖+轮询退路、三级路由（binding>target>契约[0]）、sharedHistory:true 语义、F23 双路径门禁（deliver+deliverAnswer、abandon 中性文案、deferred.resolve 防补发死循环）、同名渠道守卫双挂点、僵尸 session 幂等键轮换 |
| 10 | observatory c613d0e | ✅ 60s+即写/原子写 finally unlink/stop 挂 cleanup/strict 断言/坏目录容错 |
| 11 | 契约测试三仓 | 缺口：无跨仓逐字段相等断言（正是①漏网处）；index.server 触发点/F20 空语义/F26 门禁无测试；同名渠道守卫无测试 |
| 12 | 窗口 seed | ✅ 幂等重跑安全（活体验证）；nit：直写 registry 绕过 syncImTargets |
| 13 | S1-S7 | S1 推翻"逐字段一致"（①）；S2 证实 F20 关=停路由一致 ✓；S3 证实持久/推翻"轮换可达"（rotate 无 RPC）；S4 路径实/闭环断；S5 证实；S6 证实；S7 证实 |

## 跨相发现汇总（去重后按严重度）

**高危（9 项）**
1. approvals 无生产决审表面：无 decide/pending RPC（§3.6 计划项未实现）、timelineAppend=undefined（index.server.ts:256）→ 熔断卡/dream 确认卡不可见不可决；dream.apply 恒 not-approved；90 天归档永不执行
2. writeOccurred 三层实际 0 层：04 §7 P1 验收三变体不可过；铁律 3 仅存于单测
3. D10 compat 伪兼容：真实上游导出不互通
4. 审计链跨日假阳性：实机跑过今晚即触发 doctor 误报
5. bot 级 flag 执行点失效（F05/F10/F26）
6. daemon 重启连接失效（铁律5 长连路径）
7. F18 同因固化未实现 + R18 采集器 15/19 缺失：四档固化管线数据面死路——直接阻碍"高频特性数据驱动固化"原始目标
8. sensitive 三级生产不可达（空策略固定传入+参数模式未实现）
9. spike③④ P0 验收实质未达成（p0-log 标 ⏳ 属实，但与"P0 ✅"总标不一致）

**中危**：execute 无超时阻塞全调度；webhook 过宽（无 F21 门/全 routine 签发/runNow 不分类型）；F10 clamp 缺②条；provision 孤儿 workspace；契约 schema 内层 strict 漂移；doctor circuitStates 恒空；memory 数据面零初始化；F13/F19 未实现；§3.6 P1 五族 RPC 未接线+client/ 空；usage 任一 fail 即 demote

**低危**：registry/archiveBot 并发与 revision 纪律；dayPath UTC 含糊；once 跨日矛盾；toRecord 丢 bridgeStopReason（states() 公开口径分裂）；审计目录命名 YYYYMMDD vs 设计 YYYY-MM；坏 JSON registry 文件炸全列表；flags.set 无 enabled/disabled 事件；sync 失败无审计行；rotate/create 后补签不可达；webhook 并发例外未实现（runNow 对 running 拒绝，与 §3.5"webhook 并发允许"不符）；dream tmp 命名无 pid；flags.md F17 标题/bridgeHealth F17 未同步文件契约勘误；MemoryWipError 死代码；paseoImTargetsV1 tmp 无 pid

**p0-log 记录失实两处**：①"W5 usage+doctor（4+5 测试）"——doctor 测试文件不存在（79 实测计数无 doctor 项）；②"P1 · 核心环 ✅"——三变体/采集器/审计回放三项验收未达成，仅模块级单测通过

**正面确认**：骨架/schema/flag 闭包/调度器铁律模块级/审计哈希链同日/memory undo/SHA 门/三仓契约实现与测试质量高；79 测试计数与 p0-log 一致；三仓 commit 内容与报告相符；契约目录活体三件套与 registry↔targets 一致；活体布局符合 §3.1 v1.4 控制面/数据面分离

## main agent 建议的修复顺序（待 advisor 裁决）

F-2 审计链/F-4 daemon 重连（小修）→ approvals 决审表面（RPC+timeline）→ writeOccurred 三层接线 → compat 重做（对齐上游真实 schema）→ R18 采集器补全+enabled/disabled 事件 → bot 级 flag 执行点 → clamp ①② → F18 同因固化 → webhook 收敛（F21 门+类型过滤）
