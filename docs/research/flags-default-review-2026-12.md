# ③ Flag 默认开关审查与全开测试评估（2026-12-27）

> **历史快照（非现行契约）**：2026-12-27 评审存档（当时 456 tests / 宿主 0.22.4）；现行 flag 矩阵与默认值见 `docs/flags.md`，现行路线与状态见 `docs/roadmap.md`。

> 宿主环境：Paseo **0.22.4**。测试产物：L1/L2 自动化测试已进 `tests/flag-matrix.test.ts`（门禁常跑，456 tests 全绿）；L3 在**隔离临时 `PASEO_HOME`** 跑完即清理。
> 本轮只调一处文档默认值相关对齐（`flags.md` F31 requires 列）与一处 kill-switch 缺陷（F33 关不收 relay 端口）+ 日志文案，**未改任何 flag 的出厂默认**。

## 1. 基线与测试矩阵结果

### 基线
- 出厂默认：**默认开 19**（core 16：F01–F16 + guard 3：F17–F19），**默认关 15**（channel 4：F20–F23 + smart 11：F24–F34）。
- 锁死例外：`F11`（审计）显式 `value=false` 被 `flags.set` 拒绝（全关也不关 F11）；清覆盖 `value=null` 允许（回落默认 on）。
- 本机真实 host 覆盖：仅有 `F26=true`（试点中），与出厂默认区分记录。

### L1（纯逻辑 + 文档同源，`tests/flag-matrix.test.ts`）
| 用例 | 结果 |
|---|---|
| 默认基线锁定（core16+guard3=19 on，channel4+smart11=15 off） | PASS |
| `flags.md` 默认列与 requires 列 == `shared/flags.ts` | 首跑 **抓真漂移**：F31 行 requires 写 `F12`，代码/闭包注记/`execution.md` 均为 `F12+F24` → 已修文档对齐并锁住 |
| `UNIMPLEMENTED_FLAGS`（F22/F27/F28/F30/F32）全部默认关且 `flags.md` 点名标注 | PASS |
| 全开组合（34 项全 true）→ 全部 effective=true、`requiresUnmet` 为空 | PASS |
| 依赖不级联（仅开 F25+F24 不开 F33 → 全部不生效，不自动拉 F33） | PASS |
| 闭包不变量（默认/全关/全开/34 个单开组合）：`effective ⟺ requested ∧ 所有 requires 生效` | PASS |
| 源码锚：`flags.set` 的 F11=false 拒绝与 `auditMutation` 包裹存在 | PASS |

### L2（服务级 kill-switch，真实端口与文件效果）
- **WSL 测试陷阱（已记）**：Linux 下关闭端口后，本机 WSL 网络层仍可能让裸 TCP `connect` 瞬时成功（随后 HTTP 请求才 `ECONNRESET`），`ss -ltn` 证实无监听。因此探活统一用 **HTTP `/health` 完整响应**，不用裸 TCP connect 判断端口存活。
- **Webhook kill-switch**：开启 `/health` 200 → 关闭 `/health` 不可达 → 再开启恢复 ✅。
- **F20/F23 IM targets**：F20 on 写目标表、F23 切 `sensitiveCheck` 与 patterns、F20 off 全量写空表收回 stale 路由 ✅。
- **F33 relay**：`relay.close()` 后端口 HTTP 不可达，再次 `mountTools` 可复起 ✅（新增测试支撑）。

### L3（隔离 `PASEO_HOME` 全开 smoke，独立端口 daemon，仅装本插件）
安全隔离验证：全程用 `--home <PHOME>`（不覆盖 `HOME` 环境变量、不用 `paseo daemon config set`——后者不吃 `--home` 会改真实配置，此前踩过坑，本次全程显式改隔离 `config.json`）；结束后比对真实 `config.json`、`flags.json`、`bots-contract/paseo-im-targets.json` 的 sha256 **全部不变**，隔离目录已删除。

| 检查 | 实测结果 |
|---|---|
| 装插件默认基线 | `flags.list` 生效 **19** 项；`doctor.run.unimplementedFlags` = `['F22','F27','F28','F30','F32']` |
| `flags.set` 置 `F11=false` | **拒绝**（报「F11 审计为铁律…不允许显式关闭」） |
| 34 个 flag 逐个 `flags.set` 置 true | 0 错误、34 项 effective=true、0 个 unmet |
| 全开下副作用面 | Webhook 监听 `127.0.0.1:43731`（仅回环、临时端口）；F33 relay 惰性拉起监听 `127.0.0.1:43891`（仅回环）；日志出现旧文案 `3 tools，spike`（已清理为不带 spike 字样） |
| `library.mcp.list` / `library.skills.list`（全开） | 均正常返回（0 条目）；关 F12 后 `skills.list` 立即 fail-closed 抛错；关 F13 后 `mcp.list` fail-closed ✅ |
| 全开 `doctor.run` | `unimplementedFlags` 仍准确列出 5 项未实现项，检查项无 fail ✅ |
| 隔离 bot `bots.create`（复制 codebuddy-code 配置） | 隔离 daemon 未配置任何模型 provider → 宿主拒 `Provider codebuddy-code is not configured`；插件按设计记 `provision.failed` 审计、保留 bot 记录且 `primaryChatId=null`、不抛崩 RPC（「失败不回滚创建，doctor 可见」语义成立） |
| F20 targets 文件 | 在隔离 `plugin-data/bots-contract/` 生成 `{"version":"bots-contract/v1","targets":[]}`（无 chat 故 targets 空）；全关后仍为 `[]`，未串真实 home ✅ |
| 逐个关（除 F11） | 0 错误，关完后仅 `F11` 仍 effective=true（锁死语义，非 bug）；`mcp.list` 立即 fail-closed ✅ |
| **F21 端口 kill-switch（实机）** | `flags.set F21=false` 后 `ss` 中 `127.0.0.1:43731` 消失（日志 `closed`）✅ |
| **F33 端口 kill-switch（实机）** | **修复前缺陷**：关 F33 后 relay 端口 `43891` **仍在 LISTEN**（`flags.set` 只处理了 F21 分支；工具集本身已被 `relayVisibleTools` 置空 fail-closed，所以不是工具越权，是监听资源未回收）→ **已修**：`flags.set` 在 host F33 不再生效时调用 `relay.close()` → 重载插件实机复验：mount 拉起 43891，关 F33 后 **0 残留监听** ✅ |

## 2. 34 项默认开关逐条审查与裁决

裁决口径：默认开只应在「已实现 + 默认行为不带来不可控外部副作用 + 符合安全底线/日常高频基础」；已接线且价值明确、手动触发或纯配置面的默认关项才考虑晋级。样本指标均指 30 天 `metrics`。

### 核心环 core（16 项，当前全默认开）—— **全部维持默认开**
| ID | 默认 | 评估 | 备注 |
|---|---|---|---|
| F01–F03 | on | 维持 on | 基础清单/工作区/模型配置，无独立泄漏面 |
| F04 | on | 维持 on | 记忆/日志/journal；一期接线完整；后续吸收项（日志脱敏）不影响默认开定位 |
| F05–F07 | on | 维持 on | 例行 + 跳过 + 熔断；默认 bot 无 routine 故零自动执行 |
| F08–F11 | on | 维持 on（F11 铁律锁死） | 审批与安全审计底线 |
| F12–F14 | on | 维持 on（有条件） | 共享库默认空库零副作用，评审门/注入扫描在位；**改进项**：F12 off 时顺手清理已注入技能副本（当前只跳过复制不清旧副本）；F13 tools 快照需接 probe 填充（见 ① 报告 A1） |
| F15–F16 | on | 维持 on | 本地遥测（仅本机 JSONL）与 doctor |

### 守护环 guard（3 项，当前全默认开）—— **全部维持默认开**
| ID | 默认 | 评估 | 备注 |
|---|---|---|---|
| F17 | on | 维持 on | observatory 停因桥；off 已不读桥；缺桥文件时降级 |
| F18 | on | 维持 on | 仅副作用前自动重试（writeOccurred 门控），动作写提案不自动改配置 |
| F19 | on | 维持 on | Interrupted 仅人工显式重放一次（`routines.retry`），非自动重试 |

### 渠道环 channel（4 项，当前全默认关）—— **全部维持默认关**
| ID | 默认 | 理由 |
|---|---|---|
| F20 | off | IM 入站与外发路由（写 `paseo-im` targets），外部触达面；requires F01 |
| F21 | off | 开监听端口（虽绑 127.0.0.1 与限流，仍需显式开启）；L3 已证开/关端口即时生效 |
| F22 | off | **未实现**（`UNIMPLEMENTED_FLAGS`）；测试已锁死不可改默认开 |
| F23 | off | 出站敏感检查（发送侧在 paseo-im），requires F20（渠道默认全关一致） |

### 智能环 smart（11 项，当前全默认关）—— 10 项维持 off，1 项列为「候选转开」
| ID | 默认 | 裁决 | 理由与条件 |
|---|---|---|---|
| F24 | off | 维持 off | requires F33（编排权默认关）；团队面需先有编排工具授权 |
| F25 | off | 维持 off | requires F24；bot 间委派涉及跨会话上下文与权限边界 |
| F26 | off | 维持 off（试点中） | 手动样本当前 **2/8**（< 8 晋级线）；本机 host 覆盖保持 true 继续攒样本，**不改出厂默认** |
| F27 | off | 维持 off | **未实现**（冻结待触发清单） |
| F28 | off | 维持 off | **路由器本体未实现**；切模型低层 API 已存在（冻结说明已窄化），解冻仍需先写路由逻辑与拍板语义 |
| F29 | off | 维持 off | 头像已做但语音未消费；TTS 凭据外部依赖 |
| F30 | off | 维持 off | **未实现** + Composio key 外部依赖 |
| F31 | off | 维持 off | 已接线但 requires `F12+F24`（F24 默认关）；单独开默认也会被 requires 闭包拦成 unmet，开默认无意义 |
| F32 | off | 维持 off | **未实现** + 多 host 条件 |
| F33 | off | 维持 off | high risk 编排权；本轮已补齐关 F33 收 relay 端口的 kill-switch |
| **F34** | off | **候选：下个版本可试转默认开**（唯一建议晋级候选） | 理由：已接线（`nightmare.run`）、**纯手动按钮触发**（不自动跑）、只写 `memory/pitfalls/*.md` 不碰主索引、有审计 + requires `F04+F17` 均默认开。开默认效果仅是「bot 详情失败复盘节不再灰掉」。成本：点击会调一次模型（用户主动动作）。若采纳，改动=`shared/flags.ts` F34 `default:"on"` + `flags.md` F34 行 + `tests/flag-matrix.test.ts` 基线注释（测试断言「core/guard 默认 on、channel/smart 默认 off」需改为精确 id 集合断言，避免 F34 转开后测试误报——本次先保持现状断言） |

## 3. 关于「全开」的结论（直接回答）
- **出厂默认全开：不建议**。4 个原因：① 5 项未实现 flag（F22/F27/F28/F30/F32）开了只是制造假阳性 enabled 遥测；② 渠道 F20/F21 默认开会自动监听端口与同步外部路由；③ F33 给 bot 注入 host 编排工具属 high risk；④ F24–F34 多数仍在等试点/外部凭据/数据门。
- **测试全开：非常有价值，且应在隔离环境做**。L3 证明隔离全开一次就抓到一个单测从未覆盖的真实 kill-switch 缺陷（F33 关不收 relay 端口），而全套 L1/L2 已进日常 `npm test` 门禁（456 全绿）。建议将 L3 作为**每次发版前的手动演练清单**（步骤已可复现：独立临时 home → 改 config `listen`+`pluginsEnabled` → install → 脚本置全开/逐项关 → 校验 `ss`/targets/审计/doctor → stop + 删目录 + 比对真实哈希）。
