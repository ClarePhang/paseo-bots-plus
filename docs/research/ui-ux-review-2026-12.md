# ② UI/UX 审查报告（2026-12-27）

> 方法：**静态代码审查为主**，覆盖 `bots-screen` / `approvals-screen` / `flags-settings` / `library-settings` / `doctor-screen` / `model-editor` + `search-picker` / `controls` / `use-rpc-poll`。
> 边界说明：本轮**未新跑实机截图**——生产界面只读截图用户未勾选，隔离 daemon 无已配置模型聊天数据（截图价值低且要再起一套环境）；已在上轮 11-30 LV 视觉走查（390×844 五屏）基线之上做代码级审查。下列问题均给出可核对的 `文件:行` 证据，不依赖截图猜测。
> 本轮**未改任何 UI 代码**；末尾给可直接实施的修复分批建议。

## 1. 现有做得好的底子（应保留，不在修复中破坏）

- **i18n 组件文案门禁有效**：全 `client/**/*.tsx` 扫描 JSX label/title/placeholder/description 中的硬编码中文 = **0**（与 `check-i18n.mjs` 0 未翻译一致）。唯一漏网是 `shared/flags.ts` 的数据字段 `def.title`（见 P2-2）。
- **44pt 与 compact 基线**：`Button` compact 下 sm/xs 一律 `minHeight: 44`（`controls.tsx:78`），审批页按钮固定 44；已声明的 SearchField 32px 上游几何豁免有注释。
- **选择器与工具函数**：`SearchPicker` 对 >10 项走 Modal + `FlatList` 虚拟化 + 自定义 id 兜底（规避上游 #64 长下拉不滚动问题）；`controls/native.ts:65` 已有清洗 RPC 包装错误的 `errorText()`（只是没被普遍调用）。
- **门控意识**：bot 详情用 bot 生效 flags（`bots-screen.tsx:976` + `:1006`）做 `flagOn` 分区门控；`doctor-screen.tsx:47-65` 已有 `unimplementedFlags` 标注；`FlagsSettingsScreen` 对 `requiresUnmet` 用「可点但 toast 解释、不写 RPC」的 fail-closed 处理。

## 2. Findings（按优先级）

### P1（直接影响用户判断或功能闭环，建议优先修）

**U1-1 `useRpcPoll` 会吞掉手动 `refresh()`，最长 30 秒显示旧状态** — `client/use-rpc-poll.ts:47-77`
- 机制：某请求 in-flight 时触发 `refresh()` → `tick` 变化重建 effect → 旧 effect cleanup 令旧请求 `alive=false`（旧响应 `:59` `if (!alive) return` 丢弃）→ 新 effect 首次 `load()` 又撞上尚未清的 `inFlightKey.current`（`:48` 直接 return）→ 此后只能等 `setInterval` 满一个完整周期。设置页 interval = **30s**，bot 详情 = **5s**。
- 这正好解释了 `p0-log` 2026-12-09 实机观察到的「评审/停用后徽标有 1–2s 轮询延迟、稍后才变」。
- 修法：加一个 per-hook 的 `pendingRefresh` 计数/ref——in-flight 时 `load` 不直接 return 而是记一笔；当前请求 `finally` 发现 `pendingRefresh>0` 立即补跑一次最新 `load`。抽成纯状态机函数写 `node:test` 单测（模拟慢请求中点 refresh → 完成后立即发出第二次请求，只 2 次请求、结果收敛到新数据）。改动 S。

**U1-2 Flags 设置页看不到「未实现」标识，开 F22 等像真开了** — `client/flags-settings.tsx`（全文无 `UNIMPLEMENTED`）
- 对照：`doctor-screen.tsx:47` 有 `unimplementedFlags` 后缀和警示节；`flags.md:57` 与 `design.md:175` 都写「doctor 与设置页标注」——**设置页没兑现**。
- 后果：用户在 Settings 里打开 F22/F27/F28/F30/F32，经过风险确认后看到 switch 为 ON（`effective=true`），以为功能已生效；只有翻去 Doctor 页才能发现。
- 修法：从 `shared/flags.ts` 直接 import `UNIMPLEMENTED_FLAGS`（纯常量，无需改 RPC），在 `FlagsSettingsScreen` 行 label 后加 `(未实现)` 后缀（复用 `doctor.flags.unimplementedSuffix` 文案或新键）+ 顶部一条 `Alert` warning 列出未实现项；确认弹窗对这些 flag 也补一句「开启无运行时效果」。改动 S（与 ③ 的防假阳性目标直接一致）。

**U1-3 审批页非 `memory-write` 卡的「确认」没有任何执行效果，文案却让用户以为执行了** — `client/approvals-screen.tsx:57-67,141` + `server/approvals.ts:126-135`
- 事实：`decideNow` 只把卡文件 `status` 改为 `"approved"`/`"rejected"`，唯一检查 `approved` 并执行下游动作的是 `server/dream.ts:317`（`dream.apply`）。`grep "approved"` 全 server 仅此一处消费。
- 但库里存在 `fix-script`（脚本修复）、`routine-disabled`（例行停用）、`flag-promotion`（flag 晋级提案）三类 `kind`（`zh-CN.json:24-26,467`）。对这些卡点「确认」，按钮写「确认」、toast 写「已确认」，用户合理预期是「恢复了例行 / 应用了晋级 / 执行了脚本」，实际**只关了一张单**。代码注释（`approvals-screen.tsx:39`）自己写了「仅改状态，无应用语义」，但这个事实没传达给用户。
- 修法（两步）：
  - 文案诚实（立即，S）：非 `memory-write` 卡按钮改为「确认决定/关闭」，卡片底部加一行说明「该提案记录决定后不会自动修改配置/执行脚本，需到对应设置手动处理」（`approvals.kind.custom` 同提示）；移除「flag 晋级提案已生效」暗示。
  - 执行器补齐（可选后续，M）：`flag-promotion` 和 `routine-disabled` 其实最容易接真执行（批准后按卡内 payload 调 `flags.set`/`bots.update` 恢复 routine 并走 `auditMutation`）；`fix-script` 涉及执行脚本副作用，建议保留人工执行入口链接。

**U1-4 库设置页 MCP 无法添加 + 评审在「盲审」且状态假阳性** — `client/library-settings.tsx`
1. **MCP 没有新增表单**：全文未 import `libraryMcpAddRpc`，MCP 区只有列表和评审/启停（`:152-186`）→ 新用户想建 MCP 条目**在 UI 里完全做不到**（只能外部调 RPC 改数据），与 F13 已接线+刚做完 v2 注入的能力严重不匹配。
2. **评审看不到技能正文（盲审）**：`SkillRow`（`:21`）与渲染（`:130`）只展示 `title/description`，没有 `body` 查看入口 → 用户不看 SKILL.md 内容就点「评审」通过。安全评审门的核心前提是「人看过内容」，UI 把这一步变成了盲签。
3. **状态显示假阳性 + 重审按钮锁死**：`statusKey`（`:25-29`）只看 `reviewedSha ?? reviewedFingerprint` 是否非 null，**不比对当前内容哈希**；条目启用后再改文件，`reviewedFingerprint` 仍在 → UI 继续显示「已启用/已评审」，但实际注入已被我们服务端拒（`materializeSkills` sha 不符跳过、`buildLibraryMcpServers` 返回 `review-stale`）！而且 `review` 按钮 `disabled={busy !== null || row.enabled}`（`:145,182`）在 `enabled=true` 时禁掉 → 用户必须先停用、再评审、再启用才能恢复。
4. **无标签输入框 + 缺绑定指引**：新增技能用 4 个只有 placeholder、无 label 的 `FormTextArea`（`:83-119`，id 也是多行 48px 高）——填入文字后 placeholder 消失，分不清哪框是哪项，也无 SAFE_ID 即时提示。MCP 条目启用后没有任何文案指引「还需在 bot 详情 → 访问控制 的 `mcpServerIds` 填入该 id 才会注入 chat」。
- 修法（UI 批 2，规模 M）：MCP 加新增表单（含 transport 切换 stdio/http、url/command、pin）；`library.skills.list` / `library.mcp.list` 输出各加 `reviewCurrent: boolean`（服务端按当前 sha/fingerprint 比对，契约 output 加可选字段向后兼容、RPC 数不变 LD-4 不受影响）；UI 状态显示三态（未评审 / 已评审 / **已变更待重审**），技能行可展开看 `body` 预览，`enabled && !reviewCurrent` 时允许直接点评审且提示当前未生效；id 改用 `InputField`（有 label）加即时格式校验；MCP 列表底部加 `mcpServerIds` 绑定提示。

**U1-5 错误提示普遍直接弹原始 `e.message`（带 `requestType=… code=…`）** — 8 个文件 20 处 vs `errorText()` 仅 6 处
- 分布：`flags-settings`、`library-settings`、`approvals-screen`、`bots-screen`、`doctor-screen`、`office-panel`、`compat-settings`、`use-rpc-poll.ts:61`（错误内联展示）。
- 实测效果（③ L3 抓到的原样）：`Request failed: F12 未启用：library 面 fail-closed（开启后重试） requestType=plugin.rpc.invoke.request code=handler_error` —— 用户要看一串协议内部字段才读完一句话。
- 修法：统一改 `errorText(e)`（`controls/native.ts:65` 已会剥 `Request failed:` 与 `requestType=/code=` 尾），涉及 8 个文件的纯字符串替换 + 单测锚（可用源码扫描测试禁止 client 屏直接 `toast.error(... e.message)`，防回归）。改动 S，体感收益高。

### P2（一致性与信息架构，建议随后）

- **P2-1 Flags 确认弹窗正文用实时 scope，未用冻结的 `c.scopeKey`** — `client/flags-settings.tsx:195-198`
  - `confirmPending`（`:112`）正确使用冻结的 `c.scopeKey` 提交，但 Modal 正文 `scope: isHost ? ... : fmt(..., { botId })` 用的是组件当前的 `scopeKey` 派生的 `isHost`/`botId`。`:15` 注释明确写「用弹窗态冻结的 scope/botId 防作用域漂移」，结果执行防了、给用户看的文字没防。宿主 Modal 若非严格模态、用户切换了下拉 scope，会出现「文案写着改 A bot、实际改了 B bot」。
  - 修法：由 `pendingConfirm.scopeKey` 计算 `isHostC`/`botIdC` 渲染正文。改动 S（3 行）。
- **P2-2 flag 标题与搜索在英文界面显示中文** — `client/flags-settings.tsx:165`（`flagMatches` 在 `:122`） + `shared/flags.ts:18`
  - `label={`${f.id} ${def?.title}`}` 直接用了 `flags.ts` 的中文标题字面量，en.json 中 `flags.title.*` 键为 **0**。英文 locale 下每行显示 `F04 记忆+日志+撤销`（英文 description 在下、中文标题在上）。
  - 修法：i18n 增 `flags.title.F01..F34` 双语键（zh 与 `flags.ts` 对齐，en 写英文标题），设置页 `label` 与 `flagMatches` 改用 `t("flags.title.<id>")`；`flags.ts` 的 `title` 保留为缺省回退不动（避免破坏 flags-description 测试与其他引用）。改动 S/M（34×2 键，i18n 门禁 632→666 自动纳入）。
- **P2-3 Bot 详情 17 个分区全部平铺展开、后台空跑读取** — `client/bots-screen.tsx:1062,1310-1355`
  - 注释仍写「12 区块骨架」，实际已 **17 个**（bot 4 / knowledge 6 / automation 2 / agent 3 / activity 2）。默认「全部」视图无折叠（宿主 `SettingsSectionProps` 只有 title/info/trailing/children，不支持折叠），每个区全量挂载 → `MemorySection`（textarea 160px）和 `LogsSection`（textarea 200px）**即使用户没看日志也自动 `memoryLogsReadRpc` 读首个日志文件**，且各自维持 30s 轮询。
  - 修法：给 `SettingsSection` 外层加 `trailing` 折叠按钮（chevron `Icon` + `accessibilityLabel`），`{open ? s.content : null}` **条件挂载**（收起时不 mount → 不轮询不读文件）；默认只展开首组核心卡（如 `basic`/`model`）或记忆「上次展开的组」；把 `dream` 并入「记忆」卡内的子区块（都是 F04/F26 记忆面，少一张卡）、把 `voice`/`avatar` 在 F29 关时合并成一行紧凑提示而不是两张完整空卡。同时修正过时的「12 区块骨架」注释。改动 M（纯前端，不改契约）。
- **P2-4 控件与小交互细节**
  - `SheetActions`（`controls.tsx:95`）固定 `flexDirection: "row"` 无 `flexWrap`：窄屏/长中文按钮（如「运行 nightmare 复盘」+ 次按钮或 leading）容易溢出。建议加 `flexWrap: "wrap", rowGap: 8`（一行 CSS，回归现有截图即可）。
  - `Button` label `numberOfLines={1}`（`controls.tsx:83`）：长 label 截成 `…` 无完整查看途径（`accessibilityLabel` 有全串，但视力正常的桌面用户看不到）。折叠详情副标题建议放宽至 2 行或收窄文案。
  - 关闭被依赖的 flag 时（如 host 关 F33，会连带使 F24/F25 失效），确认弹窗只讲本 flag 后果，不提示「开启中的依赖方 F24/F25 将变为未生效（可在 bot/Flags 列表重新开启）」。可在 `FlagsSettingsScreen` 用 `FLAGS` 反查 `requires.includes(id)` 且 `effective` 的项列进确认弹窗（纯前端计算，S）。
- **P2-5 F08 关闭时审批页无门控提示** — `client/approvals-screen.tsx:41` 起
  - `approvals.pending` 服务端不查 F08（正常返回卡），`approvals.decide` 查 F08 → F08 关闭时页面显示 pending 卡，点批准才报错。修法：页面读 `flagsListRpc` F08 effective，off 时顶部显示 `FlagOffNote("F08")` 并禁用操作（与 bot 详情同款）。

## 3. 可直接采纳的 Paseo 规范基线（来自 personal-assistants `DESIGN.md`，作为后续 UI 验收 checklist）

- 长说明收进标题/字段旁 **Info 图标**（hover 显示、键盘 Enter/Space 切换、移动端点按）；当前状态、错误与下一步操作保持可见，不收进 Info。
- 表单分组：标签在控件上方（间距 8px），必填/格式限制写在输入框下方的说明里；**提交失败显示具体原因并保留已输入内容**（我们新增技能表单这点已做到——失败不清草稿，值得保留）。
- 只读摘要行：标签与值同行同字号同行高，靠字重与语义色区分，不强换行、窄屏自然换行（Flags 设置行、Dream 结果行可照此对齐）。
- 回执/提案卡统一：左侧 16px 图标 + 标题同行，正文占满，操作统一放正文下方靠右 ActionBar（窄屏换行）。

## 4. 建议实施批次（待拍板，本报告不含代码改动）

| 批次 | 包含项 | 改动面 | 契约影响 |
|---|---|---|---|
| **UI 快修批 A**（推荐立即做） | U1-1（refresh 不丢）+ U1-5（`errorText` 统一）+ U1-2（设置页未实现标识）+ P2-1（弹窗 scope 冻结）+ U1-3 文案诚实部分 + P2-4（SheetActions wrap） | 6–8 个 client 文件 + 新增纯函数测试 + 少量 i18n 键 | 无新 RPC、不改契约 |
| **库评审闭环批 B** | U1-4 全部（MCP 添加表单、正文预览、reviewCurrent 状态、启用失效可重审、InputField 带 label、绑定提示） | `library-settings.tsx` + `server/library*.ts` list 输出补字段 + 测试 + i18n | output 加可选字段（向后兼容），RPC 数仍 44、LD-4 不变 |
| **信息架构与英文化批 C** | P2-3（详情折叠与懒挂载、dream 归并）+ P2-2（`flags.title.*` 34 双语键）+ P2-5（F08 off 审批页提示） | `bots-screen.tsx`、`flags-settings.tsx`、i18n 双 json | 无契约变化；需重跑一次 390/1280 实机截图走查验收 |
| ~~执行器补齐~~ **核实后不实施（2026-12-27）** | 核查源码：`routine-disabled` 是 F07 熔断停用**后的通知卡**（标题「已自动停用」，scheduler.ts:682-690），`fix-script` 是建议人工处置卡（无执行 payload），`flag-promotion` 仅在枚举中声明、全仓无发出代码 | — | 批 A 的「仅记录决定」已是终态正确语义 |

未勾选截图的前提下，若实施批 A 或 C，建议在同一批次内补跑 390×844 / 1280×800 实机截图验收（可放在隔离 PASEO_HOME 里造 bot 卡片/审批卡/flags 列表态，只测界面渲染与折叠交互，不需要真实模型跑 turn）。
