# 02 · 调研补章（2026-12）：landscape.md 的时效补丁

> `landscape.md` 冻结于 2026-11-10（12 仓核验）。本补章只记录**此后一年内改变设计取舍的外部事实**，不重跑全量调研；引用采集日 2026-12-09。凡与本补章冲突处，以本补章为准；flag 编号仍以 `docs/flags.md` 为运行时权威。

## 1. 技能层已标准化（影响 F12–F14）

| 事实 | 证据 | 对 bots+ 的含义 |
|---|---|---|
| Agent Skills（SKILL.md）成为行业事实标准 | 2025-12 开放标准；2026-10-22 捐入 Linux 基金会 AAIF（连同名称/Logo/GitHub 组织/域名）；70+ 平台集成、约 100 万技能、2.8 亿安装 | F12 存储格式**直接采用 SKILL.md 目录约定**（frontmatter 仅 name/description 必填；name 正则 `^[a-z0-9]+(-[a-z0-9]+)*$` 且须等于目录名；description ≤1024 字符） |
| 渐进式披露是标准核心 | 启动只读 name/description（100 技能≈1 万 token 元数据），正文激活后加载 | F12 的"库→per-bot 选择→注入"模型成立，但注入面应对齐宿主而非自造加载器 |
| 恶意技能是真实攻击面 | VirusTotal：35,878 份样本中 6,637 份恶意（18.5%）；**62% 不含恶意代码**（指令写在自然语言文档） | F12 评审门不能只做 SHA-256（只防"变更"不防"首次即恶意"）：需 + 自然语言注入扫描 + 来源信任级 + 默认关导入 |
| 描述变更即行为变更（rug-pull） | MCP/技能供应链共识：工具或技能描述变化必须重审 | 评审门需对 **description 单独哈希**，变更即回待审 |

## 2. 持久执行成为 agent 栈标配层（影响 F05/F19，结论：不引入）

- Temporal（2026-09 $550M E 轮）/ Restate / DBOS / Trigger.dev / Inngest 均已提供 agent 原语（步骤检查点、崩溃重放、waitpoint 审批）；行业口径："LLM 选下一步，引擎记住已发生"。
- bots+ 现状：run-record 即租约（running+30min 无 endedAt → interrupted，manualRetry）+ tick 对账，**语义同构、无引擎依赖**；执行发生在 daemon 内，插件只编排。
- 结论：**不引入持久执行引擎**（与单用户插件形态不匹配）；F19 补"副作用前检查点"语义测试即可；已知 turn 归属竞态（M6 残余）维持登记。

## 3. 记忆路线分化（影响 F04/F26，结论：保持文件式）

- mem0（向量+图谱即插即用）/ Letta（自管分层）/ Zep（时序知识图谱）/ Cognee（图谱）为头部；基准（LoCoMo vs LongMemEval）存在公开互指造假争议，**不宜作为选型依据**。
- claude-mem/dream-skill 一派的文件式+渐进披露在 token 效率上最优（约 1x vs 向量检索 3–5x）。
- 结论：保持 MEMORY.md（≤200 行）+ topics + 90 天归档 + undo journal；F26 仍按任务型 eval（≥8 手动样本，当前 0/8）晋级，不引向量库。

## 4. 协议与安全基线（影响 F13/F25/F32）

- **A2A 1.0**（2026-03 稳定版；2026-08 入 AAIF；150+ 组织；签名 Agent Card + 任务生命周期）成为跨厂商 agent 委派标准；MCP 为纵向工具层、A2A 为横向协作层。
- **MCP 安全清单**成型：pin 版本/内容哈希、工具描述哈希快照与变更重审、出站白名单、最小权限 token、结构化审计、沙箱。
- 结论：F25/F32 不引 A2A 运行时，但**任务对象/回执语义对齐 Agent Card 形态**（bots-contract 已有 outbox/回执，可映射）；F13 接线按 MCP 安全清单实现（工具定义快照 + 变更重审）。

## 5. 宿主平台变化（影响 F12 定位）

- 本机 CLI 已至 **0.20.1**（2026-12-06 发布 0.19.3；plugin/client/protocol/server 同步 0.20.1）。插件 requirements `>=0.18.0` 覆盖，无适配动作。
- **Paseo 0.20 原生技能管理**：`agent.skills.get_status/reconcile/uninstall/save_selection/import_legacy_selection` RPC；`config.skills.selection = {mode:"all"|"custom",skills[]}`；`skillManagement` feature；官方技能经 `npx skills add getpaseo/paseo` 安装到项目 `.claude/skills`，主机启动时刷新已选技能。
- **但插件 SDK（0.20.1）未暴露 skills API**（client d.ts 无 skills 方法；plugin contracts 无 skills 面）。
- 结论：F12 定位改为「**技能库管理 + 评审门**」，不重造安装/选择；注入面 v1 采用与宿主一致的目录约定（bot workspace `.claude/skills/`），宿主未来暴露 API 后再切。

## 6. 复核结论（对 landscape.md 本身）

- 12 仓机制结论仍有效（审批网关/租约/注意力宪法/域隔离教训均被本轮外部事实强化），**不需要推翻**。
- 缺口：原调研未覆盖技能标准化、持久执行引擎、A2A/MCP 安全事件——已由本补章补齐。
- 阅读顺序：`landscape.md`（2026-11 基线）→ 本补章（2026-12 增量）→ `docs/flags.md`（运行时权威）。

## 来源

- Agent Skills 捐赠 AAIF：<https://www.tmtpost.com/agent/ai-article/21407>；标准拆解：<https://devpress.csdn.net/xclaw/6a9cda75790f037e6e390bd2.html>
- VirusTotal 恶意技能统计：<https://baike.baidu.com/item/SKILL.md/68614698>
- 持久执行对比：<https://agentpedia.codes/zh/blog/temporal-vs-inngest-vs-trigger-dev-vs-restate-agents-2026>；<https://tianpan.co/zh/blog/2026-04-23-durable-agents-async-queue-workflow-checkpoint>
- 记忆框架横评与基准争议：<https://blog.gitcode.com/d8a3ed5bb3e5f641a025b236a46564c8.html>；<https://github.com/zzwcoding/agent-security-learning/blob/main/Agent%E8%AE%B0%E5%BF%86%E5%BC%80%E6%BA%90%E9%A1%B9%E7%9B%AE%E8%B0%83%E7%A0%94.md>
- A2A：<https://linuxfoundation.org/press/a2a-protocol-surpasses-150-organizations-lands-in-major-cloud-platforms-and-sees-enterprise-production-use-in-first-year>
- MCP 安全：<https://defensemcp.com/mcp-security-best-practices>；<https://nodeflare.tech/blog/mcp-security-best-practices-checklist>
- Paseo 技能文档：<https://paseo.sh/zh-CN/docs/skills>；更新日志：<https://paseo.sh/zh-CN/changelog>
