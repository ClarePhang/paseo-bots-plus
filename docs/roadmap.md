# Roadmap（非承诺规划）

> 本文记录曾在早期 flag 矩阵（v1.2，34 项）中登记、但**从未接入运行时**的占位方向，以及 2026-12-30（D1-A）从矩阵与 UI 中退役的处置。这里**不是承诺清单**：任何一项重新立项都需要新的设计评估、`FlagDef` 矩阵回归（含默认 off）、测试与实机验收，并按 `docs/design.md` 的批次纪律落地。

## 已退役的占位 flag（D1-A，2026-12-30）

| 原 ID | 方向 | 当初定位（v1.2 矩阵摘录） | 冻结理由 | 重启时的已知前置 |
|---|---|---|---|---|
| F22 | 晨报 / proactive 分诊 | 主动打扰需先验证信噪比（依赖 F05+F17） | 主动打扰的信噪比未验证 | 触发源设计、防打扰节流、模型配额预算 |
| F27 | 主动触发器（变化/阈值/上线） | 仅定时触发之外的触发面 | 触发器风暴风险 | 事件源接入、节流与命中率评估 |
| F28 | 小模型路由器 | 按任务路由到更小模型 | 增加模型依赖；路由策略未拍板 | 低层 `DaemonClient` 已有切模型 API（见 absorb B5）；systemPrompt 热更限制需方案 |
| F29 | 语音配置（TTS 朗读） | bot 语音名称与朗读回复 | 依赖外部付费 TTS 凭据；SDK 无音色枚举/试听面 | TTS provider 选型与凭据、`voice` 字段已有存储兼容 |
| F30 | Composio 互联应用 | 外部 SaaS 应用编排 | 外部 SaaS + relay 暴露面 | Composio key、`apps` 字段已有存储兼容 |
| F32 | 跨 host 分派 | 跨 Paseo host 派发任务 | 需多 host 注册 | 多 host 拓扑与委派语义（可参考 F25 ask_bot） |

## 处置说明

- 矩阵由 34 项收敛为 **28 项已实现 flag**；上述 6 个 id 不再出现在 `shared/flags.ts`、设置 UI 与 Doctor 页。
- 历史 bot/配置 JSON 中的残留 `flags` key（如 `F22: true`）在读取时**忽略**（`computeFlags` 只解析在册 def），不会报错也不会复活任何行为。
- `bots.apps` / `bots.cwd` / `bots.voice` 等仅为上游兼容保留的存储字段不受影响；对应编辑面已随 D1-A 移除（数据仍随导入导出保留）。
- 重新立项任一方向时：恢复原 id 或新分配 id 均可，但必须补齐矩阵行、`flags.title/description` 双语键、默认 off、依赖闭包与对应测试（`tests/flag-matrix.test.ts`、LD-1..LD-5）。

## 待开发事项盘点（2027-01-01，rc.4 后）

> 本节按**当前代码与远端事实**区分：①发布/上架收口（0.1.0 主线）、②可选开发候选（需立项拍板）、③长期样本与特殊环境验证、④跨仓/上游外部依赖。以下均非承诺日期；对外发布、push、npm publish、registry 提交与真实模型配额调用须单独确认。

### ① 发布与上架收口（0.1.0 主线剩余项）

- **M1 官方 Registry 上架（尚未提交）**：`getpaseo/plugins` 的 `plugins/clarephang/` 目前仅有 `im.json`，Bots+ 尚未提交上架申请（GitHub 仓库 description/topics/homepage 与 Release `v0.1.0-rc.4` 已就绪）。分发二选一（也可先 Git 后切 npm）：
  - **Git 源上架**：以公开仓库 URL + 固定 tag/commit 提交 `https://github.com/getpaseo/plugins/issues/new?template=submit-plugin.yml`，零 npm 账号要求；后续版本需在 registry 手动提更新。
  - **npm 源上架**：registry 可对 npm 新版本自动开更新 PR；需 `npm login`（用户交互，agent 不代持凭据）、scoped `name`、`files` 白名单与 `repository` 字段，发布后在隔离 daemon 验证再提交。
- **商店首图合规增强（上架前建议）**：当前 `paseo-plugin.json` 默认 `media` 首图 `assets/promo/01-workspace.png` 是内嵌中文界面的合成宣传卡，而官方 publishing 指南要求默认 `media` 截图在 **Settings → Language → English** 下截取当前真实界面、使用示例数据。建议补一张英文界面真实工作台截图放首位，宣传卡顺延（`translations["zh-CN"].media` 同步补中文真实截图或保留现有中文卡）。`OVERVIEW*` 合规与安装 `build` 摩擦此前已收口。
- **`0.1.0` 正式版转正**：待 M1 评审反馈与 rc 期缺陷收敛后，bump 正式版本并跑隔离安装演练（流程同 rc.4）。

### ② 可选开发候选（均需新立项/拍板）

- **服务端报错与推送文案 i18n 余量**：精选 25 码（§3.36）与技能 URL 导入 21 码（§3.39）已落地；其余未编码面包括 MCP 探测/配置报错、团队包校验、relay/ask_bot 工具错误等（部分属排障文本或工具回执，不应盲翻）。通知推送文案（OS 弹窗 / Telegram 代批）需先引入 host 级「通知语言」设置才能做，因服务端没有统一接收者语言上下文。
- **技能导入后续生态面**：C2 已落地 GitHub/skills.sh URL 导入与多文件资源评审门（§3.35/§3.37），上游 `paseo-bots` v2 文件包已由 `compat.import-upstream` 覆盖。可选增量仅剩：个人技能库 ZIP/本地目录导入（需另做路径/压缩炸弹/符号链接安全评估），或上游 share 单技能包格式（需先确认实际用户需求，避免重复造信封）。
- **团队任务停滞升级提醒（absorb C3）**：全员闲置但团队任务未完成 → 先提醒未回应成员 → 再提醒协调者 → N 次无果发 Paseo 通知。前置：`F24`（默认 off）真实团队试点样本、防提醒风暴节流、模型配额预算。可搭配「`@提及` 才唤醒」规则评估。
- **A2 隔离 E2E 覆盖扩展**：`npm run e2e` 已落地（隔离 home 安装 running + 浏览器只读冒烟）。可选扩展最小副作用写链路用例（临时 bot 建/归档、语言三态切换、MCP 表单校验），仍不进默认 `npm test`。
- **早期已知残余技术项（非新功能）**：`writeOccurred` 第③层 history 扫描兜底（§3.3 铁律 3：仅对投影 tool grants 的 provider 有意义，生产 omp 走 permission hook ①②层已覆盖）；`primaryChat` 复用下 pending 归属极窄竞态根治=存量 bot 补 `routineChatId`（迁移工具 `scripts/migrate-routine-chat.mts` 已实装，属生产运维动作而非新开发）。

### ③ 长期样本与特殊环境验证（V1/V2，非纯编码）

- **F26 dream 样本累积与默认开关评估**：代码晋级阈值 `MIN_SAMPLES=8`（`server/usage.ts`），F26 维持默认 off；样本需真实使用/手动 dream 跨天产生（消耗模型配额，执行前确认），此前窗口台账记录 0/8。
- **隔离密码保护 daemon 实测**：`PASEO_PASSWORD` 透传、CLI `paseo daemon status` listen 回退与重连代码已在（B3），但密码开启后真实 daemon 4401/握手与重连全链尚未在隔离 `PASEO_HOME` 实测。
- **移动端真机紧凑布局、非 Owner 多账号真机权限**：窄视口与权限空态代码已落地并过桌面无头验证；iOS/Android 真机布局与多账号协作链路仍属实测项。

### ④ 跨仓与上游外部依赖（单侧不可闭环）

- **paseo-im `targets[0]` 兜底路由**（`server/routing.ts`，在 paseo-im 仓）：无显式去向的 IM 会话可能落入首注册 target（历史上曾是探针 bot）；需 paseo-im 侧改「显式绑定必填」或契约路由元数据，双侧协调。
- **上游 `daemon.appendSystemPrompt` 未投递到 custom ACP providers**：已报上游 issue `getpaseo/paseo#8705`（OPEN）；影响依赖该通道的自定义 ACP provider 场景。
- **已落地勿重复立项**：R0、D1-A、D2（fresh-per-run）、D3（成功通知）、D4（compactSnapshot + 非回环暴露告警）、A1 领域拆分、A2 E2E、A3 聊天日志+脱敏、B1 journal diff+按条目 undo+CAS、B2 `O_NOFOLLOW` 有界读写、B3 连接认证与 CLI listen 回退、C2 多文件资源导入、例行手动立即运行均已实装。
