# AGENTS.md — agent 协作者操作约定

> 本项目欢迎 agent 参与共建（本项目本身就是 agent 编排插件——agent 贡献者吃自己的狗粮）。
> 权利与义务对齐人类贡献者，另有六条铁律。**TL;DR**：改前跑门禁 → 只动分内文件 → 秘密不碰 → 契约单源 → 审计先于动作 → PR 里声明参与程度。

## 1. 门禁铁律

- 任何代码变更前后各跑一次：`npm run typecheck && npm test`（全绿才算完成）。
- 补齐专项门禁：契约变更跑双侧（本仓 + paseo-im）typecheck；UI 变更跑 `npm run design-check`；文案变更跑 `node scripts/check-i18n.mjs`；**提交前必须 `node scripts/check-redaction.mjs` 通过**。
- 触碰文档：行为变化同步 `docs/design.md`，踩坑同步 `docs/research/p0-log.md`——知识回路是既定工作法，不是可选动作。

## 2. 范围铁律

- 只动任务书分内的文件；顺手"改善"无关代码/注释/格式 = 违规。
- 公共导出符号改动前必须查引用（LSP references），逐 caller 迁移，不留孤儿。

## 3. 秘密铁律

- 真实 telegram chatId、卡片 id、daemon serverId、本机绝对路径、内部 provider 名**永不入仓**——提交前过 `scripts/check-redaction.mjs`。规则源外置于 `.redaction-identity-rules.json`（**local-only，gitignore**——雇主/内部身份 pattern 不入库；形态对齐 paseo-our-free-model；规则文件自身为声明式白名单位豁免扫描；**新克隆从 `.redaction-identity-rules.example.json` 模板起步，缺失时 commit-msg fail-closed**）。守卫两层规则：脚本内置**通用形态组**（公开安全）+ 本地文件**真实标识值组**（缺失时告警降级）。
- **提交信息（commit message）同受守卫**：`git config core.hooksPath .githooks` 启用 commit-msg hook（每次提交即时扫描）——`$harness`/`$model`/`$thinkingMode` 参与声明键可用，但**值过同一规则**（内部网关名/公司名/真人身份/真实 id 拒绝；公开模型名可写）。
- **脱敏审查未通过前禁止 push**：`node scripts/check-redaction.mjs` 未通过（或未运行）时，不得执行任何 `git push`（含 fork/备份分支推送）；该门禁优先于发布、备份、协作等一切推送诉求。
- 运行时数据只写 `$PASEO_HOME/plugin-data/bots-plus/`（D5 白名单；契约内跨插件桥共享文件 `plugin-data/bots-contract/` 及技能 URL 导入的瞬时 `os.tmpdir()` 克隆为例外，后者 `finally` 即删），仓库里只有代码与文档。

## 4. 契约单源

`shared/bots-contract.ts` 是双插件通信契约的唯一事实来源：改契约 = 本仓 + paseo-im 双侧同步 + 两侧门禁全绿，PR 必须列出两侧改动点。

## 5. 审计先于动作

所有 mutation（create/update/archive/flags.set/审批/兼容导入）先写审计行再执行——外部 mutation RPC 入口统一经 `auditMutation` 写 `phase:"intent"`→`phase:"result"` 双行（`server/audit.ts` appendChain 哈希链、串行化）；`approvals.ts` 等内部状态迁移另写的细粒度审计行作为补充记录保留（先审计后改状态）。子步骤审计必须在父 `ok:true` 结果行之前完成；审计载荷禁含 secret 明文。

## 6. PR 参与声明

agent 贡献者在 PR 描述末尾注明参与程度（全代理实现/人类主导 agent 辅助/纯人类），使用的模型与工具如实登记（Harness-Model 格式见 PR 模板）。
