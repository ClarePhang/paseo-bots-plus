# [source] Advisor 审查报告 — bots+ v1.1（驱动 v1.2）

- 采集：2026-11-10，`/paseo-advisor` 创建的审查 agent
- agent：`e58ed4fb-8b1f-4c91-8070-d9520689f1bd`（codebuddy-code/deepseek-v4.1-flash · thinking max · fullAccess）
- 核查范围（其自述）：5 份方案文档 + paseo.sh hooks/reference 官方页 + 本机 `@getpaseo/plugin` SDK 类型 + paseo-im/agent-observatory 源码 + 已安装的 paseo-bots 0.2.0 源码
- 我方实证复核：4 个承重论断 4/4 通过（paseo-bots 本地源码在盘 / paseo-im design.md:184 / Target 类型 / observatory 私有数据与无 schedules API 自述）——详见 local-baseline 与 04-execution 附录 B-2
- 结论驱动：v1.2 修订（采纳/修正/不采纳清单见 04-execution 附录 B-2）

---

**结论：不能按现状执行。** 路线 C 成立，D1、D2、D4、D5、D7、D9 可保留；但 v1.1 有 **4 个阻断级问题**必须先修：D6 的两座桥在平台 API 上没有集成面；调度器在 daemon 重启后拿不到 PaseoApi；secrets/audit/memory 放在 agent 可读的 `plugin-data` 里，安全边界不成立；D8 的网关只覆盖 permission 请求，且 `agent.create.before` 拿不到 bot 身份。另有 D10 兼容 schema 错误、F18 与"无隐式重试"直接冲突、四档管线不可计算、P0 验收与估算不一致。

## 一、方案层

### D1–D10 判定

| 决策 | 判定 | 理由 |
|---|---|---|
| D1 插件形态 | **保留** | 平台原语足够，双入口是正确形态 |
| D2 路线 C | **保留，但理由要改** | "SDK 钉死 0.9.2 → fork 不可行"被证据削弱：新 SDK 仍把 `agent.turn_started/turn_ended/permission_requested` 映射到新钩子，移除日期 2027-04-30（`@getpaseo/plugin/dist/server/lifecycle.d.ts:176-184`）。fork 仍需升 SDK、修 timeline，但不是"跑不起来"。拒绝 fork 的真正理由是无 flag 体系、单文档存储、无 CI、自有资产难塞入——这是产品/架构理由，不是兼容理由。理由写错会让"回退 fork"这个触发器建立在错误前提上 |
| D3 bot 本体 | **应修改** | 上游 bot ≠ 一个 agent：bot 是配置记录，每个 chat 是一个带 `paseo-bots.bot=<id>` label 的 agent，workspace 每 bot 一个（`shared/chat.ts`、`server/host.ts`）。方案写成"bot = 带 label 的 Paseo agent"是范畴错误。后果：`bot.json` 没有 `workspaceId/primaryChatId`；F02、F25、F26、F34 都要回答"哪个 chat/哪段 history"。必须先定义 `bot → workspace → N agents(chats)` + `primaryChatId`，或明确选择"每 bot 一个持久 agent"并解释多线程 |
| D4 flags-first | **保留** | 框架契约正确；但 requires 语义、指标采集要补 |
| D5 每 bot 一目录 | **保留** | 并发与规模正确；但目录安全边界、schemaVersion、备份要补 |
| D6 复用 paseo-im + observatory | **应修改 / 阻断** | 平台没有插件间 RPC/事件 API，两个资产都没有对外注册面 |
| D7 TS + zod | **保留** | 平台强制 |
| D8 简化网关 | **应修改 / 阻断** | 执行点、覆盖范围、fail-closed 都不成立 |
| D9 工程规范 | **保留** | 门禁方向正确；i18n 与测试框架有两个小坑 |
| D10 上游兼容 | **应修改** | 上游导出不是完整 BotSchema，`provider/model` 被方案合并成一个字段 |

### 34 项矩阵与默认值

**保留**四环分级的产品姿态。**应修改**三处：
1. **F23 与 F20 的联动不对**：F23 是安全特性却默认关且与 F20 无联动；应加强提示或自动开启，至少 doctor 标红。
2. **安全依赖没有 requires 边**：F08/F09 依赖 F11 审计，矩阵里没有该边；关闭 F11 仍可开 F08/F09，等于"有审批无审计"。
3. **F03 的"关闭后行为=插件不可用"是复制错误**：关掉应回退默认模型。

**风险**：34 项 × 34 开关的测试矩阵对单人是长期负担；R2 缓解"P3 前不新增"，但 v1.1 自己新增了 F34，说明边界是软的。

### 四档固化管线

**应修改——数据算不出来**：
- usage JSONL 只有 `{flag, botId, ok|fail, ts}`，矩阵末列的指标（审批耗时/误拒率/成功率/打开率/信噪比/路由准确率/Pitfall 引用）无法从该 schema 推导——v1.1 加了指标列却没扩事件 schema。
- "7 天持续启用率 >60%"没有分母：无每日 on/off 记录、无机会数。
- 默认关 flag 循环依赖：不打开就没样本；"启用率 <20% → 降级"惩罚从未被试过的功能。
- n=8、60% 不是统计检验；"核心指标不劣化"无基线/对照。作为"强制复盘仪式"可以，作为"数据驱动产品化"是过度声称。
- **建议**：扩展事件 schema（event/opportunityId/outcome/latencyMs/denominator）；每 flag 明确采集器；管线降级为"季度复盘+明确试用窗口+书面决策"；低频高价值项（F24/F26/F32/F34）用任务型 eval；F26 的真正闸门是 P3 的"固化前后 15 任务对照"。

## 二、架构层

### 阻断级

**1. D6 两座桥没有平台集成面（最严重）**
- `PluginServerContext` 只有 `registerSettings/handle/registerProvider/registerUsageSource/addHook`，**没有插件间调用/订阅 API**（`contracts.d.ts`）。
- paseo-im 的 RPC 只服务其自身 client（`index.server.ts:35-44`）；`Target` 仅 `agent | workspace`（`shared/config.ts:9-33`）；`docs/design.md:184`："Target 去掉 bots profile，首版不集成外部插件"。
- observatory 无对外订阅 API；数据在私有 `$PASEO_HOME/plugin-data/agent-observatory`（`OVERVIEW.md:26`）；其代码自述"The plugin SDK has no schedules API"（`server/schedules.ts:21`）。
- 可选路径：(a) 给两资产加版本化公开 RPC/文件契约；(b) bots+ 自建渠道层；(c) MVP 降级（手动 target+只读导出）。**必须在 P0 决定。**

**2. 调度器在 daemon 重启后拿不到 PaseoApi**
- SDK 只在 RPC handler/hook 内给 `context.paseo`；上游 `BotsHost` 注释明示，scheduler 等首次调用才启动。
- **PaseoApi 没有 schedules 命名空间**（仅 hosts/terminals/workspaces/projects/agents/providers/config）——F05 实为插件自建 tick。
- 后果：重启后无 App 则 routine 不跑。参考 paseo-im：读 `paseo.pid` + `local-credential` 自建 daemon client（`server/daemon.ts`）。

**3. 安全边界不成立**
- secrets/audit/memory 与 bot 目录同级可达（上游 `bot-home.ts` 的 `botDataPath` + `chat.ts` placement）；0600 只防其他 Unix 用户，不防同 UID agent 的 shell/read。
- bot A 可读 bot B 的 memory；bot 可写 audit——"append-only"无 OS/哈希链保证。
- 最低限度：控制面移出 agent 可读目录；secret 代理注入；audit 哈希链/独立 sink；或明示"逻辑隔离，不是安全隔离"。

**4. D8 的执行点与覆盖范围不成立**
- §3.4 时序是"run 级"准入，但真实拦截点 `agent.permission.before` 是 per-tool、notification，只在平台决定要问时触发。
- 绕过面：`modeId` 预批档位、`toolPolicy.preapproved`、`providerOptions.approval_policy`（F03 透传可把 Codex 设为 never——方案没有 clamp）。
- `agent.create.before` payload 无 bot 身份；`agent.open.before` labels 只读、只能改 env/tools/mcpServers——**per-bot systemPrompt/toolPolicy 必须在 bots+ 自己 `agents.create` 时写入，hook 不是投影点**。
- "fail-closed"不准确：插件关闭/报错时请求留 UI 人工处理（对人 fail-safe），预批工具照常执行。

### 高优先

5. **F18 与"无隐式重试"冲突**：状态机 s5→s1 自动重试 vs 铁律 3。须拆"副作用前自动/副作用后人工"。
6. **webhook 限流丢失**：上游 10 次/分钟、≤3 未完成、256KB body、48k 文本；"允许多实例并发"无上限是滥用面。
7. **F26 触发不可靠**：`agent.close.after` 对长驻 chat 可能永不触发；应 turn.after 后置空闲计时 + scheduler 检查。"90 天归档"缺记忆读取采集点。
8. **F34 依赖不足**：须 F17 或明确扫描源；"相似模式提示"需注入点（systemPrompt/工具），turn.before 不能改上下文。
9. **F23 无拦截点**：出站由 paseo-im 发送，bots+ 看不到；做进 paseo-im 或限定自有渠道。
10. **F33 MCP 命名冲突**：注入 server 与内部 `paseo` 同名会使 session open 失败；toolPolicy grant 必须指向已注入 server。
11. **`agent.open.before` 死锁**：await 对正打开 agent 的写操作会 30s 超时；fire-and-forget + catch。

### 数据模型 / 存储（应修改）

- `bot.json` 缺 `model`（上游 provider+model 两字段，方案合并写法使 D10"一一对应"不成立）。
- 缺 `version`/`schemaVersion`。
- 缺 `workspaceId`/`primaryChatId`。
- **journal 混用**：上游 undo journal 是 `journal/<botId>.ndjson` before 快照 KEEP=200；每日聊天日志是另一 store。方案 `journal/YYYY-MM-DD.md` 两者都不是。应拆 `memory/.journal.ndjson` 与 `logs/<day>.md`。
- `settings.json` 镜像是双写/双真相：不要镜像，导出做只读派生。
- `memory/pitfalls/` 未出现在 §3.1 存储布局。
- `flags` 注释仍写 "F01…F33"。

### 过度设计 / 欠设计

- 过度：34 flag × 四档 × 30/60 天复评对单用户是治理表演；"移入实验分支"无分支/CI 策略。
- 欠设计：审批 pending 超时/重启清理；`bots.create` 多步事务回滚；per-bot 写入队列；audit 写失败是否 deny；备份/恢复/卸载保留；旧 label 迁移；批量导入。

## 三、计划层

### 数字与一致性错误

- RPC：P0 ★ 6 族实际 **11 个方法**（2+3+2+1+2+1），不是 12。
- DAG 仍写 P2 4–6d、P3 8–12d，与 §6.1/§7 的 5–7/9–13 矛盾；按 DAG 求和是 24–37。
- P0 验收测了 P1 的 F05；README 回退触发器含"一次 routine"但 P0 没有 routine。
- v1.1 新增项未完全反映在估算。

### P0 触发器（应修改）

时间盒合理但 gate 选错。真正决定成败的五个假设：①桥集成面；②重启无 App 调度可跑；③审批覆盖与绕过 clamp；④事件丢失时 lease+对账恢复；⑤身份模型支撑。建议 P0=5 spike + walking skeleton，每项 pass/fail。回退应写"fork + 0.15 移植"另估 3–5 人日。

### 26–39 人日（风险）

最好情况可以，作为计划偏乐观：P0 内容超预算；P2 被桥问题卡；P3/P1 有 calendar gate；v1.1 新增未全加。建议 30–50% buffer 或切 MVP=P0–P1。

### 风险表遗漏

R12 桥可行性；R13 事件丢失无 replay；R14 secrets/audit 文件隔离；R15 审批疲劳；R16 数据丢失/卸载备份；R17 旧 label/数据迁移；R18 指标不可计算。R3 缓解应改用 provider usage（observatory 已在读 `providers.listUsage()`）。

## 四、盲区

- vendor 用 `npm pack @oliexe/paseo-bots@0.2.0` 即可（带完整性哈希）；本机安装副本源码完整（"安装目录为空"系早期检查的过滤器误判）。
- `requirements: ">=0.15.0"` 会接受未来 breaking → `^0.15.0` 或上界；与 paseo-im 集成则下限对齐 `>=0.15.2`。
- i18n 运行时翻译是 Unreleased API，门禁先验证。
- 上游测试 vitest → node:test 有转换成本。
- 旧 label/数据迁移：双读过渡或明示不迁移 + settings v3 导入。
- 打包：`paseo-plugin.json` 可能需 `build` 字段（paseo-im 先例）。
- 备份/恢复/卸载演练。
- 审批疲劳：缺提示预算/批量审批/"为什么现在问"。

## 五、整体建议

**修改后执行。** 先出 **v1.2**，修 8 项再启动 P0：
1. 桥契约（版本化 RPC/文件契约或 MVP 降级），P0 spike 定稿；
2. 启动模型二选一（daemon client 直连 or 平台 bootstrap），验收=重启无 App routine 照跑；
3. 安全边界：控制面移出、secret 代理、audit 哈希链、明示逻辑隔离；
4. 执行点：唯一 enforcement point；F10 开启时禁放宽审批的 providerOptions；绕过矩阵测试；
5. 身份模型：bot→workspace→N chats+primaryChatId；补 model/schemaVersion/workspaceId；
6. D10：按上游 export 真实 schema + golden fixture；
7. 规则冲突：F18 拆分、webhook 限流、F26 idle 计时、F34 加依赖、F23 定拦截点；
8. 管线与计划：usage schema 扩展或管线降级；RPC 11、DAG 修正、P0 验收、估算加 buffer；P0=5 spike+skeleton。

一句话：**路线 C 不是问题，v1.1 的执行基线是问题；先修阻断项，再谈 34 项。**

---

# 复核（第二轮，2026-11-10，v1.3 驱动）

**结论：修 5 项后可开工（P0），不需重设计。** v1.2 的四个阻断修正（B1/B2/B3/B4）、D3 身份模型、schema、P0 重定义、估算口径都已实质落地；但文档集仍有 **5 处 P0 级自相矛盾**，会让 5 个 spike 走错方向；另有 **4 项 P1 前必修**。原始目标六项交付物齐全、34 项矩阵完整、零实现保持；主要质量短板是 **01-landscape 未随 v1.2 更新**。

核查范围：README/01/02/03/04 + sources/README + local-baseline 更正 + advisor 报告；并复核了 paseo-im `Target`/`design.md:184`、observatory `schedules.ts:21`、SDK `contracts.d.ts`/`lifecycle.d.ts`、以及 `agents.list` 的 label 过滤能力（`FetchAgentsRequestMessageSchema.filter.labels`，可支撑"按 label 枚举 bot chats"）。

## 一、8+1 项落地核对（全部"部分"或"OK"）

| # | 建议/决策 | 落地位置 | 判定 | 残留问题 |
|---|---|---|---|---|
| 1 | B1 桥契约 | 02 §3.5；03 F17/F20/F23；04 spike① | 部分 | 04 §4.4"不改其内部"、README D6"零新建"、01 §3.4"直接复用"残留；spike① 两 repo 授权/契约版本/发布协调未写 |
| 2 | B2 启动模型 | 02 §3.3 铁律 5；04 §4.1 F05；spike② | 部分 | 02 §2 架构图仍画 `schedules / heartbeats` 且 `S3-->P2`（图级误导） |
| 3 | B3 安全边界 | 02 §3.1；03 F11；04 R14 | 部分 | §3.4 仍"secret write-only/记忆域隔离铁律"强措辞；**bot cwd 移出后 memory 文件工具不可达——F04/F26 路径断**（P1-1） |
| 4 | B4 执行点 | 02 §3.4 v1.2 注记；spike③ | 部分 | 时序图仍 run 级直接执行；旧注记"create.before=systemPrompt 注入点"未删；clamp 只定义了 providerOptions |
| 5 | D3 身份模型 | 02 §3.1；README TL;DR；P0 步骤⑤ | 部分 | README D3 行/01 §2.1/§3.1 仍"bot=agent"；未写按 label 枚举 chats 规则（已核实可行） |
| 6 | D10 golden fixture | 02 §3.1；P0 步骤 3 | 部分 | 上游 ExportV2Schema v1/v2、redact、routines paused、resultsChatId null、import 重置语义未写；"真实样例"来源未定义 |
| 7 | 规则冲突 | 02 §3.3/§3.5/§3.8；03；04 §4.2 | 部分 | F18 缺"副作用已发生"判定机制；F26 90 天缺 lastReferencedAt；§3.4 F23 仍写 bots+ 扫描 |
| 8 | 管线与计划 | 03；04 §4.3/§6.1/§7 | 部分 | README 回退仍旧口径；DAG 节点未改；02 §3.2 旧 usage 口径；04 §4.1 仍 ≥0.9.2；P1 仍 undo 20；P3 验收缺 15 任务对照；R18 偏乐观 |
| 9 | 独立 repo | README D9/下一步；02 §3.7；04 P0 步骤 1 | **OK** | 小问题："自带 CI"应为"本地门禁+可选远端 CI" |

引用准确性：design.md:184、schedules.ts:21、contracts.d.ts、lifecycle.d.ts alias 至 2027-04-30 均与当前文件一致；需修正的引用：02:3 仍写"03…v1.1"、04 附录 A:145"12 法"（建议加注）。

## 二、P0 阻断项（5）

- **P0-1** B1 三处旧口径 + spike① 改两 repo 的授权缺失 → 修法见主报告 §P0-1。
- **P0-2** §2 架构图 schedules 节点矛盾 → P2 改 daemon client；S3 语义"直连 daemon"。
- **P0-3** 时序图 run 级矛盾 + 旧注记矛盾 + clamp 三绕过面只定义一条 → 重画时序（平台执行、插件应答）；旧注记改写；补 modeId/preapproved/approval_policy 三条 clamp。
- **P0-4** README/DAG 回退口径未随 v1.2 → 统一"spike①/② fail → fork+0.15 移植"；路线 A 拒绝理由改产品/架构口径。
- **P0-5** 乐观锁 version 无字段 + §4.1 ≥0.9.2 与 manifest 矛盾 → bot.json 增 `revision`；F01 行改 ≥0.15.2。

## 三、P1 前必修（4）

- **P1-1** bot cwd 与 memory 路径矛盾（三选一：workspace=数据目录 / memory MCP 工具 / symlink）。
- **P1-2** undo 快照 20 vs 200。
- **P1-3** §3.2 usage/requires 旧口径；requires 未定义 `effective = requested && all(requires effective)` 闭包。
- **P1-4** F18"副作用前/后"无判定机制（run record 增 writeOccurred）。

## 四、建议/后续（不阻断 P0）

1. spike④ 加"静默丢 turn.after"注入测试；2. D10 fixture 写明上游 export v1/v2 语义，来源=上游 `server/share.ts` `ExportV2Schema` 校验的固定 JSON；3. F23 在版本化 target 携带 `sensitiveCheck`；4. F26 90 天需 `lastReferencedAt` 或删规则；5. P3 F26 验收补 15 任务对照；6. P0 5–8 偏紧（spike① 单独可能 3–5 天），建议 8–12 或拆 pre-P0；7. 01-landscape 三处 stale；8. R18 改"采集器待实现"；9. 文档卫生（README 重复 bullet、02:3 v1.1、附录 A 12 法注记、控制面注释 bots/ 归数据面）；10. audit 哈希链非对抗同 UID agent，明示或锚独立 sink。

## 五、原始目标符合性

| 原始目标 | 判定 |
|---|---|
| 以 paseo-bots 为基础吸收 12 项目之长 | 满足（01"本方案用法"列有 v1.2 旧口径，属落地质量） |
| 六项交付物齐全 | 满足（01/README stale 属收口问题） |
| 特性覆盖清单+默认开/关矩阵明确 | 满足（03 v1.2 34 行齐全） |
| 原型尽可能多特性+数据固化+默认开/关可选 | 满足（口径需统一：01:10 与 02:162 仍旧口径） |
| 本阶段零实现 | 满足（$BOTS_PLUS_DIR 存在但为空） |

## 六、开工判定

**修 5 项后可开工（P0）**；P1 四项在 P1 前修。开工顺序：先修 P0-1..5（文档，半天到一天）→ 跑 spike①②（决定是否回退）→ spike③④⑤ 并行（④加静默丢事件注入）→ P0 报告附 5 个 pass/fail 证据。

一句话：**v1.2 的方向已对，主体已落地；现在缺的不是设计，而是把 5 处旧口径收干净。**

---

# 复核（第三轮，2026-11-10，v1.4 驱动）

**结论：v1.3 的 9 项主项中 7 项 OK，P1-1/P1-4 为"部分"；新引入 1 个 P0 阻断（`bot.json`/journal/run records 落在 bot cwd 内）和 1 个 P1 阻断（`writeOccurred` 对预批写工具有盲区）。verdict：修 1 项 P0 阻断后可开工；P1 前再修 1 项。**

## 一、9 项主项验收

| 发现号 | 落地位置 | 判定 | 证据/问题 |
|---|---|---|---|
| P0-1 三处 B1 旧口径 + spike① 前置 | 04 §4.4:44；README D6:49；01 §2.1:48–49、§3.4:89–90；04 spike①:95 | OK | 三处已改；spike① 前置齐全。附注：04 §4.1:14–15 F17/F20 行建议同步版本化措辞（v1.4 已改） |
| P0-2 架构图 | 02 §2:31/44 | OK | P2 已改 daemon client；无 schedules/heartbeats 残留 |
| P0-3 时序图/旧注记/clamp | 02 §3.4:204–228/241/242 | OK | 全部落地。附注：v1.2 注记:246 旧 clamp 句未标废弃（v1.4 已标） |
| P0-4 回退口径 | README:38；04 §4.3:34；§7:113 | OK | 统一 fork+0.15 移植；路线 A 理由改产品/架构 |
| P0-5 revision/版本 | 02 §3.1:81；04 §4.1:11 | OK | revision 已增；F01 行 ≥0.15.2。附注：02:133/269、04:73 "version"措辞与字段名不一致（v1.4 已统一 revision） |
| P1-1 选项 a | 02 §3.1:124–142 | 部分 | 结构/隔离声明已按 a 写；**但 bot.json/.journal.ndjson/logs/routines 在 cwd 内，与"控制面 registry 分离"矛盾**（见新矛盾 1，P0 阻断） |
| P1-2 undo KEEP=200 | 02 §3.1:137；04 §7:117 | OK | 一致；01:65"20 快照"是上游 settings history，建议加区分注（v1.4 已加） |
| P1-3 usage/requires 闭包 | 02 §3.2:161/164；03:61–68 | OK | 已落地 |
| P1-4 writeOccurred | 02 §3.3:139/198；04 §7:118 | 部分 | 字段/分支/用例已加；**policyGate 只挂 permission.before，F09 预批写工具漏记**（见新矛盾 2，P1 阻断） |

## 二、其他建议验收

spike④ 两类注入 OK；F23 sensitiveCheck OK；F26 lastReferencedAt 部分（载体未定，v1.4 已定 `memory/.refs.json`）；P3 15 任务对照 OK；P0 8–12/31–46/40–69/14–21 加法 OK（README P0 措辞微调，v1.4 已改）；R18 OK（04）/部分（README:25，v1.4 已同步）；01 stale OK；README 版本 bullets 部分（label 未改 v1.3，v1.4 已改 v1.4）；附录 A 12 法注记 OK（:147 "不动内部"矛盾，v1.4 已注）；audit 哈希链威胁模型 OK；§3.7 CI 措辞 OK；P0 两 repo 授权 OK（04）/README 下一步建议补（v1.4 已补）；revision/agents.list OK。

## 三、新矛盾（v1.4 修复依据）

1. **P0 阻断：bots/<id>/ 既是 bot cwd 又装服务端专属文件**——bot 可改 bot.json 的 flags/alwaysAllow/providerOptions/soul（绕过 F08/F10/clamp）、可重写 writeOccurred/undo journal（上游特意把 journal 放 bot 目录外，v1.3 属回归）、revision 形同虚设。修法：bot.json→`registry/<botId>.json`、journal→`journal/<botId>.ndjson`、runs→`runs/<botId>/…`（均控制面）；cwd=`bots/<botId>/workspace/` 仅含可编辑内容。
2. **P1 阻断：writeOccurred 预批写工具盲区**——F09 预批写工具不经 permission.before，漏记→F18 可能在有副作用后自动重试。修法（并用）：置位三层（permission.before 应答+permission.after 对账+turn.after SDK history 扫描兜底）；P1 验收加预批写工具变体。

3–10.【建议】v1.2 旧 clamp 句标废弃；README 标题/label 与 R18 行同步；revision vs version 文案统一；04 §4.1 F17/F20 与附录 A:147 同步；02:118 简写句废弃标注；03 标题 v1.3 沿用注记；F26 lastReferencedAt 载体（.refs.json）；README P0 措辞。

## 四、开工判定

**修 1 项 P0 阻断后可开工**（存储边界，§3.1+P0 步骤 3 修改，不改架构方向）；**P1 实现前修 writeOccurred 盲区**。其余 3–9 条为文档卫生，开工前顺手修，不构成阻断。

一句话：**v1.3 方向与主体到位，5 个 spike 可按现有设计跑；唯一会让 P0 布局返工的是"服务端专属文件放进了 bot cwd"，切干净这一处边界即可开工。**

---

# 终审（2026-11-10，v1.4 验收）

**结论：可开工。** v1.4 可作为 P0（5 spike + walking skeleton）基线。

1. **Q1 存储边界：基本达标**——registry/journal/runs 已全部移出 cwd，workspace 只剩 memory/topics/pitfalls/logs。两处小残留（不阻断 P0）：`memory/.refs.json`（F26 lastReferencedAt）仍在 cwd，90 天归档信号可被 bot 改写，**P3 前移控制面 `refs/<botId>.json`**；02:124"bot 文件工具不可达"措辞与"同 UID 逻辑隔离"打架，应改"**不在 cwd 内、降低误改面**"。
2. **Q2 writeOccurred：主盲区已闭合**（三层置位+runs 控制面）。P1 写死两条实现约束：第三层 turn.after 扫描**复用 policyGate 同一读写分类表且覆盖整个 turn**（SDK history 分页）；R13 定时对账**执行同一写类扫描并置位**（否则"丢事件+预批写+失败"仍可误重试）；P1 验收加第三变体（丢 turn.after）。
3. **Q3 新回归：无。** 版本 label/R18/revision/§4.1 F17/F20/附录 A/README 授权等卫生项均已到位。
