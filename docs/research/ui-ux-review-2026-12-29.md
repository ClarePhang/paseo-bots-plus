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

---

# 第二轮：剩余设置子页与详情编辑分区实机审查（只读）

## 方法

无头 Chromium（1600×1000）只读点击导航/Tab/分区行/返回键，**未点击任何保存、开关、归档、删除或生成提案按钮**。覆盖设置中心左竖导航剩余 4 个 Tab 与 bot 详情嵌入态的 7 个编辑分区。截图 `<PASEO_HOME>/plugin-data/bots-plus/ui-review-s/`：`50-tab-library`、`51-tab-presets`、`52-tab-compat`、`53-tab-usage`、`60-sec-soul` ~ `66-sec-flags`。11 张全部 `scrollWidth` 无横向溢出，`pageerror = 0`。

## 好的部分

- 左竖导航下 4 个子面板独立滚动正常，Flags Tab 搜索/作用域正常。
- 模型编辑器（`61`）的 chips 组、模式/思考档位、providerOptions 白名单说明清晰且适配宽右栏；记忆、访问控制均整齐。

## Findings

### P1（误导性文案 / 状态逻辑陷阱）

1. **bot 详情 Flags 分区开关把 `effective` 当状态值并在依赖未满足时锁死（`66`）**
   - `FlagSwitches`/`FlagRow` 用左侧 `Icon ToggleLeft/ToggleRight size=20`（看起来像圆点 `◎`，与全局 Flags 页标准右侧 `SettingsSwitch` 完全不同风格）；`on={f.effective}`、`locked = unmet.length > 0 && !f.effective`。
   - 若 bot 显式请求开了某 flag 但依赖未满足，`effective=false` 导致开关显示「关」且禁用，**用户无法在这里关掉自己的 bot 覆盖**。根因还包括 `flags.list` 契约只返回 `{ id, effective, source, requiresUnmet }` 不返回 `requested`。
   - 这里也没有全局 Flags 页已有的 `UNIMPLEMENTED_FLAGS`（F22/F27/F28/F30/F32）「开了没效果」徽标和搜索过滤，34 项平铺。
   - 建议：`flags.list` 元素加可选 `requested: z.boolean().default(...)`（不增 RPC 法数）；改用右侧标准 `SettingsSwitch`（`value=requested`、仅 busy/F11 铁律锁，unmet 只显示红字 hint「前置未满足，暂不生效」不锁死开关）；补未实现徽标与搜索。
2. **访问控制 `FieldGate` 门控提示放在字段上方，张冠李戴到上一个字段头上；F30/F32 未实现语义误导（`65`）**
   - `FieldGate`（`client/editors/access-editor.tsx`）把 `F30 未开启——该字段只读…` 渲染在 children 之前，结果它夹在「MCP 服务器」（F13）下方和「允许的应用」（F30）上方，看起来像是 MCP 的禁用提示（MCP 实际可编辑，「添加」按钮亮着）。
   - F30 在 `UNIMPLEMENTED_FLAGS` 内，提示「在 Flags 区开启后可编辑」暗示开了 F30 就能用应用；`cwd` hint 里「F32 启用后才有运行语义」同样误导（F32 也是未实现 flag）。
   - 建议：`FieldGate` 改为把原因并入字段自身 `hint`（或紧跟字段 label 下方、与字段同容器渲染），门控提示与所属字段绑定；对 `UNIMPLEMENTED_FLAGS` 字段明示「该 flag 尚未接入运行时，开启后也不会生效」。
3. **兼容页谎报「尚无 bot 可导出」+ 空白下拉框；按钮悬在卡片外（`52`）**
   - `client/compat-settings.tsx:75`：`hint={selected ? botOption(selected) : t("compat.export.empty")}` —— 只要没选 bot（`exportId=""`），即便 `shareable` 有 1 个未归档 bot，也显示「尚无 bot 可导出」。
   - `SettingsSelect` `value={exportId}`（`""`）不在 `options` 中 → 空白胶囊只有 `⌄`；导入「添加 bot」按钮在卡片容器外右下。
   - 建议：`options` 首项补 `{ value: "", label: 占位文案 }`；`hint` 按 `loading` / `shareable.length === 0`（真空）/ 未选中（提示先选 bot）/ 已选 四态分开；按钮收进导入卡内。
4. **用量评审「锚定 bot」下拉框空白胶囊（`53`）**
   - `client/usage-review.tsx:150-156`：`value={anchorId}` 初值 `""`，`options={activeBots.map(...)}` 无 `""` 项 → 空白胶囊。下方「先选择一个 bot」hint 写得诚实，但下拉框本身状态不可读。
   - 建议：补 `""` 占位项（如「请选择 bot…」）；建议在公共 `controls` 加纯函数 `optionsWithPlaceholder` 或加测试守卫，防止后续再写出 value 不在 options 中的 `SettingsSelect`（本轮新建弹窗、兼容、用量已是第 3、4 处同型问题）。
5. **库页 MCP 表单 label 写成「技能 id」；两个库常驻新增大表单，列表/评审被挤下去（`50`）**
   - `client/library-settings.tsx:438` MCP 的 id 字段用了 `label={t("library.add.id")}`，而该 key zh 值是 `"技能 id"` → MCP 条目 id 标成了「技能 id」（截图下半部确为「技能 id」+「标题」）。
   - 库页把「技能列表 + 常开 4 字段新增技能表单」和「MCP 列表 + 常开新增 MCP 表单」顺序堆在一个长滚动页里，首屏大半被新增表单占据，空库时尤其像两张表单页而非库管理页。
   - 建议：MCP id label 用专用键 `library.mcp.form.id`（`MCP id`）；库页内部加 `技能` / `MCP` 子 Tab（纯本地 state，默认技能），新增表单默认折叠为「+ 新增…」按钮点击展开，空态给一键展开按钮。
6. **技能与例行分区残留过期占位文案，误导功能未完成（`62`、`64`）**
   - 技能分区 `bots.skills.note` = 「技能挂载只读展示；评审门（F12）状态面随后续批次。」——F12 评审早已实装可用；且该分区确实只能学习沉淀、不能在详情里把库内已评审技能勾选挂载/卸载到 `skillIds`。
   - 例行分区 `bots.runs.later` = 「runs 历史与调度记录随 ③ 批提供。」——`routines.status` 与 `runs.tail` RPC 早已在 46 个 RPC 内上线，详情却仍挂「随 ③ 批提供」且不展示任何调度/run 状态。
   - 建议：文案先诚实更新并给去库评审/Doctor 的明确指引；更进一步可**不增 RPC 法数**复用现有 `routines.status`/`runs.tail` 在例行分区显示最近运行状态/最近时间（列为可选增强项，工作量中等）；技能挂载编辑若要支持需接 `bots.update`（`skillIds` 在 schema 内，但 F12 门控需明确产品口径，本次可先只修文案）。

### P2（一致性与可编辑性感知）

7. **设置子页右屏缺页头与空态引导弱；详情分区双标题（`50`-`53`、`60`）**
   - 预设/兼容/用量/库在左导航已有选中项下，右屏顶部仍只有 11px 灰字小标签；预设空态只是一根横条「尚无预设」，没有告诉用户预设从哪来（可在空态 hint 说明「在 bot 行菜单或详情菜单选『存为预设』，新建 bot 时即可选用」）。建议右屏统一加简洁页头（18px bold 标题 + 一句说明）。
   - 详情返回栏已有 `灵魂设定` 标题，下面编辑器卡片首行又重复小字 `灵魂设定`（`60`）——嵌入态可去掉外层标题栏或卡片内重复标题（建议保留外层顶栏 + 内层只留说明 hint 或字段）。
8. **浅色主题下输入框/文本域缺边框、底色过浅，像纯文本不像可编辑框（`60`-`65`）**
   - `InputField`/`FormTextArea` 默认 `borderColor: "transparent"`、背景 `surface2` 在浅色下接近白底。建议默认细边框 `theme.colors.border`（hover/focus 态再改 accent），提高输入区辨识度。
9. **小文案与 label 细节**
   - `model.provider` zh 值是 `"provider"`、`model.model` 是 `"model"`（其它已是中文），统一改 `"Provider"` / `"模型"`。
   - 记忆 chip `MEMORY.md (10)` 的 10 未说明是行数，可改为 `MEMORY.md（10 行）` 或在 hint 说明。
   - `64` 例行空态文字与右下「添加例行」按钮之间留白偏大，可把按钮紧跟空态或置顶栏右侧。

**S2 闭环记录（2026-12-29）**：上述二轮 P1-1~P1-6 与 P2-7~P2-9 及 label 项已按 S2 方案全部修复（唯一未做的 S3 可选项是把 `routines.status`/`runs.tail` 接入例行分区面板，已把过期文案改为指向 Doctor 页），并经 9 张实机复验截图（`70-s2-*`~`78-s2-*`）与 524 全量测试验证通过。详见 `p0-log.md` 对应条目。
