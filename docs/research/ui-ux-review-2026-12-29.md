# UI/UX 实机审查报告（2026-12-29，双栏工作台与入口收口后）

## 方法与证据

用无头 Chromium（1600×1000）连接本机 daemon 托管的 Web 前端实测当前 `bots-plus` 前端包（已 reload）。隔离临时 profile 首次进入会出现 24 个串行插件授权模态框，用有界循环（最多 30 次、单次 `page.evaluate` 取坐标后真实鼠标点击、`bots-plus` 点 Allow 其余点 Don't allow）+ 85s 硬看门狗在 **28 秒内**跑完全部页面流转，`pageerror` 为 **0**。

截图保存在 `<PASEO_HOME>/plugin-data/bots-plus/ui-review-s/`：

| 文件 | 画面 |
|---|---|
| `21-ux-overview.png` / `30-ux-dark-overview.png` | 双栏工作台-概览（浅色 / 暗色） |
| `22-ux-bot-detail.png` / `31-ux-dark-detail.png` | 右栏嵌入 bot 详情（未 provision bot） |
| `23-ux-teams-view.png` | 团队视图（F24 生效、0 team 空态） |
| `24-ux-rail-teams.png` | 左列收起为 56px 图标轨 |
| `25-ux-settings-general.png` / `26-ux-settings-flags.png` | 设置中心左竖导航：常规 / Flags Tab |
| `28-ux-sidebar-gear-modal.png` | 侧栏「左侧栏入口设置」弹窗 |
| `29-ux-newbot-modal.png` | 「新建 bot」弹窗（空白初态） |

## 做得好的（保留）

- 分栏骨架在浅色和暗色主题下都稳定渲染、选中行（accent 描边 + 选中底色）辨识清楚；无页面报错。
- 概览三统计卡的视觉层级、快捷入口文案（`Bots+ 审批` / `Doctor 自检` / `Bots+ 设置`）已无歧义。
- 设置中心 176px 左竖导航（图标 + 文字 + 当前项圆角高亮）清晰好用，Flags Tab 在右栏独立滚动正常。
- 双栏左列 Footer 固定 `+ 新建 bot` 与右屏分离的布局成立；「概览」「团队」二级切换符合直觉。

## Findings（按优先级）

### P1-1 概览「缺依赖 bot = 2」统计了已归档 bot，且卡片点不动
- **现象/证据**：`21-ux-overview.png` 左列只有 1 个未归档 bot（`bot 测试 1`）且副标题无缺依赖警告，右屏第三张卡却显示琥珀色 `2 缺依赖 bot`。左看右看找不到是哪 2 个。
- **根因**：`client/workspace-layout.ts` 的 `summarizeBotsOverview` 中 `if (b.unmetRequires && ...) unmetBotCount += 1` 未排除 `b.archived`，而 `activeCount` 排除了归档（本机 3 个已归档 bot 里有 2 个带缺依赖）；同时第三张统计卡是纯 `View` 不可点击（第一张审批卡可点）。
- **建议**：`unmetBotCount` 只统计未归档 bot（与左列默认可见集合一致）；卡片加点击行为（跳 `doctor` 自检页查看缺依赖项，复用现成 RPC 与路由）。

### P1-2 新建 bot 弹窗：provider 空白胶囊框、未输入先报红、默认预设只亮 chip 不填名
- **现象/证据**：`29-ux-newbot-modal.png`：
  1. `provider` 右侧胶囊下拉框完全空白，只剩一个小 `⌄`（宽度缩到约 55px），用户不知道要选什么；且它是「label 左、下拉右」的行式布局，与上方上下堆叠的 `bot ID`、`名称` 输入框左边界不对齐（`provider` 文字明显右缩）。
  2. 刚进弹窗、用户还没敲任何字，`名称` 下面就挂红字「名称必填」，而上方同样必填的 `bot ID` 却不报——两个必填字段校验展示口径不一致；`创建` 按钮禁用态是浅绿底白字，在白底上很淡。
  3. `seedNewBotDraft`（`shared/settings-presets.ts`）在用户配置了默认预设时只回填 `presetId` 与 `defaultProvider`，不回填预设的 `name`——预设 chip 已亮着选中，名称框仍空并红字报错。
- **根因**：
  - `NewBotSheet` 的 `SettingsSelect` `value={draft.provider}`（初值 `""`），`options` 只有 `catalog.providers`（无 `value: ""` 项）→ Select 找不到匹配项标签，渲染空白 trigger。而外层 `newBotFormError` 强制 `draft.provider` 非空才能点创建。
  - `name` 的 `error` 表达式是 `draft.name.trim().length === 0 ? required : null`（无条件触发），`id` 的 `error` 是 `draft.id.trim().length > 0 ? botIdError(draft.id) : null`（空值不报）。
- **建议**：
  - `options` 首项加占位 `{ value: "", label: t("presets.new.provider.placeholder") }`（如 `请选择 provider…`）；对齐 InputField 的 label/控件排版（统一上下堆叠或统一左右 padding 与 label 样式），不再包出额外缩进。
  - 必填错误改为「非空但格式非法立即报错；空值必填在字段触碰过（或点击创建尝试后）才报」：统一跟踪 `touched`（`id`/`name`/`provider` 各自在 onChangeText 时标记），或统一 `attempted` 状态。推荐前者（点创建前尽量不骚扰，摸过的字段给即时反馈）。
  - `seedNewBotDraft` 命中默认预设时同步预填 `preset.draft.name`（仅在 draft name 为空时），补纯函数单测。

### P1-3 Bot 详情嵌入态：kebab 像标点冒号且触控框过小、右栏「概览」冗余而窄轨没有概览、分区目录多一跳且横拉过宽
- **现象/证据**：
  - `22`/`31`：标题 `bot 测试 1` 右侧紧挨着两个极淡的小竖点，视觉上像标题末尾的冒号 `:`。DOM 实测该 kebab `<button>` 尺寸仅 **22×22 px**、内部 SVG `14×14` 且 circle `r="1"`、stroke `#71717a`。左列表行的 pin 按钮（minWidth 32 + hitSlop 6）与 kebab（22 + hitSlop 11）相邻热区外扩后几乎贴合，有误触风险。
  - `22`：详情页头部只渲染了一个 `概览` outline 按钮（因测试 bot `primaryChatId` 为空，「打开主聊天」被条件隐藏）。左列本身就有常驻「概览」按钮，右栏再放一个纯属重复；反过来 `24-ux-rail-teams.png` 左列收成 56px 窄轨后，窄轨里只有 `»`、`+`、bot 头像、底部审批/设置，**没有任何回到概览的入口**。
  - 警告行「未 provision：工作区缺失——在 agent 里用 bots.send 完成 provision」对普通用户是不可执行的黑话（去哪个 agent？发什么？），没有可操作入口。
  - `22`/`31`：17 个分区行在约 960px 宽的右栏里以全宽 52px 单行横拉，左半边是字、右半边一个 `>`，横向大量浪费；且点击 bot 后还要再点一层「基本信息」目录行才能看到配置表单（2 跳才能改东西）。独立 `bot-detail` 窄页面保留目录层级合理，但宽右栏嵌入态没必要照搬窄面板密度。
- **根因**：`client/controls/controls.tsx` `KebabButton` 样式仅 `padding: 4`、icon `size={14}`；`BotDetailScreen` 嵌入态未区分「宽屏工作台内嵌」与「窄面板/独立页」布局，头部 `概览` 按钮是后加的兜底。
- **建议**：
  - `KebabButton` 视觉框固定 `minWidth: 32, minHeight: 32`（compact 40），icon `size={16}`（或换 `Ellipsis` 横三点做行尾、保留 `MoreVertical` 放大尺寸），颜色与 hover 底增强。注意检查 LSP 引用面（公共共享组件，改动只放宽按钮尺寸不改 props 契约，各调用方自动受益，需跑门禁确认无布局回归）。
  - 56px 窄轨顶部（`»` 之后或之前）加 `LayoutGrid` 概览图标按钮，当前概览态高亮；嵌入态详情头部**删掉冗余「概览」按钮**，改为右侧对齐的操作组：有 `primaryChatId` 显示实心「打开主聊天」，无 `primaryChatId` 时不隐藏主按钮位置而是把 kebab 右对齐（`justifyContent: "space-between"`）。未 provision 提示文案改写得更直白（说明主聊天会在首次通过 bot 会话发起对话时自动建立，或提示先配置模型/检查 Doctor）。
  - 嵌入态选中 bot 时**默认打开 `basic` 分区**（直接展示 id/provider/model/工作区/侧栏固定等核心信息，上方仍可一键返回分区列表）；嵌入态且右栏宽度 ≥720 时分区目录改 **2 列卡片网格**（`flexDirection: "row", flexWrap: "wrap"`，每项 `flexGrow: 1, flexBasis: 300`），独立页/窄态维持单列。

### P2-1 左列次行按钮折行
- **证据**：`21`/`22` 中「概览」「团队」在第一行，「显示已归档 (3)」掉到第二行独占一行，300px 左列头部变 3 行高。
- **建议**：归档开关移出视图切换行，放左列 bot 滚动列表底部一条安静的文本行按钮（`显示已归档 (3)` / `收起已归档`），次行只保留「概览」「团队」两个视图 Tab，干净且语义归类正确（归档属于列表成员筛选，不属于右屏视图切换）。

### P2-2 团队视图缺页头、空态按钮右下孤岛、底部空条与 JSON 导入框常驻
- **证据**：`23-ux-teams-view.png`：右屏顶部只有 11px 灰字 `Teams`（与左列按钮中文「团队」不一致，也没有概览/bot 详情那样的标题层级）；下面卡片里第一行是提示文字，「新建 team」是 outline 次按钮、右对齐飘在卡片右下，下方还多出一条空白底边；F31 开时下面还常驻一张 120px JSON 文本框导入卡。
- **建议**：右屏团队视图加统一页头（标题 `团队` + 一句副标题，右侧主按钮 `+ 新建 team`），`TeamsSection` 支持传入外部触发的打开创建弹窗或加 `hideCreateButton`/`embedded` 选项（仅在该视图内隐藏底部自建按钮行与重复 `teams.title` 小标题）；0 team 时卡片内只放居中空态说明（与页头新建按钮呼应，不重复放按钮或只保留一个）；「导入团队包」收进一个默认折叠的行，展开才显示 JSON 文本框。

### P2-3 设置中心左竖导航重复标题与左右顶边不齐
- **证据**：`25`/`26`：宿主顶栏 `Bots+ 设置`（y≈17）下方，左竖列内又写了一遍 `Bots+ 设置`（y≈57）。 Flags 页右栏搜索框从 y≈61 开始，左列「常规」却从 y≈92 开始，左右第一行内容错位约 31px。「常规」面板顶部是一句裸灰字、底部悬空一行提示。
- **建议**：删掉左竖列内的重复标题行（保留紧凑 `paddingTop`），让导航第一项与右侧内容首行顶对齐；「常规」面板的预填说明收进 `SettingsSection`/分组标题（标题「新建 bot 默认值」+ 说明 hint），底部提示整理进带边框的说明卡或精简一行弱化说明。

### P2-4 侧栏齿轮弹窗绿色「新建 bot」喧宾夺主，pin 列表项像「打开 bot」按钮
- **证据**：`28-ux-sidebar-gear-modal.png`：弹窗标题是「左侧栏入口设置」，但最抓眼的绿色实心主按钮是 `Bots+ 新建 bot`；pin 勾选列表每项是一个全宽大 outline 按钮（`bot 测试 1`），没有开关/勾选框控件，看着像点击后打开该 bot；标题行按钮 aria-label 是 `左侧栏入口设置`（行为与名称一致，没问题）。
- **建议**：移除侧栏齿轮弹窗里的 `Bots+ 新建 bot` 按钮（上一轮方案 A 加上后实机看确实抢焦点，且新建入口在左列 Footer 和命令中心已足够），底部只保留 `Bots+ 设置` outline 出口；pin 列表放进 `SettingsCard` 改成「名称 + 右侧 `SettingsSwitch`」行（开关语义一目了然），`在左侧栏固定 bot (0/8)` 文案改为「已固定到左侧栏（0/8）」。

## 建议修复批次

- **批次 R1（P1 全修，推荐先做）**：P1-1 统计口径与卡片跳转、P1-2 新建弹窗 provider 占位/对齐/必填报错时机/默认预设名播种、P1-3 kebab 尺寸热区 + 窄轨概览入口 + 嵌入详情右对齐主操作与默认展开 basic / 宽栏 2 列分区网格。零新增 RPC（LD-4 不变）。
- **批次 R2（P1 + P2 一次全收口）**：在 R1 基础上加 P2-1~P2-4（左列归档行归位、团队页头与折叠导入、设置导航去重对齐与常规分组、侧栏弹窗开关行与去新建主按钮）。

---

**闭环记录（2026-12-29）**：R2（P1 + P2 全部 7 项）已实施并复验通过（`32-r2-*` 至 `40-r2-*` 截图位于同一截图目录），代码门禁全绿，详见 `p0-log.md` 对应条目。另外修复过程中补到一个隐藏非受控输入缺陷：`InputField` 用 `defaultValue` 只在挂载取值，原 `NewBotSheet` 在异步 `seedNewBotDraft` 前先挂载导致预填值写进 state 却显示不进输入框，现已改为 `seeded` 后挂载并对 name 按 `presetId` 重置 key。
