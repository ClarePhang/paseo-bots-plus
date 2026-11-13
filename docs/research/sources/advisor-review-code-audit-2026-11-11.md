# Advisor 复核：P0/P1/P2 全量审查报告（2026-11-11）

> advisor：codebuddy-code/deepseek-v4.1-flash（fullAccess/max），agent `9898a1f3-2152-4054-abc7-e1a5c96477a0`
> 待审对象：`sources/audit-report-main-2026-11-11.md`（main agent 产出）
> 方法：复跑 npm test（79/79）、逐行核对 9 项高危代码路径与活体状态（含 ps 进程树、paseo.pid 语义、SDK protocol 类型）
> main agent 亲验记录：advisor 三项承重指控（F-4 降级依据 paseo.pid=supervisor、L1 hook 字段、L2 turn.after outcome）均已二次实证

## 结论

报告事实层质量高：**9 项高危 8 项成立，1 项（F-4 daemon 重连）结论过度**；无完全误报，5 处表述过强/口径偏差；漏报 5 项高价值，其中 2 项承重（L1 permission hook 字段读错、L2 run 完成=入队 ack）。不认可 main 原修复顺序（daemon 不应第 1、compat 不应第 4、clamp 应提前）。

## 一、九项高危逐条裁决

| # | 报告项 | 裁决 | 严重度 | 关键证据 |
|---|---|---|---|---|
| 1 | approvals 无生产决审表面 | **成立** | 高 | contracts.ts 全文 13 RPC 无 approvals；index.server.ts:256 timelineAppend undefined；approvals.ts:71/101 仅测试调用；dream.ts:321-329 approved 永不可达；P2"TG 审批闭环"验收同步不成立 |
| 2 | writeOccurred 三层 0 层 | **成立** | 高 | index.server.ts:310-318 恒 false；仅 permission.before 一个 hook；scheduler.ts:380-384 持久层置位无写入者；scheduler.test.ts:220-238 直改 state.json 模拟 |
| 3 | D10 compat 伪兼容 | **成立且更重** | 高（验收）/低（运行风险） | 上游 bots.export 是 v2 文件包（reference share.ts:31-40：{format,version,bot:BotFields,skills,mcpServers,files}），BotFields 字段子集+导出时 routines 暂停；bots+ 导出裸 Bot 对象（compat.ts:24-54）。非字段对齐问题，是信封完全不同 |
| 4 | 审计链跨日假阳性 | 成立，severity 偏高 | 中 | 机制对（audit.ts:36/109）；但活体 audit/ 目录不存在，"今晚即触发"不成立；影响是 doctor 误报非数据损坏；更该修的是并发分叉（L5） |
| 5 | bot 级 flag 执行点失效 | **成立** | 高 | index.server.ts:102,127,165,277,344；listBots 已返回每 bot flags（registry.ts:46）却不用 |
| 6 | daemon 重启 shared 永久失效 | **部分成立：代码缺陷真，失败链不成立** | 中/低 | paseo.pid pid=1232 是 Supervisor 非 daemon(1493)；listen 固定 127.0.0.1:6767；插件 host 是 daemon 子进程，完整重启连带重建 host。真问题：WS 关闭/revoked 后 shared 不重置（daemon-client.ts:68-77）、listen 变化时 URL 快照过期。不应排第 1，不应声称"铁律 5 不成立" |
| 7 | F18 + R18 采集器 | **成立（应拆两项）** | F18 中高；采集器高 | scheduler.ts:377-379 吞错误签名；:441-449 auto-retry 不受 F18 门控；19 默认开 flag 仅 4 处 recordUsage；无 enabled/disabled 事件→usage.ts:93-96 enabledSamples 恒 0→verdict 恒 insufficient |
| 8 | sensitive 三级生产不可达 | 成立，severity 偏高 | 中 | policy-gate.ts:91 固定空策略；loadPolicyFile 仅测试；:56 paramPattern 匹配工具名。是"缺功能"非"安全洞"（空策略下 fail-safe 全 ask）；但 L1 修复前整条 gate 空转 |
| 9 | spike③④ P0 验收未达成 | 成立，对象是口径非日志 | 中 | p0-log.md:58-62 自标 ⏳ 诚实；不一致在"P1 ✅"声明/commit 文案；spike③ 在 L1 修复前无法有意义地跑 |

## 二、误报/过度表述

1. F-4"daemon 重启→永久失败"——最实质误判（见裁决 6）
2. F-2"今晚即触发"——audit 目录空；需同一 UTC 日有行、次日再写才触发
3. "pruneArchive 归档全部 topics"——后果链当前不可达（topics 不存在+apply 恒 not-approved）；真问题是 ensureMemory/touchRefs 零调用
4. "provision 孤儿实锤"——wks_674f93 是人工清 primaryChatId 重 provision 所留，非正常路径；代码无清理机制为真，"实锤"标签不对
5. F-1 行号漂移（bot.ts:117/97-106），结论不受影响
6. "webhook 并发例外未实现"——设计原文"允许"非"必须"，gap 非缺陷
7. "P0 ✅ 总标不一致"——p0-log 本身 ⏳ 诚实；应表述为"P1 ✅ 声明与验收不符"

## 三、漏报（按影响排序）

### 高危

**L1 permission hook 字段读错，F09/F10 生产路径空转**：index.server.ts:163-186 读 request.tool.name/server/requestId；SDK AgentPermissionRequest 字段为 id/name/input/metadata（protocol agent-types.d.ts:408-419；paseo-im/server/agents.ts:125-145 同类型正确用法）。后果：tool 恒 undefined→classifyTool("") 恒 write→respond 恒 ask→**F09 白名单自动放行从未发生**；审计 tool:null；requestId:"" 无效应答。唯一生产拦截点本身不可用，先于 spike③/F-3 修复，加真实 read 工具烟测。

**L2 run 完成=入队 ack**：executor.ts:51-54 ref.send()；SDK sendAgentMessage 返回 {deliveryStatus:"queued"}（daemon-client.d.ts:1004-1010）→ scheduler.ts:374-390 随即标 done。后果：isRunning 永远 done（铁律 1 对 agent 还在干活无效，15min interval 会 steer 进上一 turn）；F07 只统计投递失败；F17 停因只在 send 抛错时取；F18"副作用前失败"只覆盖投递失败；"daily routine 连跑 7 天零堆积"当前同义反复。修复应纳 agent.turn.after（lifecycle.d.ts:98-106 带 outcome）进 run 生命周期。

**L3 flag 执行覆盖极窄，F21 kill-switch 生产违反**：生产实际读取仅 F05/F10/F20/F23/F26 且全 host 级。F21 实锤：flags.json 无 F21（默认 off）但 index.server.ts:328-339 无条件 webhook.start() 并为 routine_daily_ok 签发 secrets/hooks/d2430bb5ad5d60eb.json——§3.2"OFF=不建端口/不注册桥"被违反。F11 关闭仍审计、F15 关闭仍 usage、F17 关闭仍读导出、F18 关闭仍 auto-retry、F06/F07 关闭仍跳过/熔断。"flag 即边界"第一原则当前只实现 5/34 的读取。F21 应升高危今天修。

**L4 modeId 无 clamp 直通；providerOptions clamp 保护死字段**：executor.ts:34-44 把 bot.modeId 原样写 agents.create；clampProviderOptions 只查 providerOptions.approval_policy==="never"（index.server.ts:56-61），而 providerOptions 从未传给 agents.create（executor.ts:36-41 无此字段）→ F03"透传"未实现、clamp ③ 拦永不生效字段、配置 auto-allow 档位即可绕开 permission 网关。spike③ 真正绕过面，先于 clamp②。

### 中危

**L5 审计"先于动作"只在 permission 路径成立+append 无串行化**：index.server.ts:104-106,129-131,137-138 先写 registry 再审计；flags.set 完全无审计（:202-218）；audit.ts:33-41 read-last-hash→append 无互斥，并发同 prev 即断链——修 F-2 时一并修，否则跨日修好并发仍假阳性。

**L6 cron `* * * * *` 绕过铁律 2 的 15min 下限**：bot-schema.ts:20 cron 只校验字符串；:84 无 max(20) 无 id 唯一性。

**L7 clearAbsentLatches 会把熔断停用 routine 重新上膛**：host F05 off→enabledRoutines 返回 []→runTick clearAbsentLatches(∅)（scheduler.ts:315,489-495）清掉所有 disabled latch；F05 再开时熔断 routine 被当"重新 enabled"自动恢复，违反 F07 人工复位语义。

**L8 单个坏 registry JSON 打死 tick**：registry.ts:26-29 parse 让 listBots 整体抛；scheduler.ts:267-269 `void this.tick()` 无 catch → unhandled rejection（Node 默认终止进程）——不止"炸全列表"，是进程风险。

**L9 paseo-im 契约回退固定 targets[0]**：routing.ts:31-33 无显式去向一律进 contractTargets[0]，排序由 listBots pinned/name 决定（当前 targets[0]=探针 bot_p0_probe）；F20 on 下新增未绑定 IM 会话进探针 bot。main 把"三级路由"标 ✅ 漏了这个语义洞。

**L10 dream 只归档提案永远 apply 不了**：dream.ts:262-272 diff==="" && stale>0 仍建卡但 nextIndexLines=null；applyDream :321-323 对 null 直接返回 dream-failed——批准也不 prune。

### 低危（择要）

- webhook.ts:263-292 body 读完只做 HMAC，runNow 无 payload 参数→外部触发内容从不进 prompt
- observatoryExportV1 两侧都 strict：observatory 未来加字段→bots+ 读方整文件退空（与 targets 侧对称，main 只提了单侧）
- doctor.run 传 botFlags:{}（index.server.ts:224）；bridgeHealth 只看 flag 不看桥实际状态
- 插件 cleanup 不关 sharedConnection（index.server.ts:370-373）
- botId/routineId/cardId 直接拼路径（registry.ts:22、approvals.ts:62/96、index.server.ts:355），RPC 边界无 SAFE_ID（同 UID 模型下防御纵深）
- botsUpdateRpc patch 可覆盖 createdAt（registry.ts:75 spread 顺序）
- syncImTargets 在 create provision 之前且 provision 后不再同步→新 bot"直到下一次触发前一直缺"（非"暂缺"）

## 四、修复顺序裁决

不认可 main 原顺序（审计/daemon→approvals→writeOccurred→compat→collectors→bot flags→clamp→F18→webhook）。

**A. 今天（窗口保护+安全面，全 reload-only）**
1. F-2 审计链：verify 按文件重置 prev；append 进程内串行队列；bots.create/update/archive 审计移到动作前；补 flags.set 审计
2. L1 permission hook 字段：request.name/id；server 从 input/metadata 实测取；fixture 测试+真实 read 工具烟测
3. F21 门禁+类型过滤：effective false 直接 return；secret 只发 webhook 型；runNow 拒绝非 webhook schedule（listener 停掉是预期，daily 不受影响）
4. L4/F-3：modeId clamp（ask 系 allowlist）；providerOptions 真透传+clamp 或显式拒非空；五执行点改 per-bot effective flags（现两 live bot flags 全 {}，行为零变化）

**B. 窗口第 2-3 天**
5. L2+writeOccurred 三层：turn.after 维持 run 生命周期（含 lease 超时）+permission.before/after 置位核销+turn.after 扫 history 兜底——7 天窗口数据可信的前提
6. L6/L7/L8：cron 15min 下限、routines ≤20/唯一 id、清闩只在 registry 显式 enabled=false、registry 按文件容错+tick().catch()

**C. 窗口结束后**
7. F-A approvals：approvals.pending/decide+timelineAppend+decide 并发锁+dream.apply 服务端绑定 run
8. 采集器+F18：enabled/disabled 事件+每 flag metric；F18 同因签名（依赖 5）
9. F-1 compat v2 文件包：按上游 ExportV2Schema/parseExport 实现（skills/MCP/files、routines paused、redaction），golden fixture 换真实 v2 导出——P4 迁移功能，运行时零收益不应占窗口
10. 其余：webhook payload/类型、targets[0] 映射、dream 归档卡、observatory passthrough、doctor、孤儿清理、路径消毒

**理由**：窗口只剩 6 天，优先级=窗口数据可信+当前安全面正确。approvals 无 live producer（熔断卡需 10 连败、dream 被卡）可等；compat P4 前无运行时收益；daemon 只做"close 重置 shared"小修，窗口内不做重启演练。

## 五、窗口执行约束

- 全部走源码+paseo plugin reload；不改 plugin-data 布局、不删 secrets/audit/runs/usage、state.json 新增字段可选
- 审计修复不重写现有文件（verify 按文件重置即兼容）
- compat 修复不改 BotSchema.schedule（活体 registry 是 {daily:{...}}），只在 compat.ts 双向翻译
- F21 门禁停掉 listener 是预期；不要顺手删已签发 secret 文件
- 每步先加测试再 reload；npm test 79 起只增不减；烟测用探针 bot 不用窗口 daily 槽位
- L2 上线后历史 done 记录按已结束兼容，不回溯改写

## 六、局限

- 未执行真实 permission 事件（L1 依据 SDK 类型+paseo-im 同类型用法，置信高非活体）；未重启 daemon（F-4 保留 listen 变化/孤儿 host 残余风险）
- 未运行 client/UI（目录空）；未读 daemon 二进制源码
- 活体观察为 09:35-09:40 快照，窗口仍在跑
