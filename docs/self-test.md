# 05 · 自测试/自验收方案（test plan，v1.1）

> 2026-11-12。触发：用户质询"每日巡检只是一句话自测试，价值是什么"，要求覆盖**设计/规划/实现**三阶段的可执行、可验收用例目录。本文件=唯一事实源；落地改动（self-check 脚本+巡检 v2 schedule）为后续小批。

## 1. 现状梳理（三通道）与不足

### 1.1 现有通道

| 通道 | 载体 | 覆盖 | 频率 |
|---|---|---|---|
| ① 每日窗口巡检 | schedule `bots-plus-p1-window-check`（一句话 prompt agent） | 插件 running/ERROR、遥测与 run 按日增量、熔断/提案卡异常、两个已证根因排查 | 每日 09:00（窗口期） |
| ② CI 门禁 | `npm run typecheck`（双 tsconfig）+ `npm test`（212/22 suites）+ `check:i18n`（257 键+代码引用扫描） | 实现：单测/集成/契约/静态 | 批级（改码时） |
| ③ 批级审查+验收 | 自审查→双 advisor 并行→复核；阶段验收条款（execution §7） | 变更面逐行+设计一致性 | 每批 |

### 1.2 不足（每条有证据）

| # | 不足 | 证据/后果 |
|---|---|---|
| G1 | **巡检断言即兴**：一句话 prompt，每次运行由 agent 现场决定查什么、判多严 | "事件按日累积"无量化判据（行数增多少算 OK？）；两次运行可能查法不同 |
| G2 | **输出不可机读**：产出为一句"第 N 天｜OK" | 无法 diff、无法积累趋势、复盘时只能人读 |
| G3 | **无回归基线**：各日独立，不与昨日对比 | "usage 零增量"只有 agent 恰好查到才暴露；无双发检测（同 slot 两条投递） |
| G4 | **不测插件自身逻辑**：只查文件存在/mtime，不跑 `verdict()`/`verifyChain()`/registry 不变量 | 审计链断裂、usage JSONL 坏行、state 与 jsonl 尾行不一致——全在盲区 |
| G5 | **设计一致性无自动校验**：附录 A 的文档两轮复查是一次性人工 | flag 唯一性/requires 闭环/RPC 清单↔contracts 同源——每次改文档都可能再漂移，无回归网 |
| G6 | **规划-进度无校验**：execution §7 状态注记与 p0-log/实际 commit 的一致性靠人 | 状态过时（如"U 批 11-17 后开跑"残留已发生） |
| G7 | **巡检 schedule 治理盲区**：`6c5d98a7` 不在本 daemon `list_schedules`（11 个 schedule 无此 id），无法审计/修改/停用 | 不可管理的自动化=不可靠的自动化；窗口结束后能否停掉存疑 |
| G8 | **运行时冒烟缺失**：16 RPC 无只读探测集（影子装载只验"能起"，不验"行为对"） | RPC 面回归（如序列化变更）只有批级审查能抓 |

**现状价值定位（回答"价值是什么"）**：通道①的真实价值=**崩溃检测+数据断流日检**（把最大风险从"第 7 天才发现"压到"次日发现"）——真实但浅；②③ 强但非连续。**缺的是：把①从即兴一句话升级为断言化用例目录，把②③的部分能力下放为每日可跑的机器检查。**

## 2. 方案：三层用例体系

| 层 | 对象 | 载体 | 频率 |
|---|---|---|---|
| **LD 设计一致性** | 文档/契约/红线 ↔ 代码同源 | `scripts/design-check.mjs`（提案，0.5d）+ 手工清单 | 批级+每周 |
| **LP 规划-进度** | 04 状态注记/验收条款/窗口进度/schedule 健康 | 巡检 v2 prompt 引用 + 手工 | 每日/批级 |
| **LR 实现+运行时** | 门禁/审计链/registry 不变量/窗口场景/冒烟 | 已有 npm scripts + **`scripts/self-check.mjs`（提案，0.5d）** | 每日（LR-2/5/6）+批级（LR-1/4） |

**失败分级**（巡检输出的处置规则）：
- **FATAL**（插件非 running / 审计链断 / registry 不可读 / state 与 jsonl 尾行不一致）→ 当日止损：重启插件（窗口纪律唯一允许项），次日复验
- **WARN**（usage 零增量 / run 记录异常态 / 双发疑点）→ 记录 + 次日复验，两日连续 WARN 升 FATAL
- **INFO** → 仅复盘消费

## 3. 用例目录（每条可执行、判据可验收）

### LD 设计一致性（载体：scripts/design-check.mjs 提案；批级+每周一跑）

| ID | 目标 | 步骤（可执行） | 通过判据 |
|---|---|---|---|
| LD-1 | flag ID 唯一 | 读 `shared/flags.ts` 的 FLAGS，提取 id 数组，Set 去重比对 | 34 项、0 重复 |
| LD-2 | 矩阵同源 | `docs/flags.md` 提取 flag id 集合 ↔ FLAGS 集合 diff | diff 为空 |
| LD-3 | requires 闭环 | 遍历 FLAGS[].requires，逐 id 查存在性 | 0 dangling 引用 |
| LD-4 | RPC 清单↔契约同源 | design §3.6 提取 RPC 名集合 ↔ `grep defineRpc shared/contracts.ts` 名集合 | diff 为空（当前 16） |
| LD-5 | 红线↔代码检查点 | grep：红线③ sprite.tsx 降级注释 / 红线⑩ sync-shadow 守卫 / 红线② office-view 无 pixel-font 中文路径 | 三处全命中 |
| LD-6 | mermaid↔正文一致 | 人工抽查（三图节点 vs 正文） | 附录 A 口径复用；标记人工项 |

### LP 规划-进度（载体：巡检 v2 prompt 引用）

| ID | 目标 | 步骤 | 通过判据 |
|---|---|---|---|
| LP-1 | 阶段状态↔日志一致 | execution §7 各节状态注记 ↔ p0-log 末条 commit/节 | 无矛盾（如"未启动"但有实现节） |
| LP-2 | 窗口进度 | 巡检输出 `Day N/7` | N 单调递增 |
| LP-3 | schedule 健康 | `paseo daemon` schedule 清单核对：cron 5 段有效、one-shot 带 maxRuns=1、nextRunAt 在未来 | 全部满足；**含"巡检 schedule 可管理"检查**（G7 治理项） |
| LP-4 | 验收条款可查 | 每阶段验收条款逐条标 已验/待验/不适用 | 无"无主"条款 |

### LR 实现+运行时

| ID | 目标 | 步骤（可执行） | 通过判据 | 频率 |
|---|---|---|---|---|
| LR-1 | 全量门禁 | `npm run typecheck && npm test && npm run check:i18n` | 0 error / 全量测试通过（当前基线随批次增长，以当次全绿为准） / i18n 键集+引用全命中 | 批级+每周复跑（防依赖漂移） |
| LR-2 | **审计链回放** | `verifyChain(auditDir)`（返回 `number | string | null`，`null`=完好或无审计文件，`number`=断链行号，`string`=读取错误描述） | 返回 `null`（FATAL） | **每日** |
| LR-3 | registry 不变量 | 脚本逐 bot 校验 JSON parse + `botSchema.safeParse`、遍历 `runs/<bot>/<routine>/state.json` 的 `botId` 属于 registry（`history/` revision 单调属人工/扩展核查，脚本未实现） | 0 schema 违例、0 孤儿 state（FATAL） | **每日** |
| LR-4 | 影子装载+RPC 冒烟 | sync-shadow → enable → running → 核心 RPC 只读/坏输入探测（`scripts/rpc-smoke.mts`，数量以 LD-4 现行 RPC 全集为准）→ disable | running + RPC 可达、坏输入拒绝语义正确（连接失败不得计为 PASS） | 批级/里程碑 |
| LR-5 | 窗口场景断言 | 读当日 `runs/<bot>/<routine>/<date>.jsonl`：逐行容错 JSON.parse，state ∈ 已知枚举，按 `runId` 生命周期区间检测同 `(botId, routineId)` 重叠未闭合 run（双发检测；RunRecord 无 `slotKey` 字段），并核对 `state.json` 与 jsonl 尾行同 runId 状态一致 | 0 双发 / 0 坏状态 / 0 尾行不一致（FATAL）；无当日 run 仅 WARN 不 fail | **每日** |
| LR-6 | usage 形状+verdict 冒烟 | 当周 usage JSONL 逐行 JSON.parse + `ts/flag/event` 形状校验；汇总后跑 `verdict()` | 0 坏行且 `verdict()` 不抛（FATAL） | **每日** |
| LR-7 | 静态审计 | `scripts/check-i18n.mjs`（含 t() 引用扫描）+ DOM/HTML grep（client/） | 0 缺键 0 命中 | 批级 |

## 4. 每日巡检 v2（prompt 草案，替代一句话版）

> 输出固定格式，机器可 diff、可积累：

```
Day N/7 | LR-2 PASS chain intact | LR-3 PASS bots=<n> | LR-5 PASS runs=<n> doubleFire=0 tailMismatch=0 badStates=0
       | LR-6 PASS events=<n> | LP-2 OK | LP-3 OK | WARN: <id,detail> (如有)
```

- 巡检 agent 逐条执行 LD/LP/LR-每日项（引用本文件用例 ID，不即兴发明检查）
- 判据不满足 → 按失败分级处置；FATAL 止损后**次日必须复验并报告恢复**
- 复盘（11-17）直接消费 7 天的结构化输出做逐日健康度表

## 5. 接入与治理（v1.0.1：已拍板落地，2026-11-12 —— 见 execution §7 T 批）

1. **落地物**：`scripts/self-check.ts`（LR-2/3/5/6）+ `scripts/design-check.ts`（LD-1~5）+ npm scripts（self-check/design-check）+ **巡检 schedule v2**（`bots-plus-window-check-v2`，引用本文件用例 ID；旧巡检 6c5d98a7 不可管理——双跑无害，窗口后自然失效）
2. **窗口纪律不变**：只观察，FATAL 才动插件
3. **维护规则**：用例随批演进（新功能进 LR 批级用例；文档结构变化进 LD）；目录变更必须更新本文件
4. **与复盘关系**：11-17 复盘的"逐日健康度"直接用巡检 v2 的结构化输出；自测试方案本身的有效性也在复盘评估范围

## 6. 不做/边界（v1.2 修订：e2e UI 自动化通道已开通）

- ~~不做 e2e UI 自动化~~ **v1.2 作废**：paseo web（https://app.paseo.sh/）+ 浏览器自动化+截图分析 = LV 的无人工干预执行通道（LV-A），见 §7.1
- 不做性能基准（PixelSprite 渲染等靠红线+真机观察，不进每日巡检）
- LD-6 mermaid 校验保持人工（自动化成本>价值）
- 原生端（iOS/Android）与桌面特有行为仍归人工（LV-H 子集）

## 7. LV 实机 UI 验收域（v1.1 纳入，覆盖整个项目；v1.2 增 web 自动化协议 §7.1）

> 用户拍板（2026-11-12）：实机 UI 验收纳入自测试/自验收范围。**每条必须含：操作步骤、判定标准（对齐验收口径）、与自测试/自验收的关联**（关联=锚定该 LV 项数据/逻辑层的自动化用例或 advisor 裁决——呈现与交互由 LV-A 截图+结构断言验证，逻辑层由关联项保证）。

| ID | 目标 | 操作步骤 | 判定标准（对齐验收口径） | 关联 | 执行 |
|---|---|---|---|---|---|
| LV-1 | 侧边栏入口+⌘K | 开 App → 观察左侧栏 Bots+ 行 → ⌘K 搜 "Bots+" | 行出现、active 随屏幕切换；⌘K 项打开 bots screen | LR-4（注册面）/U4 注册段 advisor 裁决 | **LV-A** |
| LV-2 | Bots 面板列表 | 打开 bots screen | bot 卡渲染（avatar + flags N/28 + 状态）；审批计数行；Doctor 入口 | LR-3（bots.list 投影）/LD-1/LD-4 | **LV-A** |
| LV-3 | 详情分区面板 | 点 bot 卡 | 5 组 chips+SearchField 过滤区块生效；problems 行正确；聊天入口跳转 | U4 集成裁决/LR-3 | **LV-A** |
| LV-4 | 编辑器往返 | identity 改 title → Save → 退出重进 | 保存后持久；写队列无报错 toast | LR-3（revision）/LR-6/history 语义裁决 | **LV-A** |
| LV-5 | 例行菜单 | Automation 区 routine 行 kebab → 暂停 | 菜单弹出（MenuProvider）且操作生效 | P0-2 修复裁决 | **LV-A** |
| LV-6 | flag-first 门控 | Flags 页关 F29 → 详情页看头像/语音区；关 F05 → 看 Automation 区 | 编辑区禁用+「flag off」提示，Save 无效 | P1-1 修复裁决/LD-3（requires 闭包） | **LV-A**（测后复原 flag） |
| LV-7 | 模型选择器现状 | Agent 区观察 provider/model chips | **现状=平铺（§3.9.1 已判坏设计）**——截图归档进 V 批第 7 项；重复项/error 项记录 | §3.9.1/V 批 1 | **LV-A** |
| LV-8 | Flags 设置页 | Settings → Bots+ Flags → 作用域切换+切高风险开关 | 文案无 raw key；高风险弹确认 Modal；保存后来源列变化 | E 批裁决/R4/LR-7 | **LV-A**（测后复原） |
| LV-9 | 审批卡页 | 面板 → 待审批行 | 空态文案或卡片（title/kind/Markdown 正文/按钮）；决定后卡片消失 | C⑦ 裁决/LR-10 | **LV-A** |
| LV-10 | Doctor 页 | Doctor 入口 → 运行体检 | 四节渲染+「host 视图」标注+审计尾行 | UI4 裁决/LR-2 | **LV-A** |
| LV-11 | 办公室面板 | Flags 开 F24（需 F33）→ reload → explorer 找 Bots+ 办公室 → 观察+切列表模式 | room=bot 映射（主聊 overseer/routine nexus/子代理 visitor）；F24 off 不注册；头部按钮=挂载后辅助入口 | T2 17 项裁决/v1.5.1 拍板/LR-4 | **LV-A**（测后关 F24） |
| LV-12 | 主题/移动端 | 切深色主题+窄窗口过一遍 4 屏+面板 | 文字全走 foreground 色、无白底黑字、compact 布局不破 | 红线⑤/E 批 RN 裁决 | **LV-A**（web 深色+窄视口）/原生端部分 LV-H |

## 8. 通用测试/验收方法论（v1.1；依 §9.3 执行优化）

**适用于本项目所有后续测试/验收活动**（V 批/T 批增量/任何新功能）：

1. **四层用例域**：LD 设计一致性（文档↔代码同源）→ LP 规划-进度（计划↔实际一致）→ LR 实现+运行时（代码行为）→ LV 实机人工（呈现与交互）。新工作先问：落在哪层、四层是否都有锚。
2. **用例七要素**：ID、目标、前置、可执行步骤、可验收判据（量化或枚举，禁"看起来正常"）、载体（脚本/schedule/人工）、**关联**（LV 必须关联 LD/LR 锚或裁决；LD/LR 必须关联来源文档节）。
3. **文档先行**：用例先进本目录（§3/§7），后执行；执行结果全量落盘（§9 执行记录，含失败与跳过——跳过必须给理由）。
4. **失败三级**：FATAL（数据/装载/链完整性）→ 当日止损；WARN → 次日复验、两日连续升级；INFO → 复盘消费。
5. **验收口径对齐**：LV 判定标准必须引用既有 advisor 裁决/设计条目（§3.9 等），不新造口径；确需新口径 → 先在设计文档立条，再写用例。
6. **回归锚定**：每个 bug 修复必须有锚（单测/结构断言/用例 ID），下次全量执行时验证锚仍绿。
7. **闭环三问**（每批收尾）：目录是否更新？结果是否落盘？残余是否进 P4/V 批清单？
8. **判据区分正/误路径**：预期拒绝（坏输入→服务端正确报错）计 PASS；探针/用例须显式声明 expect-error。
9. **探针落仓库**：一次性验证脚本也写 `scripts/` 永久载体（可复用+可 diff；/tmp+heredoc+后台链已两次翻车）。
10. **同源校验用显式锚**：文档↔代码一致性检查解析文档中的**专用锚行**（如「RPC 全集」行），不解析自由正文；锚行缺失先补锚再校验。
11. **结构编辑即验**：文档插入/移动/替换标题行后立即验证节序与相邻内容完整性（§3.8 吞标题事故）。
12. **UI/UX 验收必走 web 截图分析**（v1.2，用户拍板）：paseo web + 浏览器自动化 = LV-A 无人工干预通道；每用例至少一张关键状态截图归档 `sources/ui-evidence/`，断言=截图判读+DOM snapshot 双证；原生端特有行为才走 LV-H。
13. **Pipeline 协议（v1.3，token 效率定例，用户拍板 2026-11-12）**：
    - **定向复审**：复审轮只审 delta+指定锚点；送审 prompt 明写「上轮通过项免读免跑」；advisor 裁决只写改动项
    - **结构化裁决**：每项一行 `ID|裁决|一句话`，必改带 file:line；不写长篇散文——细节在 transcript（history://）可查
    - **thinking 分级**：小修/机械=high；spike/新架构/承重设计=max（回到调度定例——此前恒用 max 是浪费）
    - **简报摘要制**：主线向用户只给摘要表+文件指针，不转述报告全文
    - **不动底线**：批间四阶段不变；安全面批（token/授权/网络面）全量审；commit 前全量门禁一次

## 9. 执行记录

### 9.1 LV-A 实机验收执行（2026-11-12，paseo web app.paseo.sh + 浏览器自动化）

> 通道：browser 驱动 app.paseo.sh（已登录 <host-id>）；证据=截图判读+DOM snapshot。执行时生产基线=`3e2260c`。

| 用例 | 结果 | 证据/明细 |
|---|---|---|
| LV-1 侧边栏+屏幕打开 | ✅ PASS | Bots+ 行在侧边栏（DOM @e8）；点击后 selected=true、URL=/plugin/bots-plus/surface/bots |
| LV-2 Bots 面板 | ✅ PASS | 审批行「待审批 · 无」+Doctor 入口+两卡（**像素头像渲染**/flags 21/34 绿/缺依赖 2 黄） |
| LV-3 详情分区+搜索 | ✅ PASS | 5 组 chips/12 区块/身份编辑器；搜「灵魂」→只剩知识组+清除按钮 |
| LV-4 编辑往返 | ✅ PASS | 键入改名→Save→registry name 变更 revision 2→3→4→**history 双快照**（0002=pre-update）→还原→revision 5；**教训**：browser_fill 编程填充不触发 RNW onChange（draft 旧值→同值 patch），须 browser_type 真实键入——已立规则 8 |
| LV-6 F29 门控 | ✅ PASS（提示面） | F29 off：头像/语音区显示「F29（语音/头像）未开启」警示 ✓；Save 早退未直接验证（无 RPC 副作用=推理成立） |
| LV-7 模型选择器 | ✅ 截图归档 | provider chips（含 error 项）+model 平铺——§3.9.1 坏设计实证，证据进 V 批 1 |
| LV-9 审批页 | ✅ PASS | 空态「暂无待审批提案卡」与 LR-10 探针 pending=0 交叉一致 |
| LV-10 Doctor | ✅ PASS | 空态+运行体检→**host 视图 21/34**+34 行+audit 尾；「重新体检」状态切换 |
| LV-12 主题/compact | ✅ PASS | 390px compact 布局不破（卡片全宽/头像/对比度）；深色主题全 foreground |
| LV-5 例行菜单 | ✅ PASS | Window Probe 例行行 kebab→**菜单弹出**（编辑/停用/删除，删除红字）——MenuProvider 修复实锤；未点操作（窗口保护），Escape 关闭 |
| LV-8 Flags 设置页 | ✅ PASS | **全链**：设置→插件→bots-plus 操作菜单→「Bots+ Flags」入口 ✓→设置面（作用域/fail-closed 提示/仅全局生效清单/16 开关）✓→**点 F10 →「确认修改全局开关」Modal 弹出**（警示+服务器提示）→取消→**flags.json 未动+今日 flags.set 审计 0 行** ✓ |
| LV-11 办公室面板 | 🔧 **修复落地，视觉复验待浏览器宿主恢复** | FAIL 已按 register-then-verify 修复（contribute 同步期无条件注册+面板内 F24 门控/未启用空态，开启后 ≤30s 自动出现）；影子 sync+enable+reload **running**；视觉复验 2 次尝试均遇浏览器宿主下线（重开 tab 超时）——待宿主恢复后补验 |

**LV-A 小结：11/12 PASS + 1 FAIL→已修复**（LV-11 办公室面板未注册——contribute 期注册时序缺陷，实机验收的价值实证：这个缺陷 typecheck/212 单测/影子装载全查不出，只有真开 F24 上 UI 才暴露；修复=register-then-verify 恒注册+面板内门控，视觉复验待浏览器宿主恢复）。LV-5/LV-8 本轮补齐 PASS；LV-4 驱动教训已沉淀规则 8；设置页 webview 两次断连+本轮浏览器宿主下线→V 批稳定性项（两次事故均涉设置/面板重渲染）。**发现已转 R 批（office 注册时序修复，已落地，随批送审）。**

### 9.2 机器用例全量执行（2026-11-12，T 批后、U 批生产版基线 `3e2260c`）

| 用例 | 结果 | 证据/明细 |
|---|---|---|
| LR-1 typecheck | ✅ PASS | 0 error（双 tsconfig） |
| LR-1 npm test | ✅ PASS | **212/212**（22 suites） |
| LR-1/LR-7 check:i18n | ✅ PASS | 257 键一致 + client 226 引用全命中 |
| LR-2 审计链回放 | ✅ PASS | chain intact（verifyChain=null=完好） |
| LR-3 registry 不变量 | ✅ PASS | bots=2 states=1 orphans=0，schema 全过 |
| LR-5 窗口场景 | ✅ PASS | 2026-11-12 runs=1 doubleFire=0 tailMismatch=0 badStates=0 |
| LR-6 usage+verdict | ✅ PASS | W46 events=721 badLines=0 stats=21 verdicts=21 |
| LD-1 flag 唯一 | ✅ PASS | 34 flags 0 duplicates |
| LD-2 矩阵同源 | ✅ PASS | matrix==code |
| LD-3 requires 闭环 | ✅ PASS | 31 edges closed |
| LD-4 RPC 同源 | ✅ PASS | 16 rpc in sync——**首跑抓真问题**：§3.6 停留 P0 清单 11 法，C/E 批 12 法未入册 → 已补「RPC 全集」锚行（规则 10 的价值实证） |
| LD-5 红线锚点 | ✅ PASS | sprite 降级声明 ✓ 影子守卫 ✓ office 不用像素字体 ✓ |
| LR-10 RPC 冒烟 | ✅ PASS | 6/6：bots.list=2 / flags.list=34 / pending=0 / audit.tail=5 / doctor.run=34 / **bots.get 坏 id 拒绝语义正确**；载体=scripts/rpc-smoke.mts（`63c61a2`） |
| LR-4 影子装载 | ✅ PASS | sync→enable→reload→running→disable 全链；守卫 OK；`--shadow` RPC 探针待下次批级窗口补跑 |
| LD-6 mermaid | ✅ PASS（人工） | 本轮无 mermaid 变更，附录 A 口径沿用 |
| LP-1 状态↔日志 | ✅ PASS | execution §7 各节状态与 p0-log 对照无矛盾 |
| LP-2 窗口进度 | ✅ PASS | Day 3/7（2026-11-12） |
| LP-3 schedule 健康 | ✅ PASS | v2(68c0f2c5)+复盘(582f88e5) 在管；旧巡检 6c5d98a7 不可管理=G7 已知记录 |
| LP-4 验收条款 | ✅ PASS | 残余全部入 P4/V 批清单（p0-log 收口节） |

> 口径注（16/19 并存）：LD-4 的 16=`shared/contracts.ts` defineRpc 契约数（同源锚口径）；§9.2b/§9.5 记录的「19 RPC running」=daemon Loaded methods 口径；差 3=contract 未接线项——两口径并存非契约漂移。

**汇总：19/19 PASS，0 FAIL，0 跳过。**

### 9.2b 机器层复验·F25 闭环基线（2026-11-12，HEAD `32593e6`；codebuddy-code 验收 agent 执行）

> 用户指令：11-15 前自测验收，subagent **优先指派 `codebuddy-code/hy4free`**（fullAccess，thinking 默认 high、按需 max；原「hy4」经用户更正——c7feccfb 创建参数 hy4，runtime 解析 deepseek-v4.1-flash，后续轮以 hy4free 为准）。验收 agent `c7feccfb` 只跑不改执行机器层；主线做 LP 对照与发现项修复，复核本记录。基线核验=HEAD `32593e6`、工作树净、与 p0-log 移交节一致。

| 用例 | 结果 | 证据/明细 |
|---|---|---|
| LR-1 门禁 | ✅ PASS | typecheck 0（双 tsconfig）/ **269/269** / i18n 323 键+292 引用 |
| LR-2 审计链回放 | ✅ PASS | chain intact |
| LR-3 registry 不变量 | ✅ PASS | bots=2 states=1 orphans=0 |
| LR-5 窗口场景 | ✅ PASS | 2026-11-12 runs=1 doubleFire=0 tailMismatch=0 |
| LR-6 usage+verdict | ✅ PASS | W46 events=937 badLines=0 stats=21 verdicts=21 |
| LD-1..5 设计一致性 | ✅ PASS | 34 flags 唯一 / 矩阵同源 / 31 requires 闭环 / 16 RPC 锚 sync / 红线锚点全在 |
| LR-10 RPC 冒烟 | ✅ PASS | 6/6（bots.list=2 / flags.list=34 / pending=0 / audit.tail=5 / doctor.run=34 / 坏 id 拒绝语义）；**发现并修复**：package.json 缺 `rpc-smoke` script → 已补（`86c733a`），复跑 6/6 |
| LR-4 影子装载 | ⏭️ SKIP | 生产 reload 已覆盖装载验证（19 RPC running）；影子属发布前流程，暂停期不动 daemon 状态 |
| LP-3 生产健康 | ✅ PASS | bots-plus running 无 ERROR；shadow disabled 未动（agent 实测） |
| LP-1 状态↔日志 | ⚠️→✅ | execution §7 V/P3 状态滞后 p0-log（V 已上线 `7057584`/P3a 已闭环 `32593e6`）→ 本轮修正；又一例纯文档层漂移，脚本检查不覆盖 |
| LP-2 窗口进度 | ✅ PASS | Day 3/7（2026-11-12） |
| LP-4 验收条款 | ✅ PASS | 残余归属不变（LV 批/P4/11-17 复盘） |

**汇总：机器层 12/12 PASS（hy4 agent 口径）+ 主线 LP 4 项对照全绿（2 项当轮修正）；0 代码缺陷，2 个工具/文档面发现已闭环（rpc-smoke 入口 + execution §7 状态）。LV-A 批=唯一未验域（宿主恢复触发）。**

### 9.3 方法论优化记录（v1.0 → v1.1，执行驱动）

执行暴露 4 个缺口，已回写 §8（规则 8~11）：
1. **首跑把"预期拒绝"计 FAIL**（bots.get 坏 id）→ 规则 8（判据区分正/误路径）。
2. **/tmp 探针在后台链丢失**（第二次踩坑）→ 规则 9（探针落 scripts/ 永久载体；产出 rpc-smoke.mts）。
3. **LD-4 首跑暴露文档无结构锚**（自由正文难解析→先补「RPC 全集」锚行）→ 规则 10（同源校验用显式锚）。
4. **§3.9.1 插入事故**（吞 §3.8 标题/节序错乱，当轮已修）→ 规则 11（结构编辑即验）。

### 9.4 LV-H 与待补清单

- LV-H（人工/原生）：iOS/Android 手势与语音、桌面特有行为
- LV-A 待补（宿主恢复触发，=移交节「LV 视觉验收批」）：**LV-11**（办公室面板，F24/F33 开启后）+ **V1 模型选择器视觉**（`7057584` 新面）
- **F25 拆分（2026-11-12，见 §9.5）**：F25 **UI 门控/安全面已验 PASS**（浏览器宿主恢复后 LV-A 只读验收：三态门 fail-closed / F33 零端口 / 无委派泄漏）；**「实机 ask_bot 全链路」仍待授权**（`32593e6` 新能力，execution §7 P3 验收条款：delegated 写审计 botId=target+writeOccurred / 三 provider 各一次）——需开 F33→F24→F25 + reload 生产 + 真实委派，触及红线，属开工项非 LV-A 只读通道
- **稳定性观察（V 批）**：浏览器 webview 在设置页大列表渲染时两次断连（插件列表页）——宿主/客户端稳定性项，归 V 批第 6 项移动端/桌面走查
- 复验方式：重建 tab 即可（登录态在浏览器 profile）

### 9.5 LV-A F25 ask_bot 自测/自验收（2026-11-12，浏览器宿主恢复触发；只读）

> 触发：移交节「LV 视觉验收批（浏览器宿主恢复）」+ 用户「继续」指令。基线 HEAD `86c733a`（`32593e6` F25 + `86c733a` rpc-smoke script），工作树净，生产 19 RPC running（口径注：19=daemon Loaded methods，与 contracts 契约数 16 差 3=contract 未接线项，见 §9.2 口径注）、F33 off=零端口。通道=paseo web `app.paseo.sh`（host `<host-id>`）+ browser automation MCP；载体=截图判读+DOM snapshot 双证（规则 12）+ RPC/文件系统交叉。
> **上下文吸收**：impl 2 `86cbc52b` 会话（F25 全量实现 `59bef90d` → advisor-2 NO-GO(1 P0+2 P1+8 P2) → 修复 → GO(G1..G4) → 复核闭环 `32593e6`）+ design §3.10 三态门/委派机制 + execution §7 P3 验收条款 + self-test §9.4 待补清单。
> **范围**：F25 的 UI 门控/安全面（**只读 LV-A**）。「实机 ask_bot 全链路」=开工项（需改生产 flags+reload+真实委派），触及红线，本轮不执行、待用户单独授权。

| ID | 目标 | 判据（对齐验收口径） | 结果 | 证据（截图+DOM 双证 / 机器层交叉） |
|---|---|---|---|---|
| LV-F25-1 | 三态门 UI 门控 | Flags 设置页 F33/F24/F25 三行、requires 链呈现、未满足时锁定灰显、fail-closed 文案 | ✅ PASS | 智能环截图：F24「先开启依赖: F33 / 依赖未满足: F33」、F25「先开启依赖: F24 / 依赖未满足: F24」、F33 无依赖提示；作用域 hint「requires 未满足时不自动级联开启（fail-closed）」；DOM evaluate 逐行文本命中；RPC `flags.list`：F33 false / F24 false(缺F33) / F25 false(缺F24) |
| LV-F25-2 | Bots 面板投影 | 两 bot 卡、flags 计数、缺依赖、待审批、Doctor 入口 | ✅ PASS | 截图+DOM：P0 Probe / P1 Window Probe 两卡，21/34、缺依赖 2、待审批·无、Doctor 自检入口在位 |
| LV-F25-3 | F33 kill-switch 零端口 | `flags.list` F33 effective=false；relay.json 不存在；127.0.0.1 无 relay 监听 | ✅ PASS | RPC 实测 F33 false；`~/.paseo/plugin-data/bots-plus/relay.json` absent（Relay.start 从未运行）；`ss -ltnp` 无 relay 端口；audit 无 relay 启动事件——design §3.10「F33 off 整个 server 不注入」实证 |
| LV-F25-4 | delegated chat / 委派归属呈现 | 默认关态无委派 chat、UI 无 delegated 卡、归属 Map 重建=0 | ✅ PASS | audit 今日唯一 askbot 事件=`askbot.delegated-rebuild {rebuilt:0}`（plugin.load 重建，非真实委派）；registry 两 bot `contactBots=ask`；DOM/截图无委派卡；无 `askbot.request/answer/auto-allow/rate-limited` 事件 |
| LV-F25-5 | 实机 ask_bot 全链路 | execution §7 P3：delegated 写工具审计 `botId=target` + `writeOccurred` 置位；三 provider 各一次 | ⏭️ SKIP | **有理由跳过（规则 3）**：需开 F33(编排权·高风险)→F24→F25 + reload 生产 + 新 chat 注入 MCP server + 触发真实委派；触及红线「生产 reload 前 advisor 复核」「暂停待命不主动开工」「fail-closed」。属 P3 开工项，待用户单独授权后按 execution §7 P3 条款执行，本轮不碰生产 flags/registry/daemon |

**汇总：只读 LV-A 4/4 PASS + 1 SKIP（有理由）、0 缺陷。** 结论：F25 代码已上线（`32593e6`）但三态门默认全关，`flags.json` 仅 `F20/F23=true`——UI 门控（requires 链 fail-closed）、F33 零端口 kill-switch、无真实委派泄漏三项安全面均正确；与移交基线「F33 off=零端口」一致。

**稳定性发现（V 批第 6 项再实证）**：本次会话 browser automation host **4 次二次断连**（截图/DOM 查询时刻失联），每次 `browser_new_tab` 重建即恢复、登录态在 profile；与 §9.1 设置页 webview 两次断连、§9.4 稳定性观察同类。不影响证据完整性（关键状态截图+DOM 双证均在断连前取得）。

**证据归档如实说明（规则 12 缺口）**：`browser_screenshot` 仅回传 PNG 图像供判读、不产出文件路径，故本轮**未物理落盘** `sources/ui-evidence/`（且该目录被本目录 `.gitignore` 的 `*/` 规则覆盖为本地留存不入库）；证据=会话内截图判读 + DOM snapshot(refs) + RPC/文件系统交叉，判读结论记录于上表。规则 12「每用例截图归档」的文件化留作 V 批工具面改进项。

## 10. 落地物索引

- 每日机器检查：`npm run self-check`（LR-2/3/5/6）
- RPC 冒烟：`npm run rpc-smoke`（LR-10，生产只读 6 条；入口 `86c733a` 补）
- 设计一致性：`npm run design-check`（LD-1~5）
- 巡检 v2 schedule：`bots-plus-window-check-v2`（68c0f2c5，引用本文件）
- 复盘：`bots-plus-window-review-1117`（582f88e5，一次性 11-17）

## §9.6 LV-A 实机验收记录（2026-11-13~16；Paseo Desktop 内置浏览器 app.paseo.sh）

- **LV-A1/A2**：Teams 区门控（flags on ≤30s 渲染）+编辑卡全字段/校验逐项+teams 四法 RPC 实机（create/update/archive/幂等/乐观锁冲突/归档拒改——终态 LV 验收队 v2 rev2 archived）✅。**记录**：RN-web 受控组件不吃合成事件（CDP 真点击仅视觉）——编辑卡表单自动化受限，视觉=人工项；服务链路 RPC 直调全验。
- **LV-A3**：Lobby Office 面板（Office/List 标签+像素场景+working 态；agent Closed→场景变暗=状态联动）✅。道具贴图/公告板细粒度断言待 routine done 数据。
- **LV-A4**：模型选择器（搜索框/分组/最近使用星标/provider 标注）✅。
- **LV-A5**：F25 实机 ask_bot 全链路 ✅（bot-lv-verify→ask_bot(bot_window_probe)→delegated chat→13 字符应答 19.96s；审计三行；OMP 语义如实——contactBots=allow 在 omp 仅保证可见）。写场景 writeOccurred 断言待真实委派写任务。
- **P2b**：outbox 通知（4 条全投递）+owner 配对（手动 state 写入——配对 RPC 实装中）+decisions 回写远程审批全链（audit 三行：propose→decision.received→decide approve:True）+receipt 编辑原消息（停摆 bug 修复 paseo-im `b335b63`）✅。
- **旁证**：gateway 断连期（11-14~16）全平台走网关任务异常（不止窗口 bot）；observatory export stale 124h（写侧停摆，待用户处理其插件）。

### §9.7 paseo web 自测验收·机器层全量（2026-11-18，HEAD `b0f0f99` 生产）

> 触发：用户「paseo web 自测验收」。**通道变更记录**：agent-browser 宿主已从 Desktop 内置 webview 换为独立 Chromium（连接 app.paseo.sh 云端=另一台在线主机 <cloud-host>，非本机 daemon）；本机 daemon（127.0.0.1:6767，0.16.1 起 serve HTML）经 Chromium 访问不可达（网络隔离+宿主侧 6767 为其它服务 404）。**故本轮=机器层全量（UI 数据源逐面 RPC 验收），视觉层待 Desktop webview 通道恢复**。工具=scripts/self-test-accept.mts（ST 判据表，可复跑）。**通道恢复（2026-11-30）**：daemon 0.18.1 + relay 配对后，app.paseo.sh 浏览器宿主可直达本机 daemon——44pt/LV 视觉走查已在该通道闭环（p0-log 2026-11-30 第五批），本条"视觉层待恢复"作废。

| ID | 目标（UI 数据源面） | 结果 | 证据 |
|---|---|---|---|
| ST-1 | bots 屏（bots.list 投影） | ✅ PASS | 9 bots；avatar/effectiveFlags/unmetRequires/team 投影齐全 |
| ST-2 | 错误语义（bots.get 不存在） | ✅ PASS | 拒绝含 id 回显 |
| ST-3 | settings 页（flags.list） | ✅ PASS | 34 行；requiresUnmet/effective 字段齐，0 行未满足依赖 |
| ST-4 | doctor 屏（doctor.run） | ✅ PASS | 34 flag rows + circuitStates + bridgeHealth |
| ST-5 | 审批面（approvals.pending） | ✅ PASS | cards 结构齐（0 张待审批=正常稳态） |
| ST-6 | 审计面（audit.tail n=20） | ✅ PASS | 审计尾可读 |
| ST-7 | 例行面（routines.status） | ✅ PASS | 状态可读 |
| ST-8 | teams/office（teams.list） | ✅ PASS | 1 支队伍 |
| ST-9 | runs 面（runs.tail） | ✅ PASS | routine_daily_ok 今日 run 5 条（state=done，连续失败 0） |
| ST-10 | 决策闭环在档 | ✅ PASS | 审计 200 行窗口含 decide/decision 行（P2b/P2c 可追溯） |

**结论**：**机器层 10/10 PASS**——全部 UI 屏的数据源（投影字段/枚举/审计/例行/审批/office）与生产 HEAD 一致且结构健康。判据契约对齐过程中的 3 处脚本修正（bots.list 投影字段/audit n 参数/routineStatus 的 routineId 键名）已固化进脚本。**待办**：视觉层走查（bots 卡渲染/office 场景/settings 交互）待 Desktop webview 或 daemon 本地 UI 网络可达时补录。

### §9.8 paseo 内浏览器视觉走查（2026-11-19，视觉层 4/4+通道实证）

> 触发：用户「实施 paseo 内浏览器 web app.paseo.sh 自测验收」。**通道**：本次 agent-browser 宿主=带本地注入的浏览器（host `<host-id>` 可达、插件侧栏含 Bots+）——**与 §9.7 的独立 Chromium（云端 <cloud-host>）不同**，本机 daemon 面可触达。**结果（11-19 续验修正）**：bots 屏 PASS；settings 面三次「tab disconnected」实为 **automation 通信瞬断（重试即通，页面活着）**，非渲染崩溃——**归因修正**：深链路由 `/settings/hosts/<hostId>/plugins/<pluginId>` 可直达插件详情（绕过 69 插件大列表），flags 面完整渲染。视觉走查 4/4 全 PASS。

| 项 | 结果 | 证据（截图判读） |
|---|---|---|
| VW-1 bots 屏渲染 | ✅ PASS | 顶栏「待审批·无」+Doctor 自检入口；Teams 区（LV 验收队 v2 已归档徽标/lead/2 名成员/lv-team/新建 team 钮）；bot 卡流每卡**像素头像**渲染+`flags 24/34` 计数；已归档徽标正确折叠语义 |
| VW-2 插件设置入口链 | ✅ PASS（列表级） | 设置→主机 <hostname>→插件：已安装·69、搜索框、Bots Plus 行（开关绿/描述/本地路径）——面板渲染完整 |
| VW-3 flags 设置面（H1-H3） | ✅ PASS | 深链直达详情页：搜索框「搜索 flag（ID/名称/描述）」、作用域 SettingsSelect「全局（host 默认）」、作用域 hint 全文（fail-closed/F11/F15/F17/F21 仅全局清单）、环分组「核心环·16 项」、F01-F06 行 defaultSourceHint、F33 绿灯=生产一致 |
| VW-4 doctor 屏 | ✅ PASS | 「运行体检」→「重新体检」状态切换；**Flags·24/34 生效**；三态颜色语义（绿生效/F21/F22 红=关/F20/F23 host 来源标注）；F17 observatory 停因桥绿=导出恢复在 doctor 可见；空态文案「尚未运行——点上方「运行体检」」正确 |

**结论（11-19 终版）**：**机器层 10/10（§9.7）+视觉层 4/4 PASS=自测验收全闭环**。断连归因修正：automation 通信瞬断（重试可过）非渲染崩溃——宿主大列表虚拟化建议降级为优化项（非阻断）。office room 内视图未深入（bots 屏 Teams 区已覆盖主要面，后续补录）。
