# agent-lobby 像素办公室源码侦察报告

> 采集：2026-11-11，只读 scout（本会话内 agent `LobbyPixelOffice`，med effort，5m40s）。
> 证据源：`~/.paseo/plugins/lobby/a3d7201d-be0b-42df-a5cd-be0f6e06ff20/checkout/`（上游已删库，本地 16.6k LOC 纯客户端，本机运行中）。
> 结论消费方：02-design §3.9（UI 吸收评估）。与 `scout-4-dream-skill-opendreams-agent-lobby.md`（调研期快照）互补：本篇是渲染/数据/订阅三层机制级深挖。

## ① 渲染层机制事实

**技术路线：纯 RN 原语 + 代码生成位图 + 自写 PNG 编码器。零 canvas、零 DOM、零打包资源**（唯一资源是 manifest 里的截图）。

- **精灵即代码**：所有像素画以文本网格写在 `client/pixel/`（每字符一像素），绘图函数返回 `Bitmap`（palette 槽位索引 + 尺寸 + anchor），与主题无关、按 key 缓存（`client/pixel/README.md`）。角色外观由 `lookFor(agentId)` 从 id 确定性推导（同 id 永远同脸），角色差异画进轮廓（overseer 帽+斗篷、nexus 天线、meow 猫耳）。
- **上屏管线**：`<Sprite>`（`pixel/sprite.tsx`，memo 化、无状态、永不自动画）把 bitmap 以设备分辨率（`round(scale×PixelRatio)` 设备像素/艺术像素）编码为 PNG data URI，放在**一个** `Image` 里按布局尺寸显示——按布局尺寸编码会在高密度屏糊（`sprite.tsx:26-37` 注释）。URI LRU：1024 条 / 6M 字符。
- **PNG 编码器**（`pixel/png.ts`）：palette-indexed（colour type 3）+ tRNS 透明 + fixed-Huffman deflate，LZ77 只尝试"前一像素"与"上一行"两个距离——放大后的像素画几乎全是这两种重复，单 sprite 几百字节。`upscale()` 在编码前做最近邻放大。
- **合成两级**：`backdrop.ts:roomArt` 把每个房间的地板+墙脸+家具合成**一张**位图（`roomKey` 只含形状/家具/相对位置 → 同形房间共享一张）；`frameArt` 把整栋楼的墙+走廊画成一张叠在房间上（墙体沿 tile 中线，两房间共享的墙只画一次）。房间合成 LRU 32 张 / 8M 像素（README caches 表）。
- **动画四机制**（`motion.tsx`）：
  1. 位移 = `Mover`：web 走 CSS transition（启动时一次 render，运行中零 render），native 走 `Animated` + `useNativeDriver`（`motion.tsx:30-99`）；
  2. 帧循环 = Animation strip：所有帧横向拼进**一张**位图，`Strip` 开一帧宽的窗口——web 直接写 `node.style.transform` 平移（`web.ts:19-30 slideTo`，零 re-render），native 每 tick setFrame 只重渲该 View（`motion.tsx:352-389`）；
  3. **全局单时钟**：一个共享 setTimeout 调度屏上所有 loop，睡到下一个任何 loop 变帧的时刻再唤醒；AppState 进后台直接停表，回前台续（`motion.tsx:262-334`）。注释带实测：同视图对比，CSS 循环动画吃 5-6% 一核，timer 版本"what no animation does"（`motion.tsx:268-277`）；
  4. 呼吸/淡入 = `Pulse`/`FadeIn`：web CSS keyframes，native `Animated.loop`（`motion.tsx:171-260`）。
- **清晰度纪律**：一切尺度 = k/PixelRatio（`pixel/scale.ts` crispScale/snap）。场景尺度由 `scene-model.ts:39-137` 决定：SCENE_SCALE 目标 1.2，侧栏 pane 固定侧栏尺寸，宽 pane 线性放大至 MAX_SCENE_SCALE=2，手动 zoom 上限 3；最小档 = 1 设备像素/艺术像素且 ≥1 布局像素。非整 tile 的偏移必须过 `snap`。
- **减动效/省电**：`useReducedMotion`（AccessibilityInfo，`ui.tsx:47-59`）→ frame0 still、行走变 snap（`office.tsx:190`）；pane 被 tab 压在后面（宿主保留挂载但无尺寸）时 `MotionPaused` context 冻结全部帧循环（`crew-view.tsx:431`、`motion.tsx:340,370`）；滚动出视野的房间 `unseen` 角色帧静止（`office.tsx:791,813`）。
- **文本进位图**：气泡是整张位图（两个比例像素字体，`foldText` 把带音标拉丁字母折成基字母、CJK/emoji 折成单个 fallback 块，`pixel/font.ts`），气泡 LRU 256。**注意：字体不覆盖中文**。

## ② 场景数据模型机制事实

- **唯一数据源**：`PaseoAgent` 列表 + 两个 label：`paseo.parent-agent-id`（父子关系）、`ghostline/role`（仅展示，`model.ts:9-10,26-33`）。`crewState()` 六态纯函数：pendingPermissions→needs-input > error→failed > running/initializing→working > closed > attentionReason=finished→ready > idle（`model.ts:12-22`）。`buildForest` 由 label 建森林，环检测兜底不丢成员（`model.ts:106-160`）。
- **办公室模型**（`office-model.ts`，瓦片坐标 TILE=16，1200 行纯函数 + 独立测试）：`Room/Desk/Team/Pod/Zone/UseSpot/Visitor/Office`。**座位只从不变事实分配**（父 id + createdAt seniority，`Desk.seatKey = rootId/leadId/index`），state 永不参与——"谁的椅子"不随状态漂移（文件头注释 + `placePod`）。
- **形状优化**：`shapeRoom` 枚举每列桌数取占地面积最小的布置（zones 可在桌旁或桌下）；`layoutOffice` 用 skyline 装箱放房间，房间按最老 crew 排序，urgency **不**改变房间位置（`office-model.ts:301-700`）。闭区 room 缩到 1 行地板。
- **Presence 派生**（9 种 activity：typing/asking/stuck/done/wandering/gathering/asleep/away/visiting）：休息位置是**确定性 hash**——每人 dwell 3-6 分钟且相位不同（`breakStretch`），`assignBreaks` 用记忆化 `placeAt` 实现"先到先得、互不抢座、到自己时段才动"（`office-model.ts:830-1000`）；idle 15 分钟（WANDER_MS）后回桌睡。`presences(office, agents, stateOf, now)` + `nextPresenceChange` 全纯——视图只在 wake 时刻重算。
- **closed agent**：无座；desk 保留到他**走出门口**（`holding` 集，`crew-view.tsx:142-152`），房尾立文件柜（archiveLevel 按 1/3/10/30 分级）。跨 workspace 的父 agent 作 visitor 站 walkway，永不占座。
- **渲染防抖**：`shareOffice/sharePresences` 深比较结构共享——没变的房间/桌/visitor 保留原对象引用，memo 拦截重渲（`office-model.ts:1150-1200`）。

## ③ 发现与订阅层：预算制落地

**目录层**（`directory-controller.ts`）：
- 全量：`agents.list` 分页（PAGE_LIMIT=200，MAX_PAGES=10，超限置 truncated）+ `workspaces.list` 同款。
- 增量：**SDK 契约**——`agents.subscribe` 只有在存在一个带 `subscribe:{}` 的 list 调用时才收事件；`openFeed` 用 `limit:1` 的订阅型 list 开一条订阅。`snapshot.subscriptionId ≠ 首次` ⇒ 断线重连 ⇒ **全量 reload**（中间更新不重放，注释明言）。
- 兜底：5min setInterval refetch（`BACKSTOP_MS`）+ 订阅失败重开；`keepKnown` JSON 深比较保对象恒等——refetch 一无所获时连 map 都不换，零渲染。
- workspace feed：整插件一条 `workspaces.list({subscribe:{}})` 观察，引用计数 acquire/release，断开 5min 重试（`workspace-feed.ts`，WeakMap 按连接复用）。header buttons 也吃这条 feed。

**timeline 预算制**（两层，落地细节最值得抄）：
- **hub 层**（`feed-hub.ts`）：每 daemon 连接一个 hub（`hubFor` WeakMap），总预算 `FEED_CAP=8` 条订阅（`feed-plan.ts:20`）。`acquire(agentId, handler, claim{view, rank, onRevoked})`：同一 agent 的订阅被多 view 共享（holders Set）；超 cap 时 `slotFor` **公平分配**：`share = floor(cap/活跃view数)`，只有低于份额的 view 才允许从"份额已超、且独占某 slot"的 view 手里抢走其 rank 最高的 slot，被抢者收 `onRevoked` 回调；高于份额的 view 永不能夺人，防乒乓。
- **plan 层**（`feed-plan.ts:planFeed`）：纯函数输出 subscribe/unsubscribe/recheckAt。只有 `working`(rank 0)/`needs-input`(rank 1) 值得订阅（`WANTED`）；新订阅 20s 内不可夺（hold）；不再被想要的 linger 20s 防闪烁；失败 30s 冷却（FEED_RETRY_MS）；`recheckAt` = 下次无需任何输入计划也会变的时刻，视图据此设一个 timer。
- **消费端**（`use-feed.ts`）：候选 = **当前滚动进视野的房间**的 agents（`office.tsx:819-823` 上报 `roomsInView` → `crew-view.tsx:188-194`）；流 chunk 150ms 批量 flush（FLUSH_MS）；订阅 ready/断线恢复/替换时 refetch tail 20 条回填（BACKFILL_LIMIT）；`subscription_restored` ⇒ 回填（同"不重放"原则）。切 List 模式或 pane 隐藏 ⇒ `enabled:false` ⇒ cap=0 立即全释放。
- **可见性门控**：`paneShown`（宽高>0，宿主把 pane 压后台时无尺寸）；`useShown` HIDE_AFTER_MS=300ms 防拖 splitter 抖动（`use-directory.ts:64-78`）。
- **时钟经济**：静止视图只有一个 timer（`crew-view.tsx:304` 注释），`nextWake` 合并 presence 变化时刻与年龄刻度（15s slack 合并多次变化，上限 6h，`wake.ts:12-28`）。

## ④ SDK 注册面

`index.client.tsx:6-27`，lobby 共用 4 个注册面 + 1 个运行时面：
- `addWorkspacePanel({id, icon, context:"workspace", locations:["explorer","workspace"]})` — workspace tab 里的侧面板（explorer 位置 = Files/Changes 旁边）；
- `addScreen` — 全局跨 workspace surface；
- `addHeaderButton` — **每个 workspace 一个**按钮（由 workspace feed 驱动增删，`header-buttons.ts:39-60`），按下 `openPanel("lobby", {location:"explorer"})`；
- `addCommandCenterItem`×2（workspace 上下文开 panel / global 开 screen）；
- 运行时：`paseo.agents.{list,subscribe}`、`paseo.workspaces.{list,subscribe}`、`agents.ref(id).timeline.{subscribe,refetch}`、`navigation.openAgent`、`layout.{compact,platform}`、`usePaseo()`、`PluginTheme`。未用 addAgentPanel/sidebar/theme 注入。`paseo-types.ts:8-11`：SDK 类型全从 `PluginClientContext` 推导，干净 git 安装无需 dev deps。

## ⑤ 桌面+移动端适配

- 一套 RN 代码跑 web(RNW)+native；**平台分叉收敛到两个文件**：`web.ts`（ON_WEB、slideTo、resizeCursor、anchorScroll、localStorage——手机/无痕模式退化为 session Map，`web.ts:33-67`）与 `motion.tsx` 的 CSS/Animated 双路径。
- **44px 触控**：MIN_TOUCH=44；sprite 小于 44px 用 `touchSlop` padding 补足——注释明确"by layout, not hitSlop, which the web does not promise to honour"（`scene-model.ts:126-129`；`office.tsx:304-306,721-723`）；dock 拖柄 REACH web 24 / native 44（`dock-handle.tsx:11`），读屏 swipe STEP=40。
- 宿主布局线索：`layout.compact` 控列表间距（`crew-view.tsx:540`）、`layout.platform` 传 list（:555）；Office/List 双模式 Chip 切换（:344-345）——窄屏给列表这个降级出口。
- 缩放记忆：zoom/dock 尺寸按 panel vs surface 两个位置分开存 localStorage（`crew-view.tsx:76-93`）。
- 文本不随场景缩放：气泡独立 bubbleScale；全文本进 accessibilityLabel；`characterLabel` 组装"Visitor, Title, Role, State, saying"读屏句（`scene-model.ts:140+`）。

## 六、可吸收能力 → bots-plus 映射 → 缺口分级

bots-plus 现状（已核实）：`index.client.tsx:17-36` 用 addScreen×4 + addSidebarHeaderItem + addSettingsScreen + addCommandCenterItem；数据面 100% 是 `client.rpc` + `useRpcPoll` 5s 轮询（`use-rpc-poll.ts`），无任何订阅；列表每次轮询整表重渲。

| # | 可吸收能力 | lobby 证据 | 映射到 bots-plus | SDK 面 | 数据面缺口 | 分级/风险 |
|---|---|---|---|---|---|---|
| 1 | 状态图标 + 呼吸 StatusDot | `pixel` stateIcon 4/4/6/3 帧；`ui.tsx:63-99` Pulse | bots 列表行图标：queued/running/done/failed/interrupted 六态 → 6 个 8×8 icon；running 用 Pulse 呼吸 | 无新需求 | run 状态已有（scheduler + botsListRpc）；轮询下呼吸只能表达"最后一次快照是 running"，**心跳/进度无从表达** | 🟢 低：纯客户端，pixel/ 自包含可直接搬。移动端安全（strip 共享位图，单 View 重渲） |
| 2 | motion 基建整体（单时钟 + MotionPaused + wake） | `motion.tsx:262-389`、`wake.ts` | 替换 setInterval 轮询 UI 的粗暴刷新；`nextWake(nextRunAt)` 驱动"下次触发前 UI 完全静止" | 无 | 需 scheduler RPC 暴露 nextRunAt/recheckAt | 🟢 低。注意 native 上每帧变更 setState 重渲对应 View，bot 数量大时靠 strip 便宜度兜住 |
| 3 | 审批事件进办公室（气泡/asking 姿态/emote question） | `exchanges.ts` FeedEvent kind:"permission"；tone:"ask" 气泡；presenceOf activity:"asking" | approvalsPendingRpc 出现新卡 → bot 角色头顶 ask 气泡或立起姿态；审批低频，轮询可驱动 | 无 | 无硬缺口，但 **中文气泡是真缺口**：`pixel/font.ts` + `foldText` 只覆盖 ASCII，中文会折成 fallback 块 | 🟡 中：机制可搬，中文文本必须改走 RN `Text` 覆盖层（或扩字体），不能照抄位图气泡 |
| 4 | 启动者森林拓扑（P3/F24/F25 已规划） | `buildForest`→`planTeams`→`planPod`→`placePod`→`shapeRoom`→`layoutOffice` 全纯函数 + `office-model.test.ts` | bot→routine→run 树或 bot 创建的 sub-agent 树 → 房间/pod/座位；以四环（core/guard/channel/smart）为 room 分组 | `addWorkspacePanel({locations:["explorer",...]})`（SDK 0.15.2 有，lobby 实证可用）— bots-plus 目前只有全屏 screen | 依赖两个稳定事实：父 id label + createdAt。sub-agent 树若由宿主 daemon 打 `paseo.parent-agent-id` 则免费；bot→routine 树需 scheduler 侧自定义 parent 推导 [INFERENCE]；bot 无 workspaceId，需退化单房间或环=room | 🟠 中高：代码可整搬且有测试，数据映射需设计；办公室渲染最小宽 MIN_ROOM_WIDTH、cramped 降级路径已备 |
| 5 | 渲染基建整体（pixel/ + backdrop 合成 + 三级 LRU） | `pixel/png.ts`、`backdrop.ts:roomArt/frameArt`、README caches 表 | 办公室/拓扑视图的渲染底座；零资产零 canvas，包体极小 | 无 | 无 | 🟢 低，两处风险：① dark/light 切换或 pixelScale 变化触发全量重编码，同步 JS 有 CPU 尖峰（LRU 6M 字符封顶可兜）；② roomArt 8M px LRU 在移动端内存敏感（lobby 已设界，保持） |
| 6 | 发现层模式（全量+单订阅+断线全量重拉+5min 兜底+keepKnown 恒等） | `directory-controller.ts`、`keepKnown` | **最直接的现状痛点修复**：bot 列表轮询接 keepKnown/shareOffice 式深比较 → 无变化零渲染；若未来做 bot 输出气泡，FeedHub 预算制（cap=8、公平份额、rank 抢占）整抄 | 无 | bot 状态增量事件通道缺失：插件自有 server 无宿主订阅基础设施，需自建事件 RPC 或桥接宿主 `agents.subscribe` | 🟡 中：恒等共享是纯客户端可立即做；事件通道是 P3 前置 |
| 7 | 注册面升级（panel 双 scope + workspace header button） | `index.client.tsx:6-27`；`CrewPanel/CrewSurface` scope 传 null/单 workspace；allWorkspaces Chip | bots+ 加 explorer panel（单 bot 作用域）+ 全局 surface 双形态；header button 每 workspace | SDK 0.15.2 addWorkspacePanel/addHeaderButton 均在 | 无 | 🟢 低 |

**总结**：①②⑤（渲染+动画+wake 经济）和 1、2、7 是低风险直接搬运，无数据面依赖；3 的中文气泡与 6 的事件通道是两个必须重新设计的点；4 的代码全部可搬、卡在数据映射（parent 推导 + room 分组语义）。最大性能红线：所有尺度必须过 crispScale（k/PixelRatio），非整 tile 偏移必须 snap，否则整个办公室糊掉；中文 UI 的文本路径不能进像素字体位图。
