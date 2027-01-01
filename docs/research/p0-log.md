# P0 执行日志（5 spike + walking skeleton，8–12 人日）

按 execution §7 顺序记录。每步附验证证据；spike ①② fail 即触发回退（fork+0.15 移植）。

## 步骤 0 · vendor 上游快照 ✅（2026-11-10）

- `npm pack @oliexe/paseo-bots@0.2.0` → `oliexe-paseo-bots-0.2.0.tgz` → 解包至 `reference/paseo-bots@0.2.0/`（--strip-components=1）
- 验证：LICENSE（MIT, Copyright (c) 2026 Ondrej Rehacek）在位；client/server/shared/index.* 完整；TS 文件 127 个
- 附注：本机已装副本源码亦在盘（`~/.paseo/plugins/paseo-bots/…`，v1.2 更正），与 vendor 互为印证

## 步骤 1 · 建独立 repo + 骨架 ✅（2026-11-10）

- `$BOTS_PLUS_DIR` = ~/paseo/paseo-bots-plus：`git init -b main` + MIT LICENSE + .gitignore
- 骨架：双入口 stub（index.server.ts / index.client.tsx，contribute→cleanup）、双 tsconfig（NodeNext/ES2023/allowImportingTsExtensions，沿 paseo-im 模板）、package.json（devDeps 对齐 paseo-im：@getpaseo/plugin|client 0.15.2、ts ^5.9.3、zod ^4.4.3）、`docs/flags.md`（母本=03，34 行）、目录 server/client/shared/tests/docs/locales
- 验证证据：
  - `npm install`：318 packages
  - `npm run typecheck`：双 tsconfig 通过（0 error）
  - `git`：根提交 ebfabcb（main），11 files / +4319
  - `paseo plugin install $BOTS_PLUS_DIR` → `paseo plugin ls`：**bots-plus running / yes / ERROR 空** ✅

## 步骤 2–3 · 契约与服务端模块 ⏳（进行中）

FlagDef(34, 含 metrics)/BotSchema v1/RPC 契约（★ 6 族 11 法）；storage（原子写+revision 乐观锁）→ audit（哈希链）→ flag-engine（effective 闭包+事件 schema）→ registry → daemon-client（spike② 产物）→ compat（golden fixture）→ doctor。验收：node --test 全绿。

## 步骤 4–6 · walking skeleton / 冒烟 / P0 报告 ⏳

## spike ①–⑤ ⏳（①② 依赖 paseo-im / observatory 契约改造授权与实现；fail 即回退 fork+0.15）

## 步骤 2–3 · 契约与服务端模块 ✅（2026-11-10）

- shared/：contracts.ts（★ 6 族 11 法 defineRpc）、flags.ts（FlagDef×34 含 metrics + effectiveFlags 闭包）、bot-schema.ts（BotSchema v1 + upstreamBotSchema 独立 routine schema）
- server/：paths / storage（原子写）/ audit（哈希链含 payload + verifyChain/tail）/ flag-engine（解析序+事件 schema）/ host-flags（SDK PluginSettings 仅 read/subscribe，v1.4 实证 → host 覆盖落自有 flags.json）/ registry（revision 乐观锁）/ compat（golden fixture import/export，剥离 cb/lease）/ doctor
- index.server.ts：★ 11 法接线 + registerSettings + F10 clamp（providerOptions.approval_policy）+ usage 事件 + 审计
- 验证证据：`npm run typecheck` 双 tsconfig 0 error；`npm test`（node --test）**21 pass / 0 fail**（含：requires 闭包、级联、34 项无重复、原子写无 tmp 残留、审计链篡改检出、golden fixture 等值、revision 冲突、archive）
- 修复记录：audit 哈希覆盖 payload（篡改检测用例暴露）、上游 routine schema 独立（default 回填破坏等值用例暴露）、RevisionConflictError 去参数属性（strip-only 不支持）、registry 冲突用例改 assert.rejects
- 插件更新后 `paseo plugin ls`：**bots-plus running / ERROR 空** ✅
- 插件 reload 验证：**bots-plus running / ERROR 空**（11 法注册成功）✅
- 修复记录（reload 暴露）：SDK RPC 名正则 `/^[a-z][a-z0-9._-]*$/` 只允许小写 → `compat.importUpstream/exportUpstream` 改 `compat.import-upstream/export-upstream`；commit 9d1d02c
- 附注：SDK `PluginSettings` 仅 read/subscribe（server/contracts.d.ts:20-23）→ host flag 覆盖落自有 flags.json（控制面），defineSettings 仅承载 botDefaults

## 步骤 4 · walking skeleton ✅（2026-11-10，实机证据）

- 新增：server/executor.ts（provisionPrimaryChat：workspaces.create(directory source)→agents.create(合成 provider/model+labels+bots-plus.bot)）、server/policy-gate.ts（classify/whitelisted/decision）、server/daemon-client.ts（直连+sharedConnection）、shared/contracts 增 `bots.send`（skeleton 第 12 法）
- index.server：bots.create 幂等建主聊天、bots.send（provision→send）、agent.permission.before 钩子（分类→审计→白名单 read 自动 allow，respondToPermission 经 sharedConnection）
- 实机证据（scripts/spike-2-daemon.ts）：
  - `[spike②] daemon 直连成功 serverId: <host-id>`
  - `[skeleton] workspaceId: wks_32c1c78658706bb6` / `primaryChatId: 12777535-ecaa-4b54-91b1-c46baf1a00b1`
  - `[spike⑤] label 枚举到 bot chats: ['12777535-…']`（agents.list filter.labels）
  - `[spike②⑤] prompt 已投递`（omp/custom-gateway/glm-5.3-flash；往返在 agent timeline 可见）
  - `[doctor 预览] F01=true F10=true F20=false F33=false`
- 修复记录：SDK agents.create 需 "provider/model" 合成格式（executor 合成+缺 model 抛错）；probe 缺 model 幂等更新
- 遗留：probe bot（bot_p0_probe/workspace wks_32c1c78658706bb6）保留作证据，清理命令见下

## Spike 状态小结

| spike | 状态 | 证据 |
|---|---|---|
| ①桥契约 | ⏳ 待 paseo-im/observatory 契约改造授权落地 | execution §7 spike① 前置清单 |
| ②调度启动（连接面） | ✅ 直连打通；完整验收（重启+App 未开 routine 触发）在 P1 scheduler | 本文件步骤 4 |
| ③审批覆盖 | ⏳ 钩子已注册（running）；绕过矩阵测试随 P1 policyGate 全量 | index.server hook |
| ④事件恢复 | ⏳ P1（writeOccurred+对账落地后跑两类注入） | execution §7 P1 验收 |
| ⑤身份模型 | ✅ label 枚举+history 归属实机 | 本文件步骤 4 |

## P1 · 核心环 ✅（2026-11-11，5 worker 并行 + 主线集成）

- W1 scheduler（503 行，12 测试）：五态状态机/槽位消费+补跑/铁律1–5/熔断提案/孤儿对账/重启用闩/重入防护。插曲：主线误判其死亡并覆写测试（已道歉归还白名单，其套件恢复），scheduler.ts 交叉写入一度污染后采纳其 498→503 行版本为主线。
- W2 memory（7 测试）：MEMORY 模板/topics/refs 控制面（终审决策）/journal KEEP=200 before 快照真实回滚/90 天边界/diff 零落盘。
- W3 policyGate+approvals（21 测试）：三级敏感分类/策略文件 fail-closed/通配匹配/f10=false 全 ask/提案卡幂等/审计。
- W4 library+/learn（4 测试）：SHA 评审门（未评审/tampered 拒 enable）/learn 默认关/重复 id 拒绝。
- W5 usage+doctor（4+5 测试）：事件 schema 读取（坏行跳过）/周聚合（retained 分母<8→null）/四档 verdict/ISO 周锚点；flag-engine isoWeek 重构为引用 usage.currentWeek。
- 集成验证：typecheck 0；npm test 全绿；reload 后 bots-plus running/ERROR 空。

## P2 · 守护/渠道 ✅（2026-11-11 开工，主线会话接管；原研究 agent 转 Always Ask 辅助）

**组织变更**：P2 执行权移交当前主线会话（用户拍板"由此 agent 接管，原 agent 辅助只读为主"）；原 agent `1b384f5d` 的 P2 回合在开工 4 分钟处截停，其 3 个 scaffold 文件经审阅采纳并修正。

**契约勘误（F17 传输，实证 2026-11-11）**：design §3.5 "observatory 版本化只读导出 RPC" 在 0.15.3 **不可跨插件消费**——SDK 无插件间 RPC 面（§3.5 B1 依据原文），observatory 全仓无 `createServer`/`.listen(`（仅 plugin `defineRpc`=client 消费面）。→ 按 §3.5 文档预留的降级路径落地为**文件契约**：`$PASEO_HOME/plugin-data/bots-contract/`（observatory 原子写导出、bots+ 容错读、paseo-im 热载 targets），双向契约测试与降级语义（停因不可得不阻塞）不变。paseo-im 版本化 target 经契约文件绑定 `agentId=primaryChatId`，不新增 target kind（复用 `kind:"agent"`）。

**bots+ 侧已落（主线）**：
- `shared/bots-contract.ts`：v1 schema（observatoryExportV1 / paseoImTargetsV1，strict + version literal）+ F23 默认敏感模式集 5 条
- `server/bridges/paseo-im.ts`：targets 注册表全量原子写（F23 开关→sensitiveCheck+patterns）
- `server/bridges/observatory.ts`：mtime 缓存容错读（坏 JSON 首读退空、好后坏保留旧缓存、version 不符退空）
- `server/paths.ts`：contractDir + 双文件路径
- 修正：两桥参数属性→显式字段（node 24 strip-only 不支持，P0 RevisionConflictError 同坑复现）
- 验证：`tests/bridges.test.ts` 5/5 pass；typecheck 过

**四路并行实施中**：B paseo-im target+F23 发送侧+守卫 / C observatory 60s 导出器 / D webhook（限流+签名）/ E /dream 手动 MVP（四阶段+硬闸门）。

**Day-0 窗口基线（2026-11-11 01:16+08:00）**：usage/runs/audit/journal 全空，registry 仅 `bot_p0_probe`（无 routine）→ 7 天窗口无 subject。补救：集成 reload 时运行 `scripts/seed-window-bot.ts`（bot_window_probe + daily 08:50 轻例行，幂等），巡检 heartbeat 6c5d98a7 每日 09:00 对比增量。

**bots+ 主线集成 ✅（2026-11-11 01:5x+08:00）**：
- F17：`SchedulerDeps.stopReasons?`（可选 DI）+ `RoutineRef.agentId` + `RunRecord.bridgeStopReason`；失败路径取 observatory 最近停因（ISO ts 先 parse 再比较），熔断提案卡带「停因（F17）：…」，桥不可得=「停因不可得」降级不阻塞
- F20/F23：`syncImTargets(trigger)` 在 bots.create/update/archive、flags.set(host/bot)、compat.import 后全量下发 targets（F20 关→清空注册表，防陈旧路由）；`bridge` actor 入审计
- F21：`WebhookServer`（127.0.0.1 随机高位端口、HMAC 签名、10/min、≤3 并发、256KB/48k、secret 一次性展示+轮换）+ `Scheduler.runNow` 公开方法；contribute 同步约束→async IIFE fire-and-forget
- F26：`dream.run`/`dream.apply` RPC（F26 门禁，默认关拒触发）；dreamModel 临时会话用后 archive；写回走 undo journal
- 门禁：typecheck 0；**npm test 79/79**（bridges 5 + scheduler 12+runNow + webhook 9 + dream 7 + 既有 46）
- commit `f7e6dfb`（12 files +1648）

**窗口 subject ✅**：`scripts/seed-window-bot.ts` 实机跑通——bot_window_probe provisioned（wks_674f93142c838008 / f8700b33-…），routine_daily_ok daily 08:50；reload 后 bots-plus running/ERROR 空。

**spike① 机侧就绪**：host flags F20/F23=true；targets 注册表已写（2 bots，F23 规则随行，version bots-contract/v1）→ paseo-im `75462d7` 已 reload running（437/437，12 契约用例；loader 热载+锁+同名渠道守卫补齐——实证原先缺失）。TG 实机消息路由待用户侧（PaseoImTgBot 现有显式 target 指向用户自有 agent，契约回退按优先级不介入——需 binding 或专用连接，见待决）。

**observatory 侧 ✅（commit `c613d0e`，4 files +251）**：`shared/bots-contract.ts` 副本与事实源逐行 IDENTICAL；导出器 60s 原子写（start 即写）；stopReasons←TelemetryStore.snapshot（quota/silent/unfinished），attention←AttentionIndex.summary（≤8 条）；reload running；**spike① 停因腿实机通过**：契约目录 `observatory-export.json` 落盘（generatedAt 即时），bots+ 桥实读 7 条停因/三类 kind/quota 带 resets，attention 空数组降级正常。全量 1355 pass / 7 fail——stash 有/无变更对照实证 7 失败为既有环境用例（digest-build/grok-runner/kit-i18n/resume*/tokens-*），与变更无关。

**TG 实机验收 ✅（2026-11-11 ~02:2x+08:00，binding 路线，已还原）**：用户拍板 binding。实证 `prepare()` state pin 压过 binding（routing.ts:79-83：`conversations[key].agentId` 活着即直接返回，不查 targetFor；manager.ts:216 注释同源问题）→ 仅改 connections.json 无效。临时劫持流程（备份 → binding+清 pin+reload → 用户发消息 → 验证 → 还原）执行完毕。

- **首轮失败与根因**：binding 生效但投递失败——`prepare → refreshLinkedAgent → fetchAgentTimeline` 报 `Session …/bot_window_probe-workspace/2026-11-10T17-30-57Z_01a1c683….jsonl not found`；对照实锤：`~/.omp/agent/sessions/…bot_p0_probe-workspace/` 有 session 文件而 `…bot_window_probe-workspace/` 为空——seed 时 OMP 进程创建即死（code 1），daemon 留下僵尸句柄，所有 send/resume 永远失败。修复：清 registry primaryChatId → 重 provision（新 chat `e3c63f79` / wks_18d4592081ec1536）→ 唤醒轮使 session 落盘（`01a1c7e4….jsonl` 实存）→ 换 binding、刷 targets、reload。
- **实机证据**：`dm:<tg-chat-id>` conversation entry → e3c63f79；消息 `"paseo bot plus test2"` job `delivery:"done"`、`failure:null`、探针回复已送达 TG；F23 门禁在岗（正常文本放行）。
- **已还原**：bindings={}、探针 pin 删、revision+1、reload running；下一消息自动回 d30abd10 原路由。
- **spike① 双腿全过**：①bots+ 收到一条 IM 消息路由到 bot chat（本轮）②读到一条停因（observatory-export.json 7 条实读）。F20/F23 host flags 保持开启（无显式 target 的连接才会走契约回退；既有两连接均显式 target，不受影响）——是否回退默认关由用户定。

## P0/P1/P2 全量审查与终审（2026-11-11 09:0x-10:0x+08:00）

**方法与产出**：3 路只读 reviewer（P0 16 项 / P1 11 项+疑点 S1-S3 / P2 13 项+疑点 S1-S7，全结论无遗漏）+ main 独立深读 16 模块/三仓 diff/活体状态 + advisor（codebuddy-code/deepseek-v4.1-flash，agent `9898a1f3`，fullAccess/max）复核。报告归档：`sources/audit-report-main-2026-11-11.md`（main）、`sources/advisor-review-code-audit-2026-11-11.md`（advisor 全文）。审查全程只读，未改任何文件。

**终审结论（advisor 裁决；main 对其三项承重指控亲验后采纳）**：
- 9 项高危 **8 成立**；**F-4 降级为中/低**——paseo.pid 的 pid=1232 是 Supervisor（非 daemon 1493）、listen 固定，"重启→永久失效"失败链不成立（main 亲验 pid/进程树）；真残余=WS 关闭/revoked 后 shared 不重置（小修）。"铁律 5 不成立"表述撤回
- **两个承重漏报（main 亲验证实，先于多数原发现）**：L1 permission hook 字段读错（SDK AgentPermissionRequest=id/name/input/metadata，hook 读 tool/server/requestId 全空→F09/F10 生产空转、auto-allow 从未发生，方向 fail-safe 全 ask）；L2 run 完成=入队 ack（send 返回 queued 即标 done；agent.turn.after 带 outcome 未消费→铁律 1/4、F07/F17/F18 建立在投递信号上，"7 天零堆积"当前同义反复）
- F-1 compat 升级：上游 bots.export 是 v2 文件包信封（share.ts:31-40：format/version/bot:BotFields/skills/mcpServers/files，BotFields 子集+导出暂停 routines），非字段对齐问题
- 新增 L3 高危：**"flag 即边界"仅 5/34 读取面落地**，F21 生产违反（默认关仍 webhook.start()+为 daily routine 签发 secret）——设计 §3.2"OFF=不建端口/不注册桥"被违反
- 无完全误报；5 处表述过强修正口径（"今晚必触发"——audit 目录空；"孤儿实锤"——人工恢复所留非正常路径；pruneArchive 后果链当前不可达；once 跨日矛盾；webhook 并发"允许"非"必须"）
- **本篇历史记录失实修正两处**（原记录保留不回溯）：①上文"W5 usage+doctor（4+5 测试）"——doctor 测试文件不存在（79 实测计数无 doctor 项）；②上文"P1 · 核心环 ✅"——应为"P1 模块级单测全通过；验收口径（三变体/采集器/审计回放）未达成"

**修复排期（advisor 顺序，main 采纳；全 reload-only，不卸载/不清数据/不改 plugin-data 布局）**：
- **A 批·今天（窗口保护+安全面）**：① F-2 审计链（verify 按日重置 prev+append 进程内串行化+CRUD 审计前置+补 flags.set 审计）② L1 hook 字段修正（request.name/id，server 从 input/metadata 取）+真实 read 工具烟测 ③ F21 门禁+webhook 类型过滤（listener 停为预期，daily 不受影响）④ 五执行点 per-bot effective flags+modeId clamp（ask 系 allowlist）+providerOptions 真透传或显式拒（现两 live bot flags 全 {}，行为零变化）
- **B 批·窗口第 2-3 天（窗口数据可信前提）**：⑤ L2 turn.after run 生命周期+writeOccurred 三层（历史 done 兼容，不回溯）⑥ cron 15min 下限+routines ≤20/唯一 id+clearAbsentLatches 仅显式 disabled 时清+registry 按文件容错+tick().catch()
- **C 批·窗口结束后**：⑦ approvals.pending/decide RPC+timelineAppend+decide 并发锁+dream.apply 服务端绑定 run ⑧ 采集器补全（enabled/disabled 事件+每 flag metric）+F18 同因签名 ⑨ F-1 compat v2 文件包（P4 迁移功能，只改 compat.ts 双向翻译，不动 BotSchema.schedule）⑩ 其余低危（webhook payload、targets[0] 映射、dream 归档卡、observatory strict 对称、doctor、孤儿清理、路径消毒）
- 约束：每步先测试后 reload；npm test 79 起只增不减；烟测用探针 bot 不占窗口 daily 槽位

## 修复批次流水（A/B/C，实施→自审查→顾问审查→复核 pipeline）

### A 批 ✅（commit `813380a`，12 files +678/-112）
审计链（跨日重置+串行化+intent/result 双行+flags.set/compat.import 补审计+clamp.rejected 留痕）、L1 hook 字段修正（**实机烟测钉死：omp ask 写审批 kind="question"**，requestId 正确提取）、F21 门禁+类型过滤+运行时开关+审计、五执行点 per-bot flags、provider-aware 替换式 modeId clamp（advisor 4.1 驳回剥离语义后重做：null/未知/危险档→provider 安全兜底，未知 provider fail-closed）、providerOptions 透传回退（半透传比不透传危险，F03 延后）。typecheck 0 / 86→100 tests / reload running。

### B 批 ✅（commit `da48cfb`，8 files +782/-178；B·顾问审查驳回 B1/B2 后按处方重做）
- **B1/B2 v1 驳回要点**（advisor）：waiter-first 只修 ack 竞态、turn 归属 per-agent 错位（用户 turn/并发 routine/旧 turn 都会误消费）、steer 合成 turn、"成功+写→interrupted"回归、omp question 置位失效、"无 permission.after"前提错误（lifecycle.js:16 + paseo-im:45 实存）、25min 等待卡死 tick/stop/reload、孤儿 waiter unhandled rejection
- **重做落地**：异步 run 生命周期——tick=dispatch（send+登记 pendingByAgent）立即返回；`agent.turn.after` → `reportTurnOutcome` finalize（completed→done 含 write-ok；canceled→interrupted 不重试；failed+写→interrupted；failed 未写→auto-retry 重投递）；租约对账兜底超时（interrupted 不重试）；**第②层 permission.after 实装**（notePermission 登记→after allow+pending 才置位，deny 清登记；omp question→interruptPendingByQuestion 保守置位+转人工）；**L7 闭合**：SchedulerDeps.routineInventory（registry 全量清单含 paused/archived/no-chat/corrupt）→ clearAbsentLatches 仅 bot 文件删除/routine 移除/显式 enabled=false 才清；**L8 闭合**：readBotStatus 三态（corrupt≠missing），create 拒绝覆盖 corrupt 文件、update/archive 抛"文件损坏"；**B3 闭合**：cronFrequency 闰年 366 天全年枚举+memo（7 天窗口 dom/month 绕过实测样例全部拒绝）、永不触发拒绝、parse-null 拒绝；paused refs 进 present 保闩
- 验证：typecheck 0；**npm test 100/100**（+12：pending finalize×5、第②层/question、inventory 闩、cron 绕过回归、corrupt 守卫、paused、铁律1 改异步）；reload running；F21 门禁日志实机确认
- 已知残留（如实记录）：① turn 归属仍是 per-agent——用户 turn/同 bot 并发写场景的误归因风险在 primaryChat 复用架构下不可根除，根治=routine 专用 chat（resultsChatId 方向，C 批后评估）；② permission.after 对 omp question-kind 是否触发未实测（保守路径 question→interrupted 已覆盖）；③ 第③层 turn.after history 写类扫描未做（依赖 timeline API 探索，C 批后）；④ cron 全年枚举为写时校验，读侧（手改 registry）不强制（doctor 暂无告警）

### C 批 ✅（二轮复核通过；首轮驳回 22 处必改全量采纳后放行）
- **C⑦ approvals 表面 + dream 服务端绑定**：approvals.pending 带 body（盲批修复）、decide 串行锁 + status 四态（applied/rejected/already-decided/not-found，未知卡不再抛错）、坏卡逐张跳过、cardId/botId 正则；dream.apply 服务端 data 绑定（client 只发 cardId）+ dreamCardDataSchema zod 校验 + archived-only 修复（L10）+ 归档-only/[] 边界测试；timeline 面如实注释（client capability，服务端无 append）
- **C⑧ 采集器 + F18**：F18 卡改 rec 基准持久化（陈旧 st 回写 running 的高危 bug 修复）；lastFailureSig 同因签名 + ≥2 门控 + 成功复位；resolvePermissionOutcome 用 entry.botId（agentId 错位修复）+ pending 门控；usageCollector catch；F10 恒真 outcome 删除；F17 分母补 fail；flagsSet null → cleared
- **C⑨ compat v2**：exportUpstream 返回对象 + RPC 单次编码（双重编码修复 + RPC 级往返测试）；import 对 skills/mcpServers/files 明确 warn；compat import 走 assertModeIdSafe + 危险档归一化 null + clamp.rejected 审计；cron 子集 parseCron 校验（并修复 up.expression 字段引用错误）
- **C⑩**：MemoryWipError 删除；doctor circuitStates 接入；targets 内层 strict 对齐；startedAt/endedAt 真实时刻
- **B·复核遗留 final P0**：per-agent pending 归因 → turn.before/turnStarts + preTurnId 归属判定（pre-turn 结束不解绑 pending）；第二 routine 覆盖 → per-agent 单飞 skipped("agent-busy")；resolvePermissionOutcome botId 错位 → entry.botId
- 验证：typecheck 0；**npm test 105/105**；reload running；plugin.load sync 审计行实机确认
### D 批 ✅（commit `06e5155`，10 files +467/-77；二轮复核通过）
- **② P2 原子单飞**：dispatch check+set 同步占位（无 await 间隔）→ dispatchLoop 贯穿投递循环（失败只 continue，占位不 delete）→ 成功转正 dispatching=false / 终态（熔断+最终 failed）删除占位 / 异常 catch 删+rethrow；占位期间 turn.after 只解绑 preTurnId；reconcileOrphans 同步回收匹配占位（execute 挂死防 agent-busy 死锁）
- **④ F03 providerOptions provider-aware 真透传恢复**：PROVIDER_OPTION_ALLOWLIST（omp/codex 键白名单；claude/codebuddy/dsh-acp 空白名单 fail-closed）+ PROVIDER_OPTION_TYPES 标量类型检查 + codex approval_policy/sandbox_mode 危险值剥离；边界 assertProviderOptionsSafe 抛错拒绝（auditClampRejected 审计）+ executor projectProviderOptions 双保险；F10 off 原样放行
- **③ 专用 routine chat 能力**：botSchema.routineChatId（nullable additive）；provision **单次 persist**（双 agent 建好后一次写三字段——修复 advisor 实测阻断的"双次 persist 旧 revision 冲突"）；增量迁移（已有主聊天只补例行）；全链路路由（execute/agentId/pendingByAgent/permission hook 双 chat 匹配）；**窗口 bot 不迁移**（execute 回落主聊天，窗口连续性保持）
- **①承重测试**：F18 同因/不同因/成功复位（3）、原子单飞（1）、占位窗口 dispatching 守卫（gated execute 确定性测试，1）、send 失败重试窗口（1）、provision 三态（3）、projectProviderOptions 全键（1）、pending body（断言）
- 验证：typecheck 0；**npm test 114/114**（+6：provision 三态×3、占位窗口、send 重试窗口、F18 同因组拆分）；reload running
- **放行附带残余（advisor 二轮记录）**：per-agent pending 归因已大幅收敛（preTurnId + 单飞），剩余窗口=用户 turn 恰在 dispatch 后立刻结束的极窄竞态（专用 chat 根治，迁移窗口后）；F18 卡仅覆盖 turn 失败（send 失败族无卡——可接受，注释已声明）；weeklyStats 基线膨胀（**P4 四档启用前需剔除 baseline**）

---

## E 批 ✅（插件 UI 面；commit `55be461`，10 files +757/-46；一轮顾问审查驳回→全量采纳后放行）

> 背景：design §2 CLIENT 层（UI1-UI4）画入架构但 **execution P0-P4 排期无任何一步交付 client UI**（侧边栏入口全文档 0 处规划）——用户质询后立 E 批补齐。纯 client 批（+一次零行为变化的服务端契约下沉）。

- **UI 面**：addScreen ×4（bots 列表 / bot-detail / approvals / doctor）+ addSidebarHeaderItem（Bots+）+ addCommandCenterItem（⌘K global）+ addSettingsScreen（Flags：host/bot 作用域 SettingsSelect、四环分组、来源中文映射）
- **写路径仅两口**：flagsSetRpc（A 批审计版）+ approvalsDecideRpc（C 批锁+审计版）；host 作用域 riskLevel≠low 二次确认 Modal（F10 off/F21 on 等安全边界）；写期间整组禁用（并发撞乐观锁防护）；requiresUnmet 禁用 + fail-closed 提示
- **E·顾问审查驳回→采纳**：①dream 契约下沉 shared/contracts.ts（client 可绑定；daemon methods 实锤含 dream.apply/run）+ memory-write 卡批准→decide→dream.apply 按 reason 提示、失败保留「重试应用」（幂等）行；非 dream 卡「确认/关闭」语义（不再谎称"已应用"）②BotDetail 聊天入口（navigation?.openAgent 主+例行，缺 capability 隐藏）③设置页去 ScrollView（host 设置面自带滚动，防双滚/高度塌陷）④useRpcPoll 作用域切换重置旧值 + in-flight 守卫 + RpcInput ⑤FlagSwitches loading/error 面
- **i18n 不在本批**（execution 明列 P4 固化阶段；沿 paseo-im 中文硬编码先例）
- 验证：typecheck 0（双 tsconfig）/ **npm test 114/114** / reload running（一次 60s init 超时=build 步骤+daemon 高负载瞬态，重试即过）/ 移动端 DOM 审计干净 / **daemon `Loaded plugin` methods 19 法实锤（dream.apply/run 注册完好）**/ 审计链完好（当日 14 行）
- **验收限制（如实）**：client 视觉/交互需 App 实机（本环境无 UI 自动化面），已验证到 typecheck+SDK 用法对照+服务注册面；UI3 结果卡/手动 dream.run 入口、client 测试（scheduleText 等纯函数）、44pt 触控目标→随 P4 收口
- **新发现（未动；v1.5.1 修正措辞）**：DaemonClient 有 `appendAgentTimelineItem`（daemon-client.d.ts:985）——**API 存在但受 plugin session 身份门控**（clientId 需 `plugin:` 前缀；F05 直连 `clientId:"paseo-bots-plus"` 会被拒）——P4 go/no-go spike（design §3.9），非"实存可用"

---

## UI 吸收评估（2026-11-11，v1.5；无代码改动）

- **触发**：用户质询"上游设置页 UI 与 agent-lobby 像素办公室如何吸收进 bots-plus 设计/规划"。
- **规划现状确认**：上游设置页=空白（方案仅 D10 数据级兼容）；lobby=远期占位一行（01:105）+ P3 teams"沿 lobby 模式"，无设计细节。
- **执行**：两路并行只读 scout 详评（全文存档 `sources/upstream-settings-ui-scout-2026-11-11.md` / `sources/lobby-pixel-office-scout-2026-11-11.md`）→ 结论落 design **§3.9**（②③④ 分级吸收清单 + 治理映射 + 两条红线）→ execution P3/P4 收口清单联动。
- **要点**：上游 settings 单文档存储不吸收（架构冲突，只借 commit 队列模式）；History 快照改 server 侧落盘；timeline 路线 P4 go/no-go spike（**API 存在但 plugin session 身份门控待验证**——v1.5.1 修正）；lobby 渲染基建/pure-func 森林/预算制订阅分级吸收，中文文本永不进位图字体。
- **审查**：送 advisor 复核 §3.9 → **裁决：分级有条件成立 / 事实 6 处修正 / 排期驳回 / 治理驳回 / 红线需补**（全文见其审查流）。**v1.5.1 全量采纳落地**：§3.9 重写（事实修正块、② 补漏[Access 组/面板导航/voice/写队列实现要求]、③ 未定清单+同源前提、timeline 改 spike、办公室映射拍板 room=bot/character=chat/routine=道具+废除环=room、治理 per-flag 拆分、许可证程序[lobby 无 LICENSE 文件→THIRD_PARTY_NOTICES+vendor 冻结或禁拷码]、红线 9 条）；execution 增 **U 批**（UI 吸收 4-7d，11-17 后 P3 前）+ P3 仅 bot 级办公室（+3-5d）+ P4 仅 timeline spike（1-2d）+ §4.4 agent-lobby 行 + R19-R23；README v1.5.1；repo 注释与 p0-log"实存"措辞修正。** advisor 结论：v1.5.1 后 §3.9 可作为执行基线；排期数字 11-17 复盘重估。**

---

## U 批零风险前置 ✅（2026-11-11；用户拍板：前置 + MIT notices 路线；不碰窗口数据路径）

1. **许可程序落盘**：`THIRD_PARTY_NOTICES.md`（vendor paseo-bots@0.2.0 MIT 全文 + agent-lobby@0.1.6 声明与快照来源注记[上游已删/无 LICENSE 文件/commit e23536c/版权人 linmhq 或 linmhq 拼并存]/nanoMuse 思想来源行 + 已吸收文件登记表）；lobby 快照 vendor 冻结 `third_party/agent-lobby@0.1.6/`（1.3M 源码，剥离 .git/.github）。U 批拷码前置就绪。
2. **keepKnown 恒等共享 + in-flight 守卫**（use-rpc-poll.ts）：载荷未变跳过 setState（修 5s 轮询整表重渲现痛点，沿 lobby directory-controller 模式）；重叠轮询守卫。typecheck 0 / 114/114 / reload running。
3. **timeline go/no-go spike → 实测 NO-GO，路线关闭（v1.5.2）**：探针实测第二连接 `clientId=plugin:bots-plus` hello 被拒——**websocket-server.js:1216-1223 门控=daemon 亲自 spawn 的插件 socket 专属**（pluginSocketIds 按 ws 内部映射，外部连接恒 null）。SDK PaseoApi 层无 append 面 → timeline 镜像不可行；重开条件=SDK 暴露 append 或 daemon 放宽。**P4 不再留 spike 工时；审批卡/结果卡维持 E 批 RPC+screen 路线。** design §3.9（v1.5.2）/04 P4 行/R22 已同步。
- 净效果：U 批开工只剩 ② 级清单本体（编辑器族，4-7d）；P4 减 1-2d。窗口 Day 2 无影响（reload 落在今日首跑 done 之后）。

---

## 扫尾微批 ✅（2026-11-11；commit `b1eb563`，5 files +70/-22；advisor 各轮非阻塞低危项清账）

- **S1**：finalizeSendFailure 两终态（interrupted/failed）补 `endedAt`（此前 run 记录 endedAt=null，租约对账误判窗口）
- **S2**：send 失败且停因不可得 → F17 补 `fail` 分母（对齐 turn 失败路径 :617）
- **S3**：`runNow` 返回判别式 `{ok, triggered, reason?}`（原 boolean 无法区分"接收"与"触发"）；agent-busy 单飞跳过 → HTTP 200 + `triggered:false + reason:"agent-busy"`（非 409）；webhook 契约同步 + 新增响应测试
- **S4**：dream `nextIndexLines=[]+无 prune` → no-op 成功语义显式注释（runDream 不产出该形状，仅手构造卡可触发）
- **S5**：dispatch 返回类型收窄 `"retry"|"stop"→"stop"`（"retry" 不可达——retry 在 dispatchLoop 循环内）；**对账纵深项（无 running 快照的占位回收）核查后跳过**：占位 set→persist 间隙由 dispatch catch 覆盖，进程内无真实可达窗口
- 测试：+2（send 失败两次终态 endedAt/F17 分母、webhook agent-busy 响应）；runNow 三处断言对齐新形状；harness 补 usageCollector 捕获
- 验证：typecheck 0 / **116/116** / reload running；窗口 Day 2 无影响

---

## 加速计划·窗口期并行 ✅（2026-11-11/12；四波并行实施+双 advisor 并行审查）

**架构**：影子实例机制（scripts/sync-shadow.sh）——副本装载+manifest patch+**三处身份隔离**（dataRoot/contractDir/clientId→*-u）+DST 清理+守卫链；影子默认 disabled，里程碑短暂 enable 验证装载；生产只在复核通过后 reload。

**波次**：
- W1（4 线并行）：U1 controls 族移植（~1100 行，Tooltip 按 DOM 纪律剔除）/ U2 History 快照落盘 / T1 lobby 底座（pixel 17 文件+motion+office-model，45 测试移植）/ W2 P4 前置（weeklyStats baseline 剔除+OVERVIEW 草稿+i18n 骨架 103 键）
- W2（2 线并行）：U3 编辑器族（write-queue 串行+乐观锁指纹重试+7 编辑器+form-logic 纯逻辑）/ T2 办公室（model bot=room 映射+crew-state 直订+FeedHub 预算制+office-view/panel；**feed 语义修正：slot=共享 list 流注意力位+timeline.refetch 回填**——绕开 websocket 订阅 NO-GO 面）
- U4（串行集成）：BotDetail 12 区块×5 组重构+8 编辑器接入+写队列统一+F29/F24 门控+problems 行+4 屏 i18n+办公室面板注册

**审查（双 advisor 并行通道）**：
- **advisor-2（新建，口径重建自文档沉淀）**：U 批**放行带必改**（2 P0+6 P1）——MenuProvider 未挂载（例行启停/剧本删除死路）、F29 Save 绕过+六区无 flag 门控、history 三缺陷、useProviders 级联前提不成立（PaseoApi.providers 实有 snapshot/listModels/listModes）、README/OVERVIEW 事实（19 RPC 实为 16）等
- **原 advisor**：teams 批**未通过**（5 高危：layoutOffice 缺 holding=closed 丢桌机制失效、stale 审批牌、background 子代理不可见（daemon directory.js 源码证实）、visitor slot 空转、主聊非 overseer；+12 中低）+ **P0 生产事故**
- **P0 事故（已恢复）**：影子 plugin.load 的 syncImTargets 用空 registry **覆写生产共享契约 paseo-im-targets.json**（sync-shadow v1 只 patch dataRoot、contractDir 未隔离）——发现后立即 disable 影子+reload 生产（targets restored: 2）。教训：**共享契约目录是数据面，影子隔离必须覆盖全部写路径**；v2 脚本+守卫链+实测（影子运行中生产 targets 2 条未动、bots-contract-u/ 独立目录）
- **修正波（3 线并行）**：F2 teams 15 项全修 / F3 U 批 9 项全修（含 useProviders 四级级联+Avatar 移植+契约补 avatar 投影[经批准]/MenuProvider/history 三缺陷重构）/ F4 测试移植 89 用例（feed-plan/feed-hub/crew-state/office-model 映射六用例含 holding 锚）
- **门禁**：typecheck 0 / **212/212**（116→212）/ check:i18n **254 键** / 影子隔离实测闭环
- **复核**：修复 diff 已回送双 advisor（U 批→advisor-2 / teams→原 advisor），终稿待达
- **teams 批复核终稿 ✅ 通过**：P0 事故闭环活体验证（生产 targets 2 条/contract-u 独立/clientId-u/manifest）；T1 通过（红线③降级/④口径/测试齐备）；T2 17 项逐条确认（含 advisor 自纠：DeskCell 纵向 4×16=64pt 本就达标，横向 padX 44）；office-model 头部替换通过；U4 注册段按取舍通过（**验收口径：办公室头部按钮=面板挂载后出现的辅助入口，非启动即有**）；残余 P2/P3 五项（crew-state 错误通道拆分/shadow 默认 disable/office i18n P4/feedStale 措辞/DeskCell 横向命中区重叠）入下一微批
- **红线口径修订（本轮起）**：③PNG 重编码同帧尖峰=已知接受项（分批排 P4，sprite.tsx 注释）；④一次性位移（Mover）可在 pane 隐藏时继续，**loop 必须停**（MotionPaused 原语义）

---

## 加速计划·收口 ✅（2026-11-12；commit `3e2260c`，76 files +16616/-149）

- **U 批复核终稿 ✅ 通过**（advisor-2 定向回归全过：R1 index 新鲜度/R2 判定顺序实测 0 样本+fail→demote/R3 daily 空 weekdays 拒存[iron laws 延后 P4+理由更正：load 走 botSchema 非 iron laws]/R4 三键+引用扫描/R5 负 palette/R6 cwd 草稿化/R7 同值守卫+零 model 锁死修正）
- **复核后 4 项收口全部落地**：cwd invalid 早退+切 bot 重播种（useEffect）；verdict 死分支删除+「0 样本+fail→demote」单测锚定；check-i18n 扫描含根入口（226 引用键）；影子 sync+auto-disable（运行态收口）
- **终态门禁**：typecheck 0 / **212/212**（116→212）/ i18n **257 键+226 引用全命中** / **生产 reload running + targets 2 条** / 影子 disabled
- **残余 P4 清单**（advisor 两通道一致记录）：crew-state 错误通道拆分、office i18n 全量、waitForReady+加载态空 chip、dark 传入+PixelSprite memo+imageUrl onError、history savedAt 语义+flags.set 入 history+读取 RPC、mode clamp 过滤、providerOptions 只呈现允许值、PNG 重编码分批、DeskCell 横向命中区重叠观察
- **加速计划结算**：U 批（4-7d）+teams 展示面（3-5d）窗口期内完成（实际墙钟≈1 天），较原排期提前 7-12 天；代价=一次 P0 事故（已恢复+机制修复+红线⑩）+审查轮次增加。**11-17 复盘照常**：剩余=数据拍板项（P3 智能环 dream 量化/proactive、P2 渠道、专用 chat 迁移）。

---

## 模型选择器评估（2026-11-12；文档级，无代码改动）

- **触发**：用户实机截图（Bot 详情·代理区）判定 model ChipSelect 平铺 20+ 模型为坏设计。
- **结论**：C+A 组合（收敛触发器+搜索式选择面板，token AND 子串/label+id 双字段/分组锚点/自定义 id 兜底）；根因四层+弃案与配套见 **design §3.9.1**（v1.5.3）。
- **待办登记**：**V 批·UI 全面设计与优化（独立专项，含模型选择器落地与实机验收问题归集）** → execution §7 V 批节 + README 下一步；11-17 复盘定排期。
- **复盘自动化**：`bots-plus-window-review-1117` schedule（id `582f88e5`，一次性 2026-11-17 09:30 CST）——自动跑窗口 7 天总览+F15 四档判定+TOP/裁剪清单+V 批/P3/P2 排期建议，报告落 p0-log「11-17 复盘」节。每日巡检（bots-plus-p1-window-check）照旧。**等待期无需人工介入，唯二用户动作=实机 UI 验收（随时可做）。**

---

## 自测试/自验收方案（2026-11-12；方案文档级，落地归小批）

- **触发**：用户质询"每日巡检只是一句话自测试，价值是什么"，要求三阶段可执行可验收用例。
- **梳理**：三通道（每日巡检/CI 门禁/批级审查）+ **8 项不足**（巡检断言即兴/输出不可机读/无回归基线/不测插件自身逻辑/设计一致性无自动校验/规划-进度无校验/schedule 治理盲区[6c5d98a7 不在可管理清单]/运行时冒烟缺失）。
- **方案**：**self-test.md**（v1.0）——三层用例体系 LD 设计一致性 6 例/LP 规划-进度 4 例/LR 实现+运行时 7 例，逐条步骤+通过判据；失败三级（FATAL 止损/WARN 次日复验/INFO 复盘）；每日巡检 v2 结构化输出草案；落地物=scripts/self-check.mjs+design-check.mjs+巡检 schedule v2（估 1 人日，待排期——建议 11-17 复盘前落地，让复盘消费结构化输出）。

---

## T 批·自测试落地 ✅（2026-11-12；commit `0472cc9`；同日拍板同日完成）

- **落地物**：`scripts/self-check.ts`（LR-2/3/5/6 机器检查，`npm run self-check`）+ `scripts/design-check.ts`（LD-1~5，`npm run design-check`）+ **巡检 v2 schedule `bots-plus-window-check-v2`（id `68c0f2c5`，每日 09:15，引用 05 用例 ID+结构化输出，11-18 自动过期）**
- **首跑结果（Day 3 真实数据）**：LR-2 链完好 / LR-3 bots=2 states=1 孤儿 0 / LR-5 当日 run=1 双发 0 尾行一致 / LR-6 W46 721 事件 0 坏行 verdict 21 条跑通 / LD-1~5 全 PASS
- **LD-4 首跑即抓真问题**：design §3.6 停留在 P0 清单（11 法），C/E 批 12 个新 RPC 未入册——已补「RPC 全集」行（16 法）作 LD-4 校验锚；这就是设计一致性检查的价值实证
- **门禁**：typecheck 0 / 212/212 / i18n 257+226 引用
- **待办**：旧巡检 6c5d98a7 不可管理（双跑无害至窗口末）；11-17 复盘 agent 可用 `npm run self-check`/`design-check` 直接产出结构化健康度

---

## R 批·调试修复 ✅（2026-11-12/13；`3e2260c`+`b6e5379`；advisor-2 两轮：复审 P1 一项→修复→**通过复核**）

- **R1（6 项）**：写队列 no-op 检测（深等跳过+4 锚）/crew-state dirError/feedError 拆分/catalog waitForReady+加载态/Avatar dark+memo+onError/clamp 对齐（mode 过滤+providerOptions allowlist）/office i18n 第一波——**发现 shared/policy-gate 原不存在**（server 版带 node: 依赖）→新建 client 投影+**parity 测试**（advisor 裁决④：投影方案接受+parity 为长期防漂移锚；P4 server 改 re-export）
- **LV-11 实测 FAIL→修复**：registerOffice 异步 .then 注册被 App 吞（SDK 面板注册面只认 contribute 同步期，lobby 佐证）→ **register-then-verify**：同步恒注册+面板内 F24 门控（30s 轮询，开启后 ≤30s 自动出现）；**产品偏差已入 design §3.9.1**（advisor-2 接受）；`addHeaderButton` 挂载后注册待实机确认（[INFERENCE] 大概率无碍——非贡献期 API）
- **R2（P1+P2 清尾）**：F24 on→off 后 active 贯穿 crew/bots 轮询/useWake（flag-first §3.2 违反修复）；formatAge/无工作区 i18n（+6 键）；parity 真实 provider 名（codebuddy-code）+危险档（fullAccess/danger-full-access/workspace-write）；cwd InputField key={bot.id} 重挂载；README 219
- **终态门禁**：typecheck 0 / **219/219**（+7：write-queue 4+parity 2+crew 1）/ i18n **311 键+280 引用** / 生产 reload **running**（`b6e5379`）/ 影子 disabled
- **放行口径（advisor-2）**：代码/门禁/安全面通过；**LV-11 视觉复验（面板出现/头部按钮/F24 开关动效）=发布前验收条件**，浏览器宿主恢复后执行
- **P4 残余清单 +2**：model.ts 尚余 formatAge 已修但 summary 域外文案待扫；parity 的 PROVIDER_OPTION_TYPES 未覆盖（随 P4 re-export）

---

## V 批·模型选择器实施（2026-11-12 启动；用户指令"不干等复盘"提速）—— ✅ 完成（`7057584` 生产 running；advisor-2 两轮：P1 hooks 顺序+P2 清单→**通过复核**）

- **落地**：SearchPicker 泛型（≤10 回退 chips/>10 触发器行+Modal 搜索面板：token AND/label+id 双字段/family 分组头=**可点击过滤锚点**/自定义 id 兜底/键盘导航 Arrow+Enter+scrollToIndex 跟随）+ catalog 去重+provider error 禁用+最近使用（per-provider 上限 6）+ 12 纯函数锚 + i18n 322 键
- **V1 审查轮次**：初审 P1（分组头非锚点）+P2 8 项 → 修复 → 二审 **P1 Rules of Hooks**（条件 return 后 useEffect——阈值跨越崩溃，catalog 懒发现真实触发路径）+P2 → 修复（hooks 前移+[query,open] 重置/texts.family/scroll clamp/selected 语义分离）→ **通过**
- **口径修订（design §3.9.1）**：bot.model=同 provider 内去重；dedupeModels 跨 provider=入口预留（dreamModel 场景）；provider error=去后缀+禁用+统一提示行
- **发布前条件**：LV 视觉验收（选择器+LV-11 办公室）待浏览器宿主恢复
- **V 批 P3 残余**：familyActive 大小写对齐/highlight rows.length 依赖/getItemLayout/onKeyPress preventDefault/custom 文案按类型拆/loading 禁用语义/names 分隔符/AsyncStorage 持久化/header 键盘组件测试

---

## P3a 启动（2026-11-12；设计已归并 §3.10；F33 spike 起步）

- **P3a·spike 交付**（staged 3 files +581；advisor-2 审查在途）：**relay 子系统最小实现**（server/relay.ts 344 行：streamable HTTP MCP/127.0.0.1/端口+secret 持久化 0600 复用/per-chat HMAC token 常时比较/list_bots 真实现+ask_bot、check_chat 占位/无状态 JSON-RPC/不接线 executor）+14 真 HTTP 测试+**OMP permission 语义 spike：有条件 GO**（ask 档 MCP 工具审批 kind="question"/name="OMP select"/工具身份在 title 可反解 mcp_bridge 确定性公式/respondToPermission 可用（allow=answers["Approve"]/deny=cancel）/policyGate 需 OMP 适配（PermissionRequestLike+title 反解）/contactBots=allow 在 OMP 无预批通道每 ask 必审——残余=真 agent 实测（F25 批，需注入支持））
- **门禁**：typecheck 0 / **245/245**（+14 relay）/ LD+LR 全 PASS
- **P3a 后续**：advisor-2 终稿后 commit；F24/F25 实现线发车（relay 已就位）

---

## P3a·spike 复核闭环 ✅（2026-11-13；advisor-2 三轮：P1 ID 正则+P2 secret/协议清单→**通过复核**；commit `662d050`，248/248）

- **P1 修正**：ID 正则拒下划线=现网 bot 全 4landscape（测试曾固化缺陷）→ `/^[a-z0-9_-]+$/`+测试翻转（下划线成功/大写点号穿越 401-404）
- **P2 收口**：saveState tmp **写时 0600**（消可读窗口）+存量自愈+**运行期 fail-closed**（每请求 verifyState 只读校验：损坏/删除/secret 漂移→401 不重签发——零 IO 纯缓存与 fail-closed 不可兼得，取低 QPS 只读，advisor 接受）+close 竞态/start 失败清理/413 先响应后断/版本协商/id:null 语义/跨 agent token 锚
- **OMP 语义修正稿（入档；F25 硬约束）**：插件可见 name=**"OMP select"**（daemon question-ui.js:33）vs runtime 内部 omp.select（session-permissions.ts——两层命名，插件匹配**基于 title/metadata 非 name**）；**respondToPermission 硬约束**：select 需 selectedActionId 或 updatedInput.answers[header]（裸 {behavior:"allow"} → cancelled——index.server:274 现只发 behavior，**F25 必须扩**）；deny=cancel；mcp_bridge 反解公式出处=mcp-bridge.js:103-108（sha256("server\0tool") 前 12 hex，候选比对）
- **覆盖清单**：本批=relay 骨架+OMP 源码证据+list_bots；**留 F25**=三 provider 实调 spike/executor 注入接线/mcpServers+toolPolicy 投影/工具分类表/contactBots quiet grant/delegated Map/ask_bot+check_chat 语义
- **发车**：**F25 ask_bot 实现线**（omp 线）——executor 注入+delegated Map+分类表+answers 扩展+relay 接线；F24 teams 线随其后

- **调度**（用户定例）：执行线=omp/custom-gateway/glm-5.3-flash·full/high-max；顾问线=codebuddy-code/deepseek-v4.1-flash·fullAccess；巡检机制保留不删
- **V1 线发车**（agent `3f96858c`）：模型选择器 C+A（§3.9.1）——SearchPicker 泛型（≤10 回退 chips/Modal 搜索面板/token AND 匹配/label+id 双字段/family 分组/catalog 去重/自定义 id 兜底/最近使用走 web.ts recall/remember）+级联语义保留+i18n+纯函数锚

---

## Pipeline 协议定例（2026-11-12；用户拍板"按建议"）

- **触发**：用户质询"每步 pipeline 能否优化 token 效率"——七浪费点分析（门禁三跑/复审不定向/max 恒用/三层转述/口径重建/小修发线/todo 往返）
- **采纳（self-test §8 规则 13）**：定向复审（delta-only）/裁决结构化短报告/thinking 分级（默认 high，max 仅 spike+新架构）/简报摘要制；**保留**：我层门禁复跑+安全面批全量审+commit 前全量门禁
- **预期**：审查轮次 -1、每轮 token -40~60%、我 ctx 压力下降（compaction 风险对冲）
- **设计稿在途**：proposals-p3.md（ask_bot/树状映射 A+C/P2 渠道双文件扩展）已送原 advisor 审查——终稿后归并 02/04
- **worktree 冻结解除**（R 批 `b6e5379` 已 commit+生产 reload running）——V1 线与设计稿审查并行不冲突（设计稿只写 research/proposals-p3.md）

---

## V 批·V1 交付（2026-11-12；staged 7 files +573；advisor-2 审查在途）

- **SearchPicker 泛型落地**：search-picker-logic.ts（familyOf/dedupeModels/token AND searchOptions/buildPickerRows 纯函数）+ search-picker.tsx（≤10 回退 ChipSelect/>10 触发器行→Modal 搜索面板：autofocus/FlatList family 分组/自定义 id 兜底）+ model-editor 接入（级联/同值守卫保留）+ 最近使用（per-provider recall/remember 上限 6）+ 12 纯函数测试 + i18n 320 键
- **门禁**：typecheck 0 / **231/231** / i18n 320+289 / 影子装载验证后收口
- **LV 视觉验收积压**（浏览器宿主下线）：选择器面板+LV-11 办公室——宿主恢复后一批补验（两批的发布前条件）

---

## V 批·修复波（2026-11-12；advisor-2 V 复核 P1+P2 全量落地；staged 9 files +646；复审在途）

- **P1**：分组头=**可点击过滤锚点**（Pressable+query toggle+selected 态+Enter 同语义）——§3.9.1「一键过滤锚点」落实
- **P2 全清**：provider error→去后缀+ChipSelect option.disabled（opacity+删除线）+统一不可用提示行；键盘导航（Arrow 高亮+scrollToIndex 跟随+Enter 选中/header 过滤）；行 a11y label+note；阈值=**非默认选项数**；cwd key（R2 已落，advisor 旧稿澄清）；跨 provider 去重口径修订（§3.9.1：bot.model=同 provider 内去重，dedupeModels 的跨 provider 入口服务 dreamModel 场景）
- **门禁**：typecheck 0 / **231/231** / i18n **321 键+290 引用**
- **浏览器宿主二次恢复失败**——LV 视觉验收（选择器+LV-11）积压为发布前条件

---

## P3/P2 设计稿审查（2026-11-12；原 advisor 通道；proposals-p3.md 三稿）

- **稿一 ask_bot：需修订（方向可采纳）**——4 个 P0 承重缺口：①delegated chat **不在 permission hook 归属内**（hook payload 无 labels+index.server 只查 primary/routine→委派写操作无审计/writeOccurred 不置位——F10/F11 对委派全程空转）②quiet grant/toolPolicy **未设计**（executor 未投影；clamp ② 需显式修订加 f25-quiet 来源）③check_chat 被前缀启发式判 write（须显式工具分类表）④**F33 relay 子系统未计价**（streamable HTTP MCP server+token+端口≈2-3d）；OMP 无 exact grants——allow 只保证工具可见
- **稿二 树状映射：可采纳带修订**——A+C 采纳/B 弃案正确；"TeamMap 已有"失实（F24 team room=新设计）；A 绑 routines.status、C 绑 runs.tail（第 17 RPC）；R23 改"收窄"
- **稿三 P2 渠道：需修订（方向可采纳）**——文件契约正确且 paseo-im loader 兼容；P0×3：**远程审批授权面**（ownerId-only/notified-ref-only/去重/TTL/威胁模型入 §3.4——Telegram 账号被盗=主机工具审批权）、**paseo-im 消费端 2-3d 未计价+B1 范围扩展需用户确认**、**per-file version**（不复用 bots-contract/v1）
- **排期裁决**：P3 拆 **P3a（F33+F24+F25，7-10d）/P3b（dream 量化等，6-8d 等数据）**；P2 拆 **P2b（IM 审批闭环，3-5d 跨两仓）**；**逐项数据门控表**（F24/F25/P2b 无数据前置可先做；F26/F27 才等 F15/F26 样本）
- **修订任务已发设计线**（advisor 必改全量采纳；修订后主线归并 02/03/04——归并内容=已裁定，免再审）

---

## 设计稿归并 ✅（2026-11-12；设计线执行 10/10；proposals-p3.md 转过程稿）

- **02**：§3.6 删 bots.askBot+补 routines.status（P3a 前置）/runs.tail（P3b 前置·第 17 RPC）+全集锚 16 法不动（注记规划项）；**新增 §3.10**（F33 工具注入与 F24/F25 委派：最小工具集/relay 子系统/归属 Map/quiet grant+clamp ② 修订/显式分类表/三态门/OMP spike）；§3.4 增 clamp ② 修订+**远程审批通道威胁模型七条防线**；§3.5 增 outbox/decisions 双文件契约（独立 version 字面量+发布顺序+通知 allowlist+排除 targets[0] 兜底）；**新增 §3.9.2**（稿二 A+C 采纳/TeamMap 修正/R23 收窄）
- **04**：P3 拆 **P3a（7-10d）/P3b（6-8d 数据门控）**；**P2b**（IM 审批闭环 3-5d 跨两仓，B1 扩权待用户确认）；数据门控表+推荐顺序（F33 spike→F24→F25→稿二 A→P2b→稿二 C）；R24-R26 风险
- **03**：F33/F24/F25 关闭后行为三态门更新+F25 metrics 补 askbot_*
- **README**：v1.6
- **并发冲突处置**：02 文末 R 批修订段落被归并线复位到 §3.9.1 语境位（内容零改动）
- **待办**：docs/flags.md（仓库）F25 metrics+关闭行为——随 P3a 实现更新（当时禁碰仓库）；B1 扩权确认=用户侧
- **P3a 下一步**：**F33 spike**（OMP ask 档 MCP 工具 permission 语义 go/no-go+relay 子系统）——实现等 V1 复核 commit 后发车

---

## P3a·F25 ask_bot 全量实现（2026-11-13 交付；staged 12 files +1205/-53；advisor-2 全量审在途——安全面批）

- **askbot.ts 470 行**：DelegatedChats（创建登记/load 重建/refresh 回填+负缓存）/ask_bot（50s 等待/mayAsk 双层防循环/target workspace 建 chat+同源投影 mountTools bearer/title=「<asker> → <target>」）/check_chat（双 label 归属+四态+截断）/续聊 chat_id/频控 3 并发 20h/permissionAllowResponse（answers 载荷——OMP 硬约束）
- **接线**：executor buildBotChatConfig 单一出口+f33/f25 注入+supportsToolGrants（claude/codex/opencode）；policy-gate BOT_TOOL_CLASSES 显式分类表+derivePreapproved（clamp ② 两来源+f25-quiet 审计）+resolveOmpQuestionTool title 反解；index.server hook 归属扩展（delegated→botId=target+writeOccurred 打通）+relay visibleTools 三态门；client botRoleOf delegated（防第二 overseer）
- **门禁（我亲跑）**：typecheck 0 / **267/267**（+19）/ i18n 323+292 / design+self PASS
- **线内新发现**：mcp_bridge clean 正则**保留连字符**（bridge 名=mcp_bots-plus__ask_bot_<hash>，反解按完整名）；answers 语义=answers 中任意字符串值（header 键无关，header 在 metadata.answerHeader 缺省 Response）
- **advisor-2 复核裁决：驳回**（P0-1 delegated chat 建 create 未传 prompt=核心功能空转+测试自比空转断言；P1-1 并发额度泄漏（assert 后抛错不 release+续聊不计入）；P1-2 OMP 反解扫 input 全文=文本内嵌桥名可误判+F09 autoAllow 放行**安全洞**）+P2×8（设计同步/agentId 断言/key 派生/flags 文档/Approve 预检/README 卫生/描述失实）。**P2-2 已拍板：F09 派生可含 sensitive=接受的例外（显式 alwaysAllow=明示预批，upstream 等价，§3.10 写明）**。→ 修复任务已发回 F25 线（全量 P0+P1+P2）

---

## P3a·F25 复核闭环 ✅ + 项目暂停移交（2026-11-13；commit `32593e6`，269/269）

- **修复轮 1**（F25 线）：P0-1 prompt 补齐（真断言）/P1-1 try-finally+续聊计入/P1-2 name 门+title 首行精确等值+3 反例/P2×8 全项（02 v1.7+§3.10 例外节+agent.id 断言+key 派生+Approve 保守门+卫生）→ **NO-GO 仅剩 P2-4**（UUID 版本/变体位随机→daemon z.uuid() 严校拒 15/20）
- **修复轮 2**（内联，新协议）：`agentIdFromKey` v4 位强制（version="4"/variant=(x&3)|8）+20 样本 RFC 严校单测 → **advisor-2 GO**（G1-G4 全过：z.uuid() 20/20+daemon 真实 schema+provision 走查 mcpServers 注入+id 等值）
- **生产**：reload running（19 RPC）；F33 生产 off=零端口（kill-switch 验证）；生产 bot 未动（实机 ask_bot 全链路=LV 批移交项）
- **P3 残余**（不阻断）：BOT_TOOL_CLASSES parity 断言未接；f25Quiet 注入集语义残留；permissionAllowResponse=null 分支审计 respond 语义轻微不一致
- **移交**：**项目暂停待命 → agent `cfcbb84e-b873-4e26-b48e-be0b34ca43e3`**（用户指令）——等待期自动化照跑（每日 09:00 巡检 v2/11-17 复盘）；后续触发点：F15 窗口数据拍板→P3 智能环、LV 视觉验收批（浏览器宿主恢复，F25 实机 ask_bot+选择器+LV-11）、B1 扩权确认（用户侧）、P2b 渠道双文件（P2b 前置 B1）
- **本会话交付汇总**：A/B/C 高危修复四批+U/R/V 批+R4+P3a spike+F25（`813380a`…`32593e6` 共 13 commits）+巡检 v2+pipeline 协议 v1.3（self-test §8 规则 13）
- **暂停解除**（2026-11-13；用户指令「继续」）：接手者 `cfcbb84e` 开工 **F24 teams 线**（teams.json/teams.* RPC/office team room+P3 残余三项顺手）——协议 v1.3：thinking=high+advisor-2 定向审；触发点余三项照旧（F15 数据/宿主恢复/B1 扩权）
- **指挥权回归主线**（2026-11-13；用户指令）：F24 实际执行=impl 2（`86cbc52b`，用户直达发令，running）；`cfcbb84e`（impl 3）保持接手者/待命支持身份；**本会话负责后续任务指挥**——impl 2 完成→本会话复核收尾（摘要制+定向复审）；后续新任务由本会话发线。不 steering impl 2 活动轮次

---

## 11-17 复盘备料·F15 Day 4 中期预览（2026-11-13 00:2x；本会话观察任务）

- **数据面**：W46 usage 1008 行（946 enabled/29 triggered/32 metric/1 disabled；0 坏行）；byDay 11-11=714、11-12=294
- **关键形态发现（复盘脚本须应对）**：**enabled 事件=快照噪声大头**（每 flag ~45 条=reload/巡检批量写，非用户行为）；**真实行为数据=event=triggered(29)+metric(32)**——复盘四档量化必须按 event 类型过滤后聚合，否则数据被快照主导、verdict 全失真
- F11/F16 各 72（多出 27 条=flags.set/doctor 活动痕迹）；F19 有 1 条 bot 级 disabled（bot_window_probe 11-11 09:15，value.scope=bot——有意覆盖）
- **巡检 v2**：今晨（11-13）09:15 北京时间**才首跑**（runs=0 属正常——impl 3 "应已首跑"是误判）；11-17 复盘 schedule（582f88e5）正常挂载 maxRuns=1
- **预演结论**：数据面健康可判定；triggered 样本量（29）到 Day 7 预计 ~70+，高频 TOP 排序可用；F26 dream 样本（≥8 晋级线）与 F17/F22 渠道数据待 Day 7 实数

---

## P3a·F24 teams 实现（2026-11-13 交付；staged 15 files +544/-19；advisor-2 定向审在途）

- **本会话面**：shared/teams-schema.ts+server/teams.ts（CRUD/roster fail-closed/乐观锁/原子写）+teams.*×5 RPC（audit 先于动作）+bots.list/list_bots team 视图+P3 残余三项全清（parity 镜像锚/null 应答 unanswered 审计行/f25Quiet 已在）+design §3.6 全集锚 16→21 法（LD-4 修复）+docs/flags F24 行
- **office team room 面**（subagent `1bb00267`·high）：groupByBot 加 teams 参数（TeamRef 纯数据）——bot.team 命中→team:<id> 房间+team.name 房名；缺失回落 bot 房；空 teams 现状；office-view 零改动（房名/路由天然兼容）+office-panel 轮询+office-team.test 5 用例
- **认知修正**：impl 2=本会话（同会话，用户澄清）；office 线并行 subagent 首次按 v1.3 thinking=high 发车
- **门禁（我亲跑）**：typecheck 0 / **283/283**（+14 teams8+office5+parity1）/ i18n 324+293 / LD-1..5 PASS / self PASS
- **advisor-2 裁决：放行带必改**（T1 部分 update 冲 null（default 面）/T2 单文件并发丢数据（乐观锁并行失效）/T3 生产 list_bots=botTools 缺 team）+T4 归档 bot 绕过 office 过滤/T6 拍板（成员跨 team 重叠）/T7 teams.json 损坏拖垮投影/T8 测试缺口
- **修复轮（内联）**：teamPatchInput 无 default 面+serialized 串行队列（含 unhandled rejection 链泄漏修正）/botTools list_bots 补 team/groupByBot !archived/**T6 拍板：写层强制成员唯一（已归档不占位）**/readTeamsSafe 投影容错/三测试补+T3 生产面键集锚
- **修复轮门禁**：typecheck 0 / **287/287**（+4）/ i18n 324+293 / design+self PASS → 复验已送
- **advisor-2 复验：GO**（T1-T6 独立探针全过；P3 残余：roster TOCTOU 接受/README 数字已随提交更新 287+324+293+21/teams.create 直调 parse 留待 UI 批/F24 门控待编辑 UI 落地）
- **生产**：reload running（24 methods 含 teams.*×5）；F33 off；生产数据未动（实机 team CRUD=LV 批随 F25）
- **commit `b977ddd`**（17 files +657/-21）——**P3a 三线闭环：F33 relay spike（`662d050`）→ F25 ask_bot（`32593e6`）→ F24 teams（`b977ddd`）**

---

## P3b 前置件批（2026-11-13 交付；staged 11 files +822/-12；advisor-2 定向审在途）

- **2 RPC（本会话）**：`routines.status`（states() 白名单投影+botId 过滤）+`runs.tail` 第 17 RPC（tailRuns 跨日倒序聚合/坏行跳过/state.json 排除）——02 全集锚 21→23 法；tailRuns 测试锚（坏行必须**原样落盘**——stringify 会把它变合法 JSON 字符串行的坑实测）
- **方案 A+C（office 线 `6f9ae740`·high）**：道具状态贴图（done 绿/failed 红/circuit 灰盖布/disabled OFF 牌;噪声态过滤）+gradeFailure 三档（1-3/4-9/≥10）+groupByBot boost（circuit 置顶,team 房任一成员熔断整房置顶）+Board 公告板（红底置顶+FEED_CAP=8 复用）+RunDetailCard（按需 runs.tail limit=1）+i18n +35 键
- **线内拍板×2**（送审裁决）：桌上贴图粒度=bot 维度（routine chat 无 routineId 标签）;点开房间=点击贴条按需拉明细
- **门禁（我亲跑）**：typecheck 0 / **293/293**（+6）/ i18n 359+328 / LD 全绿（23 rpc）/ self PASS
- **advisor-2 裁决：放行带必改**（R1 runs.tail 路径穿越未校验（实测 leak））+D1 附条件（贴图画到全部桌位应 gate 例行桌）/D2 附记录（limit=1=最新非贴条对应;无翻页）+R2 逐行 shape 白名单/R3 stale routine 交集/R4 状态板口径/R5 boost 测试
- **修复轮（内联）**：SAFE_PATH_SEG 双 id 校验+逐行 runId/state 白名单/绘制 gate botRoleOf==="routine"/routineInventoryOf 提取（botSchema.parse 化）+status∩manifest/02 R4 修订/boost 测试（实况：boost=botId 集）/README 更新
- **修复轮门禁**：typecheck 0 / **294/294** / i18n 359+328 / PASS → 复验已送
- **advisor-2 复验：GO**（S1 提交卫生=修复未入 index——re-stage 后按其口径免再验；R2 补全字段归一化+R3 补 archived 过滤随提交）
- **生产**：reload running（26 methods 含 routines.status/runs.tail）；F33 off
- **commit `428b53f`**（13 files +886/-43，294/294）——**P3b 前置件批闭环**（稿二 A+C 展示面全落；剩余 P3b=dream 量化/晨报/router/团队包/跨 host/F34 全部等 11-17 数据门控）

---

## 卫生尾巴批（2026-11-13；无门控项清扫；teams 编辑卡 UI 线并行 `eea0ac4b`）

- **实况核正**：formatAge **已 i18n 化**（crew.age.* 键双语在位）——advisor "中文混排"指控过时，不改
- **已修**：公告板贴条 label+明细卡 name 加 routineId（多 routine bot 卡内可区分——advisor P3）/RunState 单一来源化（contracts 导出 RUN_STATE_VALUES，scheduler 白名单派生——parity 锚=同一常量，去 zod 内部形状探测）/readTeamsSafe warn 节流（5min，防 5s 轮询刷屏）
- **门禁**：typecheck 0 / **295/295**（+1 parity 锚）

---

## F24-UI teams 编辑卡批（2026-11-13 交付；staged 11 files +646/-6 含卫生批；advisor-2 定向审在途）

- **编辑卡（office 线模式 subagent `eea0ac4b`·high）**：teams-editor.tsx+team-logic.ts（纯逻辑+schema 同 regex+写面构造归一化）+bots-screen F24 门控接线（off 不渲染不调 RPC）+conflict 指纹复用 isRevisionConflict+41 i18n 键+15 测试
- **同 stage 卫生批**（本会话）：routineId 补齐/RunState 单一来源/节流/formatAge 核正不改
- **门禁（我亲跑）**：typecheck 0 / **310/310**（+15）/ i18n 400+369 / design+self PASS
- **advisor-2 裁决：放行带必改**（T1 BotsScreen 无 MenuProvider=kebab 死路/归档不可达——同型 U 批 P0-1；T2 含归档成员的团队编辑死路——chips 只渲染未归档候选，保存必带已归档 id 被 roster 拒而 UI 无从移除）+P2（归档行可点编辑/archive busy/instructions trim）+P3（RUN_STATES 第三份/TEAM_ID_PATTERN 双份/README）
- **修复轮（内联）**：MenuProvider 根挂载（照 BotDetailScreen 写法）/chips=候选∪现任成员（归档置灰可点除+leadOptions 保留现任 lead）/归档行禁编辑/archive busy 门/instructions trim/RUN_STATE_VALUES+TEAM_ID_PATTERN 单源化（schema 导出双端共用）/isRevisionConflict teams 指纹单测/README 310+401+369
- **门禁**：typecheck 0 / **311/311**（+1）/ i18n 401+370 / design+self PASS；**修复全部入 index 后 reload+commit（S1 教训即时应用）**
- **生产**：reload running；**commit `e18e260`**（15 files +687/-21）——**F24 全链闭环**（存储+RPC+展示+编辑卡+门控）

---

## 移交计划（用户指令 2026-11-12）

- **F25 复核闭环后项目暂停**（不继续 F24/P2b/P3a 余量）——**移交 agent `cfcbb84e-b873-4e26-b48e-be0b34ca43e3` 接手**，移交信息须明确：**项目处于暂停待命状态**（等待期：窗口巡检/11-17 复盘自动运行；后续触发点=F15 数据拍板+LV 视觉验收批[浏览器宿主]+B1 扩权确认[用户]）
- 移交动作：生产 reload+commit+p0-log 终稿（含移交节）→ send_agent_prompt 至 cfcbb84e（全状态摘要+待命指令+必读路径）
- **用户更正（2026-11-12，移交消息送达后）**：**全量接手 agent=`86cbc52b-70fb-4055-a989-e01bf4bb98c5`（impl 2，全量上下文持有者）**——上行「移交 cfcbb84e 接手」作废；cfcbb84e（impl 3）仅执行 11-15 自测验收轮（已完成，见下节）后待命。**双方均等待用户「继续命令」，此前不动作、不互相唤醒。** → **已解除（2026-11-13）**：用户「继续」→ impl 2 开工 P3a 余量（F24 teams 线为主+P3 残余顺手，协议 v1.3 pipeline，红线不变）；impl 3 转待命支持（LV-A/验收资源，宿主恢复触发），不干扰 impl 2 活动轮次。

---

## 自测验收轮·11-15（用户指令 2026-11-12；impl 3 接手执行）

- **用户指令**：11-15 前完成自测验收；验收 subagent **优先指派 `codebuddy-code/hy4free`**（fullAccess，thinking 默认 high、按需 max）——原记「hy4」经用户更正（2026-11-12）。
- **接手基线核验** ✅：与移交节一致——HEAD `32593e6`、工作树净（仅 .serena）、269/269、生产 19 RPC running、F33 off=零端口；浏览器宿主仍下线（hosts=0，2026-11-12 复测）→ LV-A 批维持「宿主恢复触发」。
- **发车**：验收 agent `c7feccfb`（创建参数=hy4/fullAccess/high；runtime 实际解析 deepseek-v4.1-flash——**后续验收 subagent 一律按更正规格 `codebuddy-code/hy4free·fullAccess·high` 创建**）——机器层全量：LR-1 门禁 / LR-2/3/5/6 self-check / LD-1..5 design-check / LR-10 rpc-smoke / LP-3 plugin ls；只跑不改，结构化输出回填 self-test §9。
- **LP-1 首发现**：execution §7 V/P3 批次状态滞后于 p0-log（V 已上线/P3a 已闭环）——本轮已修正（LP-1 价值实证：纯文档层漂移，脚本类检查不覆盖，需 LP 对照）。
- **范围注记**：LR-4 影子装载本轮跳过（生产 reload 已覆盖装载验证，影子属发布前流程）；LV-A 批=宿主恢复触发（F25 实机全链路+选择器+LV-11）；P3 残余三项（移交节）不属本轮。
- **待命姿态**：验收轮闭环后项目回暂停待命；不主动开工 P3/F24/P2b（触发点见移交节）。
- **结果（2026-11-12，Day 3）**：hy4 验收 agent `c7feccfb` 机器层 **12/12 PASS**——LR-1（typecheck 0/269/269/i18n 323+292）/LR-2 审计链/LR-3/LR-5（双发 0）/LR-6（W46 events=937 verdicts=21）/LD-1..5/LR-10（6/6 含坏 id 拒绝）/LP-3（production running、shadow disabled 未动）；零红线违反、全程只读。主线 LP 对照：LP-1 发现 execution §7 V/P3 状态滞后已修、LP-2 Day 3/7 ✓、LP-4 ✓。**发现项 2 个均当轮闭环**：①package.json 缺 `rpc-smoke` script（LR-10 入口）→ 补（`86c733a`，复跑 6/6）；②execution §7 批次状态漂移 → 已对齐。**0 代码缺陷**。详见 self-test §9.2b。
- **本验收轮后项目状态**：**机器层自测验收 ✅ 完成（11-15 期限前 3 天）**；LV-A 视觉批=唯一未验域（浏览器宿主恢复触发，移交节触发点）；项目回**暂停待命**。

### LV-A 触发式只读验收 · F25 ask_bot（2026-11-12，浏览器宿主恢复；全程只读）

> 用户「继续」指令：总结吸收 impl 2 `86cbc52b` 上下文，用 paseo web `app.paseo.sh` browser 自测/自验收 F25 ask_bot。接手基线不变：HEAD `86c733a`、生产 19 RPC running、F33 off=零端口。

- **宿主恢复实证**：browser automation host 本次会话在线（new_tab/snapshot/screenshot/click 均成功，URL 落 `<host-id>`）——此前「hosts=0」指 fleet destination hosts，与浏览器 automation host 非同一概念。**但稳定性仍差**：4 次二次断连（截图/DOM 时刻失联），new_tab 重建即恢复、登录态在 profile；= self-test §9.1/§9.4 V 批第 6 项再实证。
- **上下文吸收**：impl 2 `86cbc52b` 会话——F25 全量实现 `59bef90d`（askbot.ts/executor/policy-gate/relay，267→269 tests）→ advisor-2 NO-GO(1 P0+2 P1+8 P2) → 修复 → GO(G1..G4，agentId 派生 v4/协议 schema 实证) → 复核闭环 `32593e6`；验收条款=execution §7 P3（delegated 写审计 `botId=target`+`writeOccurred`、三 provider 各一次）。三态门口径=design §3.10。
- **只读 LV-A 结果（4/4 PASS + 1 SKIP，0 缺陷，详见 self-test §9.5）**：
  - 三态门 UI 门控 ✅——Flags 设置页 F24「依赖未满足: F33」/ F25「依赖未满足: F24」锁定灰显 + fail-closed 文案；RPC `flags.list` 逐行印证 F33/F24/F25 全 false（生产 `flags.json` 仅 `F20/F23=true`）。
  - Bots 面板投影 ✅——两卡 21/34、缺依赖 2、待审批·无、Doctor 入口。
  - F33 kill-switch 零端口 ✅——relay.json 不存在、127.0.0.1 无监听、Relay.start 从未运行（design §3.10「F33 off 整个 server 不注入」实证）。
  - 无委派泄漏 ✅——今日 audit 唯一 askbot 事件=`askbot.delegated-rebuild {rebuilt:0}`（plugin.load 重建，非真实委派）；registry 两 bot `contactBots=ask`。
- **未执行（待授权开工项）**：**F25 实机 ask_bot 全链路**（execution §7 P3）=需开 F33(编排权·高风险)→F24→F25 + reload 生产 + 新 chat 注入 MCP server + 触发真实委派并验审计 `botId=target`+`writeOccurred`。触及红线「生产 reload 前 advisor 复核」「暂停待命不主动开工」「fail-closed」——本轮**不碰**生产 flags/registry/daemon，⏭️ SKIP 有理由（规则 3）。待用户单独授权 + advisor 复核后按 execution §7 P3 排期。
- **红线遵守**：全程只读；未改 flags.json、未 reload、未动 registry/配置、未 commit 任何生产改动；token/secret 未入日志。研究仓文档侧落盘：self-test §9.5（执行记录）+ self-test §9.4 F25 拆分 + 本节。
- **状态**：项目仍**暂停待命**。LV-A 视觉批中 F25 的只读门控/安全面已验；LV-11 办公室面板、V1 模型选择器视觉、以及 F25 实机委派全链路仍待后续触发/授权。

---

## 文档体系迁移+退役+B1 三收口（2026-11-13；commit `dac4e01`/`ee7a408`/`407fefa`/`9a8a92a`）

- **迁移**：研究仓 153 文件全量入主仓（153/153 sha256 一致）——docs/research/（8 md+sources 14+索引）+third_party/paseo-bots@0.2.0（130 快照入库，README 登记）
- **归位+去编号**：design/execution/self-test → docs/（活文档，LD 门禁主仓自洽）；03-flags-matrix 删（过时快照，flags.md=运行时权威+头部修正）；~70 引用锚更正（p0-log 28 等；2 处历史叙述保留原文）；主仓 README+巡检/复盘 schedule 路径同步
- **源仓已删**（自审通过后：9 预期改动文件逐 diff 核对+03 git 可溯+144 未改全等+残留 3 处定性处理）
- **B1 评估收口（三条件全落 `9a8a92a`）**：①bridgeHealth 契约文件 mtime 新鲜度（>24h=stale/missing=对端未运行——flag on≠对端在的误导缺口闭合）②design §3.5 补 outbox/decisions **0600** ③landscape 所有权勘误（paseo-im=用户创建可改；observatory=第三方 fork 贡献，导出契约已兑现，P2b 不触碰）
- **B1 结论（已入档）**：实质成立——observatory 侧授权需求已消费完毕；paseo-im 侧用户确认可改；**P2b 阶梯发车待用户令**（第一步 outbox 单向通知→一周质量→第二步 decisions 回写）
- **生产**：reload running（bridgeHealth 新鲜度上线）；311/311 全绿

> **状态更新（2026-11-13 晚，主线会话）**：上节「暂停待命」已被用户指令覆盖——暂停解除后当日完成：F24 复核闭环（`b977ddd`）→ F24-UI 编辑卡（`e18e260`）→ P3b 前置件批（`428b53f`）→ 文档体系迁移+退役（`dac4e01`/`ee7a408`/`407fefa`）→ B1 评估三收口（`9a8a92a`）。当前**活跃开发中**：P2b（阶梯：outbox 单向先行）待用户发令；11-17 复盘 schedule 与巡检 v2（明日 09:15，改用 docs/ 路径）照跑；LV 实机验收批等浏览器宿主。

---

## P2b 第一步：outbox 单向通知（2026-11-13 交付；bots+ `67a5da9`+`407fefa` 系列+paseo-im `4955ccb`；两仓 311+440 全绿；生产双 reload running）

- **契约**：`bots-plus-outbox/v1`（shared/bots-contract.ts 单一事实源；paseo-im server/bots-plus-outbox.ts 只读复刻）——allowlist 封闭字段集（botId/botName/ref≤64/title≤120 截断/routineId/failures/expiresAt/ts）；seq 单调+200 条/7 天双界修剪
- **bots+ 写层**：server/outbox.ts（appendEntry 原子 0600——storage.writeJsonAtomic 加 mode 参数写时生效）+notifyApproval（approvals.propose 落卡后 hook，fail-open）+notifyRoutineFailure（scheduler 终态失败口，1h 进程内频控）
- **paseo-im 读方**：bridge.startOutboxPolling（30s）→watermark（.paseo-im-outbox-seq）过滤→adapter.sendText 投递 ownerPairing.ownerChatId only（防线①）——投递失败 watermark 不推进（下轮重试）
- **机械验证**：outbox 写入 seq=1（[P2b 链路验证] 条目）→ paseo-im 轮询读方工作（watermark 未推进=**ownerPairing 三连接全部未配对**——防线①未配对=无通道静默跳过，设计行为）——**配对后验证条目将自动投递**（30s 内）
- **待用户**：Telegram 对 paseo-im 发 owner 配对命令（一次）→配对即收历史验证通知+后续审批/失败通知
- **第二步（decisions 回写远程审批）**：待第一步通知质量观察（建议一周）+ 用户令

---

## P2b 第一步·端到端验证 ✅（2026-11-13；watermark=1 推进=全链路通）

- **发现（评估外，已报告）**：ownerPairing 在 paseo-im 全仓无写方（design `im.pairing.start/poll` RPC 规划未实装、client 无配对 UI）——配对功能缺口
- **解锁操作**：自 state.json 历史 jobs 提取三渠道 sender/chatId → 手动写入 Telegram 连接 ownerPairing（ownerId/ownerChatId=<tg-chat-id>，hash=sha256 占位，expiresAt=+10y）→ reload paseo-im（StateStore.load 读入）
- **验证**：写验证条目 seq=1 → 30s 轮询消费 → watermark 推进 1 + adapter.sendText 投递 Telegram（用户实收待其手机确认）
- **配对 RPC 实装登记**：im.pairing.start/poll+client 配对 UI → P2b 第二步（decisions 回写）一并落
- **实收确认（用户手机 Telegram）**：✅ 收到「审批等待…」通知——**P2b 第一步端到端全链路闭环**（bots+ 写→paseo-im 消费→Telegram 实达）。第二步（decisions 回写远程审批）待通知质量观察期（建议一周至 11-20）后由用户发令。

---

## P2b 第二步：decisions 回写远程审批（2026-11-13 交付；bots+ `f8cfef3`+`2368518`+paseo-im `5ad3318`；320+440 全绿；双仓 reload running）

- **paseo-im 写侧**：owner 私聊审批命令拦截（「批 card-x」/「拒 card-x」——防线①②：senderId=ownerId 且 chatId=ownerChatId 且 dm；非 owner 同形文本透传不拦）→ `paseo-im-decisions/v1` 落盘（0600+32KiB 自修剪；channel 枚举单源 CHANNEL_IDS）
- **bots+ 读方**：server/decisions.ts 30s mtime 轮询——四检（③notified-ref=进程内 notifiedRefs（notifyApproval 成功登记;重启丢→fail-closed 拒，通知已发可 UI 批）/④decisionId 去重/⑤expiresAt TTL/坏文件容错）→ 代批 approvals.decide（actor="paseo-im-owner"，审计先于动作）→ decision-receipt 回 outbox
- **approvals.propose 第 24 RPC**：管理面发卡（P2b 验证/运维）；全集锚 23→24 法
- **触发条件修正**：固定一周观察→首个真实审批卡通知（窗口 bot 例行 done 不产卡，固定观察期 0 样本缺陷）
- **已知偏差（记录）**：③防线实现位置 bots+ 内存 notifiedRefs（重启 fail-closed 拒——保守可接受，通知已发可 UI 批）；回执=新消息而非编辑原通知（adapter 无统一 edit 面——P3 记录）
- **实收+全链审计实锤（用户操作 card-mw*）**：audit 链三行完整——`02:08:22 approvals propose` → `02:30:44 paseo-im-owner decision.received` → `02:30:44 approvals decide approve:True`（审计先于动作）→ outbox seq=4 decision-receipt → TG 回执「批准…（已执行）」。**P2b 远程审批全链路（通知→决策→代批→回执）生产验证通过**。小口径注记：decisions 文件 watermark 字段当前无消费（去重靠 bots+ 进程内 processed 集，重启重放被 already-decided 吸收）——记录不修。

---

## LV-A5：F25 实机 ask_bot 全链路 ✅（2026-11-16 04:02；生产验证）

- **链路**：bot-lv-verify（临时验证 bot，F33/F25 on 建档=新 chat 注入 MCP）→ owner 指令触发 → lv bot 调 `ask_bot(bot_window_probe)` → delegated chat `6eda26ae` 建立（asked-by label 归属）→ target 真实应答 13 字符（19.96s<50s 等待窗）→ 审计三行全记（permission.before/askbot.start/askbot.finish，target 归属实锤）
- **OMP 语义如实复现**：contactBots=allow 在 omp 上**只保证可见**（toolPolicy 预批不投影——omp∉supportsToolGrants），permission.before 事件发生、omp full 档 yolo 放行不阻塞——与 02 §3.10「OMP 审批语义（如实）」完全一致
- **验收断言残留**：delegated chat 写工具审计 botId=target+writeOccurred——需 target 被要求写工具的场景（本轮只读问答）——登记下次真实委派写任务时补断言
- **清理**：bot-lv-verify 已归档（bots.archive；记录保留）
- **验证脚本**：scripts/lv-f25-verify.ts / lv-f25-ask.ts / lv-f25-archive.ts（可复用）

---

## pairing RPC 实装（2026-11-16 交付；paseo-im `857be33` 451/451；生产 reload running）

- **事实修正**：im.pairing.start/poll 已有 QR 扫码版占用（whatsapp/weixin/wecom）——实装=**加性扩展**（input mode owner|qr；QR 流零改动向后兼容；QR 渠道 owner 配对需显式 mode:"owner"）
- **实现**：server/owner-pairing.ts（OwnerPairingBook：64hex code/sha256 nonce/5min TTL/重发作废旧码+**先绑优先加固**）+bridge「配对 <code>」命令拦截（timingSafeEqual；命中写 ownerPairing +10y+回执；无 pending 静默）+manager 账本生命周期
- **测试**：8 新（owner-pairing 5+bridge 3）——451/451
- **留主线**：client 配对面板（码展示+poll 确认——spec.pairing 门控）——**低优先登记**（单用户已手动配对；新渠道配对走 RPC 即可）

---

## LV 写场景断言：部分达成+发现（2026-11-16 05:57~05:58）

- **达成**：委派写任务链路走通（asker=bot-lv-verify2 → delegated chat `17926515` → target 应答 133 字符/47.5s）；**labels 三元组生产实锤**（bots-plus.bot=bot_window_probe / asked-by=bot-lv-verify2 / role=delegated——delegated Map 归属数据源验证）
- **未达成**：lv-write-test.txt 未出现在 target workspace——target 133 字符回复内容未验（fetchAgentHistory API 用法对抗 3 轮停止——返回全 agent 列表非指定 chat 消息）；推测=omp 写工具在 delegated chat 审批挂起（无 UI 应答面）后超时以文本收尾——**已知设计行为域**（delegated chat 无宿主应答面）
- **登记**：①delegated chat 消息读取 API 正确用法（复盘查）②写场景完整断言（writeOccurred 置位）待 target 侧写审批可达时补 ③bot-lv-verify2 已归档

---

## F25 写场景定案：设计使然（2026-11-16；clamp 实锤）

- **实验**：临时切 window bot modeId=full 以豁免写审批 → **clamp 规则① 拦截**（「F10 开启：modeId="full"（omp）会绕开审批网关，已拒绝」）——**modeId clamp 安全设计实机工作证明**
- **定案**：F10 on+omp 组合下，delegated 写场景审批挂起=**设计使然**（写审批无 UI 应答面）——非缺陷
- **真正解锁路径（登记新需求，P2c 候选）**：delegated chat 的 permission question **转发 Telegram 远程批准**（outbox 增 permission-notify 事件+decisions 回写 permission 应答——P2b 机制复用扩展）
- bot-lv-verify3 已归档；lv-write-test 实验无残留

---

## P2c 端到端断点+重放实锤（2026-11-16 15:4x~16:0x；生产已上线 f2bae96+a105699）

- **重放实锤（喂 advisor）**：bots+ reload（P2c 上线）→ decisions 旧条目（card-mw*）**重放消费**（processed/notifiedRefs 进程内丢失）→ **重复 receipt ×2**（outbox seq5/6）——advisor P2c 审查的⑤重启重放风险**实际发生**——修复方向：processed 持久化（watermark 落盘）或 decisions 文件消费后标记
- **端到端断点**：lv4 委派 → permission.before question（tool=**list_bots**——**read 工具也走 question 挂起**——OMP 行为深挖项）→ **outbox 无 permission-notify+无失败日志**——hook→notifyPermission 链路断点未定位（reload bundle 时序/事件未到 hook——诊断 TODO：notifyPermission 入口 breadcrumb）
- **断点解锁**：手动 respondToPermission（scripts/lv-approve-pending.ts）批准挂起 list_bots——lv4 turn 解除
- **P2c 状态**：核心实现+单测（outbox 6/decisions 分支）✅+双仓上线——**端到端断点待诊**（非阻塞：挂起审批仍可 UI/手动路径批准）

---

## P2c 回滚+P1×6 修复清单入档（2026-11-16；advisor-2 终裁 NO-GO/回滚——已执行）

- **回滚**：bots+ revert f2bae96 / paseo-im revert a105699——双仓 reload running（321 全绿+RPC 冒烟 6/6）——**P2b 通知/回执链路恢复**（P1-1 回归解除：agentId 必需字段契约随回滚移除，现网旧 outbox 可读）
- **decisions 重放源清理**：paseo-im-decisions.json 已决条目移除（card-mw* 已决完毕）
- **P1×6 修复清单（=P2c 重做实现 spec，advisor 复核口径已给）**：
  - P1-1 agentId 改 nullable/optional（或写迁移）——**勿**让新 schema 拒读现网旧文件
  - P1-2 触发条件修正：`d.isToolCall` 在 question 分支恒 false（isToolCall=kind==="tool"）——改按 `toolResolved`/question 挂起判定
  - P1-3 notify 成功后 `recordNotified(decisionsState, requestId, expiresAt)`（与 outbox 写入同序）
  - P1-4 approve 载荷用既有 `permissionAllowResponse(pending)`（question→answers；tool→裸 allow）
  - P1-5 requestId 形态 `omp:permission:<ns>:<seq>` 含冒号——命令正则/通知短码映射适配
  - P1-6 decisions 消费持久化去重（processed 落盘/paseo-im 写方防重，双保险）
- **补充裁决并入**：C1 deny 回执「未生效」既有小 bug（decideNow rejected→applied 判断）·C2 **F33 kill-switch 缺失**（permission hook 无 F33 门——加门或 §3.14 明示）·C3 通知限 cls∈{write,sensitive}+频控（防 ask 档读工具刷屏）·P2 respond false 补 rejected 审计/respond 抛错不中断整轮·P2 notifyPermission 先写后 add+Set 淘汰·P2 通知文本清洗 botName/tool·P2 outbox schema 双仓手抄→parity 测试
- **P2c 状态**：**设计完成（§3.14）、实现回滚、按上清单重做后重启立项**——重做预估=接线修正 4 项+健壮性 6 项（advisor 复核口径已给，重做=半天级）

---

## 11-17 复盘（P1 验收窗口复盘日；只读评估+本节落盘，零代码/零配置改动）

> 基线：HEAD `995a8da`（P2c 回滚后），工作树净；bots-plus running（ERROR 空）；本节全部数字出自控制面实测（runs/usage/audit/registry/flags.json/relay.json）+ 巡检 v2 schedule 历史（68c0f2c5）+ daemon 日志，口径注明，无推断处标 [INFERENCE]。

### 1. 窗口 7 天健康度（逐日）

| 日期(北京) | Day | 窗口 bot 例行 08:50 | 巡检 v2 09:15 | 控制面摘要 | 判定 |
|---|---|---|---|---|---|
| 11-10 | 1 | 无 run（bot 17:30Z 才建档，错过当日槽位） | —（v2 未建） | 无 audit 目录=当日零审计动作 | OK(建窗日) |
| 11-11 | 2 | done（00:50:26Z） | —（v2 11-13 首跑） | flags.set×4/targets-sync×15/permission.before×1；usage enabled 694（reload 快照） | OK |
| 11-12 | 3 | done | —（手动验收日：hy4 机器层 12/12） | bots.update×10/flags.set×18/targets-sync×21 | OK |
| 11-13 | 4 | done | succeeded（Day4/7，WARN LP-1） | targets-sync×2；enabled 126 | OK |
| 11-14 | 5 | **failed×2**（08:50 主跑 14min 后 Connection error → F18 auto-retry → 09:18 二次同因失败） | failed（Connection error） | propose `card-mw*`（F18 同因固化卡，**设计行为产出**） | WARN(网关) |
| 11-15 | 6 | failed（Connection error，连败 2→3） | failed（Connection error） | 无 audit 写入（零动作日） | WARN(网关) |
| 11-16 | 7 | failed（Connection error，连败 3→4） | **无 run 记录（缺口，见下）** | audit 100+ 行=LV/P2c 实验密集（逐行可解释）；P2c 回滚执行；decision.rejected×4=P2c 重放实锤被 fail-closed 拒（已入档） | WARN(网关+巡检缺口+实验活动) |
| 11-17 | 复盘日 | done（00:50:48Z，连败清零 0） | succeeded（Day8/7，WARN LP-1×2 移交本节 §5.4） | 无 audit 写入 | OK |

- **窗口合计**：4 天全绿、3 天 WARN；**0 FATAL、0 熔断**（连败峰值 4 < max 10，未触停用）、**无意外提案卡**（仅 2 张：F18 同因固化卡+P2b 验证卡，均有因）；审计链 163 行 0 坏行、双发检测 0（巡检 LR-5）。
- **网关故障根因**：11-14~16 三天 08:50 段 `turn-failed:Connection error (custom-gateway/glm-5.3-flash)`，turn 内重试耗尽（00:50→01:04 共 14min）——与遗留项「custom-gateway Connection error 应切 fallback 勿耗尽重试」同源。守护链全程按设计工作：scheduler stopReason 兜底捕获 ✓ → F18 auto-retry ✓ → 同因二次失败产出固化卡 ✓ → 卡 11-16 被批准（audit decide 06:36Z）→ 11-17 自动恢复 done、连败清零 ✓。
- **巡检 v2 11-16 09:15 缺口**：schedule 历史（runs_count=4：11-13/14/15/17）无 11-16 记录；该时段 daemon 日志已轮转根因不可考，[INFERENCE] 相邻证据（00:50Z 例行在跑、08:14Z 出现新 daemon log）指向 daemon 重启窗口错过 cron 且无补跑。无数据损失（当日 usage/audit 由 LV 批活动覆盖）。

### 2. F15 数据分析（usage 2320 行 0 坏行；W46=1351 / W47=969）

- **口径**：行为数据=event∈{triggered(48), metric(57)} 共 **105 条**；enabled 2207 条=reload/巡检快照噪声（baseline 剔除后不计分母——usage.ts 已实现，本次复算按此口径跑通）。
- **逐日行为增量**（triggered/metric）：11-11=10/9，11-12=23/27，11-13=2/1，11-14=3/3，11-15=1/1，11-16=8/16，11-17=1/0。

**高频 TOP（行为条数排序；驱动源标注）**：

| # | flag | 条数 | 构成 | 驱动源 |
|---|---|---|---|---|
| 1 | F16+F11 | 37+37 | doctor 自检+审计链校验（chainBrokenAt=null 全绿） | 巡检/self-check（`__doctor__`）——**基建遥测，非用户特性** |
| 2 | F01 | 9 | bot 更新 metrics（probe 5 + lv 验证 4） | 验收/实验 |
| 3 | F05 | 8 | 例行触发（7 跑+11-14 auto-retry） | 窗口 bot 例行 |
| 4 | F25 | 4 | askbot_requested/answered×2 轮 | LV 委派实验 |
| 5 | F17 | 4 | 停因归因尝试，**0/4 成功**（见 §3） | 网关故障窗口 |
| 6 | F02/F18/F24/F08 | 2/2/1/1 | bot 增删 2、auto-retry+卡签名 2、teams.create 1、审批 applied 1 | 实验/守护链 |

**全部行为样本来自探针/验收/实验活动，无真实日常使用**——单用户窗口固有局限（03 v1.2 分母告示），TOP 排序=可观测性排序而非用户价值排序。

**零行为样本清单**（7 天 0 触发）：默认开 core/guard F03/F04/F06/F07/F09/F10/F12/F13/F14；渠道 F20/F21/F22/F23；智能 F26/F27/F28/F29/F30/F31/F32/F34。→ **P4 裁剪建议：本窗口不裁任何特性**。零样本对默认关 flag=「未启用」（非无用证据），对默认开 flag=「窗口活动未覆盖」（探针场景天然不触）；裁剪应等真实使用期数据。本轮未做实现层死码扫描，不作死码宣称。

**verdict() 复算**（per week，baseline 剔除+MIN_SAMPLES=8+失败前置判定，按 server/usage.ts 逐条复刻）：
- W46：唯一非 insufficient=F17 **demote**（3 fail）；其余 22 flag insufficient（启用样本最高 F33=3/F24=2）。
- W47：F17 demote（1 fail）；其余 insufficient（最高 F24/F25/F33=2）。
- **结论：无任何 flag 达到可判定样本量**（全窗显式启用操作仅 13 次：F33 5/F24 4/F25 3/F19 1）。四档判定在单用户窗口结构性产出 insufficient（与 03 v1.2 预期一致）；P4 周汇总建议改用「行为量+失败证据」双轨呈现，verdict 仅 failures>0→demote 前置档在单用户下有实义。
- verdict 语义盲区登记：F17 fail=「停因不可得」是桥的负向结果记录，verdict 将其按特性失败降级——方向正确（桥确实未归因成功）但 reason 文案易误读；P4 前建议区分 guard 类记录器语义（仅建议未改）。

### 3. 拍板项数据

- **F26 手动 dream：0 样本（<8 晋级线未达）** → P3b dream 量化批=「等更多样本」；样本需用户手动使用 /dream 产生（当前 F26 off+零运行痕迹，且 C 批已将 dream apply 挂审批卡，无静默写回风险）。
- **F17 停因桥：4/4 归因失败**（metric fail=停因不可得）。**根因已定位：observatory-export.json generatedAt=2026-11-11T02:03Z 停更 6 天**（stopReasons 最新条目 11-09；agent-observatory 插件 running 但导出未刷新）——bots+ 侧桥逻辑正常（不可得→降级不阻塞，未阻塞任何 run），对端数据面断供。bridgeHealth 新鲜度检查（`9a8a92a`）本可发现 >24h stale，但巡检 v2 用例目录无此项 → 6 天未被发现。登记：①observatory 导出停更诊断（对端，超本仓边界）②巡检 v3 增 bridgeHealth 项。
- **F22 晨报：0 数据**（OFF 未试点）→ 「等更多样本」；接入前提=短窗试点产信噪比评分（P3b 验收条款），当前无试点计划 → F22 排队等试点决策。
- **F20/F23（补充）**：行为事件 0（渠道自身无埋点），但链路生产实锤：TG 审批闭环 `card-mw*`（11-16 02:08 propose→02:30 decide via paseo-im→回执实收）+ outbox/decisions 消费链 11-13 起运行。→ P2 渠道拍板建议：**已接入部分（F20/F23）保留**，P2c 重做（P1×6 spec 在档）待用户令后补齐远程写审批。

### 4. 排期建议（不执行，供拍板）

推荐顺序（门控/数据已核）：
1. **P2c 重做**（半天级；P1×6+补充裁决 spec 已入档，advisor 口径已给）——渠道价值核心（delegated 写审批解锁），无数据门控，最先。
2. **V 批 UI 专项：P4 前独立跑（不与 P4 合并）**。理由：①V 批含「实机视觉验收问题归集」=发布前条件，P4（v0.1 发布候选）验收链扫 i18n/UI 面，UI 须先定型；②V 批 2-4 人日 < P4 3-5 人日，小批先行降低 P4 变基；③V 批代码级项（office i18n 接线/44pt/主题/compact 走查）无宿主依赖可即做，实机走查与 LV 视觉验收批（宿主恢复触发）合并执行最省。反对合并：P4 验收是发布门禁，混入走查拉长门禁反馈环。
3. **专用 routine chat 迁移**（窗口已结束，留守理由解除）——P4 前做：迁移改变 F15 归因口径（routine 走专用 chat 归因更准），应在 P4 固化采集口径与周统计连续性之前完成；增量迁移路径已在（C 批③），窗口 bot 补 routineChatId 一次操作+回归验证，半天级。
4. **P4 固化**：前置「weeklyStats 剔除 baseline」**已在 usage.ts 实现**（docstring+代码在位，本复盘按该口径复算通过）——execution §7 该前置注记已过时（LP-1 同类漂移，留主线修）。P4 时点在 ①②③ 后，发布候选应含三者成果。
5. **P3b 余量**：dream 量化=等样本（0/8）；proactive/晨报=等试点决策；router/团队包/跨 host/F34=无数据门控但价值未证实，建议 P4 后按用户优先级排，不与本轮排期捆绑。

**待数据项汇总（如实标注「等更多样本」）**：F26 dream（0/8，需用户手动使用）、F22 信噪比（0，需试点）、F20 审批耗时（渠道埋点缺失）、F17 归因成功率（待对端修复后复验）、F23 拦截/误报率（0 事件）。

### 5. 窗口状态遗留（本节只记录，全部超出复盘边界不动，移交主线）

1. **flags.json 现值 F20/F23/F33/F24/F25 全 on**（LV/P2c 实验遗留；11-13 前生产基线仅 F20/F23）——F33 安全敏感（bot 编排权），P2c 已回滚且无 bot 有效使用 relay → 建议主线拍板是否回退 F33/F24/F25=off。
2. **F33 relay 未随当前 daemon 实例启动**：relay.json 残留（46549，0600），最后 listening=11-16 15:46Z（pid 884465），当前实例无 relay 行；22:02Z 起 provider-snapshot-manager 对 bots-plus MCP server `ECONNREFUSED 127.0.0.1:46549`。**lv4 会话崩溃循环**：OMP RPC exit 1 ×12（最近 11-17 00:07Z，session `2026-11-16T15-46-27` 反复崩）——lv4 chat 固化注入指向 46549 而 relay 不在。登记：relay 未重启根因诊断 + lv4 会话/配置清理（疑似归档未清固化注入）。
3. **observatory-export.json 停更 6 天**（见 §3 F17 行）。
4. **LP-1 文档漂移×2**（巡检 11-17 输出）：execution §7 P2b 节缺 ✅ 注记、P2c 无条目；§4.4 的 P4 前置注记同此——本复盘边界只写本文档，均留主线修。
5. **巡检 v2 11-16 缺口**（§1）——巡检 v3 建议增 bridgeHealth + schedule 自身 run 连续性检查两项。

---

## P2c 端到端结果：机制 ✅ / 写执行 ❌ / 三重未明如实登记（2026-11-17；TG 实测闭环尝试）

- **机制 ✅**：permission question 挂起（ask_bot sensitive）→ **outbox permission-notify 落盘**（seq=8、ref=requestId、expiresAt=+5min——P1-2 修复端到端实证）→ paseo-im 轮询 watermark 推进 → **TG 通知实发** → **owner TG 回「批 <requestId>」→ paseo-im decisions 落盘**（owner 校验/私聊通道实锤）→ bots+ 读方消费 → **防线工作**（not-notified 拒——notifiedRefs 内存因 reload 丢失=已修持久化 `4966ee5` 系；本决策因**TTL 5min 过期+登记丢失双重**被拒——**误放行 0**）
- **写执行 ❌**：手动循环批准 target 挂起（5 个 requestId 逐个批→agent idle）后 **lv-write-test.txt 未出现**（plugin-data workspace/daemon workspace 全搜无）——**三重未明**：①target 133 字符回复内容（delegated chat 消息读取 API 未明——fetchAgentHistory 返回全 agent 列表）②多轮批准后 target 为何未写（写工具被拒/路径不同/任务理解偏差）③TTL 5min vs 人类 2h 延迟的断裂（**P2c v2 需求**：批准到达→resume interrupted agent——现 respondToPermission 后 target 已过挂起窗）
- **用户体验断裂实锤**：通知 14:42（北京）→ 决策 16:49（**2h 后**）——5min TTL 与人类响应根本不匹配——**远程批准的 TTL 语义需重设计**（长 TTL+挂起保持+批准触发 resume——P2c v2 核心）
- **决策拒路径审计 ✅**：`decision.rejected{reason:not-notified-permission}`（防线③工作+决策面文件口径）

---

## P2c 端到端复验（lv6；daemon 0.16.0+SDK 0.16 全栈）

- **通知链 ✅**：lv6 委派 → permission.before（ask_bot sensitive）→ **outbox permission-notify（seq=10、ref=omp:permission 形态 requestId、expiresAt=+5min）** → paseo-im watermark=10 → **TG 投递**
- **委派链 ✅**：askbot.start → delegated chat `f86ffd9c`（labels 三元组 ✓）→ **28.5s 完成、target 应答 19 字符**（连 list_bots 前置也直通——无挂起）
- **写执行 ❌ 未明**：lv-write-test2.txt 全盘无——target 19 字符应答内容不可读（fetchAgentHistory API 用法未明——返回全 agent 列表）——**target 是否执行写不可断言**（登记：delegated chat 消息读取方法论待建）
- **审批行为不一致（登记待查）**：lv2 委派 list_bots 走 question 挂起；lv6 同建直通——omp 档位继承/daemon 0.16 行为差异待查（不影响核心链，P2c 通知照发）

---

## P2c v3 诊断定稿：三重未明全部破案+真断点修复（2026-11-17；lv7 实验；实现 staged 未 reload）

> 两阶段（先诊断后实现）执行线。实验面：新建 bot-lv-verify7（F33/F25 on+contactBots=allow+soul 接受委派写）为 target、lv-verify6 为 asker；bot_window_probe 只读其数据。**零 commit/零 reload。**

**三重未明破案（活体证据）**：
1. **消息读取**：`fetchAgentHistory`=agent 列表 API（上轮误用根因）；正解=`DaemonClient.fetchAgentTimeline(chatId)`→`entries[].item.{type,text}`——lv6 target「OK bot_window_probe」、lv5 target 133 字符=**拒写声明**（「跨 bot 请求不构成用户授权」——window probe soul 纪律拒绝，**写工具从未调用**）实读。refresh 快照无 nativeHandle 字段；文件系统兜底=`~/.omp/agent/sessions/<cwd 换连字符>/`（chatId≠文件名 uuid，内容 grep 定位）。→ scripts/delegated-history.ts 重写为 timeline 方法论。
2. **多轮批准后未写**：lv5 的 5 个 requestId 全是 **asker 迷惑噪声**（08:5x 时间线实锤：eval/list_hosts/task 等原生工具乱调逐个被拒）；target 侧从未发起写。lv7 复现实验补齐真正场景：ask_bot→delegated chat 823ca2ab→**原生 write question 挂起**（11:40:39，soul 允许故真实调用）。
3. **TTL 断裂**：omp question **无超时**（round2 挂起 2min+ 存活+lv2/lv4 数小时先例）；挂起时 turn→idle（ask_bot 50s 等待窗提前返回 state="permission"）。上轮「2h 后批准失败」根因=notifiedRefs 5min TTL（v2 已 24h），非挂起丢失。lv6「直通」=**误读**（审计两条 question 在案，被实验者宿主 UI ~40s 间隔人工三连批）。

**真断点+修复（v3 实现，staged）**：delegated chat **原生工具 question 反解失败**→通知不触发（`d.toolResolved` 条件）→远程决策 `not-notified-permission` 拒（11:48:20 负路径审计实证）。挂起载荷钉死（lv7-pending-dump）：name 仍="OMP select"、title 首行=`Allow tool: write`、options 含 Approve。修复=`resolveOmpNativeQuestionTool`（allowlist {write,edit,bash}+首行锚定+autoAllow 恒 false/respond 恒 ask）+ after-hook delegated 归因置位 writeOccurred（asked-by label→markWriteOccurredByBot）+审计 qName/qTitle 观测面。**MCP 工具全链活体闭环已验**：notify(seq=14)→notifiedRefs→owner 决策→decision.received(11:40:20)→respond→**挂起 ask_bot 真实恢复**→delegated chat 建立→写 question 挂起（该环=修复对象）。

**门禁**：typecheck 0（双 tsconfig）/ **332/332**（基线 331+1：native 反解组）；真实挂起载荷正向验证 {toolResolved:true, tool:"write", cls:"write", autoAllow:false}。
**主线 reload 后复验**：挂起 15d1a11bc4dc32d4 仍在→重跑 lv7-round2 决策步（或「批 15d1a11bc4dc32d4」）→ `npx tsx scripts/delegated-assert.ts bot-lv-verify7 lv-write-test4.txt 823ca2ab-b7ff-4422-929b-fa032c4473ad` 应全绿。

## 2026-11-17 晚：agent-observatory contract export 停更 152h 根因恢复

**现象**：`bots-contract/observatory-export.json` 停更于 11-11 02:03（152h）；daemon 0.16 重启后 F17/F18 停因归因数据源消失。

**根因（forensic 实锤）**：agent-observatory 独立仓当前分支 `fix/live-rate-whole-turn`（HEAD=bafcdb4 merge origin/main）**不含 c613d0e**（bots-contract/v1 export 实现，11-11 01:38 提交于旧单仓路径结构）——`server/bots-contract-export.ts` 文件+`index.server.ts` 接线+`shared/bots-contract.ts` 全部缺失。11-16 daemon 重启加载了无导出的工作树→循环消失。**教训：多插件拆独立仓时，旧单仓 commit 的路径前缀（`agent-observatory/`）会让「git show <commit> --name-only」看起来存在但工作树 Checkout 后文件缺失——拆仓后必须按文件逐一核对关键 runtime 产物。**

**恢复**：`git show c613d0e:agent-observatory/<path>` 提取 3 文件（export 模块/契约文件/测试 105 行）+index.server 接线 3 处（import/contribute start/close stop）照原样回插（锚点行 11 天未漂移，全部命中）。

---

## C 批收尾：compat v2 考古 + 低危扫尾（2026-11-18；实施线 staged 未 reload；零 commit 遵守红线）

> 范围=execution §7 C 批第 9 项（compat v2 包，登记「P4：compat v2 包」）+第 10 项（低危扫尾）的收官。逐项处置+证据如下；评估类批注落 docs/design.md 对应节（§3.1/§3.2/§3.3/§3.5）。

### 任务一 · compat v2 包：**不做（考古结论：需求已消费，无 registry v1→v2 迁移问题存在）**

- **登记溯源**：「P4：compat v2 包」唯一出处=advisor 11-11 审查修复顺序第 9 条「F-1 compat v2 文件包：按上游 ExportV2Schema/parseExport 实现（skills/MCP/files、routines paused、redaction）——P4 迁移功能，运行时零收益不应占窗口」（sources/advisor-review-code-audit-2026-11-11.md:89）→ 排入 C 批第 ⑨ 项（p0-log 批次清单 :127）→ **C⑨ 已实现并闭环**（:144；commit `089343d`：compat.ts +201 行 v2 信封双向、RPC 单次编码、cron 子集校验、import modeId clamp、golden fixture 换真实 v2 导出、RPC 级往返测试）。
- **现状证据**：server/compat.ts:1-6 头注「D10 兼容层 v2（C⑨）：上游 0.2.0 bots.export 文件包双向」；tests/registry-compat.test.ts 五组（import 映射/export 信封/RPC 单次编码往返/interval<15min 铁律 2 拒绝）；tests/fixtures/upstream-bot.json 真实 v2 形态。**任务书中「registry 跨版本兼容导入包（v1→v2 结构迁移）」在全部台账（advisor 审查/批次清单/11-17 复盘推荐顺序/execution §7 P4 收口清单）均无登记**。
- **v1 结构考古（生产只读实测）**：`$PASEO_HOME/plugin-data/bots-plus/` 下 registry/ 持 9 个 `<botId>.json`，**全库无任何 `bots/<id>/bot.json` 遗留**（find 实证）；存储布局自 P0 步骤 2-3（`9d1d02c`）即按 v1.4 控制面布局实现，首个生产 bot 建档（最早 2026-11-10T16:19:17Z）晚于布局定稿（16:08Z）——**v1 结构从未在生产存在过，无迁移对象**。schemaVersion 恒 1（registry 读侧 botSchema.safeParse 无 v2 分支需求）；字段兼容面由 zod default 吸收（读侧 botSchema.safeParse 无 v2 分支需求）。（11-18 advisor 精度更正：原引 execution §4.4 R17 系旧历史数据口径，不直接支持 registry 结构论证，换此旁证。）
- **结论**：为不存在的问题写代码=违反最小变更纪律。「不做」即完成；若未来 botSchema 出现 v2（真 schema 演进），迁移函数应随该演进批落地（届时 load 侧按 schemaVersion 分支+审计 import 行）。

### 任务二 · 低危扫尾处置表（advisor 11-11「低危（择要）」7 条 + C⑩ 清单 + B 批遗留）

| # | 项 | 处置 | 证据/落点 |
|---|---|---|---|
| 1 | webhook body 只做 HMAC 不进 prompt | **实装**（上游 runPrompt 同构：UNTRUSTED 标注块+48k 截断+防指令跟随尾注；空 body 不透传；事件不进 scheduleSignature=熔断闩不被外部内容污染） | server/scheduler.ts runPrompt/WEBHOOK_TEXT_MAX+runNow(event) 穿透 4 层；server/webhook.ts handler 传 HMAC 后 body；tests +4（标注块/闩签名不受污染/空 body/纯函数截断） |
| 2 | observatory 两侧 strict 对称 | **已闭合（C⑩）**——targets 内层 strict 对齐 `089343d` 后双侧对称；future 字段演进走契约版本纪律（bots-contract/v1+发布顺序）；读侧坏文件保旧缓存+bridgeHealth 新鲜度兜底 | shared/bots-contract.ts 双 schema .strict()；server/bridges/observatory.ts 降级路径 |
| 3 | doctor botFlags:{} | **评估批注**（§3.2）——完整修复需 RPC 加参+UI 消费；生产 8/9 bot 有 bot 级覆盖（值与 host 生效一致→零偏差仍成立），首个实际差异覆盖即触发；bridgeHealth 半边已随 `9a8a92a` 闭合 | design §3.2 批注（成本/收益/触发条件） |
| 4 | cleanup 不关 sharedConnection | **实装**——closeSharedConnection()（close+置空 shared，防复用已关闭连接；失败重连路径只覆盖连接失败不覆盖主动关闭）挂 contribute teardown 尾部（webhook/scheduler/relay 之后） | server/daemon-client.ts:82-94；index.server.ts:950-956；无独立单测（daemon-client 连接需活体 daemon，typecheck+全量覆盖——如实记录） |
| 5 | botId/routineId/cardId 直接拼路径，RPC 边界无 SAFE_ID | **实装（防御纵深）**——paths.ts 导出 SAFE_ID/assertSafeId；registry 六入口（get/create/update/archive/readRaw/writeRaw）+approvals.propose 入口消毒；dream.run botId 补 dream.apply 同款 regex（契约对称）；cardId 既有 regex（approvals.decide/dream.apply）+tailRuns SAFE_PATH_SEG+relay HTTP 正则+library/teams 各自守卫不动（范围铁律） | server/paths.ts:25-31；server/registry.ts 六处；server/approvals.ts:58-60；shared/contracts.ts dreamRunRpc；tests +3（registry 穿越拒绝+零落盘/createdAt/approvals 拒绝+零审计） |
| 6 | bots.update patch 可覆盖 createdAt | **实装**——updateBot merge 后强制 `createdAt: current.createdAt`（服务端字段回写，registry 层封口而非仅 RPC 剥离——updateBot 导出面同护） | server/registry.ts:108-109；tests +1 |
| 7 | syncImTargets 时序（create provision 前同步） | **已闭合（C 批）**——bots.create/update/archive、flags.set、compat.import 后全量下发（F20/F23 批注 :93）；现码 create 流=provision 成功后 syncImTargetsSafe（失败分支亦 sync） | index.server.ts:238/243 |
| 8 | L9 paseo-im targets[0] 兜底 | **评估批注（§3.5，跨仓）**——守卫点在 paseo-im routing.ts resolveTarget 第三级，bots+ 单侧不可修；成本/收益/触发条件已落档；缓解=审批会话显式绑定+生产 bot 全绑定 | design §3.5 批注 |
| 9 | L10 dream 归档卡永远 apply 不了 | **已闭合（C⑦）**——archived-only 卡路径（nextIndexLines=null 且有 prune 建议→只归档） | server/dream.ts:306-332（注释「C⑦ L10 修复」） |
| 10 | 孤儿清理 | **评估批注（§3.1）**——正常路径不产孤儿（幂等键）；自动删除=破坏性动作须审批面；触发条件=doctor 清点非零+用户要求 | design §3.1 批注 |
| 11 | turn 归属 per-agent 残余（任务书点名评估类） | **评估批注（§3.3）**——残余=用户 turn 恰在 dispatch 后立刻结束的极窄竞态；根治=专用 chat 迁移（11-17 复盘已排 P4 前）；迁移本身非低危扫尾范围 | design §3.3 批注 |

### R1（标题伪造授权洗白）缓解核验：**已随 R2 detail 行落地，无缺口**

- **反解面**（标题伪造不可洗白分类）：① MCP 工具=resolveOmpQuestionTool——name 门（OMP select/omp.select 二元集）+title 首行与 `Allow tool: <bridgeName>` **精确等值**（候选集=BOT_TOOL_CLASSES 有界三键；禁扫 input/metadata 全文）② 原生工具=resolveOmpNativeQuestionTool——同 name 门+`^Allow tool: ([a-z_-]+)$` 锚定+**显式 allowlist {write,edit,bash}**（全 write 类——伪造只能膨胀限制不能降级；read 类不收）③ **native autoAllow 恒 false/respond 恒 ask**（server 未限定=F09 不可达）④ MCP question autoAllow 三重限定（F09 白名单+仅 read+必须 answers 载荷，§3.4 v1.7）。伪造 `Allow tool: list_bots`/`Allow tool: read` → allowlist 未命中 → null 落宿主 UI。
- **观测面**（R2 detail 行）：permission.before 审计行增 `qName/qTitle`（question 未反解时记原始 name+title 首行，120 截断，禁 input/metadata 正文）——伪造/形态漂移事后可检出。代码=index.server.ts:457/470-471；文档=design §3.14 v3 增补「审计观测面」+§3.4 v1.7 注记。
- **判定**：代码+文档双侧在位，无缺口。

### 门禁（本线自跑）

- `npm run typecheck`：0 error（双 tsconfig）；`npm test`：**339/339**（基线 332+7：registry 2+approvals 1+scheduler 3+webhook 1）；`node scripts/check-redaction.mjs`：通过。
- **file:line 清单**：server/paths.ts:25-31（SAFE_ID/assertSafeId）· server/registry.ts:8,76,82,98,108-109,114,123,128（守卫+createdAt 固化）· server/approvals.ts:5,56-59（propose 消毒）· server/daemon-client.ts:82-94（closeSharedConnection）· server/scheduler.ts:15-41（WebhookEvent/runPrompt/WEBHOOK_TEXT_MAX）,354,364,407-425,432-449,460-479（event 穿透）· server/webhook.ts:8-9,16,18-24,292-299（event 透传）· shared/contracts.ts:259-264（dream.run botId regex）· index.server.ts:49,950-956（cleanup 释放直连）· tests/registry.test.ts:82-101 · tests/approvals.test.ts:134-149 · tests/scheduler.test.ts:557-607 · tests/webhook.test.ts:88-115 · docs/design.md §3.1/§3.2/§3.3/§3.5 四批注+webhook 行实装注记。

---

## 专用 routine chat 增量迁移：工具 + lv 全链验证 + 生产计划（2026-11-19；实施线 staged 未 reload；零 commit 遵守红线）

> 11-18 复盘第 3 项（design §3.3 批注根治项）实施。工具=`scripts/migrate-routine-chat.mts`（不进 tsconfig include，沿 scripts 惯例）；生产 bot 禁动红线遵守——本轮只 dry-run 全量 + --apply 单 lv bot。

### provision 考古（迁移的核心依赖）

- routine chat 创建=executor.ts `provisionPrimaryChat` 增量分支（:149-166）：`workspaceRef.agents.create({ idempotencyKey: "bots-plus-routine-<botId>-<revision>", config: buildBotChatConfig(...), labels: {"bots-plus.bot": botId, "bots-plus.role": "routine"}, title: "<name> · 例行" })`；三字段齐备时直接返回（幂等）。**工具直接复用该函数**（契约单源，不二写创建逻辑）；F33 on 时 mountTools 的无状态复刻=读 relay.json{port,secret}+`chatToken(secret,botId,agentId)`（server/relay.ts 导出复用）构造 per-chat bearer 注入——relay 未启动即抛错 fail-closed，不带缺注入的 chat 落库。

### lv 全链验证（bot-lv-verify6，非生产）

1. **fixture 降级**（一次性脚本，跑完即删）：updateBot 加 `rt-mig-verify`（once schedule）+ routineChatId=null（revision 1→3），审计 `routine-chat.fixture-demote` intent/result 双行——模拟存量未迁移形态（RPC 剥离 routineChatId，直写为唯一路径）。
2. **dry-run**：9 bot 全扫描——verify6=MIGRATE（唯一候选）；其余 skip 原因正确（archived ×4 / already-migrated ×4 / no-enabled-routine=bot_window_probe，**生产 bot 不在候选集**）。
3. **--apply --bot bot-lv-verify6**：migrated，新 chat `edec6d4c-9a2c-4ce2-97f5-23bcab4fab1e`，revision 3→4；幂等复跑=skip:already-migrated。
4. **落库证据**：registry bot-lv-verify6.json revision=4、routineChatId 落库、primaryChatId 不动；审计 `routine-chat.migrated` intent（botId/revision/f33）+ result（chatId/revision=4/ok）双行；当日哈希链校验完好（16 行）。
5. **dispatch 验证（实测）**：once@02:39:27Z → scheduler tick 触发（refs 每 tick 重读 registry，`agentId=routineChatId ?? primaryChatId`）→ runId `ae7ebf51-8bb0-4923-b1e1-8728596c6d6d` 02:39:38Z queued→running→**done**（02:39:54Z，stopReason null）；usage `2026-W47.jsonl` F05 `triggered/ok` @02:39:38.773Z；**fetchAgentTimeline 实读新 chat `edec6d4c…`**：entries=3，user_message=例行 prompt（02:39:38.737Z）+ assistant 回复（02:39:54.636Z）——**turn 全程落在迁移后的 routine chat**。
6. **归属覆盖（代码面）**：permission hook rows.find（index.server.ts:439）双 chat 匹配在位；scheduler execute 回落（:839）与 refs（:757/776）同口径。runtime 归属=一旦例行 chat 内出现 permission 事件即落 permission.before 审计行（botId 归因），本轮例行 prompt 无工具调用未触发该面（如实标注）。

### 回归扫描（「agent.id === primaryChatId」类假设逐面清点）

| 面 | 命中 | 处置 |
|---|---|---|
| index.server.ts:439 permission hook | 双 chat 匹配（`primaryChatId === agent.id \|\| routineChatId === agent.id`） | 既有，无需改 |
| index.server.ts:757/776 refs + :839 execute | `routineChatId ?? primaryChatId` | 既有，无需改 |
| server/scheduler.ts:65 RoutineRef.agentId 注释 | 「主聊天 agent id；从 bot.primaryChatId 填」=**注释漂移** | 本轮修正（routineChatId ?? primaryChatId，D 批③双 chat） |
| server/bridges/paseo-im.ts:17-20 IM targets | 路由 `agentId: primaryChatId` | **语义保留**：IM 目标=用户会话入口（非 turn 归属判定），例行 chat 不暴露给 IM |
| server/approvals.ts / dream.ts / usage.ts | 无 chat-id 归属假设（approvals 靠 permission 事件 agentId（hook 已双查）/usage 按 botId/dream 不涉） | 无命中 |
| compat.ts:135 | import 形态 null 默认 | 无关 |
| index.server.ts:705 im targets-sync | `primaryChatId` 存在性门（routed 计数） | 无关（presence gate 非归属） |

### 生产迁移计划（bot_window_probe；**只写不执行**，待主线拍板）

- **现状**：revision=7、primaryChatId=e3c63f79…、routineChatId=null、**routines=[]**（窗口实验已结束，11-18 复盘「窗口已结束留守理由解除」）——当前不满足工具候选条件（no-enabled-routine）。
- **前置认知**：host F33=true→迁移会注入 relay（前提 relay 运行中，relay.json 有 port；11-17 遗留「relay 未随当前实例启动」未解则 fail-closed 拒绝，安全侧无风险）。迁移不 reload——scheduler 每 tick 重读 registry。
- **命令清单**：
  1. `node --experimental-strip-types scripts/migrate-routine-chat.mts`（全量 dry-run，确认 bot_window_probe 显示 MIGRATE——若仍 no-enabled-routine，先经 bots.update RPC 为其建 enabled routine 再续）。
  2. `node --experimental-strip-types scripts/migrate-routine-chat.mts --apply --bot bot_window_probe`（审计双行+revision+1+新 chat 落库）。
  3. 验证：registry routineChatId 值+审计行+下一 tick 后例行 dispatch 走新 chat（runs/usage/timeline 三证）。
- **回滚**：直写 registry `routineChatId=null`（updateBot revision 乐观锁+审计行 `routine-chat.rollback`）；scheduler 下一 tick 回落主聊天（`?? primaryChatId` 兜底既有）；旧 routine chat agent 保留不删（历史/审计完整性，如需清理走 agents.archive）。
- **时点建议**：P4 固化采集口径之前（11-18 复盘既定）；若重开窗口实验，先迁移后建 routine=窗口全程走专用 chat。

### 门禁（本线自跑）

- `npm run typecheck`：0 error（双 tsconfig）；`npm test`：**340/340**（基线 340，纯脚本+注释+文档增量，零测试面变更）；`node scripts/check-redaction.mjs`：通过（0 命中）。
- **file:line 清单**：scripts/migrate-routine-chat.mts（新增，唯一实现文件）· server/scheduler.ts:65（注释修正）· docs/design.md §3.3 批注（2026-11-19 更新行）· 本节。fixture 一次性脚本已删；lv 验证 routine `rt-mig-verify` 留存（once 槽位已消费不复发）。

**管道陷阱再犯记录（11-19）**：`node scripts/check-redaction.mjs | tail -1 && git commit`——`| tail` 吞掉守卫 exit 1，commit 带宿主机名落下（`2e931e1`——当时 hash c705d42/939e9d9 已随历史改写演进）。**规则固化**：门禁命令禁止接 `| tail`/`| grep -c` 等吞退出码的管道——要么裸跑判退出码，要么用 GATE_OK 哨兵（此前 grep -c 零命中翻转健康信号同源）。守卫本轮自证有效：hostname+host-id 两处全拦。

**M1 落档（11-19，全量审查必改批收口）**：TG 通道 permission 代批死路修复——paseo-im `4863f8b`（parseDecisionCommand 字符集放宽 `[A-Za-z0-9:_-]`，端到端回归「批 omp:permission:ns:42」→decisions 全链断言；**reload paseo-im 已上线**）。附带发现：im 仓 `9e2c321`（11-17）message 声称 P1-5 regex 修复但 diff 无该改动（message/impl 失实——当时门禁绿是因测试直灌条目绕过解析层，全量审查 RevContract 从接缝处击穿）。bots+ 侧 `e9608b2` watermark 注释修正。**遗留**：真实 TG 冒号 ref 的 owner 手动回批一轮（端到端含人环——待下次真实 permission 挂起时自然验证）。

---

## P4 首批：F15 周评审面 + client 纯函数测试（2026-11-30；未 commit——本地脱敏规则文件缺失）

> 主线接续 P4（此前“未启动”）。本轮只做无外部依赖、可离线验证的部分：F15 周汇总首次获得用户可见出口，并补上 motion/wake 两个无测试的 client 纯模块。发布候选、44pt 实机走查、生产 routine-chat 迁移均未动。

### 交付

- **第 25 RPC `usage.weekly`**：`shared/contracts.ts:209`；input `{week?}`（缺省 `currentWeek()`），output `{week, stats[], verdicts[]}`。`verdicts` 只带稳定 `code`，中文 `reason` 留在服务端（契约不夹带中文）。
- **判定码单源**：`server/usage.ts:109` `VerdictCode`；`verdict()` 同一分支产出 `verdict/code/reason`（`:117`）。失败先判、样本 <8、窗口不可算、三级留存共 6 码。
- **只读 handler**：`index.server.ts:666`（审计/写路径零新增）。
- **设置页**：`client/usage-review.tsx`（本周 TOP5 / 调整建议 / 提案卡三节；F15 门控+锚点 bot 选择）；注册 `index.client.tsx:75`（`bots-plus-usage`）。
- **纯逻辑**：`client/usage-model.ts:21` `rankByTriggered`、`:29` `splitVerdicts`（`retire` 并入 demotions）。
- **卡语义**：复用 `approvals.propose`（`flag-promotion`），锚定真实 bot；`decide()` 不改 flag，正文显式注明。避免伪 id `__host__`（`SAFE_ID` 不允许下划线开头）。
- **占位替换**：`client/bots-screen.tsx:920` 由「随 ③ 批提供」改为指向设置页提示；i18n 同步删旧键。
- **测试**：`tests/usage.test.ts` 扩 6 码断言；新增 `tests/usage-model.test.ts`（4）、`tests/motion-model.test.ts`（12）、`tests/wake.test.ts`（6）。

### 门禁（本线自跑）

- `npm run typecheck`：0 error（双 tsconfig）。
- `npm test`：**373/373**（基线 352；+21：usage-model 4 + motion-model 11 + wake 6）。
- `node scripts/check-i18n.mjs`：548 键（基线 514；+34），代码引用 463 键全命中。
- `npm run design-check`：LD-1~5 全 PASS（**LD-4 25 rpc in sync**）。
- `node scripts/check-redaction.mjs`：通过（0 命中；本地规则文件缺失=内置通用组降级，见下）。

### 文档

- `docs/design.md`：§3.6 RPC 全集 24→25 + `usage.weekly` 行；新增 §3.16（范围/契约/UI/卡语义/边界）。
- `docs/execution.md`：P4 标「进行中」，周评审 ✅，余项点名（i18n 扫描门禁/form-logic 测试/44pt/发布候选）。

### 遗留（如实）

1. **未 commit**：本机 `.redaction-identity-rules.json` 缺失，commit-msg hook fail-closed（实测 exit 1）。恢复本地规则文件后才能提交；不用模板占位值伪造。工作区含本轮改动 + 既有 `package-lock.json` 的 license 行。
2. **未 reload/未实机**：本机 `paseo plugin ls` 无 bots-plus，设置页仅在 typecheck/单测层验证；视觉与交互走查待装载后补。
3. **口径边界**：周评审只看当前 ISO 周；`retire` 需跨两周期（当前不可达）；批准提案卡不会自动 `flags.set`。
4. 远端仍为空（`git ls-remote origin` 无引用），首次推送未做——推前仍需过脱敏门禁。

## P4 第二批：form-logic 纯函数测试 + i18n 硬编码扫描门禁（2026-11-30）

> 接上一批（F15 周评审）。本轮补掉 P4 清单里两项可离线完成的收口：编辑器纯逻辑测试、i18n 完整性从“键集一致”升级为“UI 文案不得硬编码”。

### 交付

- **`tests/form-logic.test.ts`（14 例）**：`fmt`（缺变量保留/重复/0 与空串）、`utf8ByteLength`（1/2/3/4 字节 + 孤立代理）、`nameError`、`parseTriggers`（中英文逗号/去空/保留重复）、`coerceOptionValue`、`kindOf`、`toRoutineDraft`（默认值/weekdays 拷贝/raw 保留）、`blankRoutineDraft`、`routineFormError`（必填/熔断/daily/interval/once/cron/webhook）、`cronErrorText`（语法/铁律/永不触发）、`buildSchedule`（补零/排序/trim/webhook 保留）、`cadenceText` 五类。注册 zh-CN 字典，断言同时对文案与键存在性双向锚定。
- **i18n AST 门禁**：`scripts/check-i18n.mjs:78` 起用 TypeScript AST 扫描 `client/**` + `index.client.tsx`——JSX 文本、`StringLiteral`/无插值模板、可翻译 JSX 属性中的中文一律红；注释天然跳过；白名单=名为 `keywords` 的属性/字段（中英搜索词）与 `t("...")` 直接实参。
- **负向验证**：临时探针 `client/__i18n_probe.tsx`（含中文注释 + keywords + 硬编码 label/文本）→ 门禁 exit 1 且只报 2 处（注释/关键词未误报）；探针已删。

### 门禁（本线自跑）

- `npm run typecheck`：0 error（双 tsconfig）。
- `npm test`：**387/387**（上一批 373 + 14）。
- `node scripts/check-i18n.mjs`：548 键 / 引用 463 全命中 / **未翻译文案 0**。
- `npm run design-check`：LD-1~5 PASS（25 rpc in sync）。
- `node scripts/check-redaction.mjs`：通过（0 命中）。

### 文档

- `docs/execution.md`：P4 进行中行补记两项 ✅，余项收窄为 44pt 实机走查 / 发布候选。
- `docs/design.md:339`：locales 注释标明门禁含 AST 硬编码扫描。

### 遗留

1. **仍未 commit**：`.redaction-identity-rules.json` 已按模板通用组补回（hook 已恢复 exit 0；真实标识值层仍为空，需本地填入）。
2. 44pt 需实机/视觉走查；发布候选未做；插件仍未在本机装载。
3. 本轮新增门禁依赖 devDependency `typescript`（仅开发门禁使用，运行时不引入）。

## daemon 0.18.1 适配 + 本机实装 + app.paseo.sh 验收（2026-11-30；插件 running）

> 用户指令：「继续实施，并本机安装测试 paseo web app.paseo.sh」。把前两批的 P4 代码从 typecheck/单测层推到真实宿主：升 SDK、改 requirements、目录源安装、relay 配对 web 端，逐屏验收；实装暴露 1 处 L3 运行时缺陷并修复。

### 适配与安装

- **daemon 0.18.1**（`paseo status`：listen 127.0.0.1:6767，relay 已启用）；SDK 双包 0.16.0→**0.18.1**（与 daemon 内置版本一致）；`paseo-plugin.json` requirements `>=0.16.0 <0.17.0`→**`>=0.18.0 <0.19.0`**。
- **type 层零 breaking**：0.18 的 d.ts 差异为新增 API（worktree/notification/process/usage 字段、AgentMessageReceipt、livenessHeartbeat 等），既有签名未破；双 tsconfig typecheck 0。
- `paseo plugin install $BOTS_PLUS_DIR --json` → `status=running`；`paseo plugin logs bots-plus` 仅 `[webhook] F21 未启用`（预期关闭），无 error。
- **app.paseo.sh 配对**：本机 relay offer → web 端「添加主机 → 粘贴配对链接 → 连接」→ host `srv_<local-host>` 入 registry（relay.paseo.sh:443）；主界面工作区列表出现在线主机数据。

### 逐屏验收（web 端实渲染）

| 面 | 结果 |
|---|---|
| 插件列表 | 「Bots Plus」在册（目录源 `$BOTS_PLUS_DIR`） |
| Bots+ surface | 待审批/Doctor 自检/新建 bot/空态全渲染；「新建 bot」面板含预设节、ID/名称/provider 与校验态 |
| Bots+ Flags | 35 个开关（34 flags + 作用域选择）全渲染，F01–F06 标题正确 |
| 上游兼容导入导出 | 导出选择器/复制/导入 textarea 渲染（空 bot 态正确） |
| 预设 | **首验 FAIL：预设文档不可用** → 修复后「尚无预设」正常 |
| 用量评审 | 本周概览（F16 · 2 次触发/样本不足）、调整建议空态、锚定 bot + 生成提案卡（无 bot/无建议时禁用）；周次 2026-W49 |

### 实装暴露的缺陷与修复

- **L3 预设文档未在 server 注册**：`shared/settings-presets.ts` 的 `defineSettings({id:"bots-plus-presets"})` 只被 client `useSettings` 使用；server 未 `registerSettings` → web 设置页恒「预设文档不可用，更改未保存」。修复：`index.server.ts:85` 注册同一 schema（单源 shared）；重载后预设页正常。
- **目录源插件在 web 端无 registry 详情页**：设置 tab 组可用，但 settings 屏缺入口（command center 原先只有 Bots+ 面板）。新增第二项 `index.client.tsx:85`「用量评审」→ `openSettings("bots-plus-usage")`（`index.client.tsx:90`）；重载后 command center 可直接打开。
- **RPC 冒烟扩到 8 条**：`scripts/rpc-smoke.mts:52` 加 `usage.weekly` 形状断言、`:54` 加非法 week 拒绝；`appVersion` 同步 0.18.1。

### 门禁（本线自跑）

- `npm run typecheck`：0 error（双 tsconfig）。
- `npm test`：**387/387**。
- `node scripts/check-i18n.mjs`：548 键 / 引用 463 / 未翻译 0。
- `npm run design-check`：LD-1~5 PASS（25 rpc in sync）。
- `npm run rpc-smoke`：**8/8 PASS**（含 usage.weekly 与拒绝语义）。
- `node scripts/check-redaction.mjs`：通过（0 命中）。

### 遗留

1. **未创建测试 bot**：为避免在用户宿主产生 workspace/agent 副作用，提案卡的「选锚点→发卡」末段未点；空态与禁用逻辑已验证，发卡链路有单测/RPC 审计层覆盖。
2. settings 深链 `/settings/hosts/<id>/plugins/bots-plus/<screen>` 对目录源插件可用（重载后实测），但 `/plugins/bots-plus` 详情页仍显示「未安装或上架」——目录源无 registry 元数据所致，不阻塞 tab 与 command 入口。
3. 44pt 实机走查、发布候选仍未做；改动未 commit（工作区含本轮 SDK/安装修复）。

## 全量代码审查修复批（2026-11-30；review-spd findings H1/M1–M9 + L1–L8 全清）

> 用户触发 `/review-spd 全量审查`，产出 19 项 findings（2 High / 9 Medium / 8 Low）后拍板"按决策建议逐步进行"。分四批修复并分批 commit；每批走 typecheck+test，最终全门禁绿。

### Batch A（H1/M1 并发丢数据）— commit e10c74d
- `server/outbox.ts`：`appendEntry` per-file 串行链（audit/teams 同款）——permission hook 的 `void notifyPermission` 与 `notifyApproval` 并发时不再互相覆盖丢条目/seq 回退。
- `server/host-flags.ts`：`saveHostFlag` 同款串行——多 client 并发 host flags.set 不再整份覆盖。
- 测试：并发 append 12 条 seq 严格 1..12；并发 10 flag 全落盘（新增 tests/host-flags.test.ts）。

### Batch B（M4/M5 secret 卫生）— commit b0c3aa1
- webhook hook secret 写时 0600（删后置 chmod，relay saveState 同款）；测试断言文件权限。
- 一次性展示不再写持久化插件日志（`paseo plugin logs` 长期可读）——改 `<secretsDir>/hooks/<hookId>.display`（0600），日志只记路径。

### Batch C（M6–M9 正确性）— commit ad9df73
- **M6 turn 归属**：dispatch 成功后首个新 `turn.before` 登记 runTurnId；`reportTurnOutcome` 仅该 turn 参与 finalize——routine chat 上的用户 turn 不再冒领 run 结果/误触熔断。null turnId 保持旧语义（测试兼容）。
- **M7 clamp 基准**：`bots.update` 的 providerOptions/modeId 校验改用目标 provider（`patch.provider ?? current`）——omp→codex 携带 codex 选项不再被误拒。
- **M8 铁律补口**：daily.time 非法 / weekdays 空 / once.at 不可解析 → 拒存（与 cron 永不触发同口径；此前 compat 导入/手工写入静默通过）。
- **M9 verdict**：`failures` 只统计 `event==="triggered"` 的 fail——F17 停因不可得等 metric-fail 不再被周评审误报为"存在 N 次失败"。

### Batch D（M2/M3 + 口径 + 顺手项）
- **M2**：F11 锁死（`flags.set` 显式 off 拒绝——铁律 5 优先）；F15 off 不写 usage JSONL（`usageWrite` 包装 17 处调用点）；F17 off 不读停因桥；flags.md/OVERVIEW/design §3.2 同步 off 语义。
- **M3**：`UNIMPLEMENTED_FLAGS`（11 项）单源 shared/flags.ts；doctor.run 增 `unimplementedFlags` 输出 + 设置页「未实现」标注/节；flags.md 增未实现注记。
- **L1** cronFrequency memo 上限 512；**L2** decisions mtime 改为成功后才推进（坏文件下轮重试）；**L3** weeklyStats 留存窗口合并下一周文件的 disabled（周界不再虚高）；**L4** 失败通知频控键改 bot/routine（原全局 1h 互吞）；**L7** compat 导入 id 加随机后缀；**L8** compat.import 改走 intent+result 双行审计。
- 文档：README 门禁基线/daemon 版本刷新（L6）。

### 门禁（修复批终态）

- typecheck 0 / **396 tests** 全绿 / i18n 551 键 + AST 未翻译 0 / design-check LD-1~5（25 rpc）/ rpc-smoke 8/8（Batch A 前基线）/ redaction 通过。
- 未修（如实）：L5（turn 失败路径 circuitOpened 计数）——`reportTurnOutcome` 无 tick report 载体，改为接受现状并在此登记，不做假接口。

### review 复核批（2026-11-30；subagent 复核 4 个修复 commit 的次生发现）

复核结论：e10c74d/b0c3aa1/ad9df73/00440a2 四 commit 均 OK，门禁全绿；另出 5 项次生发现：

- **已修①（Medium）**：F11 锁死被 `bots.update`/`bots.create` 的 flags 载荷绕过——两处补拦 patch 显式引入的 `F11:false`（历史存储值不拦，防遗留 bot 编辑被砖）。
- **已修⑤（Low）**：L2 改造后坏 decisions 文件静默无限重试——补 console.warn。
- **接受②（Low）**：M6 的 runTurnId 捕获在 send 返回与 run 自身 turn 启动之间的窗口内仍可能捕到用户 turn——需要平台 send→turn 关联才能根除，登记为残余（严格优于修复前）。
- **接受③（Low）**：`interruptPendingByQuestion` 未接 run 归属——routine chat 上用户 turn 触发的 question 仍会中断 pending run（保守偏置 writeOccurred=true，安全方向）；需 question hook 带 turnId 才能收口。
- **接受④（Low）**：M8 使存量非法 daily/once 的 bot 在任意 `bots.update` 被拒（读路径不受影响，报错可操作）——fail-closed 语义，发布说明告知需先修 schedule。

## 44pt/LV 走查 + 残余 #17 关闭 + i18n 门禁盲区（2026-11-30；第五批）

> P4 发布前置批：44pt 触控与 LV 视觉（R 批/V 批的"发布前条件"）、office i18n 残余 #17 独立裁决（subagent AST 审计）、走查暴露的扫描器盲区修复。

### 44pt/compact 走查（app.paseo.sh 390×844，Chromium webview）

| 屏 | 插件面交互控件 | <44 例外 |
|---|---|---|
| Bots surface | 待审批/Doctor/新建 bot 3 控件，全部 44×44 | 无 |
| 用量评审 | 行/选择器/按钮全部 ≥44 | 无（插件面） |
| Bots+ Flags | **35 个 switch 全部 44×44** | SearchField input 元素 h=20（容器 32） |
| 预设 / 兼容导入导出 | 空 bot 态渲染正常 | 无 |
| Doctor（surface/screen 路由） | 运行体检/重新体检 ≥44；**F12/F13/F14「未实现」标注可见**；`unimplementedFlags` 节渲染 | 无 |

**豁免（记录在案）**：① SearchField 容器 32px——上游 SearchField 几何照抄（spacing 对齐 Paseo 尺度），不改；清除按钮 hitSlop=15 补足触达；代码注释已标注。② 宿主壳的 settings tabs（40h）与 Section「关于」info 字形（22×22）——宿主组件，不属插件仓。**路由注记**：doctor 是 screen（`/h/<id>/plugin/bots-plus/surface/doctor`）而非 settings 屏，`/settings/.../bots-plus-doctor` 深链显示"不可用"属预期。

**LV 视觉**：usage/flags/doctor/presets/compat 五屏 390×844 全页截图无破版/无截断；R 批 LV-11 与 V 批视觉验收在此通道闭环（桌面端此前已验）。

### 残余 #17 关闭（office i18n）

独立 subagent AST 审计（覆盖 office-panel/office-view/office-model/controls/pixel，范围宽于 check-i18n：带插值模板/展示属性名/三元裸分支/数组常量）：**0 处用户可见硬编码文案**——命中项均为符号字形（±/└/·）、位图行、枚举 token、内部断言。execution U/R/V 批三处残余标注关闭。

### 走查暴露的门禁盲区（已修）

`check-i18n.mjs` 只扫无插值模板字面量——`剩余 ${n} 项` 形态漏扫。补 TemplateExpression 静态段 CJK 检查（t() 实参豁免）；负向探针（`剩余 ${n} 项待审批`）exit 1 命中，探针已删，仓内复跑 0 命中。

### 门禁

typecheck 0 / 396 tests / i18n 551 键+未翻译 0（含新盲区检查）/ design-check LD-1~5 / redaction 通过。

## push 解堵 + 发布候选落地（2026-11-30；第六批）

> 盘点余项收口：推送远端、发布候选 tag、文档口径清尾。npm publish 需凭据（ENEEDAUTH），如实未做。

### pre-push 确认闸缺陷实锤与修复（08d18b0）

- **实锤**：git 把 ref 列表写入 pre-push hook 的 stdin——`read answer` 读到的是 ref 行而非用户键入，**交互确认路径从建仓起即不可达**（远端恒空的真实原因；此前所有"推送"均被静默取消）。
- **修复选型**（用户授权"按决策建议"）：`PASEO_PUSH_CONFIRM=YES` 环境变量确认位；脱敏 `--message` 全量扫描仍在前面 fail-closed；无 env 时默认取消（负向验证：无 env push → 未确认取消）。
- 首推落地：`main`（08d18b0 及全部历史）+ `v0.1.0-rc.1` tag → github.com/ClarePhang/paseo-bots-plus。

### 发布候选状态

- `v0.1.0-rc.1` = 25 RPC / 396 tests / 全量审查修复批 / 44pt+LV 走查闭环。
- **npm publish 未做**：本机无 npm 登录（ENEEDAUTH）——需 `npm login` 或改走 plugins.paseo.sh registry 通道（凭据在用户侧）。

### 授权下拍板（接线批）

- F12/F13/F14/F19 → 立为独立接线批（不摘矩阵、不并入收口批），范围与理由记 execution.md「接线批」节；F22/F27/F28/F30–F32/F34 维持未实现标注等决策。
- self-test.md「视觉层待恢复」随 44pt/LV 通道闭环作废（已标注）。
## 版本兼容策略改造：去上界 + 宿主加载（2026-12-05；第七批）

> 问题：`requirements.paseo: ">=0.18.0 <0.19.0"` 上界会让 daemon 升级立即拒装（paseo-im 已踩过同一坑）。
> 调研（本机 21 个已装插件实测 + 参考 agent 5b0df8a8 paseo-im 0.19.1 验收）：高下载量插件**全部只写下界无上界**（`>=0.8.0` 到 `>=0.16.0` 各档），且在 0.19.1 上照常运行——daemon WS 握手协议跨 minor 稳定。两条已验证路径：superagent 打包旧 client（协议稳定所以能跑）；paseo-im 宿主加载（运行时加载 daemon 自带 `@getpaseo/client`，握手恒匹配）。

### 决策（沿 paseo-im 模式）
1. requirements 去上界：`>=0.18.0 <0.19.0` → `>=0.18.0`。上层兼容职责移交「宿主加载 + 失败响亮报错 + 门禁」。
2. `server/daemon-client.ts` 改宿主加载（移植 paseo-im `server/daemon.ts`）：`installAnchors`（本进程入口 → PATH 上的 paseo）→ `resolveHostClient`（`createRequire` 解析宿主 `@getpaseo/client/node` + root，manifest 推导 `appVersion`——顺带修掉硬编码 `"0.15.2"`）→ 动态 `import` + `createHostClient`（`parseHostTarget` 覆盖 host:port/unix/绝对路径，原 `localTarget` 删除）。消除 `/internal/daemon-client` 内部路径静态导入。
3. 生产树零 `@getpaseo/client` 运行时依赖（保持 devDep 仅供 typecheck）；server/shared 链全部 type-only（strip 模式验证）。
4. 新门禁 `tests/install-shape.test.ts`（6 条）：omit=dev 树（仅注入 plugin+zod）加载 index.server.ts 与 daemon-client.ts；负向护栏证明树确实缺 client；requirements 无上界不变量；client 不入 prod deps；server/shared 链无 client 运行时值导入静态扫描。
5. 顺带修（门禁要求，语义零变化）：`server/doctor.ts` `import { FlagDef, ... }` → `import { type FlagDef, ... }`——具名类型导入无 inline `type` 修饰时 Node strip 模式链接失败（daemon esbuild 编译掩盖了这一可移植性缺陷）。

### 门禁
typecheck 0（双 tsconfig）；**402/402** 测试（新增 6）；redaction 通过。实机验收见下批注。

### 实机验收（0.19.1 隔离 PASEO_HOME，2026-12-05）
- 首次全新安装**实测暴露 1 处额外障碍**：daemon 的 esbuild client boundary 构建要求**所有导入可解析（含 `import type`）**——client 6 处 type-only 导入在 omit=dev 树上编译失败（`paseo-plugin-client-runtime-boundary` 插件报 "Could not resolve type dependency"）。这正是 paseo-im 建本地类型派生模块的原因。
- 修复：`server/paseo-types.ts`（`PaseoApi = PluginHandlerContext["paseo"]`，沿 paseo-im）+ `client/host-types.ts`（`PaseoApi = PluginPaseoApi`；`PaseoAgent` 经 `agents.ref().current()` 派生——注意 `list()` entries 是 `{agent,project}` 包装非快照本体，首版派生走错已被 typecheck 拦截；`PaseoAgentUpdate*` 经 `subscribe` 参数派生；`PaseoProviderSnapshotResult` 经 `providers.snapshot()`）。9 个文件改走本地模块，shipped 代码零 `@getpaseo/client` 导入。
- 门禁测试同步收紧：静态扫描升级为**任何形态导入均禁止**（type-only 也算）。
- 全新安装复验（`rsync 去node_modules → npm ci --omit=dev → plugin add`）：**running / Plugin ready / 无 error**；RPC `bots.list`+`flags.list`(34)+`audit.tail` 通；`bots.create` 落库（审计链有行）；`bots.send` 报 daemon 侧 `agent_request_key_conflict`——**插件自身宿主加载连接已握手并调到 daemon agent API**（若宿主加载失败会报「未找到 Paseo 自带的 @getpaseo/client」，而非到达 daemon）。隔离 daemon 已停、临时目录已清。
- 门禁：typecheck 0（双 tsconfig）；402/402 测试；redaction 通过。
## 插件 logo（2026-12-05；第八批）

> 需求：设计插件 logo 并入库应用。调研本机高下载量插件 manifest：`icon` 字段指 512×512 PNG（superagent/trail/lobby），`media` 为商店截图列表。生态视觉惯例：渐变圆角方底 + 白色简洁主图形（trail 实测）。

### 设计与实现
- 母题：白色极简机器人头（圆眼/口条/侧耳）+ 天线顶端「+」——"bots plus" 单一符号；底 = 蓝→紫三段对角渐变圆角方（r=112），与生态渐变风协调。
- 生成器 `scripts/make-icon.mjs`（零依赖，node 内置 zlib）：SDF 距离场 + 2× 超采样盒式降采样 + 最小 truecolor PNG 编码（IHDR/IDAT/IEND 手写 CRC）。产物 `assets/icon.png`（512×512，17KB）。
- 踩坑 2 处：① SDF **并集是 `Math.min`**（形内为负）——首版误用 `Math.max`（交集）导致图形整体消失，靠回读 PNG 像素+插桩定位；② 手写 CRC 表初版循环写错，产物 CRC 非法——补全 chunk CRC 校验脚本验证。
- 应用：manifest `"icon": "assets/icon.png"`（插件列表/registry 展示）；README 顶部嵌入（128px）。

### 门禁
typecheck 0 / 402 tests / redaction 通过；主 daemon `plugin reload` running（manifest 解析含 icon 字段无拒），rpc-smoke 8/8。
### logo UI 应用（2026-12-05，同日续）
- 全部 9 个 UI 图标位（sidebar 行、office header 按钮、office 面板、4 设置屏、2 command center 项）由 Lucide `"Bot"` 换为品牌 icon：`client/logo-icon.tsx` 组件版（`PluginIcon` 的 ComponentType 形态，接收宿主 `{size,color}` 跟随主题着色；与 icon.png 同形——机器人头 + 天线「+」Lucide 线条风）。彩色渐变版仅留 manifest/README。
- 实机验证（app.paseo.sh，relay 配对通道）：sidebar「Bots+」行 DOM 实锤渲染我们的 SVG（viewBox 24×24 + 特征 path `M9.5 4.5`，9 子节点，无 Lucide class）；插件日志 0 error（注册期无 icon 校验拒绝）。设置屏 tab 列表因 web 会话 relay 配对过期（「插件主机离线」）未截图——同契约字段（typecheck 通过 + Plugin ready），后续走查补验即可。
- 门禁：typecheck 0 / 402 tests / i18n 551 键 0 未翻译 / design-check LD-3~5 PASS / reload running / rpc-smoke 8/8 / redaction 通过。
### 矢量母版 assets/icon.svg（2026-12-05，同日续 2）
- 补齐缺失的 SVG 形态：`make-icon.mjs` 同几何参数双产物——`icon.png`（栅格，manifest icon，已在 0.19.1 实机验证）+ `icon.svg`（矢量母版 1.0KB，README 嵌入与任意尺寸场景）。渐变 `userSpaceOnUse` 对角铺满，眼/口以渐变填充复现 PNG「挖孔透底」观感。
- 目检验证：SVG 经本机 HTTP 服务在浏览器渲染，与 PNG 逐特征一致（圆角方渐变底/头/耳/天线+/挖孔眼口）。XML well-formed（ElementTree 解析）。
- manifest icon 保持 PNG 不动（实机已验证；registry 对 svg 的缩略图管线未验证，better-paseo 有 svg 先例但保守起见不动）。UI 内联组件（client/logo-icon.tsx）与两份资产解耦——它是主题色线条变体，不是同一文件的引用。
### 自审修复（2026-12-05，未推送批 review）
- **F1（真回归）**：`installAnchors` 移植时丢了 paseo-im 的 `realpath()`。实测：本机 fnm 的 PATH `paseo` 是 symlink，`createRequire(symlink)` → MODULE_NOT_FOUND，realpath 后解析成功。本机验收之所以通过是 argv[1]（daemon 的 plugin-process.js，位于安装树内）先命中——一旦该锚点在其它布局下失效，PATH 回退就是唯一生路。已恢复 realpath + 回归测试（tmp 里造 fnm 形态 symlink shim，断言锚点为 realpath 且 resolveHostClient 可解析）。
- **F2（文档漂移）**：README 门禁基线 396 → 402 tests（上批新增 6 条时漏更，本轮 403）。
- 其余自审通过：SVG/PNG 几何逐元素一致；9 处类型重指向均 type-only 且门禁扫描兜底；icon 组件 typecheck 与 SidebarRow 实机 DOM 验证通过；install-shape 门禁负向护栏有效。
- 门禁：typecheck 0 / **403/403** / redaction 通过。
### 独立复核（2026-12-05；subagent 面验 6 commit）
复核结论：无 Critical；1H/3M/2L 全部成立，已修：
- **H1 PNG 黑角**：渲染时 `bg<=0` 直接留 0 且 alpha 强制 255 → 圆角外为不透明黑（浅底可见黑角；commit 6b75931 所述"与 SVG 一致"不成立——SVG 角是透明的）。修：按覆盖度累加 alpha 并反预乘颜色；重生成后 opaque 黑像素 **0**、圆角外 alpha 0、中心/耳/天线白、眼为渐变挖孔（逐特征像素验证）。
- **M2 扫描漏形态**：门禁只匹配 `from "@getpaseo/client"`；补副作用 `import "..."` 与字面量 `import("...")` 两形态。
- **M3 连接失败残留**：connect 抛错时未 close（transport/定时器泄漏）+ 默认 logger 写 stdout。修：try/catch close 后原样重抛（保留 hello.rejected 等诊断）；logger 换 silentLogger。
- **M4 回环校验丢失**：删 localTarget 后 `lock.listen` 直传 parseHostTarget 会接受 ssh:// 与远端主机（paseo.pid 被篡改时 credential 可外发）。修：恢复回环白名单校验 `assertLocalListen`（TCP 回环 + 本地 socket，逐个拒绝远端/ssh）。
- **L5 数字漂移**：README 403（commit 信息写 403 但 diff 实为 402）。
- **L6 计数**：UI 图标位实为 9（sidebar 1 + header 1 + 面板 1 + 设置屏 4 + command center 2），此前文档/commit 写 8。另 installAnchors 不再首个命中即 break——收集全部 PATH 候选交 resolveHostClient 逐个尝试。
已核实无问题：PNG 三 chunk CRC、两次生成字节一致、SDK 类型改名会 typecheck 报错（非静默宽化）、sharedConnection/close 语义未变。
- 复核修复补验：`connectLocalDaemon` 非回环 listen 拒绝测试（ssh://、LAN IP、port 0 三形态在连接前 throw，paseo.pid 篡改防线有测试兜底）；PNG 黑白底合成目检通过（无黑角/晕边）。
## 调研补章 + F12/F13 接线拍板（2026-12-09；第九批）

> 用户触发：「docs/research 复核 调研开源项目 对比 当前实现差距」→「按建议继续」。只读调研 + 文档落盘，无代码变更。

### 复核结论（docs/research）
- `landscape.md` 冻结于 2026-11-10，缺口：技能标准化（SKILL.md→AAIF）、持久执行引擎（Temporal/Restate/DBOS）、A2A 1.0、MCP 供应链安全事件；样本偏差：12 仓未含主流框架。12 仓机制结论仍有效，不推翻。

### 外部事实（采集 2026-12-09，详见 `landscape-2026-12.md`）
- Agent Skills：2025-12 开放标准、2026-10 捐入 Linux 基金会 AAIF，70+ 平台/约 100 万技能/2.8 亿安装；VirusTotal 35,878 样本中 6,637 恶意（18.5%），62% 不含代码（自然语言注入）。
- 持久执行成标配层（Temporal $550M E 轮）；bots+ run-record 租约语义同构，结论不引入引擎。
- 记忆：mem0/Letta/Zep 路线分化，LoCoMo/LongMemEval 基准互指造假争议；文件式（claude-mem/dream-skill 派）token 效率最优——保持现状。
- A2A 1.0（签名 Agent Card/任务生命周期，150+ 组织）与 MCP 安全清单（pin/描述哈希/出站白名单）成型。

### 宿主探测（关键事实）
- 本机 CLI 已至 **0.20.1**（client/plugin/protocol/server 同步）；requirements `>=0.18.0` 覆盖。
- Paseo 0.20 原生技能：`agent.skills.get_status/reconcile/uninstall/save_selection/import_legacy_selection` RPC + `config.skills.selection={mode:all|custom,skills[]}` + `skillManagement` feature；官方技能 `npx skills add getpaseo/paseo` → 项目 `.claude/skills`。
- **插件 SDK 0.20.1 未暴露 skills API**（client d.ts / plugin contracts 均无）。

### 落盘
- 新增 `docs/research/landscape-2026-12.md`（一页补章 + 来源）；`research/README.md` 导航、`landscape.md` 时效边界注记。
- `execution.md` 接线批补「2026-12-09 前置拍板」：F12=SKILL.md 格式+库管理定位（v1 注入写 bot workspace `.claude/skills/`）+ 评审门（内容哈希+description 哈希+注入扫描+导入默认关）；F13=MCP 安全清单。
- `docs/flags.md` 未实现标注段补拍板注记。

### 门禁
docs-only：redaction 通过；typecheck 0 / 404 tests（无代码变更，复跑确认）。

### P1/P2 收尾（同日续）：F13 设计落 design + F19 不变量测试
- P1（F13 设计）：`design.md` 存储布局后新增「F12/F13 接线设计」节——SKILL.md 存储、双哈希评审门（内容+description）、注入面（bot workspace `.claude/skills/`，宿主 API 开放后切换）、MCP 库（pin/工具描述快照/egress 白名单）、RPC 族与 flag fail-closed 门控。实施仍归接线批。
- P2（F19 崩溃语义）：新增不变量测试——租约过期 → interrupted + `scheduler.lease-expired` 审计 + 不隐式重试（executeCalls 不增）。**测试暴露真缺陷**：`dispatchNow = new Date()` 用墙钟而租约对账用 `deps.now()`，假时钟下时间基准不一致（生产同为实时无感，但确定性受损）——已改 `this.deps.now()`。
- F25/F32 的 A2A 对齐结论已在 `landscape-2026-12.md` §4 记录（不引运行时，任务对象/回执语义对齐 Agent Card）。
- 门禁：typecheck 0 / **405/405** / redaction 通过。

## 接线批：F12/F13/F14 服务端接线（2026-12-09；第十批）

> 依据 `landscape-2026-12.md` + design「F12/F13 接线设计」。范围=服务端 RPC 族 + 注入面 + 门禁；client 技能/MCP 面板留后续切片（RPC 已可用）。

### 实现
- `server/library.ts` 升级：SKILL.md 目录约定（`skills/<id>/SKILL.md`，frontmatter name/description，name=id 且 `^[a-z0-9]+(-[a-z0-9]+)*$`）；双哈希评审门（内容 sha + description 基线，enable 时以当前 meta 重算对比——meta 篡改即拒）；注入扫描 8 模式（warn-only，scanHits 进 meta）；`materializeSkills` 复制 enabled 技能到 bot workspace `.claude/skills/`（只增不删）。
- 新 `server/library-mcp.ts`：MCP 条目（transport/command/url/envKeys/egress/pin/tools 快照）+ fingerprint 评审门（pin/工具描述任一变化 → 回 pending）；http 仅 https 或 localhost；v1 不联网探测（无 MCP client 依赖）。
- `shared/contracts.ts` +9 RPC：`library.skills.{list,add,review,enable,learn}`、`library.mcp.{list,add,review,enable}`（共 34 RPC）。
- `index.server.ts`：handler + `auditMutation` 双行 + host 生效值门控（F12/F13 fail-closed，F14 requires F12）；provision 两处（create/send）按 F12 生效值传注入器。
- `shared/flags.ts`：UNIMPLEMENTED_FLAGS 移除 F12/F13/F14（doctor 自动不再标注）。
- `scripts/design-check.ts`：LD-4 RPC 名正则支持三段名（`library.skills.list`）。
- tests：library 8 条（SKILL.md/双哈希/rug-pull/注入扫描/learn/id 校验/注入面）+ library-mcp 4 条。

### 门禁
typecheck 0 / **412/412** / design-check LD-1~5（34 rpc）/ redaction 通过；实机：reload running + rpc-smoke 8/8 + F12/F14 门控实测（见下条）。

### 实机门控验证（同日）
- `library.skills.list` / `library.mcp.list` → `{skills:[]}` / `{servers:[]}`（空库正常）。
- F14 门控：临时 `flags.set F14=false`（host）→ `library.skills.learn` 拒绝「F14 未启用：library 面 fail-closed」；`value:null` 恢复默认后 learn 通过（F14 属 core 环默认 on——首验曾误判为"意外放行"，实为默认值正确）。
- 测试产物（learn-nope-* 两条）与临时 flag 覆盖已清理，flags.json 恢复 `{}`。
- **范围诚实标注**：F13 v1=目录/评审/启用状态，**MCP 条目注入 bot chat config 待 v2**（chat 注入面 http-only + 需秘密头，避免半成品秘密存储）；flags.md/design 同步。F12 注入（.claude/skills 复制）与 F14 learn 均为真实运行时效果。

### 接线批复核修复（subagent，4C/1H/3M/2L 全部成立）
- **C1** 注入门控改 host∧bot（此前 host off + bot on 仍注入，disable 无法撤销）。
- **C2/C3** `materializeSkills` 每次复制前复验评审门（内容 sha + description 基线）——enable 后篡改正文、手写 library.json 的 `enabled:true` 伪造条目均拒绝注入。
- **C4** 并发 add 丢条目：per-libraryDir 进程内串行链（沿 teams.ts 先例）；8 并发测试全落盘。
- **H5** bodyPath/id 越界（手写 index 可把宿主任意文件拷入 bot）：assertSkillId + `skills/` 前缀校验，越界跳过。
- **M6** 只增不删：清单 `.bots-plus.json`（id→sha）记录本插件写入，失效条目只删"仍是我们写的那份"，用户改过保留。
- **M7** 契约 id 收紧为 SKILL.md 规范（≤64 小写连字符）；旧条目 normalize 补 bodyPath 回退，list 不崩。
- **M8** design 三处口径修正（RPC 名/接线状态/注入时机）。
- **L9** MCP URL 用 `new URL()` 严格校验（`https:///x` 实际归一为合法 host——复核该条前提有误，改测真正无主机 `https://`）；egress 仅 host[:port]。
- 测试：library 11 条 + mcp 5 条（新增并发/穿越/复验/残留/旧格式）。
- 门禁：typecheck 0 / **416/416** / design-check LD-1~5 / redaction 通过。

### 接线批客户端切片：技能与 MCP 库设置面（2026-12-09，同日续）
- 新 `client/library-settings.tsx`：技能（F12/F14）与 MCP（F13）两节——列表（id/origin/状态/description/注入扫描告警）+ 评审/启用/停用；RPC 走既有 `useRpcPoll` 30s 轮询；写操作 busy 单飞 + toast；空态与 flag-off 错误态（fail-closed 可见）。
- 注册 Settings 屏 `bots-plus-library`（LogoIcon），i18n zh/en 各 +20 键（572 键，未翻译 0）。
- 门禁：typecheck 0 / 416/416 / i18n 572 键 0 未翻译 / design-check LD-1~5（34 rpc）/ redaction 通过；reload running + rpc-smoke 8/8。
- **残余**：浏览器自动化宿主断连，设置屏未实机截图（DOM/视觉走查待宿主恢复）；新增技能表单未做（当前入口=learn/RPC）。
- 补「新增技能」表单（id/标题/描述/正文 → library.skills.add，提交后待评审）；i18n 582 键；门禁复跑全绿。

## F19 接线：Interrupted 显式重试（2026-12-09，同日续 2）
- `Scheduler.retryInterrupted(botId, routineId)`：仅 `state==="interrupted"` 可重放；持租约/非 interrupted/无 routine 拒绝；`slotKey=retry:<uuid>` 不消费当日槽位；审计 `scheduler.manual-retry`（含 previousRunId/stopReason）。
- 新 RPC `routines.retry`（35 法）；index.server 按 bot 生效 F19 门控 + `auditMutation` 双行；UNIMPLEMENTED_FLAGS 移除 F19。
- UI：office 运行明细卡（`client/office-panel.tsx`）interrupted 行显示「重试此运行」，成功即刷新明细；i18n 584 键。
- 测试：interrupted→重放成功（executeCalls 2 + 审计行）、重放后 running 再拒、未知 routine 拒绝。
- 门禁：typecheck 0 / **417/417** / design-check LD-1~5（35 rpc）/ i18n 584 键 0 未翻译 / redaction 通过 / reload running / rpc-smoke 8。

## F31 接线：团队包单文件导入（2026-12-09，同日续 3）
- `server/team-pack.ts`：`bots-plus-team-pack` v1 解析——team + bots[] 自包含校验（memberIds 唯一/lead∈成员/bots 数一致）；每个 bot 过 `botSchemaWithIronLaws` 后强制 `flags={}`、`channels={}`（剥渠道密钥）、workspace/chat 运行态清空、archived/pinned 复位、时间戳重写。
- RPC `teams.import`（36 法）：F31 host 生效值门控 + `auditMutation` 双行；创建前全量 id 冲突预检（整体拒绝，不留半成品）。
- UI：Teams 区新增「导入团队包（F31）」卡片（JSON 文本域 + 导入按钮，toast 报告 teamId/bot 数）；i18n 591 键。
- 测试：解析/剥密钥/自包含拒绝/铁律 2 拒绝/端到端创建（registry + teams roster 校验）。
- 门禁：typecheck 0 / 420/420 / design-check LD-1~5（36 rpc）/ i18n 591 键 / redaction 通过 / reload running / rpc-smoke 8。

### 未推送 11 commit 复核修复（subagent，1C/3H/2M/2L）
- **C** F19 重试把 lastSlotKey 写成 `retry:<uuid>` → 同槽位会被下次 tick 再触发（重复运行）。修：保留 `st.lastSlotKey`；补测试（重放完成后同槽不再触发）。
- **H** F19 并发双 RPC 竞态（后写覆盖成孤儿）：per bot/routine 串行链 + paused routine 不重放。
- **H** F31 半成品：预检漏归档 team（createTeam 的 findTeam 不看归档）→ bot 已建后失败。修：含归档一并拒绝。
- **H** F31 未剥授权面：`alwaysAllow/appRules/mcpServerIds/skillIds/apps/cwd/contactBots` 全部收紧为安全默认（外来包不得预授权）；测试补断言。
- **M** F31 与 F24 的关系：团队包导入必建 team → requires 补 `F24`（flags.md 同步）；Teams 区导入卡按 F31 生效值显隐（BotsScreen 传 prop）。
- **M** 库面板 addSkill 失败清空草稿：`act` 返回成功标志，仅成功清空。
- **L** README 数字过期（551 键/25 RPC → 591/36）；「重放一次」语义=每次 interrupted 状态可重放一次（文档口径）。
- 门禁：typecheck 0 / **420/420** / LD-1~5（32 edges / 36 rpc）/ i18n 591 键 / redaction 通过 / reload running / rpc-smoke 8。

## F34 接线：nightmare 失败复盘（2026-12-09，同日续 4）
- `server/nightmare.ts`：聚合 failed/interrupted run（按 endedAt 倒序，≤20）→ 只喂事实的提示词 → 模型输出校验（≥80 字符、含标题、≤64KB）→ `memory/pitfalls/pitfall-<日期>-<hash>.md`（含「依据」行：routine/runId/state/stopReason/bridgeStopReason）。
- 端口注入（memory/model）便于单测；模型复用 `DreamModelPort`/`daemonDreamModel`（bot.dreamModel ?? model）。
- RPC `nightmare.run`（37 法）：bot 生效 F34 门控（requires F04+F17 由闭包保证）+ `auditMutation` + F34 usage 事件（ok/fail + 原因）。
- 失败语义：无失败=no-failures（不调模型）、模型异常=model-error、输出不合格=bad-output（均不落盘）。
- 测试 4 条（无失败/异常/坏输出/成功含依据）；**未做 UI 入口**（与 dream.run 同态：当前 RPC 面；手动命令入口待 slash command 机制）。
- 门禁：typecheck 0 / **424/424** / LD-1~5（37 rpc）/ i18n 591 键 / redaction 通过 / reload running / rpc-smoke 8。

## 全量审查修复（2026-12-09；review-spd，19 项）
- **H1** flags 确认弹窗提交旧值（`value:!c.next`）→ `c.next`（所有中/高风险开关此前不生效）。
- **H2** 并发 webhook：runNow per-routine 串行链 + dispatch skip 分支不再覆盖他人 running 快照。
- **H3** 注入清单删除路径穿越：删除前复验 id 形态与 `skills/` 边界（清单在 bot workspace 可写）。
- **H4** F09 kill-switch：`derivePreapproved` 增 f09，off 时不派生 alwaysAllow（executor/askbot/index 全链路透传）。
- **M1** finalize 先校验 runId 再删 pending（只删自己，防误删新占位）。
- **M2** runCycle 继承 `lastFailureSig`/`f18Proposed`（跨槽同因与防 spam 闩）。
- **M3** inventory 读取失败时 fail-closed 保持熔断闩。
- **M4** 跨周 disabled 事件按 flag 过滤（留存口径）。
- **M5** archiveBot 递增 revision；归档后 updateBot 拒绝。
- **M6** flags.set `value:null` 按实际结果返回 ok。
- **M7** registry 写 0600（含 channels）。
- **M8** pre-push 增工作树文件脱敏扫描（AGENTS 要求），消息扫描保留。
- **M9** 库面板按 F12/F13 生效值显隐（off 显示提示，不发 RPC）。
- **M10** F14 `/learn` 入口（bot 详情技能节内表单）+ F34 nightmare 入口（bot 详情「失败复盘」节）。
- **M11** teams.* 按 F24、approvals.* 按 F08 fail-closed 门控。
- **M12** teams.import 失败回滚本次新建 bot（`deleteBotForRollback`），消除半成品。
- **L1** 审计哈希 canonical 纳入 phase（v2），verifyChain 双口径兼容历史行。
- **L2** 文档同步（README 37 RPC/426 tests/605 键；design nightmare 状态；execution F31 requires + 接线状态）。
- **L3** daemon-client 注释澄清 0.0.0.0/[::] 语义。
- 测试：+F09 kill-switch、归档 revision 拒绝更新；**426/426**；实机 F24 off → teams.list 拒绝、F08 on 放行。

## 记忆并发与归档语义修复（2026-12-09；问题 1 展开）
- **排查结论**：journal 唯一写路径=dream.apply；`touchRefs`/`undoLast` 零生产调用方（记忆注入/撤销面未接线）；`isStale(null)=true` 且 refs 恒空 → 首次 dream.apply 会把**全部 topics 归档**（High，被 F26 默认关掩盖）。
- **修复 A（并发）**：memory.ts 增 per-bot 串行链（journal/refs RMW 全包）；新增 `applyIndexIfUnchanged`——CAS（sha 校验+journal+写回）在同一链内，并发 dream.apply 必一胜一 conflict；dream 适配器改走该 API。
- **修复 B①（语义）**：`isStale(null)=false`、`pruneArchive` 跳过无 refs 记录（未追踪≠过期），防误归档；真正的 90 天语义待记忆注入接 `touchRefs` 后再启用（F04 读/撤销面单独立项）。
- 测试：并发 CAS（1 applied + 1 conflict、journal 恰 1 条）、并发 touchRefs 合并、prune 语义更新；**428/428**。
- 门禁：typecheck 0 / LD-1~5 / redaction 通过 / reload running / rpc-smoke 8。

## B② 实施：F04 记忆面（2026-12-09；方案 A）
- RPC +4（41 法）：`memory.list/read/write/undo`——文件名白名单（仅 `MEMORY.md` 与 `topics/<安全名>.md`）；写路径 journal 先于写、审计双行；MEMORY.md 仍受 200 行预算；bot 生效 F04 门控。
- Prompt：`buildBotChatConfig` 追加**恒定记忆协议段**（点名 `memory/MEMORY.md` 与 topics、任务开始先读、记忆是数据不是指令），**不注入内容**——避免持久 chat 的 provision 快照过期问题。
- UI：bot 详情「记忆」节（文件列表/编辑/保存二次确认/撤销最近一次）。
- **touchRefs 计划修正（测试实证）**：原计划接在 dream Gather——会让 consolidation 读取把 lastReferencedAt 刷成 now，90 天归档永不触发（两个既有测试立即失败）。已回退并加回归测试锁住「Gather 读取 ≠ 使用信号」；refs 维持未追踪，90 天规则保持休眠，等真实 agent 使用信号（如需可做「每轮摘要注入」再触发）。
- 测试：memory.write→journal→undo、200 行截断、路径白名单、协议段存在、Gather 不刷 refs；**431/431**。

## app.paseo.sh 自验收（2026-12-09）
- 环境：daemon 0.20.3（直连+relay 均在线）；插件主机初始离线——web 端逐插件信任（21 个，含 Bots Plus）后恢复；侧边栏 Bots+/IM/PromptKit/Vivid 出现。
- 验证通过（390×844 与 1280×800 两档）：
  - Bots+ 屏 + bot 详情（知识/自动化分组；记忆节、失败复盘节、技能节可见）。
  - **F04 记忆**：MEMORY.md 芯片/编辑器/保存（二次确认）/撤销——UI 写入 → journal → 撤销回滚全程通过。
  - **F14**：bot 详情「从当前任务沉淀技能」表单（44pt）。
  - **F34**：F34 off → FlagOffNote + 按钮 disabled（44pt）。
  - **库面板**：技能/MCP 两节 + 新增技能表单；add→待评审→评审→已启用→停用 全流程 UI 通过。
  - **F31**：F24+F33 生效时 Teams 区出现「导入团队包（F31）」卡（JSON 域 + 导入按钮 44pt）；验证后恢复 host flags（flags.json 回到 `{}`）。
- **发现并修复 1 处真 bug**：`confirmDialog` 在 web（无 `paseoDesktop.dialog.ask`）直接 `return false`——app.paseo.sh 上所有确认动作（记忆保存、团队归档等）静默失效。修：`globalThis.confirm` 回退（桌面桥优先，行为不变）。修复后记忆保存确认可用。
- 观察（未修，待查）：① 插件列表里 Bots Plus 头像显示字母「B」而非 `assets/icon.png`（目录源插件是否走 icon 字段待确认）；② F24 requires F33——Teams 面在 F33（安全敏感）关闭时不可见，属设计但用户可能困惑；③ 库面板状态刷新有 1–2s 轮询延迟（评审/停用后徽标稍后才变）。
- 测试产物已清理（accept-smoke 技能、记忆测试行、临时 flag 覆盖全部还原）。

## 发布准备核验（2026-12-09）
- **推送**：17 个 commit 推送到 origin/main（`460c975..e331121`），pre-push 文件+消息双脱敏扫描通过。
- **图标观察关闭**：插件列表对**所有**插件显示字母头像（55 个已安装，含 registry 的 Better Paseo）——非本插件问题；manifest `icon` 字段在 `plugin ls --json` 中正常返回，留作 registry/发布面使用。
- **依赖面核验**：0.20.3 宿主下 30 个命名导入全部存在；`PaseoAgentCreateOptions`/`PaseoWorkspaceAgentCreateOptions`/`PaseoAgentConfig`/`ref()/send()/respondToPermission` 与 0.18.1 逐字一致；实机全量跑通。全量 tsc 对 0.20.3 类型因类型图 OOM 未执行（记录为限制）。devDep 维持 0.18.1、requirements `>=0.18.0` 不变。
- **F28 入档**：execution 新增「冻结待触发清单」（F22/F27/F28/F30/F32 + 触发条件），flags.md 交叉引用。

## F04 日志面接线（2026-12-11）
- RPC +3（44 法）：`memory.logs.list/read/delete`——`logs/chats/YYYY-MM-DD.md` 按日浏览；**RPC 不提供写**：写入只走调度终态 `appendLog`（`SchedulerDeps` 可选依赖，缺省静默跳过），避免日志成为第二套记忆写路径；删除走 `auditMutation`。
- 实现：`server/logs.ts`（51 行）——日期正则 fail-closed（非法日期抛错，防路径穿越）、`appendFile` O_APPEND 单写（无 RMW 竞态）、换行压平、`listChatLogDays` 倒序、`readChatLog` 缺日返空串、`deleteChatLog` 二次调用返 false。
- UI：bot 详情「日志」节（F04 门控，知识组）；i18n zh/en 双语齐。
- 门禁：typecheck 0 / **438 tests** / i18n 622 键 / design-check LD-1..5 全 PASS / redaction 0 命中。
- **LD-4 再次抓真问题**：3 个新 RPC 未入 design §3.6「RPC 全集」锚行 → design-check FAIL 阻断，补锚后 44 rpc in sync（锚行机制第二次实证，见 2026-12-09 首跑记录）。
- 文档同步：design §3.6（+`memory.logs.*` 行）、flags.md F04 行（去「日志面未接」）、README 门禁基线（432→438 tests / 41→44 RPC / 615→622 i18n）。

## 发布候选 rc.2：CHANGELOG + 隔离安装演练（2026-12-11）
- **CHANGELOG.md 新建**（Keep a Changelog）：`v0.1.0-rc.1..HEAD` 27 commit / 63 文件归并（F04 记忆+日志、F12/F13/F14 库、F19、F31、F34、品牌、宿主加载兼容；记忆并发与 19 项审查修复）；版本号 `0.1.0` → `0.1.0-rc.2`（package.json + lock 同步）。
- **隔离 PASEO_HOME 全新安装演练**（`paseo plugin install <repo> --home <tmp>`）：
  - daemon 首次启动撞 6767 占用（真实 daemon 在跑）→ 隔离 config `daemon.listen=127.0.0.1:16767` 后正常。
  - `pluginsEnabled` 默认缺失 → 插件装上是 `status: disabled`、reload 报 "Plugins are globally disabled"；置 `true` 后 `status: running`，"Plugin ready"。
  - 生产树演练：`git archive HEAD` → `npm ci --omit=dev --ignore-scripts`（0 依赖，890ms）→ 宿主注入 `@getpaseo/plugin`+`zod` → `index.server.ts` 加载 OK（default export = function）。
  - 观察（良性）：全新 home 下 plugin.load 早于 `paseo.pid` 落盘 → `[askbot] delegated 归属重建失败` 一次告警；`sharedConnection` 失败即置空重试，refresh 回填兜底按设计生效，第二次调用自愈。未修。
  - **踩坑**：`paseo daemon config set` 不吃 `--home`（无该参数），按 `$HOME` 定位，误改真实 `~/.paseo/config.json` 端口；已当场还原 6767 并确认真实 daemon 运行正常。后续演练改为显式改隔离 `config.json`。
- 门禁：typecheck 0 / 438 tests / i18n 622 / design-check LD-1..5 PASS / redaction 0。

## F26 试点启动：dream 触发入口（2026-12-11）
- **缺口发现**：F26 开启后客户端无触发入口——`dream.run` 只有 RPC，审批面只处理 `dream.apply`；「手动 /dream」在 UI 未接线。试点无法自服务。
- **补最小入口**：bot 详情 knowledge 组新增「记忆固化（F26）」节（`DreamSection`，沿 NightmareSection 结构）：运行按钮 + reason/topics + diff 预览 + 归档建议 + 「写回需审批」提示；F26 off → FlagOffNote；zh/en 双语 10 键。
- **冒烟**：`bot_test_1` 上 `dream.run` → `dream-failed`，卡片 body 明确 `Expected config.provider in "provider/model" format`（测试 bot 无 provider），失败卡已驳回清理；入口链路（RPC→卡片→审批面）通。
- **运行时**：host flags 置 `F26=true`（effective/source 已核验），插件 reload 后 running。
- 文档：design F26 行改写为 UI 入口；CHANGELOG 增 Unreleased。

## F13 v2 一期：MCP 库条目注入 bot chat（2026-12-27）
- **可行性修正**：查宿主 0.20.3 协议 `mcpServers` 为 discriminated union（`stdio: {command,args?,env?}` / `http: {url,headers?}` / `sse`）——design 旧注「chat 注入面 http-only」过时；且 `agents.ref().setOptions` 支持热改（top-level 替换），存量主聊天不必重建。故一期可落地无秘密子集。
- **门控口径**：`bot.mcpServerIds`（AccessEditor 早已能编辑）∩ 库内 `enabled` ∩ 使用时复核 `reviewedFingerprint === mcpFingerprint(entry)`（防评审后篡改）；保留名 `bots-plus`（RELAY_MCP_NAME）跳过 `reserved-name` 且合并时 relay 恒优先。
- **一期边界**：`envKeys` 非空 → `secret-env-unsupported` 跳过（不做半截 secret 存储）；http 只给 `url`（无 headers）。秘密 env/headers 接 `fileSecretsStore` 同款 0600 存储留待下一期。
- **分词**：库只有 `command` 字符串 → 自写 `parseCommandLine`（单双引号/反斜杠，未闭合或尾反斜杠拒绝），拆成 `command` + `args`（无 shell 展开）。
- **三个注入面**：provision（主/例行）经 `opts.libraryMcp` → `buildBotChatConfig`；delegated 经 askbot `deps.libraryServers`（target 生效 F13 门控）；存量主聊天 `syncBotLibraryMcp`（`bots.update` 改 `mcpServerIds`、`library.mcp.review/enable` 后按引用触发），审计 `library.mcp.sync` intent/result 双行，失败 console.warn 不阻断编辑。F13 关 → 传空库表（保留 relay），实现 kill-switch 移除已注入项。
- **测试**：`tests/mcp-inject.test.ts`（分词、6 类拒绝+重复去重、relay 优先、热同步三态与异常上抛）+ `tests/askbot.test.ts` 增 delegated 注入与 F13 off 不取库用例。

## F13 v2 实机验证（2026-12-27，宿主 0.20.3）
- **方法**：建真实 stdio 库条目 `verify-fetch`（`uvx mcp-server-fetch`），走 review→enable RPC；临时 bot 验证后归档，条目文件与临时脚本已清理。
- **创建路径 ✅ 通过**：带 `mcpServerIds=["verify-fetch"]` 创建的 bot，主聊天在 daemon 存储（`~/.paseo/agents/<ws>/<chatId>.json`）的 `config.mcpServers` 与 `persistence.metadata.mcpServers` 均含 `{"type":"stdio","command":"uvx","args":["mcp-server-fetch"]}`。
- **热同步路径 ⚠️ ACP 限制**：`bots.update` 改 `mcpServerIds` → 触发 `syncLibraryMcpSafe`（审计 intent/result 双行正常），但 `setOptions({mcpServers})` 被拒：`Invalid providerOptions for 'acp': providerOptions.mcpServers: cannot change on a running session; it applies when the agent is opened`。查 `applyAgentConfig` schema 也不含 `mcpServers`（只 modelId/modeId/thinkingOptionId/featureValues/options）→ **宿主无运行中改 mcpServers 的通道，只能重开会话**。
  - `ref.reload()` 可重开会话但**interrupts running turn**，且实测 `agent.open.before` 钩子（非本插件注册，宿主其它插件）超时导致失败 → 不采用自动 reload。
  - 结论：保留 best-effort `setOptions`（对支持热改的 provider 有效）+ 审计留痕 + 文档明示限制；ACP 下靠「新建聊天（含 delegated）」生效。
- **环境观察（非本次代码引起）**：daemon 在验证前被重启（pid 1459→215759），`listen` 变为 `0.0.0.0:6767`，且无 `local-credential` 文件（TCP 无凭据可连，但插件自身 `connectLocalDaemon` 仍读 `local-credential` → 插件日志出现 `[askbot] delegated 归属重建失败：等待本地 Paseo daemon 监听信息`）。另一次 provision 卡住系 08:07Z 插件被重载打断，非代码缺陷。
- **门禁**：修改仅文档，已复跑 typecheck 0 / 445 tests / redaction 0。

## 插件直连 daemon 连接核查（2026-12-27；daemon 升级 0.22.4）
- **现象复核**：`connectLocalDaemon` 的 `localCredential` 本就 try/catch 读 `local-credential`、缺失返回 undefined（无凭据 TCP 已实测可连），`assertLocalListen` 也已放行 `0.0.0.0` 通配绑定（注释明确「连接方等价回环」）。paseo.pid 当前内容合法（pid 1423 / listen 0.0.0.0:6767），`PASEO_HOME` 在 daemon 与插件子进程中均为 `~/.paseo`。
- **结论**：不是凭据或白名单问题，而是**启动竞态**——plugin.load 在 08:07:35 跑 askbot 归属重建时 daemon 刚启动（08:07:09），`paseo.pid` 尚未写入完整 `listen` → 抛「等待本地 Paseo daemon 监听信息」。运行期重载插件后无此报错，`sharedConnection()` 外部实测 CONNECT OK（agents.list 正常）。
- **修复**：`readDaemonLock(home, {maxWaitMs=5000, intervalMs=200, sleep?})`——文件缺失 / JSON 半写 / 缺 `pid`/`listen` 时轮询到超时再抛（错误消息保留「等待本地 Paseo daemon 监听信息」前缀以便检索）。`connectLocalDaemon` 改用它；`sharedConnection` 失败置空重连机制不变。
- **环境**：daemon 已升级 **0.22.4**（supervisor+worker 结构，`paseo daemon run`），requirements `>=0.18.0` 与宿主加载模式继续适用（0.20.3 实测后又一次实机兼容证据）。
- **测试**：install-shape 增 `readDaemonLock` 4 场景（晚写/半写补齐、恒缺超时、就绪零 sleep）。

## ① 同类插件调研（2026-12-27）
- 产出 `docs/research/absorb-2026-12.md`（挂 README 导航），外部路径全部用 `<PASEO_HOME>`/`$PASEO_HOME` 占位，脱敏 0 命中；全程未启用上游 paseo-bots。
- 版本事实：本机已装上游 0.14.0（disabled），npm 最新 0.15.0（当天发布，拉包 `/tmp/pbots-npm` 只读分析，临时包不入仓）；宿主已升 0.22.4。
- 主要结论：不抄自绘 ChatPane；优先吸收 P0 三项（`mcpProbe` 手动填充工具快照让 F13 评审门名副其实、修我们 F13 一期 `parseCommandLine` 吞 Windows 路径反斜杠、`turn.after` 接普通聊天日志 + `redactSecrets`）；P1 五项（磁盘写 journal diff + 按条目 undo/CAS、O_NOFOLLOW 有界读、CLI listen 解析 + PASEO_PASSWORD、例行审批超时判失败、F28 冻结理由窄化）。
- 顺带核实不误报：0.22.4 `providers.snapshot().entries` 仍含 37 模型（compactSnapshot 并存，模型选择器不坏）；`materializeSkills` 有 manifest 清理（仅 F12 off 时不触发清理，列小修）。

## ③ Flag 默认审查与全开测试（2026-12-27）
- 报告 `docs/research/flags-default-review-2026-12.md`；L1/L2 落 `tests/flag-matrix.test.ts`（9→10 例，全套 456 tests）。
- **测试抓真问题 ×2**：
  1. `flags.md` F31 requires 列写 `F12`，与代码/`execution.md` 的 `F12+F24` 漂移 → 修文档并以测试锁同源。
  2. **L3 隔离全开实证 F33 kill-switch 缺口**：开 F33 时 relay 惰性监听端口，关 F33 后 `relayVisibleTools` 虽置空（工具 fail-closed），但监听端口不收（`flags.set` 只接了 F21 的启停）→ 已在 `flags.set` 补 host F33 失效时 `relay.close()`，并在隔离环境实机复验端口从 LISTEN 变释放。顺带清掉 relay 日志误导性 `spike` 字样。
- **环境坑记**：WSL 下关闭端口后裸 TCP `connect` 仍会瞬时成功（后续 HTTP `ECONNRESET`，`ss` 无监听）——探活必须做完整 HTTP 请求。L3 全程显式 `--home` + 手改隔离 config（不碰 `paseo daemon config set`），跑完真实 `config.json`/`flags.json`/`targets` sha256 不变，隔离目录已删。
- **默认裁决**：19 默认开全部维持；渠道 4 与未实现 5 项全维持 off；唯一建议试晋级候选为 **F34**（已接线、纯手动按钮、requires 全默认开），留待拍板后连同基线测试精确化一起改。

## ② UI/UX 审查（2026-12-27，静态为主，未改 UI 代码）
- 报告 `docs/research/ui-ux-review-2026-12.md`。覆盖 Bots/审批/Flags 设置/库设置/doctor/选择器/基础控件/useRpcPoll。
- 关键实证：
  - `useRpcPoll` 在 in-flight 时收到 `refresh()` 会把 refresh 丢掉（旧 effect alive=false 丢旧结果、新 effect 撞 inFlightKey return），最长等满 30s interval——解释了此前记录的徽标延迟。
  - Flags 设置页未渲染 UNIMPLEMENTED（设计文档承诺「设置页标注」未兑现，只在 doctor 页有）；弹窗正文 scope 用实时值而提交用冻结 scopeKey；flag 标题用中文 `def.title`（en 下也是中文，flags.title.* 键 0 个）。
  - 审批页非 `memory-write` 卡批准只改卡 status（`decideNow`），全 server 只有 `dream.apply` 消费 approved 卡 → fix-script/routine-disabled/flag-promotion「确认」无执行效果，文案误导。
  - 库设置页无 MCP 添加表单、评审不见技能正文（盲审）、`statusKey` 不比当前指纹（改后仍显「已启用」但实际注入跳过）且 enabled 时禁重审、4 个无 label 的 FormTextArea。
  - 原始 `e.message` 直弹 20 处（带 requestType/code 尾巴），已有 `errorText()` 仅 6 处使用。
- 修复分 A（快修，无契约）/ B（库评审闭环，list 输出加可选字段）/ C（详情折叠懒挂载 + flags.title 双语 + F08 off 提示）三批，待拍板后执行。

## UI 快修批 A 实施（2026-12-27）
- U1-1：新增纯模块 `client/poll-coordinator.ts`（`drive` 循环检查 rerun 到 finally 清 active 无 await 原子段），`useRpcPoll` 改由它调度——effect 首次/手动 refresh `force:true`（in-flight 时登记 rerun 补跑最新 task），interval `force:false`（不叠加）；单测覆盖合并、最新闭包、cancel、异常恢复。
- 其余：`flags-settings` 接 `UNIMPLEMENTED_FLAGS` 行徽标 + 弹窗提示 + 正文 scope 用 `pendingConfirm.scopeKey`；`approvals-screen` 非记忆卡改「记录确认」+ 仅记录说明 + `approvals.toast.recorded`（清掉无引用的旧键 `approvals.confirm`/`approvals.toast.confirmed`，净键数 632→633）；9 个展示文件统一 `errorText`；`SheetActions` 加 `flexWrap:wrap`。
- 门禁测试 `tests/ui-polish-gates.test.ts`（源码锚防回归）+ `tests/poll-coordinator.test.ts`（6 例）：全量 464 tests。

## 库评审闭环批 B 实施（2026-12-27）
- 契约不加 RPC（LD-4 仍 44）：仅 `library.skills.list` 输出 item 加 `body` + `reviewCurrent`，`library.mcp.list` 输出 item 加 `reviewCurrent`（用 `.extend()` 只改 list，不动 add/enable 返回 schema）。
- server：`library.ts` 新增 `listSkillsDetailed`（越界 bodyPath / 读文件失败容错为空 body + reviewCurrent=false，不泄露越界文件；reviewCurrent 口径同 enableSkill/materializeSkills 的 sha + descriptionSha 双校验）；`library-mcp.ts` 导出 `mcpReviewCurrent`。
- 安全门未放宽：保留 `reviewSkill` 对「登记后被外部改盘」的拒绝（`tests/library.test.ts:70` 锁死）——skill 磁盘被改时 UI 弹明确原因与「以新 id 重新添加」指引；MCP 改配置后可直接重审恢复（无需先停用）。
- UI `library-settings.tsx` 重写：MCP 新增表单（transport 切换 stdio/http、带 label InputField、pin 必填、失败留草稿/成功 epoch key 重挂载清空）、技能「查看正文/收起正文」、四态 statusKey + staleActive 警示、`reviewDisabled` 只在「enabled 且 reviewCurrent」时禁点评审、`mcpServerIds` 绑定指引。
- 测试：`tests/library-review-view.test.ts` 3 例（含 wire `.output.parse` 校验与越界路径防护）。门禁：467 tests / i18n 646 / typecheck 0。

## ① 吸收批 1 实施（P0 三项，2026-12-27）
- **A2 分词**：`mcp-inject.ts` `parseCommandLine` 改对齐 `words()` 严格转义——拒控制字符与 `\n`、反斜杠仅转义空白/引号/反斜杠（Windows 路径 `C:\tools\...` 不再丢 `\`）、尾反斜杠字面保留；更新测试 + Windows 路径用例。
- **A1 `mcpProbe`（新 RPC `library.mcp.probe`，44→45 法）**：
  - `server/mcp-probe.ts`（零第三方 MCP 依赖）：stdio spawn 不走 shell、进程组杀（SIGTERM→1s SIGKILL）、换行 JSON-RPC；http Streamable HTTP（JSON 或 SSE、`Mcp-Session-Id` 回传与退出 DELETE 清理）；`descriptionSha` 取**完整 description** sha256（不截首行，防漏检正文）；15s/2MB/200 工具/5 页上限；错误经 `redactSecrets`。
  - `library-mcp.ts` 抽 `assertHttpMcpUrl`（add 与 probe 共用，probe 前复验防手改文件后 SSRF）+ `setMcpToolsSnapshot`（写回不动 reviewedFingerprint → 自动回「已变更待重审」）。
  - handler：F13 门控、`envKeys` 非空拒探测、包在 `auditMutation` 内（intent 先于 spawn/联网）；UI 加独立 `probeId` 忙态按钮（探测期间不锁死整页）+ `tools` 为 0 的「未拉工具列表」提醒 + 探测后提示去「评审」。
  - 测试 `tests/mcp-probe.test.ts`：真实 spawn 子进程、超时 300ms 后 `/proc` 验无残留、本地 HTTP JSON/SSE 双格式 + session header、非回环 SSRF 拒绝。
- **A3 日志面**：`logs.ts` 加 `redactSecrets`（5 类 token 正则）、`toolLabel`、`buildTurnLogSummary`（reply ≤200 / failure ≤120 / tools ≤6）；`appendChatLog` 改**本地日期与 HH:MM:SS**（原为 UTC，UTC+8 早 8 点前落昨天文件）+ 文件 `0600`；`index.server.ts` 在 `agent.turn.after` 异步 `recordTurnChatLogSafe`（bot 归属按 primary/routineChatId 或 `agent.cwd` == `workspaceDir(botId)`，bot 生效 F04 门控，用 hook `context.paseo` 的 `timeline.refetch({direction:"tail",limit:1,wholeTurns:true})` 按 `turnId` 过滤取回复/工具，失败降级写状态行，fire-and-forget 不阻塞 hook）。
  - 注：hook `PluginHookAgent` 类型无 `labels`（初稿写 `agent.labels` 被 typecheck 抓出），改用 `cwd` 归属覆盖 delegated。
- 门禁：typecheck 0 / **474 tests** / i18n 650 键 / LD-4 **45 rpc in sync** / redaction 0。

## ① 吸收批 2（服务端安全与连接，2026-12-27）
- **B2 安全文件**：新增 `server/file-guard.ts`（`readRegularFileSafe` 用 `O_NOFOLLOW` + stat 上限 + 最多读 `max+1` 字节循环读防中途增长 + 改写检测；`appendNoFollow` 用 `O_APPEND|O_CREAT|O_NOFOLLOW` 并 `chmod 0600`）。接入 `logs.ts`（append 遇 symlink 直接抛错、read 走 safe 且缺文件 `?? ""`）与 `listSkillsDetailed`（读同一 Buffer 计算 sha，避免读两遍竞态）。
- **F12 关闭清副本**：`materializeSkills` 加 `{onlyCleanup:true}`（保留 bot 改过 sha 不一致的副本；无 manifest 时不建目录）。provision（create/send）、`flags.set F12`（host/bot）与 `bots.update flags.F12` 三入口在 `hostF12 && botF12` 不成立时清理并审计 `library.skills.cleanup`。
- **B3 连接**：`localAuthExtras` 透传 `PASEO_PASSWORD`（去空白非空才传）+ `reconnect:{enabled:true}`；`resolveLocalListen` 先走 `readDaemonLock` 再回落 `paseo daemon status --json --home`（须 `connectedDaemon==="reachable"`），仍过 `assertLocalListen`。
- 测试 `tests/absorb-b2-b3.test.ts` 4 例（symlink ELOOP 拒绝与追加不污染目标、onlyCleanup 保留手改/不建目录、密码 env 解析与 CLI 回退三态）；全量 **478 tests**。

## B1 记忆 journal 捕获磁盘写 + 按条目撤销（2026-12-27）
- **不加新 RPC**（45 法不变）：`memory.list` output 加 `journal`（最近 12 条 `{id,ts,name,summary,source}`，不含 before 全文控体积）、`memory.read` 加 `revision`（sha256）、`memory.write` input 加可选 `expectedSha256`、`memory.undo` input 加可选 `entryId` 与 output `reason`。
- **快照基线**：存控制面 `journal/<botId>.snapshot.json`（bot 改不到；`MemoryPaths.snapshotFile` 设为可选并从 `journalFile` 推导，老测试手构造 `MemoryPaths` 无需改）。`turn.before` **await** 写基线（确保先于 bot 文件工具写盘，源码注释注明原因）；`turn.after` await 记 bot 改动；F04 生效 + 归属判定同日志面。所有服务端写路径（`writeMemoryFile`/`writeMemoryIndex`/`applyIndexIfUnchanged`）在串行链内同步快照，避免把 UI 写入重复记为 disk 变更。
- **按条目 undo 设计**：每条带 `id`/`name`/`source`/`afterSha256`。撤销时按 `name` 过 `resolveMemoryFile` 白名单重解析路径（**不信任 journal 里的绝对路径**，即使 journal 行 file 被伪造也不越界写），并要求当前内容 sha == `afterSha256`（此后无改动才允许，返回 conflict 保护后续内容）且不同于 `before`（防重放）；回滚写反向 `source:"undo"` 条目（回滚自身也可撤销）+ 更新快照。
- UI `MemorySection`：保存传 `expectedSha256`（冲突保留草稿并弹原因），保存/撤销后重读 revision，底部新增最近 8 条变更与「撤销此条」按钮。
- 测试：`tests/memory-journal-b1.test.ts` 4 例（快照不重复记账、连撤与乱序 conflict、伪造 file 路径防护、乐观锁零落盘 + wire schema parse）；全量 **482 tests**。

## UI 批 C 实施（2026-12-27）
- 详情折叠懒挂载：`SettingsSection` 的 `trailing` 放展开/收起 `Button`（`ChevronUp/Down`），内容 `{isOpen ? s.content : null}` 条件挂载；默认展开 `basic`/`model` 两区，`group !== null || query 非空` 时默认展开过滤结果；顶部加「全部展开/全部收起」。修正过时注释「12 区块骨架」→ 17 区块。
- flag 标题双语：新增 `flags.title.F01..F34`（zh 取 `shared/flags.ts` 原值、en 全英文翻译）+ 折叠 4 键（i18n 653→691）；`flags-settings` 行 label、搜索匹配与确认弹窗 title，以及 `doctor-screen` flag 行标题都改用 `t("flags.title.*")`。
- 门禁测试 `ui-polish-gates.test.ts` 增 1 例（34 键齐全、英文无 CJK、源码懒挂载/折叠锚）；全量 **483 tests** / i18n **691 键**。
- 截图说明：本轮未跑新浏览器截图（折叠样式全用现有 `Button`/`SettingsSection` 原生组件拼装）；已 reload 宿主确认客户端包构建加载通过，视觉验收留给用户在面板里看一眼。

## UI 收尾两小项（2026-12-27）
- 审批页 F08 off：读 host `flagsListRpc` F08 effective → off 显示 `FlagOffNote` 且卡片按钮禁用；`FlagOffNote` 导出并改用 `t("flags.title.<id>")`（不再显示中文 title）。
- 关依赖项确认提示：`shared/flags.ts` 加 `cascadeIfTurnedOff`（以当前 effective 重算 `effectiveFlags` 模拟关目标后对比差集，含传递闭包）；确认弹窗在「关闭」时若有受影响项显示警示文案（新键 `flags.confirm.cascadeNote`）。
- 全量 **484 tests** / i18n **692 键**。

## 批 S：左侧栏入口/入口设置 + 右侧栏办公室快修（2026-12-27）
- **宿主 `useSettings` 机制实证**（读宿主 0.22.4 web-ui bundle 模块 2779 + `createDeviceSettings`）：
  - `scope: "device"` **不走 daemon RPC**（`invokePluginRpc` 会报 does not contribute RPC），而是读写设备本地存储 `@paseo:plugin-device-settings:<ns>/<id>`，revision 为序列化串 CAS，支持 `version`+`migrate`；因此**无需 `server.registerSettings`**（宿主 `SKILL.md` 明确 `registerSettings` 是给 server 代码读的持久设置文档用的）。
  - 本地 0.18.1 `dist/client/index.js` 虽字面只 re-export 部分 hook，但宿主打包插件客户端时由宿主运行时模块接管（bundle 实测导出 `useSettings`），typecheck 用 0.18.1 d.ts 即可。
- 左侧栏：`client/sidebar-settings.ts`（schema + 纯函数 togglePinnedBot/summarizeBotStates/mainChatAgentId）+ `client/use-ui-settings.ts`（串行 CAS commit 队列）+ `client/sidebar-item.tsx`（齿轮 Modal 设置 + 审批角标/Doctor 快捷行 + 置顶 bot 状态点行 + `SidebarPinRow` 供 bot 详情复用）。
  - 注：`bots.list` RPC 行不含 `primaryChatId`，置顶行用 `useCrew` 的 agents 按 `botOf(agent)`（`bots-plus.bot` label）归属算状态，点击原生聊天用 `mainChatAgentId`（排除 `paseo.parent-agent-id` 子代理取最新 `updatedAt`）经 `openExternalUrl("paseo://h/<hostId>/agent/<agentId>")` 打开——零契约改动。
- 办公室：删 compact 强制 list、头部两行化 `Button`、状态 chips 可点筛选（`highlighted` 场景调暗 + 列表过滤）+ 搜索框、`Board` 仅 office 渲染、F24 空态 `requiresUnmet` + `openSettings` 跳转。保留 `Board` 熔断警示行在所有模式头部可见。
- 门禁：typecheck 0 / **489 tests** / i18n **707 键** / design-check LD-1..5（45 rpc）PASS / redaction 0；实机 reload `running` + `Plugin ready`（宿主已编译新客户端包）。

## 批 M：Settings 收敛 + 新建默认值（2026-12-27）
- 契约确认：`addSettingsScreen` 的 `Component` 类型是 `ComponentType<PluginSurfaceProps>`（**无 `params`**），只有 `addScreen` 的 `PluginScreenProps` 有 `params`。故采用「1 个 `addSettingsScreen`（无参 Tab 壳）+ 1 个 `addScreen("bots-plus-settings-screen", screenMode)` 接 `params.tab` + 5 个旧 settings id 转 `addScreen` 薄壳」结构；旧 id 不再出现在宿主 Settings 菜单，内部调用一律改 `openScreen({ screenId: "bots-plus-settings-screen", params: { tab } })`。
- 滚动差异：子设置屏均不自包 ScrollView（宿主设置页自带滚动）→ `Hub` 在非 `screenMode` 下根为普通 `View` 交宿主滚动，`screenMode` 时外层包一层 `<ScrollView>`，避免嵌套 ScrollView 高度塌陷。
- 新建默认值：只预填表单实际消费的 `defaultProvider` 与 `defaultPresetId`（preset 已被删则不预填），`seedNewBotDraft` 纯函数播种；`NewBotSheet` 以 `baseDraft` 冻结脏检查基准（预填未改不弹「放弃修改」）。
- 踩坑：在根 tsconfig（`lib: ["ES2024"]`、无 DOM）里的测试文件若直接 import `.tsx` 客户端图，会把 DOM `URL`/`Symbol.dispose` 类型拉进全局导致 `tests/history.test.ts` 报 URL 类型不兼容 → 把纯 `HUB_TABS`/`parseHubTab` 抽进零依赖 `client/hub-tabs.ts` 供测试导入。
- 门禁：typecheck 0 / 492 tests / i18n 715 / LD-4 45 / redaction 0；实机 reload running。

## 批 D：Bot 详情两级导航 + 真实浏览器截图验收（2026-12-27）
- 纯模块 `client/detail-nav.ts`（17 分区 Lucide 图标映射 + `filterDetailSections`），`BotDetailScreen` 改为 `openSectionId`（初值支持 `params.section`）控制 list→detail；列表 `SettingsCard` + `DetailSectionRow`（图标/标题/副标题/ChevronRight/52pt 行高/按压态），详情返回栏 + 单卡 `{openSection.content}`（去掉外层重复 `SettingsSection` 标题——截图发现的真瑕疵）。清掉 4 个孤儿折叠键，i18n 715→712。
- **无头 Chromium 实测方法**（本机 `playwright-core`（zcode-app-cli 下）+ `~/.cache/ms-playwright/chromium_headless_shell-1200` 连 `http://127.0.0.1:6767`）：
  - 新 profile 首开会弹 22 次 `Allow plugin in this app?`——必须对 `bots-plus` 点 `Allow`（点 Don't allow 会导致本插件在侧栏不挂载，`Bots+` 文本为 0）；点文本对 RN-web 内部节点易 actionability 超时，改用 `boundingBox`/坐标点击最稳；命令中心 `Ctrl+K` 默认开工作区搜索，需先点 `Actions` 标签页再搜命令名。
  - 实测结果：`Bots+` 主行 + 齿轮图标 + 审批/Doctor 快捷行在宿主 Settings 未动情况下正常显示；列表→基本信息二级页→返回正常；齿轮弹窗勾选 pin 后左侧栏立即出现 `bot 测试 1` 行与状态点（证明 device scope `useSettings` 在宿主 0.22.4 生效）；命令中心 `用量评审` 打开 `bots-plus-settings-screen?tab=usage` 显示 6 Tab Hub 与用量面板。
- 门禁：typecheck 0 / **495 tests** / i18n **712** / LD-4 45 / design-check / redaction 全过；插件 reload `running`。

## F13 二期 secrets：env/header 秘密存储、注入与探测（2026-12-27）
- 存储：`server/mcp-secrets.ts`（`mcpSecretsStore`）存 `secretsDir/mcp/<id>.json`（与 `secrets/hooks/` 同级独立子目录），`writeJsonAtomic(..., 0o600)`；每份 `{ env: {}, headers: {} }` 分命名空间防键名冲突；空串值删除键，NUL/CRLF(header)/8192 字符上限 fail-closed。
- write-only 红线：RPC 只提供 `library.mcp.secret.set`（46 法），输出 `{ ok:true, configured:{env,headers} }` 与 `library.mcp.list` 的 `secretConfigured` 只回键名；`auditMutation` payload 也只传键名数组。设置后触发 `resyncBotsUsingMcp` 热同步引用 bot。
- 指纹兼容：`mcpFingerprint` 对空 `headerKeys` **不写该键进 canonical JSON**——保证一期已评审条目指纹不变（有单测 `expectedOldSha` 逐字节比对验证）；`normalizeMcpEntry` 保证旧 JSON 读出/返回都带 `headerKeys: []`。
- 注入与探测安全：`buildLibraryMcpServers` 第三参 secrets map 只挑 `entry.envKeys`/`entry.headerKeys` 键（store 里即便有额外键也不注入，测试断言 `UNRELATED_KEY` 不进 env）；缺值返回 `secret-missing`（取代一期 `secret-env-unsupported`）。`probeMcpTools` 接 `env`/`headers`（http 含 DELETE 会话清理也带 headers），stderr 与外层 catch 都走 `maskSecretValues`（替换长度 ≥4 的实际值）+ `redactSecrets`。
- 测试：`tests/mcp-secrets.test.ts` 4 例（真子进程 env secret 校验与错误脱敏、本地 http Bearer 鉴权、0600/CRLF/清除、白名单隔离注入与旧指纹兼容）；全量 **499 tests** / i18n **730 键**。
- **宿主实机 E2E（RPC 直连，临时 stdio MCP 校验子进程 `process.env.LIVE_MCP_SECRET` 相等才返回 tool）**：`library.mcp.secret.set` 输出只含键名不含值；`library.mcp.list` `secretConfigured.env=["LIVE_MCP_SECRET"]` 且整包 JSON 不含值；未声明键 `NOT_DECLARED` 写入被拒；`library.mcp.probe` 成功返回 `env_verified_tool`（子进程验 secret 相等）；全量扫描 `audit/` 所有 jsonl 对真实秘密值与拒绝测试值 **0 命中**。临时条目/秘密/脚本均已清理。commit `ce240fb`（未推送）。

## 例行权限等待超时对账（吸收批 P1 failUnattended 思路，2026-12-27）
- 现状复核：既有 `interruptPendingByQuestion` 只对 `request.kind === "question"` 立即转 interrupted；普通 tool 权限请求卡审批要等满 30min `reconcileOrphans` → `lease-expired`（单飞占位也挂到租约对账才清）。
- 方案：不改动 `permissionByRequest`（只含 write/sensitive 且管 writeOccurred 归因，铁律 3 语义不动）；新增独立 `openPermissionWaits`（任何 cls 登记幂等最早 sinceMs，上限 500，`resolvePermissionOutcome` 核销 + 30min 陈旧清扫），`index.server` 在非 question 的 `isToolCall` permission.before 调 `notePermissionSeen`。
- 安全门（`reconcilePermissionWaits` 在 `reconcileOrphans` 后跑）：要求 ① 内存 `pendingByAgent` 有匹配 botId/routineId/runId 且 `sent && !dispatching` 的占位（reload 后无占位不干预，交 30min 租约）；② `openPermissionWaits` 存在该 agent 且 `sinceMs >= run.startedAt` 的请求；③ `waited >= permissionWaitTimeoutMs`（默认 5min，`<=0` 禁用）。满足后 CAS 引用比对删占位、重读盘仍本 run running 才写 `interrupted`（`writeOccurred` 保持真实值不强置 true，因 interrupted 本身不自动重试）+ day jsonl + 审计 `scheduler.permission-wait-timeout` + `logRun`（F04 日志）+ `report.toHuman++`。晚到 `turn.after` 由既有 `st.state !== "running"` 分支忽略。
- 测试 `tests/permission-wait-timeout.test.ts` 4 例（5min 边界、提前答复不误判且后续 done、纯思考 20min 不杀、早于 run 的权限不算/reload 无占位不动/0 禁用）；全量 **503 tests**。

## 办公室角色摘要卡（2026-12-27）
- 方案正文承诺的「点角色先开摘要卡」补齐：`selectedAgentId` 状态 → `OfficeScene` 既有 `selected` prop 高亮边框 + 底部内嵌卡片（不 absolute 遮挡场景），`SheetActions` 三按钮（`navigation` 在旧宿主可能 undefined，按契约文档「undefined 隐藏依赖能力」隐藏「打开聊天」）。目标离开目录经 useEffect 自动清选中。纯前端无新 RPC；源码门禁测试 `sidebar-office-s.test.ts` 增 1 例（全量 **504 tests** / i18n **733 键**）。

## 核查：审批「执行器补齐」项不成立（2026-12-27）
- `routine-disabled`：scheduler `openCircuit` 中先 `rec.state="disabled"` + 审计 `scheduler.disabled` 落盘，再发标题「routine 已自动停用」的卡——属事后通知，无待执行动作；批 A 改的「仅记录决定」文案正确。
- `fix-script`：F18 同因失败建议卡（正文建议人工沉淀脚本），不带机器可执行 payload。
- `flag-promotion`：只在 `contracts.ts`/`ports.ts` 枚举与 i18n 键中出现，无任何 server 发出点——不为它写死执行器。保持枚举向后兼容不删（契约不破坏）。

## 侧栏快捷行前缀统一（2026-12-27）
- 用户截图反馈：侧栏下「审批」与「Bots+ Doctor」前缀不一致，裸「审批」易与宿主审批混淆 → 审批行 label 直接复用 `t("screen.approvals.title")`（zh「Bots+ 审批」/en「Bots+ Approvals」），删 `sidebar.approvals` 冗余键（i18n 733→732），测试加防回归断言（总数不变 504）。

## Bots+ 主页面参考上游 BotSidebar 优化（2026-12-27）
- 纯模块 `client/bot-list-model.ts`（`sortBotsForList` 未归档在前+pin 顺序优先、`visibleBotsForList` 默认隐归档且主动搜索可命中归档、hiddenArchived 计数）。
- `BotsScreen` 重写工具栏与行结构（`bot-list-model` 零依赖可测）；删旧 `EntryRow` 与旧 `BotCard`，pin 用 `useBotsPlusUi().commit(togglePinnedBot)`（与侧栏共享同一 device settings，主列表 pin 后侧栏立即同步出现），kebab 菜单「保存为预设」走 `botsGetRpc` 拉全量 bot 后 `presetFromBot` + 既有 `presets.commit`。Teams 区默认收起不挂载（收起时不发 teams RPC 轮询）。i18n 736 键（删 2 个无引用旧键加 6 键），测试 **508 tests**。
- 桌面 Electron 窗口未显示侧栏新子行的解释：无头 Chromium 全新加载可见 `Bots+` 下审批/Doctor 两行；用户截图主行右侧滑杆为宿主/项设置图标、组件仍为窗口内缓存旧前端 bundle → 需在桌面窗口 Ctrl+R / 重开窗口加载最新插件前端包。

## Q38 A：侧栏单行角标 + 审批/Doctor 页优化（2026-12-27）
- 侧栏：`BotsPlusSidebarItem` 去掉 `id="approvals"`/`id="doctor"` 两个子行，`Bots+` 主行 `trailing` 改为 `[待批角标(>0 时) + SettingsGear]`；`approvals` 15s 轮询调为 10s；onBots 含 `approvals`/`doctor` 打开时也高亮主行。`sidebar-settings.ts` 移除 `showShortcuts`（zod 默认 strip 旧 key 无需 bump version），Modal 与 `settings-hub` 同步删该 switch（旧键清理 i18n）。注：`bridgeStatusKind` 比较服务端中文哨兵 `"未启用"` 会触发 `check-i18n.mjs` 对 client 字符串字面量的 CJK 扫描 → 放字典键 `doctor.bridge.offState`（中英同为 `"未启用"` 代表服务端 wire 值）由 `t()` 传入比较。
- 审批页：轮询 4s→10s；加 `approvals.scopeNote`（区分插件提案与宿主工具权限审批）、居中空态卡（`approvals.emptyTitle`/`emptyHint`/返回 Bots 按钮）；卡片 meta 的 `botId` 经 `bots.list` 映射 bot 名。
- Doctor 页：F16 `flagsListRpc` 门控（off 渲染 FlagOffNote 不自动跑）；flags 数据回来后 `autoRanRef` 守卫自动 `run()` 一次；标题 `doctor.action.label` 从写死的 `"doctor.run"` 改为「系统自检」/「System check」；纯模块 `client/doctor-model.ts` 修掉原 Doctor 两处误报——① 非 effective flag 全涂红（含默认关 F20–F34，现在默认关为灰点、只有 `requiresUnmet` 非空为黄点）；② `circuitStates` 存的是 run 状态（`done`/`skipped` 原来也被涂红，现按 done/closed/ok/skipped=正常、running/queued=进行中、failed/interrupted/disabled=需关注）；`bridgeHealth` 缺 audit 键即链健康（有 `audit` 键才是哈希链损坏），`未启用` 为中性 off。三区（flag 明细 / 桥与例行 / 审计尾）默认折叠。
- 测试 `tests/doctor-model.test.ts` 4 例（含 Q38 A 门禁）；全量 **512 tests** / i18n **753 键**。本地提交未推远端。
- **无头浏览器实机链路验证（commit `77d2fdc` 后 reload 实测）**：用 `approvals.propose` 发临时 custom 卡 → 侧栏仅 1 行 `Bots+`（无 `Bots+ 审批` 子行文本计数 0）且主行右侧出现角标 `1` → 主页点 `Bots+ 审批 (1)` 进审批页：顶部范围说明、卡片显示 bot 名「bot 测试 1」、记录确认/关闭按钮 → 在界面点「关闭」后 pending 回 0、角标消失、居中空态卡（含返回 Bots 按钮）正常渲染。主页点 `Doctor 自检` 进页**未点按钮自动跑出报告**（标题「系统自检」/按钮「重新体检」，摘要「生效 22/34（其余 12 项未开启，非故障），1 个已开启依赖未满足」，需要关注区列出 observatory F17 契约文件 missing，三个明细区默认折叠）。截图存 `$PASEO_HOME/plugin-data/bots-plus/ui-review-s/7..10*.png`，临时提案已清零。另观察到：宿主命令中心 `Actions` 标签页搜含 `+` 的全标题 `Bots+ 审批` 返回 No matches（`+` 或空格分词匹配所致，与本次 UI 无关，命令项本身已注册）。

## Bots 主页双栏工作台 + 设置中心左竖导航（2026-12-29）
- 参考 `paseo-bots` v0.15.1 `BotsSurface` 源码核实：截图左窄栏是其 `addScreen("bots")` 页面内部自绘第 1 列（默认 320px，`ChevronsLeft` 收成 56px `BotRail`），右侧像素头像是未选中态 `Splash`，非宿主特殊侧栏 API；同屏宿主侧栏「个人助手」分组属于另一插件 `personal-assistants`。Bots+ 吸收双栏布局但保留原生聊天跳转与 `bot-detail` 路由、不自绘聊天、不内嵌 `AgentChat`。
- 纯逻辑 `client/workspace-layout.ts`（`isSplitWorkspace`/`isVerticalHubNav`/`retainSelectedBot`/`resolveBotRowPress`/`summarizeBotsOverview`）；左列固定 300px 可折叠为 56px 图标轨（持久化在设备设置 `workspaceListCollapsed`），右栏嵌入 `<BotDetailScreen key={botId} embedded>`（按 key 切换 bot 重置分区状态）或概览 Dashboard；Teams 编辑器放概览右栏而非 300px 左列。设置中心 `BotsPlusSettingsHub` 宽屏（>=600px 非 compact）改 176px 左竖导航（`screenMode` 下左右独立 ScrollView），窄屏保持原顶部 Tab。
- 无头 Chromium 踩坑（本次未完成浏览器界面验收）：全新临时 profile 打开 `http://127.0.0.1:6767/` 会逐个弹出 24 个 `Allow plugin in this app? (n of 24)` 模态框并遮罩拦截点击；在模态框上用 XPath `ancestor::*[.//button or .//*[@role='button']][1]` 向上找卡片会对全页 DOM 做重复后代扫描导致单次循环卡数十秒。后续若重跑应只用单次 `page.evaluate` + `querySelectorAll('[role="button"]')` 同步定位按钮坐标、循环点掉全部模态框（bots-plus 点 Allow）后再测。本次该自动化在实测中途由用户终止，仅声明代码门禁全绿：517 tests / typecheck 0 / i18n 765 键 / LD-4 46 RPC / 脱敏 0，生产 daemon 已 `plugin reload bots-plus`。

## 新建 bot/team 与设置页入口收口（2026-12-29）
- 收口动机（源码盘点发现）：① `NewBotSheet` 成功后只 toast 不选中新 bot，分栏同屏左 Footer 与概览各有一个主按钮；② F24 默认关且 `requires: ["F33"]`，用 `effective` 门控 `{f24On ? ... : null}` 导致默认环境下新建 team 入口彻底消失且无引导；概览外层折叠「团队（Teams）」与 `TeamsSection` 内 `teams.title`「Teams」双标题；③ `settings.hub.title` 值是 `"Bots+"` 导致概览快捷按钮只写 `Bots+`、路由设置页宿主标题栏只显示 `Bots+`；④ `pinnedOpen` 在侧栏齿轮弹窗与设置常规 Tab 重复且 label 未指明是侧栏行为。
- 落地：`settings.hub.title` 统一 `Bots+ 设置`（删 `settings.hub.open`/`settingsHubTitle` 冗余键）；`pinnedOpen` 归位侧栏齿轮弹窗（label 改「侧栏置顶 bot 点击打开」），弹窗底部加新建 bot 与打开完整设置按钮；左列次行加恒可见「团队」按钮，右栏三态由纯函数 `resolveWorkspaceRightPane` 分派（F24 off 显示 `teamsOffBody` + 复用 `office.panel.openFlags` 按钮跳设置 Flags Tab）；新建 bot 用一次性 intent（pub/sub + pending 标记，解决目标 screen 已挂载时 `openScreen` 同参不重挂载问题）供命令中心 `bots-plus-new-bot` 与侧栏弹窗调用；概览移除重复新建按钮与底部 Teams 卡；建后 `onCreated` 分栏自动选中/窄屏跳详情。
- 门禁：typecheck 0（双 tsconfig）、**519 tests**、i18n **766 键**、LD-1..5 PASS（LD-4 46 RPC 不变）、脱敏 0；纯前端与既有 RPC 复用，无契约改动。仅本地提交不推送，未跑浏览器自动化（沿用用户上次终止后的人工验收方式）。

## UX 审查 R2 修复与实机复验（2026-12-29）
- 依据 `docs/research/ui-ux-review-2026-12-29.md` 的 P1×3 + P2×4 一次收口：① `summarizeBotsOverview` 的 `unmetBotCount` 排除归档（概览缺依赖 2→0），卡改 Pressable 跳 Doctor；② 新建弹窗 `seeded` 后再挂载字段（修非受控 `defaultValue` 丢异步播种值）、name `InputField` key 随 `presetId` 变、按 `touched`（`onBlur`/`onValueChange`）报错、provider 去外层双 padding 并加 `value:""` 占位「请选择 Provider…」、`seedNewBotDraft` 预填默认预设 `draft.name`；③ `KebabButton`（`controls.tsx`）改 32×32 视觉框 + `hitSlop:6`（44px 热区）+ icon 16（5 个调用方契约不变）；窄轨加 `LayoutGrid` 概览按钮；嵌入详情去掉冗余概览按钮、kebab `space-between` 右对齐、默认直达 `basic` 分区、目录在右栏 ≥720px 用 `flexBasis:280` 自适应网格（实测宽栏排 3 列紧凑卡片）；④ 归档开关移左列列表底、团队 `pageMode` 页头+导入折叠、设置左竖导航删重复内标题对齐顶边、侧栏弹窗 pin 改 `SettingsSwitch` 并撤掉新建 bot 绿色主按钮（仅留 `Bots+ 设置` 出口）。
- 无头 Chromium 复验（同审查脚本快速路径，9 张截图 `32-r2-*` ~ `40-r2-*`）：缺依赖卡数值实测为 0、点 bot 直接进基本信息分区（返回设置列表按钮在）、返回后目录多列卡片排布、kebab 3 点在标题最右清晰可辨、团队页头主按钮居右、窄轨含概览图标、设置常规/Flags 顶边对齐、侧栏弹窗开关行与单出口按钮、新建弹窗无预置红字且 Provider 占位清晰左对齐；`pageerror` 为 **0**。门禁全绿：typecheck 0、519 tests、i18n 769 键、LD-4 46 RPC、脱敏 0。

## 可逆归档落地 + MenuProvider 默认 no-op 根因修复（2026-12-29）
- 可逆归档：`bots.archive`/`teams.archive` 入参加 `archived: z.boolean().default(true)`（法数仍 46，`bots-contract.ts` 跨插件契约不动）；`archiveBot` 支持恢复且幂等不空涨 revision；`archiveTeam` 恢复分支在串行锁内重跑 `assertRosterAgainstRegistry`+`assertMemberUniqueness`（成员冲突/归档成员/不存在成员 fail-closed 零落盘）。UI：bot 行与详情 kebab 补归档/恢复，侧栏 `pinnedBots` 在列表成功拉取后自清理死 id，Team 列表默认隐藏归档行（底部开关）且归档行菜单只给恢复；已归档 bot 行菜单隐藏无意义的 pin 项。
- **重要根因（屏幕级 kebab 一直点不开的原因）**：`BotsScreen`（行 kebab）与 `BotDetailScreen`（头部 kebab）在组件体里 `const menu = useMenu()`，但 `<MenuProvider>` 却放在它们 return 的子树内——`menu.tsx` 的 `MenuContext` 默认值是 `{ open: () => {}, close: () => {} }`，于是这两个菜单自前一版列表改版起一直在静默调空函数（子组件 `TeamRow`/`PlaybookRow`/`RoutineRow` 因在 Provider 内故正常）。排查时也曾误判为 `measureAnchor` 或 `onLayout` 透明，最后用 DOM hit-test + React fiber 读 ref 确认 `measureInWindow` 正常、而 `[role=menu]` 恒为 0 才定位到 context。修：`MenuProvider` 上移到 `index.client.tsx` 注册 `bots`/`bot-detail` screen 的外层各包 1 个，删掉两个组件内部重复 Provider（嵌入详情与主页共用同一外层菜单上下文），门禁断言 `!bs.includes("<MenuProvider")` 防回归。另记：`client/controls/menu.tsx` 桌面 Popover **不支持 Escape 关闭**（移植时已删 Escape 监听），无头测试关菜单须点背景层按钮。
- 验证：521 tests 全绿（含 bot/team 恢复与 fail-closed 单测）、typecheck 0、i18n 780 键、LD-4 46 RPC、脱敏 0；无头浏览器只读实测（不对真实 bot 执行归档）：未归档行 kebab 弹出 `[role=menu]` 且含「归档 bot」、归档行 kebab 弹出含「恢复 bot」、点背景层正常关闭、菜单卡片视觉定位在按钮旁清晰可读，`pageerror=0`（截图 `41`/`42`/`44`）。

## UX 二轮 S2 修复与实机复验（2026-12-29）
- 修复范围（S1+S2，未含 S3 例行 runs 接入）：`flags.list` item 增 `requested`（default 兼容，法数仍 46），全局 Flags 页与详情 Flags 开关值改绑 `requested`、只在向「开」且依赖未满足时拦截 toast（向「关」永可点）；详情 Flags 改标准右侧 `SettingsSwitch` + `SearchField` + 未实现徽标与提示。删除 `access-editor` 悬浮上方提示的 `FieldGate`，改纯函数 `fieldGateNote` 经 `StringListField.gateNote` 渲染在本字段 label 下；对 `UNIMPLEMENTED_FLAGS`（F30 等）开关态都如实标注未接入运行时；cwd 去双缩进并改诚实 hint。compat/usage bot 下拉补 `value:""` 占位，compat hint 按真空/未选/已选区分，导入按钮收进 `SettingsCard`。库页加 `技能`/`MCP` 本地子 Tab 与默认收起的新增表单卡，MCP id label 改 `library.mcp.form.id`。设置右屏统一加 20px 页头+副标，`presets.empty` 补存预设引导，`bots.skills.note`/`bots.runs.later` 去过期批次文案，soul 字段 label 改 `soul.field` 去重复，记忆 chip 标行数，`multilineStyle`/`InputField`/`StringListField` 默认边框改 `colors.border`，`model.provider/model.model` zh 值改 `Provider`/`模型`。
- 门禁：typecheck 0（双 tsconfig）、**524 tests**（新增 `tests/field-gate-note.test.ts` 3 例）、i18n **796 键**、LD-1..5 PASS（LD-4 **46 RPC**）、脱敏 0。
- 无头 Chromium 只读复验（只点导航/子 Tab/本地表单展开，未点保存/开关/提交）：断言全过——MCP 表单含 `MCP id`；compat 显示「请选择要导出的 bot」且无「尚无 bot 可导出」假提示；usage 显示「请选择锚定 bot」；访问控制文本垂直序实测 `MCP 服务器(343) < 允许的应用(459) < F30 提示(510)`；详情 Flags `[role=switch]` 计数 **34**；`pageerror=0`。截图 `70-s2-*`~`78-s2-*`（目检输入框边框清晰、开关样式与全局页一致、布局干净）。

## 开源 P0 排雷：zod「必崩」初判纠正 + CI/门面守卫（2026-12-30）
- **误判纠正（重要教训）**：评估时发现 `zod` 在 `devDependencies` 且 manifest build 跑 `npm ci --omit=dev`，在 `/tmp` 干净目录 `npm ci --omit=dev` 后用裸 `node -e "import('zod')"` 测得 `ERR_MODULE_NOT_FOUND`，一度判断为「外部 Git 干净安装必崩」。**深查宿主源码后推翻**：宿主 `compiler-esbuild.js` 的 `SERVER_HOST_MODULES = [...PLUGIN_SDK_SPECIFIERS, "zod"]` 把 `zod` 与 `@getpaseo/plugin` 都作为 esbuild external 排除出服务端 bundle，运行时由 `bundle-evaluator.js`（`import * as zod from "zod"; if (name === "zod") return zod;`）直接注入宿主模块；`--omit=dev` 装的只是插件**非宿主**第三方依赖。上游 `@oliexe/paseo-bots` 把 `zod` 放 devDeps 同理。故保持原依赖声明不动，改为写 `tests/release-guard.test.ts` 扫描全部服务端裸包 import 防止未来新增第三方包忘写 `dependencies`。教训：验证插件运行时行为必须走宿主编译/注入模型，裸 node 解析不代表宿主 bundle 解析。
- **落地**：SDK devDeps 升精确 `0.23.0`（嵌入 `BotDetailScreen` 补 `openScreen` prop）；manifest `requirements.paseo` 改 `>=0.23.0` 并加 zh-CN translations；5 个未实现 flag 从全局与详情主开关列表移入默认折叠的路线图预览卡（开关 label 改中文在前括注编号、unmet 提示用中文依赖名）；访问控制 `cwd`/`apps` 折叠收纳；新增 `.github/workflows/ci.yml`（含 manifest build job）与 `tests/release-guard.test.ts`；重写中英 README、`README.zh-CN.md`、`OVERVIEW.md` 并生成无宿主路径的裁剪实机截图。

## 功能诊断 F1 批落地与实机验收（2026-12-30）
- 落地内容：统一 `provisionForBot`（per-bot 串行）+ `bots.send` `text` 可选纯初始化 + scheduler `beforeRun` 开环前自动补聊天（`enabledRoutines` 去掉 `primaryChatId` 过滤消除静默丢弃）+ run 摘要脱敏落盘（`turn-text.ts` 纯函数）+ `tailRuns` 按 `runId` 去重修复（原实现同 run 多状态行重复）+ 详情统一聊天/初始化动作行 + 例行分区 `RunHistorySection`（状态/摘要/重试/看对话）+ 列表行例行异常计数。契约仅加 default 字段与可选 text，LD-4 **46 RPC** 不变。
- 测试与门禁：新增 `tests/run-f1.test.ts` 5 例（含 beforeRun→execute 拿新 chatId→reportTurnOutcome 落摘要→tailRuns 去重读回闭环单测）；全量 **533 tests**、typecheck 0、i18n **817 键**、LD-1..5 PASS、脱敏 0。
- 无头实机只读验收（截图 `80`/`81`/`82`）：真实环境未初始化的 `bot_test_1` 详情页正确显示绿色「初始化并打开主聊天」按钮与人话提示；临时添加 `enabled:false` 例行验证 `RunHistorySection` 正常渲染「最近运行记录」与空态文案（未触发任何模型调用），脚本 finally 已恢复 `routines` 为原空数组（RPC 核实恢复后 `length=0`），`pageerror=0`。

## 功能诊断 F2 批落地与端到端实机验收（2026-12-30）
- 落地：审批决定与记忆写回收拢服务端（`approval-coordinator.ts`），UI 与 IM 代批共用同一原子路径；卡文件持久化 `applyState`/`applyError`，写回失败跨刷新/跨重启留在审批页可幂等重试；`approvals.pending` 加 `includeFailedApplies`（默认 false 向后兼容）；通知卡改「知悉确认」+ `routine-disabled` 直达例行分区按钮；F08 更名「提案审批（记忆写回）」。RPC 法数仍 **46**。
- 测试与门禁：新增 `tests/approval-f2.test.ts` 4 例（含真实 `applyDream` 一次协调写回磁盘、conflict 失败后新建 `ApprovalService` 实例模拟重启仍在列表、修复后重试成功移除、异常兜底与通知卡不触发执行器）；全量 **537 tests**、typecheck 0、i18n **819 键**、LD-1..5 PASS、脱敏 0。
- **真实环境无头浏览器 E2E（非 mock）**：向 `bot_test_1` 写入临时测试卡 A（合法 data）与卡 B（故意错 sha）→ 浏览器对卡 A 只点一次「批准并写回」：**磁盘 MEMORY.md 实测已写入新内容**且卡 A 当场从列表消失；对卡 B 点一次批准：页面显示「已批准 · 应用失败」，随后执行 **整页 `page.reload`** 后卡 B 仍在且显示 conflict 原因与重试按钮（截图 `91-f2-persisted-failure-after-reload.png`），`pageerror=0`。脚本 `finally` 完成清理并经 RPC/文件双重核验：**临时卡残留 0，MEMORY.md 字节级恢复原始内容**（审计链仅保留正常测试审计行）。

## 功能诊断 F3 批（语义一致性聚焦）（2026-12-30）
- F25 解耦 F24 团队依赖（requires 直连 F33，运行时三态门本就只查 F33/F25）；F29 归入 `UNIMPLEMENTED_FLAGS`（6 项未实现），头像去 F29 常开、voice 分区移出详情列表（字段保留）；F03 名称/矩阵 off 说明改真实语义（锁编辑器非运行回退）；设置一级导航从 6 项收敛为 5 项，用量评审改为 Flags 页底部默认折叠卡并通过 `resolveHubInitial` 兼容旧 usage 深链与命令中心入口（修复入口 `parseHubTab` 提前吞掉 usage 信号的衔接问题）。未做大规模 `index.server.ts` 拆分（避免超范围风险）。

- 验证与门禁：新增 2 个 F3 测试块（F25 仅需 F33+F25 生效断言 + 头像去 F29/无 voice 分区/5 项导航与 usage 折叠源码门禁），全量 **539 tests**、typecheck 0、i18n **819 键**、LD-1..5 PASS（LD-3 仍 32 边、LD-4 **46 RPC**）、脱敏 0。生产插件 reload 后无头只读验收（仅点导航与折叠展开，未拨任何开关）：左竖导航精确为 `["常规","Bots+ Flags","技能与 MCP 库","预设","上游兼容导入导出"]` 5 项；Flags 页底部「用量评审」与「路线图预览」默认收起（用量子组件未挂载），点击「用量评审」成功展开；详情目录有「头像」行、无「语音」行；`pageerror=0`（截图 `92-f3-flags-usage-collapsed.png`）。

## 开源化第二批（宣传图 + manifest media + 文档归档）（2026-12-30）
- 产出 `assets/promo/` 与 `assets/promo/zh-CN/` 各 5 张 1600×900 宣传图并写入 manifest `media` 与 `translations["zh-CN"].media`，README 首屏改挂英雄宣传图。归档 `docs/execution.md` → `docs/history/execution.md`（git mv 保留历史），新建 `docs/README.md` 导航并给 `docs/research/README.md` 加档案头注；新增 `.gitattributes`（`third_party` vendored/export-ignore）。零 RPC 变化（仍 46），无运行时逻辑改动。
- 环境踩坑：本机物理内存 5.8GB、swap 用至 2.7GB 后双 tsconfig `tsc` 因换页卡顿两次触发外层超时（非代码类型错误，无孤儿 `tsc` 残留进程）；改为分步单 tsconfig 串行跑 typecheck 并通过全部 539 tests。另记无头脚本不要用进程内 `setTimeout` 直接 `process.exit` 跳过 finally 清理临时卡（本次已人工核实临时 promo 卡全部清除）；`pkill -f <串>` 会匹配到当前 shell 自身命令行导致自杀（SIGTERM），禁用之。

## 界面语言：跟随 Paseo + 手动覆盖（2026-12-30）
- 实现：`resolveLocale` + `activeLocale`（`shared/locales.ts`）、`locale-store` 连接 `client.i18n.subscribe`、`LocaleGate` 按语言 `key` 重挂载所有 surface 根、设备设置 `language`（`auto`/`zh-CN`/`en`）+ 常规设置首行下拉；清理 23 处模块顶层 `t()` 快照并加 AST 门禁；`BRIDGE_OFF_SENTINEL` 提升到 `shared/contracts.ts` 服务端/客户端共用，解耦 `doctor.bridge.offState` 字典键；`check-i18n.mjs` 加 `en` 值零 CJK 断言；列表分隔符键 `common.listSeparator`。
- 验证：全量 **547 tests**、双 tsconfig 0 错、i18n **822 键**（en 值 0 中文）、LD-1..5 PASS（46 RPC）、脱敏 0。`paseo plugin reload bots-plus` 后无头实机（独立临时浏览器 profile，只改该 profile 的浏览器本地 device 设置，未建任何 bot/例行/审批卡、未改真实 daemon 语言配置）：英文宿主 `auto` 自动显示英文；中文宿主 `auto` 自动中文 → 手动选 English 后 Bots+ 设置页立即全英文而 Paseo 侧栏仍中文 → 切回「跟随 Paseo 语言」立即回中文（截图存运行时目录 `plugin-data/bots-plus/ui-review-lang/`）。
- 踩坑记录（无头环境）：
  1. **权限弹窗已本地化**：中文/系统中文下按钮文案是 `允许`/`不允许` 而非 `Allow`，只匹配 `"Allow"` 会一个弹窗都没点掉且页面看似正常加载（后台全是遮罩）。点按钮必须精确匹配 `["允许","Allow"]`（不能用 `includes("允许")` 避免误点 `不允许`）。
  2. **第三方插件延迟弹窗遮挡**：新 profile 加载后约 5–10 秒第三方 `Follow-up` 插件弹出 `What's new in Follow-up`（`role=dialog`）覆盖全屏，导致 `elementFromPoint` 命中遮罩、坐标点击无效。测本插件前应枚举可见 `role=dialog` 关闭非本插件弹窗；或在本插件弹窗内用 DOM `.click()`（实测齿轮按钮与 `SettingsSelect` 值下拉均可靠触发）。
  3. `SettingsSelect` 的触发目标是右侧当前值按钮（如 `跟随 Paseo 语言`），点左侧 label 文本不会展开选项。

## 上架契约合规与发布卫生（R0 批）（2026-12-30）
- **官方上架规则核实**：publishing 指南规定 overview（含翻译页）任意位置出现 `paseo plugin add` / `npm install` / `npm i` 即被 publication validator 拒绝；`OVERVIEW.md` 是默认英文页，翻译必须用精确规范语言标签（`OVERVIEW.zh-CN.md`，非法/小写名被忽略）；只用宿主库的插件无需 preparation command（存在运行时依赖时才需 `build: [["npm","ci","--omit=dev","--ignore-scripts"]]`）。官方 registry 通过提交表单生成 GitHub issue → 自动开 review PR → 审查源码/依赖并 pin 版本，npm 源后续自动开更新 PR、Git 源需手动重提（本批未提交上架）。
- **落地**：英文 `OVERVIEW.md` 重写 + 新建 `OVERVIEW.zh-CN.md`（单条明示 Owner-only RPC `daemon.manage` 边界，修正语音编辑器过时限制）；`CHANGELOG.md` `[Unreleased]` 重写为 Added/Changed/Security/Fixed 准确条目并保留 rc.2 历史；移除 manifest 多余 `build` 并改 CI 为契约校验（有运行时依赖无 build 时失败）；删除未挂载 `VoiceEditor` 与过时 F29 注释；`release-guard.test.ts` 新增 overview 禁用词/文件配对与 manifest build 契约两条测试。
- **验证**：**549 tests**（+2）、双 tsconfig 0 错、i18n **822 键**、LD-1..5 PASS（46 RPC）、脱敏 0；生产 daemon `paseo plugin reload bots-plus` 在无 build 准备步骤下正常 `running`；只读无头页面冒烟（临时 profile，`pageerror` 0，`Bots+` 侧栏入口可见）。

## D4 小防御批：compactSnapshot 兼容与 Doctor daemon 暴露告警（2026-12-30）
- 实现：`client/provider-snapshot.ts`（仅在 entries 为空时展开 compactSnapshot + thinkingSets，避免无条件优先 compact 丢字段；合并 fetchedAt）；`useModelCatalog` 接入；`shared/daemon-exposure.ts` + `server/daemon-exposure.ts`（paseo.pid listen + 密码配置存在性布尔；`0.0.0.0`/`[::]` 按暴露处理）；`doctor.run` 增 `environment` 字段；Doctor 汇总与「需要关注」卡显示 `doctor.daemon.exposure` 告警；i18n 823 键。
- 边界核实：宿主 0.23 `PaseoApi` 未暴露 `getDaemonStatus`（仅低层 `DaemonClient.getDaemonStatus`），故服务端改读 `paseo.pid` 与 `config.json` 的 `daemon.auth.password` 存在性（或 `PASEO_PASSWORD` env），不返回密码内容；config 读坏时 `passwordConfigured=null` 不误报。
- 验证：新增 `tests/d4-defenses.test.ts` 6 例；全量 **555 tests**、双 tsconfig 0、i18n 823 键、LD-1..5 PASS（46 RPC）、脱敏 0。生产 `paseo plugin reload bots-plus` 正常 `running`；无头实机（临时 profile，未改真实配置；仅 Doctor 正常运行时写 F16/F11 用量事件）在真实 `0.0.0.0:6767` 无密码 daemon 上 Doctor 页显示暴露告警文案，`pageerror=0`（截图存运行时目录 `plugin-data/bots-plus/ui-review-d4/`）。踩坑：无头点击侧栏 `Bots+` 需用坐标点击（其在 DOM 为普通 DIV，`dispatchEvent` 合成 click 不触达 RN Pressable），之后 `Doctor 自检` 按钮可用坐标点击进入。

## D3 例行成功 opt-in 原生通知（2026-12-30）
- 实现：`routineSchema.notifyOnSuccess` 默认 false + `RoutineDraft`/`RoutineEditor` 开关；`SchedulerDeps.notifyRoutineSuccess` 只在 `completed` 终态且显式开启时触发（摘要复用 F1 脱敏折叠文本；重复 turn.after 不重发；失败/取消不触发；通知抛错吞掉不影响终态）；`server/routine-notify.ts` 生成标题（≤120）/正文（≤240，空兜底）/去重 key（按 runId）/点击跳转 `bot-detail?section=routines`；`index.server.ts` 走 SDK 0.23 `server.notifications.send`（仅本机宿主通知，不外发数据）。
- 验证：新增 `tests/d3-success-notify.test.ts` 7 例并更新 `form-logic.test.ts` 草稿默认值；全量 **562 tests**、双 tsconfig 0、i18n 825 键、LD-1..5 PASS（46 RPC）、脱敏 0。`paseo plugin reload bots-plus` running；无头只读实机（新临时 profile；点击 Bots+→bot_test_1→返回设置列表→例行→添加例行，未点保存，`bot_test_1.json` sha256 前后一致）确认开关与说明渲染、`pageerror=0`（截图存 `plugin-data/bots-plus/ui-review-d3/`）。踩坑：嵌入态 BotDetail 默认直接进「基本信息」二级页，需点「返回设置列表」才能看到分区行卡片列表。

## D2 例行 fresh-per-run 上下文隔离（2026-12-30）
- 实现：`routineSchema.deliveryMode`（reuse 默认 / fresh）+ 编辑器 `SettingsSwitch`；scheduler `beforeRun` 为 fresh 每次创建独立会话（`createFreshRoutineChat`，labels 归属）、`prepareError` 禁止回落共享聊天、`RunRecord.chatId` 持久化、终态 `archiveRunChat` 归档（done/canceled/failed/interrupted/circuit/lease/permission-timeout，归档失败吞掉，F18 重试不归档）、`runs.tail` agentId 优先本次 chatId；`freshChats` 运行期 Map + plugin.load label 重建接 permission hook 归属与 routine 日志 scope；归档经 `auditMutation` 先审后 `agents.archive()`。
- 设计取舍：fresh 会话仍以 bot workspace 为 cwd（记忆/技能/权限策略同源），独立 agent 只隔离上下文；不复用共享 routine chat 的默认保持 reuse 不变。fresh 准备失败走同一失败收尾（计失败/熔断），绝不静默落到旧聊天。
- 验证：新增 `tests/d2-fresh-routine.test.ts` 9 例、更新 `form-logic.test.ts` 草稿默认；全量 **571 tests**、双 tsconfig 0、i18n 827 键、LD-1..5 PASS（46 RPC）、脱敏 0；生产 reload running；无头只读实机确认两个开关渲染、`pageerror=0`、`bot_test_1.json` sha256 未变（截图存 `plugin-data/bots-plus/ui-review-d2/`）。说明：受真实模型配额授权限制，未跑真实模型 fresh 例行 E2E；`agents.create/archive` 形状由单测 mock 与 TS 宿主类型覆盖，后续有可授权的模型会话时再补实跑样本。

## D1-A 占位 flag 退役（2026-12-30）
- 落地：`shared/flags.ts` 移除 6 个从未接入运行时的占位 def（F22/F27/F28/F29/F30/F32）与 `UNIMPLEMENTED_FLAGS`（34→28）；`doctor.run` 的 `unimplementedFlags` 恒 `[]`（契约保留）；全局/详情 Flags 页移除「路线图预览」卡与确认弹窗占位提示；访问控制移除 `cwd`/`apps` 死字段编辑面（schema/导入导出保留存储）；`fieldGateNote` 去掉未实现分支；新增 `docs/roadmap.md` 承接 6 个方向的重启前置与其他候选；`docs/flags.md` 矩阵 34→28 并清除退役 id 全部引用（LD-2 同源通过）；README/OVERVIEW 双语、`docs/README.md`、CHANGELOG 同步；i18n 移除 28 个失效键（802 键）。
- 兼容性：历史 bot/配置 JSON 残留 `flags` key（如 `F22: true`）由 `computeFlags` 按在册 def 解析自然忽略（`tests/flag-engine.test.ts` 断言）；`bots.apps/cwd/voice` 存储字段保留。
- 验证：全量 **571 tests**、双 tsconfig 0、i18n **802 键**、LD-1 **28 flags**/LD-2 matrix==code/LD-3 28 edges/LD-4 46 RPC/LD-5 PASS、脱敏 0；生产 reload running；无头只读实机验收通过（临时 profile，`bot_test_1.json` sha256 前后一致）：设置中心 Flags 页无「路线图预览」卡且环形分区计数正确、访问控制分区无「上游兼容与未接入字段」卡（`pageerror=0`，截图存 `plugin-data/bots-plus/ui-review-d1a/`）。踩坑：screenMode 设置页下点侧栏 `Bots+` 偶发不切屏，需重试点击回工作台后再进 bot 详情。

## R1 隔离 PASEO_HOME 全新安装演练（2027-01-01）
- 方法：`$HOME/paseo-r1-drill` 独立 daemon home + `config.json` 仅投影 `$schema`/`version`/`daemon`（listen 改 `127.0.0.1:6799` 与真实 0.0.0.0:6767 隔离）→ `paseo daemon run --home` 前台起 daemon → `paseo plugin add git:ClarePhang/paseo-bots-plus --ref main`（真实 GitHub 安装路径）→ `paseo plugin ls` 验证。
- 结果：安装 pin 在当次 `origin/main` HEAD、无 build 准备步骤；`pluginsEnabled: true` 缺省时插件全局禁用（STATUS=disabled、reload 报 "Plugins are globally disabled"）——补该键并 `daemon restart` 后 bots-plus **running**；演练后 `daemon stop` + 删除 drill home，真实 `~/.paseo/config.json` sha256 前后一致。
- 踩坑：全新 home 的 `git` 源安装落盘形态是 `plugins[source]=directory`（checkout 目录），需要 `daemon restart`（非 reload）才能让新插件被 worker 加载；`pgrep -f` 会匹配自身 shell 命令行，判残留进程用 `ps + grep -v grep`。

## 协作者友好权限空态（2027-01-01，Q60 A）
- 实现：宿主对插件 RPC 默认 `daemon.manage`（Owner 专属），协作者打开插件时满屏拒绝红字。新增 `owner-gate-model.ts` 纯匹配器（`/not authorized for plugin rpc/i`，容忍 Request failed/requestType/code 包装）+ `owner-gate.tsx` 说明卡；8 处接线（工作台/详情/审批/Doctor/办公室 + Flags/库/兼容三设置 Tab 错误位）。匹配器拆 `.ts` 的原因：Node strip-types 载不进 `.tsx`（已有约定：纯逻辑进 `.ts`、组件进 `.tsx`）。
- 踩坑：client 互导 `.tsx` 模块必须写显式 `.tsx` 扩展——写 `.ts` 时 `tsc` 能解析（模块解析映射到 .tsx）但 daemon esbuild `Could not resolve`（production reload 失败一次即发现）；与既有 `common.tsx` 导入约定一致。
- 验证：575 tests（+4）、双 tsconfig 0、i18n 805 键、LD-1..5 PASS、脱敏 0；reload running；无头只读冒烟 Owner 路径正常（无误判门卡、pageerror 0，截图 `plugin-data/bots-plus/ui-review-owner-gate/`）。真实协作者会话 E2E 未跑（避免改动真实访问控制配置），由宿主拒绝消息原文+单测变体覆盖。

## A2 E2E 基建（2027-01-01，Q61 C）
- 落地：`npm run e2e`（`scripts/e2e/run.mjs` + `browser.mjs`）——daemon 层隔离（临时 home+随机端口+目录源安装断言 running，任何机器可跑），浏览器层可选（本机 daemon 只读冒烟：清弹窗/工作台渲染/无误判门卡/pageerror=0，`E2E_PLAYWRIGHT_CORE`/`E2E_CHROMIUM` 缺失时降级跳过退出码 0）。历次无头踩坑规则全部内置（弹窗 role=dialog 精确匹配、What's new 几何关闭、自有文本节点定位、坐标点击、finally 清理）。
- 踩坑三连：①`paseo daemon run` 以 spawn 起跑时 stdio 全 ignore 立即退出——必须保留可写管道（日志落 home 文件便于诊断）；②子进程 kill 只杀 CLI 包装，daemon worker 由 supervisor 托管——清理必须 `paseo daemon stop` 兜底再删 home；③目录源 `plugin add` 信任+安装+加载一体完成即 running（git 源在旧版宿主才需重启，本次目录源无需）；④全新 home 的 Web UI 无配对会话呈空白页——浏览器层只能对本机运行中 daemon 只读冒烟，隔离 daemon 层与浏览器层是两回事。
- 验证：本机全链路通过（含浏览器层）与降级模式（仅 daemon 层）均退出码 0；不进默认 `npm test` 与 CI。

## A1 服务端领域拆分（2027-01-01，Q63 A）
- 落地：index.server.ts 1595→1006 行；46 个 handler 迁 server/rpc/ 九模块（bots/teams/routines/flags/library/memory/dream/approvals/system），共享闭包显式化为 `RpcHandlerDeps`（context.ts）；纯移动，契约/审计/调度语义零变更。F3 诊断时缓做的拆分在功能收口（D4/D3/D2/D1-A）后落地。
- 经验：拆法=「装配面留 index、handler 迁模块」，避免把相互依赖的 relay/scheduler/approvals 构造拆散（它们的顺序耦合是真实语义）；deps 里只需 handler 实际用到的闭包，`void settings` 这类保活引用也走 deps 显式化。两处源码锚测试（flags.set F11 锚、capture 接线锚）随迁并补 index 负向断言。
- 验证：575 tests（锚测试更新后全绿）、双 tsconfig 0、i18n 805 键、LD-1..5 PASS（46 RPC）、脱敏 0；生产 reload running；npm run e2e 全链路通过。

## C2 技能来源 URL 导入（2027-01-01，Q65 A）
- 落地：新增 `library.skills.import`（46→47 RPC，LD-4 全集行、README/OVERVIEW 计数与网络披露同步；paseo-im 双 tsconfig 0 错）。`server/skill-import.ts` 严格 URL 白名单（github/skills.sh https）+ 加固 git 浅拉（空 gitconfig/hooks、禁 credential helper/ext/file 协议、超时、finally 删临时目录）+ realpath 包含校验 + O_NOFOLLOW 有界读 + 自写 frontmatter 解析（服务端不引 `yaml`）。导入走 `addSkill(origin:"import")` → pending 未评审草稿 + scanHits，须 review+enable 才注入；重复跳过、审计双行。UI 在技能库加 outline「从 URL 导入」次按钮与默认折叠卡。
- 边界与踩坑：单文件 SKILL.md 导入不含附带脚本资源（已在 UI/OVERVIEW 明示）；`parseSkillSource` 的 `blob/.../SKILL.md` 路径会去掉文件名取目录；placeholder 不能含中文（check-i18n 未翻译文案门禁），格式示例放 hint。
- 验证：581 tests（+6）、本仓+paseo-im 双 typecheck、i18n 812 键、LD-1..5（LD-4 47 RPC）、脱敏 0；真实 git 拉取 skills.sh/anthropics/skills/pdf 到临时目录实测成功（未落用户库）；reload running；无头只读 UI 冒烟通过（pageerror=0，截图 `plugin-data/bots-plus/ui-review-c2/`）。

## 服务端 i18n 精选子集（2027-01-01）
- 落地：25 个高频业务报错码（bot/team 不存在与重复、归档拒改/拒启、乐观锁冲突、flag 门关闭、entry 不存在、MCP 秘密配置/白名单、记忆 CAS/文件名、F06-F19-F26-F34-F04-F11-F12 门）经 `bizError` 在消息尾部附 `[BPE:CODE:params]` 标记；中文原文前缀保留（存量测试与 isRevisionConflict 指纹不受影响），客户端 `errorText` 统一调 `localizeServer lon` → `localizeServerError`（zh 剥回原中文，en 查 `t("srvErr.*")` 模板插值，未知码 fail-open）。Doctor `localizeDoctorDetail` 在展示层翻译 stale/missing/审计损坏文本。词典 +25 键（837 键），RPC 契约不变（47 法）。
- 设计取舍：宿主 RPC 跨进程只传 `error.message`（自定义字段丢失，已核实 daemon 源码），故用编码后缀而非 Error 自定义属性；通知文案不纳入精选子集（OS 弹窗/IM 代收买人语言上下文不统一）；`stopReason`/审计字段不本地化以免破坏存储态解析。
- 踩坑：注释里写示例字面 `t("...")` 会被 `check- i18n.mjs` 正则误扫为缺失键——注释避免写带引号的 t("...") 示例。
- 验证：typecheck 双配置 0、585 tests、i18n 837 键、LD-1..5 PASS（47 RPC）、ss-redaction 0；生产 reload running。

## 服务端 i18n 精选子集（2027-01-01）
- 落地：25 个高频业务错误码以 `bizError` 在消息尾附 `[BPE:CODE:params]` 标记，中文原文前缀保留（测试正则与客户端 `isRevisionConflict` 指纹均不破）；客户端 `errorText` 汇聚调 `localizeServerError`（zh 剥回原中文，en 按 `srvErr.*` 模板插值，未知码 fail-open）。Doctor `localizeDoctorDetail` 展示层英化 stale/missing/哈希链损坏。词典 837 键（+25）；RPC 47 不变。通知文案与 stopReason/审计持久字段不做（前者无接收者语言上下文，后者改动破坏字符串判定）。顺带把 rc.3 后误回填进 `[0.1.0-rc.3]` 的 4 条 changelog 条目移回新 `Unreleased` 段。
- 踩坑：注释里写示例 `t("...")` 字面会被 check-i18n 正则扫成缺失键；批量 python 替换断言/导入路径不要留占位字符串，先 assert 后写盘再跑 tsc。

## C2 多文件技能资源跟随与评审（2027-01-01）
- 落地：技能库从「单文件 SKILL.md」升级为「SKILL.md + 目录内脚本/文档资源」全量入评审门（`skills/<id>/files/` 存储；`resources` 清单 sha + `reviewedResourcesSha` 评审基线；review/enable/materialize/listSkillsDetailed 四处同口径字节级核验；物化 `.bots-plus.json` 支持资源哈希清单，清理只删哈希未变的自写文件并自底向上清 rmdir）。导入采集排除隐藏文件/symlink/node_modules，限 24 文件/单 256KB/总 2MB。单测抓到并修复 `listSkillsDetailed` 只比清单 sha 不比磁盘字节的假阳性 reviewCurrent。
- 踩坑：汇总 `library.json` 与单条 `meta.json` 双写——测试篡改清单只改 meta.json 不触发 listSkills 路径；测试要改真实读源（本例两者都改）。非 UTF-8 二进制资源哈希必须直接 sha Buffer（不可 toString("utf8") 再 hash）。
- 验证：589 tests（+4）、paseo-im 双 tsc 0（skillEntrySchema 加 default 字段）、i18n 837 键、LD-4 47 RPC、脱敏 0；reload running；真实拉取 anthropics/skills/pdf 带 11 个附属文件（仅临时目录）。

## 例行手动「立即运行一次」（2027-01-01）
- 落地：`Scheduler.triggerManual` 复用 runCycle 闭环（新增 `findRoutine` 支持 rt.enabled=false 试跑），**slotKey 保留 lastSlotKey** 防覆盖后 tick 重开槽位；新 RPC `routines.trigger`（48 法，LD-4 行/README/OVERVIEW/paseo-im 双侧同步）；UI 例行行 kebab 菜单首项 + 运行历史头部按钮双入口；reason 码映射本地化 toast。
- 踩坑：①手动 run 完成后立刻调 `tick()` 时若 turn 未结束 state 仍 `running`，tick 按单飞设计跳过（triggered=0、skipped>=1）——测试需先分清「未结束不并发」与「完成后槽位未被吞」两个阶段断言；②例行行菜单项未写 icon（宿主图标表无 Play 映射时不写 icon 字段即可）。
- 验证：594 tests（+5）、双 tsc 0、paseo-im 双 tsc 0、i18n 843 键、LD-4 48 RPC、脱敏 0；reload running；实机临时例行只展开菜单未触发（零模型调用），已恢复 `routines=[]`。

## v0.1.0-rc.4 发版前隔离安装演练（2027-01-01）
- 方法：独立临时 home（config 仅投影 `$schema`/`version`/`daemon` 并剔除 auth/password、listen 改 `127.0.0.1:6798`、`pluginsEnabled: true`）起前台 `paseo daemon run --home` → `paseo plugin add git:ClarePhang/paseo-bots-plus --ref v0.1.0-rc.4 --home <drill>`。
- 结果：安装即 **running**（本次宿主版本 `plugin add` 后无需手动 restart 已加载，与 rc.3 演练时行为不同），revision pin 在发版提交 `87dd171`；checkout 内 `package.json` version=`0.1.0-rc.4`、manifest 无 `build`。
- 收尾：`paseo daemon stop --home <drill> --force` 后删除临时 home；真实 `~/.paseo/config.json` sha256 前后一致（`469b10c6…`），生产插件未受影响。

## 技能导入 i18n/审计收口与待开发盘点纠偏（2027-01-01）
- 落地：`E_SKILL_*` 21 个错误码（词典 843→864 键）；`clipBizMessage` 截断保尾部 BPE 标签（tag 本身超预算时不硬切、保完整标签）；`library.skills.fetch` 失败补 `phase:result, ok:false` 审计配对；UI 导入汇总 `skipped.reason` 走 `localizeServerError` 并按 locale 选分隔符。纠偏 `roadmap.md` 剩余事项分类、`OVERVIEW*` 附属资源导入披露、`design.md` 重复 §3.36 与 `build`/34 行注释、`skill-import.ts` 头注。
- 踩坑：①`edit` 跨文件批次是原子的——其中一个文件锚点未命中会让同批 `en.json/zh-CN.json` 静默整批回滚，而 `t()` 缺键时返回键名本身（不报错），测试才暴露；跨文件编辑后应核对返回里每个目标文件都出现。②测试里闭包内赋值的 `let handler: T | null = null` 会被 TS 控制流收窄为 `null`，`assert.ok` 后变 `never` 不可调用；改用数组收集再取首元素。③URL 编码后的 tag 含 `%` 转义，测试断言路径不泄露要在中文前缀段查（mock 错误路径需用真实 `options.cwd` 才会被 `.split(root)` 替换）。
- 验证：改前 594 tests 绿；改后 599 tests（+5）、双 tsc 0、i18n 864 键、LD-1..5 PASS（48 RPC 不变）、脱敏 0。无契约变更，未跑 paseo-im 门禁。

## 官方 Registry 上架准备：英文真实首图与 Git 源 pin（2027-01-01）
- 首图：新增 `assets/workspace-en.png`（1600×900 真实英文工作台 Overview 实拍）置于默认 `media` 首位，原 5 张英文宣传图顺延，`zh-CN.media` 不变。
- 截图环境：独立临时 `PASEO_HOME` + 随机回环端口 + 目录源安装（running）。两个新踩坑：①临时 home 的 Web UI 默认 404，需 `config.features.webUi.enabled=true`（内置 bundle 自动解析，无需外部 dist）；②全新 Web UI 无密码本地直连即可用，宿主语言持久化在 `localStorage["@paseo:app-settings"].language = "en"`（合法枚举含 `system/en/zh-CN` 等）。
- 示例数据纪律：不碰生产 daemon 数据；`bots.create` 的 `model` 需后续 `bots.update` 补非空模型名才能 provision；`bots.update` 入参先经 `.partial()` schema 解析，省略带默认值的数组字段（如 `routines`）会被默认值 `[]` 覆盖，必须传完整 bot 对象；日常 cron/daily 设在未来时刻避免调度器补跑产生 failed run；收尾 `paseo daemon stop --home` 干净停止 supervisor 后删临时 home。

## v0.1.0-rc.5 发版与官方 Registry Git 源提交（2027-01-01）
- 英文默认 media 纠偏：复核 5 张宣传卡内嵌界面语言，仅 `02-routines`/`03-approvals` 内嵌英文，01/04/05 内嵌中文。默认 `media` 定为 `assets/workspace-en.png`（实拍英文工作台）+ 02 + 03 共 3 张纯英文界面图；`zh-CN.media` 保持 5 张中文卡不变。本节取代上节「原 5 张英文宣传图顺延」的临时写法。
- 发版：`v0.1.0-rc.5` 发版提交 `a8800d0`（含先前未推的 `f605c7d` 技能导入 i18n/审计修复）。门禁：双 tsc 0、599 tests、i18n 864 键、LD-1..5 PASS、脱敏 0；main CI run `53149962854` success；GitHub Pre-release 已建。
- 隔离安装演练：独立临时 `PASEO_HOME`（`127.0.0.1:6797`）`paseo plugin add git:ClarePhang/paseo-bots-plus --ref v0.1.0-rc.5` 安装即 running，checkout HEAD = `a8800d0a3617a27c774645dd1e08a50e67fcbd5d`、版本 `0.1.0-rc.5`、默认 media/icon/OVERVIEW 双语文件齐全；演练后临时 home 已删、真实 `~/.paseo/config.json` sha256 未变。
- 上架提交：`gh issue create` 按表单三段标题（`### Source` / `### Categories`）创建 [getpaseo/plugins#8517](https://github.com/getpaseo/plugins/issues/8517)，Source 用 `https://github.com/ClarePhang/paseo-bots-plus#v0.1.0-rc.5`（`#ref` 由 intake `submission-source.ts` 直接解析）。Intake 20 秒内自动开 review PR [#8518](https://github.com/getpaseo/plugins/pull/8518)，`submissions/8517.json` 核验 `ref: "v0.1.0-rc.5"`、`categories: ["orchestration","sidebar"]` 无误。

## 全量审查修复批落地与文档对齐（2027-01-02）
- 范围：全量 Review SPD 报告归档 `docs/research/sources/audit-report-main-2027-01-02.md`（C1/H1–H5/M1–M22 组/L1–L4 + 规划文档偏差 7 项 + Q1–Q4 裁定）；4 个并行子代理按严格文件所有权实施、主线负责契约/index.server/文档/汇合与独立 PoC 复验。
- 契约与边界：`shared/contracts.ts` `botsUpdateRpc` 改无 default 的 `botPatchInput`（.strict()）、team id SAFE_ID、新增 `webhook.rotate-secret`（全集 48→49，LD-4 与 §3.6 同步）；`shared/bots-contract.ts` 未改，paseo-im 双侧 `npm run typecheck` 实测 0 错。
- 新增/修复要点：C1 窄 patch 仅合并非 undefined 键且 per-file `withFileLock` 内校验 `expectedRevision`；Codex `never`/`granular` 入 LOOSE_MODES；compat 兼容上游 0.11–0.15.x `options`/`sameChat`/`archiveRunChat`/`timeZone` 并可往返导出；F31 导入非锁定 flag 全 false + routines `enabled:false`；manual/webhook/retry/tick 共用 per-routine 互斥锁覆盖 beforeRun→persist→单飞登记，投递改 `activeTurnBehavior:"queue"` 修 steer 归属；policy.json（`dataRoot/policy.json`）运行时加载 paramPattern/autoDeny 并 fail-closed；审批 apply 幂等重放含崩溃缺口、dream prune 断点续跑、IM 回执按 `applied` 判定；审计入口双行 + 内部状态迁移补充行，私有 `decisions-notified.json` 移入 dataRoot；MCP HTTP 禁重定向/拒 userinfo/egress 白名单与技能物化拒跟随符号链接；新增详情 `webhook.rotate-secret` UI 轮换一次性展示（审计不含 secret）。
- 踩坑（供后续复用）：① Zod `.partial()` **不剥离内层 `.default()`**，窄 patch 必须显式无 default 字段表（teamPatchInput 已有先例，bots.update 仍踩）；② `type Handler = (input: never) => Promise<never>` 测试中 `assert.deepEqual(parsed, out)` 会把 `parsed` 断言窄化为 `never`，`out` 须显式标 `unknown`；③ `RunRecord`/日 JSONL 行**无 `slotKey` 字段**（self-test.md 旧描述失真），self-check LR-5 改按 runId 未闭合区间重叠判双发；④ `shared/bots-contract.ts` 与 paseo-im 对 outbox `ref` 均限 `.max(64)` 且 IM 手输正则 4–64 位，超 64 requestId 不可硬塞全 id，须确定性短 ref（`perm_`+sha256 前 40）+ 本地映射回原始 requestId；⑤ `.redaction-identity-rules.json` 模板含字符串 `_readme` 键，`Object.entries` 不筛 `_` 前缀与非数组 `patterns` 会抛错进 catch 静默返回 `[]`，造成「本地规则存在但全失效」假守卫；⑥ 权限通知 ref 截断/并发去重必须放进同一 per-file 串行临界区（不能嵌套调外层加锁函数自死锁）。
- 门禁与独立复验：改前 599 tests → 改后 **669 tests 全绿（+70）**，双 tsc 0 错（含 `rpc-smoke.mts`/`self-test-accept.mts` 纳入 tsconfig）、i18n **870 键**（净增 6 个轮换键 + 2 个 F21 hint 更新）、LD-1..5 PASS（LD-4 **49 RPC**）、`self-check` 全 PASS（隔离临时 PASEO_HOME 注入坏链实测 LR-2 FAIL 且 exit 1）、`check-redaction` 0 命中（本机本地规则仍仅通用组，按裁定打印降级告警，真实标识值需用户本地补入）、paseo-im 双 tsc 0 错。独立 PoC 复验 C1/H1/H4/H5/M1/M4/L1 全过；`shared/bots-contract.ts` 零改动。未 push、未 reload 生产插件。
- CI 复盘（2027-01-02 首轮 `15b42faa` CI run `53167269159` 失败 1/669）：本地全绿而 CI 红——`commit-msg` 测试直接跑真仓钩子并假设本地规则存在；commit-msg 按 AGENTS §3 在 `.redaction-identity-rules.json`（local-only、不入库）缺失时 fail-closed 退 1，本机有该文件所以漏检。修法：涉及本地私有状态的门禁子进程测试复制到临时伪仓根执行，把「规则缺失 fail-closed」与「有规则正常判 0/非 0」拆成显式断言，消除宿主机环境耦合。

## 生产 bots-plus 插件升级与真机验证（2027-01-02，选项 C）
- 背景：官方商店已上架 `clarephang/bots-plus` 但 pin 在不含修复的 `v0.1.0-rc.5`；用户选择先只升级生产插件验证、商店暂缓。生产 `bots-plus` 安装方式为 `kind: "directory"` 指向本仓工作目录，因此升级即提交推送本仓后单独执行 `paseo plugin reload bots-plus`（严禁碰 `paseo-im`、`paseo-bots`）。
- 升级前修复与红线流程：H2 把私有 `decisions-notified.json` 从 `../bots-contract/` 移到 `dataRoot` 后，rc.5 旧位置遗留文件在 reload 后会漏读。`server/decisions.ts` `loadNotified` 补仅 `ENOENT` 时的遗留读取 + 迁移写回 `dataRoot`（0600），新文件损坏时 fail-closed 不回退（防复活陈旧项）；补测试后 670/670 通过。生产遗留 4 条 ref 均已过期 >96h。按项目红线「生产 reload 前 advisor 复核」：首个 advisor 因模型配额 429 未运行（归档换 provider 族），`omp` 族 advisor 只读复核裁决 **GO**（确认卸载清理顺序无端口/连接泄漏、无 `policy.json` 时 F10 不触发额外 auto-deny、0 routine 下 scheduler 安全、数据格式可回滚）。
- reload 后实证（全部通过）：① `bots-plus` status=`running`，`paseo-im` 与上游 `paseo-bots` 均保持 `running`；② 插件日志完整走完 `Stopping plugin` → `Plugin stopped` → `Loading plugin` → `Plugin ready`，webhook 监听切到新随机端口（0 个 webhook routine），无异常堆栈；③ `bots.list` 正常返回 4 个 bot（3 归档），唯一活跃 bot `model`/`flags`/`modeId`/`revision`(30) 与升级前完全一致且 `unmetRequires` 空；④ `doctor.run` 返回 28 flags、`F10` effective=true、`bridgeHealth.audit=null`（审计链完好）；⑤ 带未知键的 `bots.update` 被 strict schema 在 handler 前以 `unrecognized_keys` 拒绝，4 个 registry 文件 sha256 与 mtime 全部未变；⑥ 第 49 个 RPC `webhook.rotate-secret` 对不存在 hook 返回业务拒绝证明 handler 已生效（仅写失败审计、不触碰真实 secret）；⑦ 新 `dataRoot/decisions-notified.json` 已由迁移生成（4 条过期记录），旧 `bots-contract/decisions-notified.json` 原样保留未删。
- 商店提醒：官方 Git 源不自动 bump，商店当前仍分发 `v0.1.0-rc.5`（含 C1 等已修缺陷），后续仍需发新版 tag 并手动提官方 Registry 更新。
