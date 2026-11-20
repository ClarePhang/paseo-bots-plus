# 贡献指南（CONTRIBUTING）

感谢参与 paseo-bots-plus 共建。本项目是 [Paseo](https://paseo.sh) 的多 agent 批量编排插件：把 Paseo agent 当作一等 bot 资源，提供批量创建/委派/审批/例行任务与审计链。人类与 agent 贡献者同样欢迎（agent 约定见 [AGENTS.md](./AGENTS.md)）。

## 环境搭建

- Node ≥ 22.18（项目使用 strip-only 直跑 TS）
- `npm install`
- 本地 Paseo daemon（`paseo daemon status` 可达）；0.16.0 语义对齐（见 THIRD_PARTY_NOTICES 上游快照节）

## 门禁（每个 PR 必须全绿）

```sh
npm run typecheck                    # 双侧 tsc（server + client）
npm test                             # 全量测试（node --test，基线 331+）
npm run design-check                 # 设计断言（红线自检）
node scripts/check-i18n.mjs          # i18n 键集一致（zh-CN ⇄ en）
node scripts/check-redaction.mjs     # 脱敏守卫（真实 ID/本机路径/内部名零命中）
```

**push 门禁**：`check-redaction.mjs` 未通过（或未运行）前**禁止任何 `git push`**（含 fork/备份分支推送）——该门禁优先于发布/备份/协作诉求。pre-push hook 另有**人工确认闸**（默认不推，交互输入 `YES` 才继续）。

**一次性环境配置**（新克隆后）：`git config core.hooksPath .githooks`（启用 commit-msg 提交信息扫描与 pre-push 确认闸），并 `cp .redaction-identity-rules.example.json .redaction-identity-rules.json` 后填入你的真实标识值（规则文件本体 gitignore 不入库——local only；**缺失时 commit-msg hook fail-closed 拒绝一切提交**，守卫扫描则告警降级为通用形态组）。

## 工程约定

- **契约单源**：`shared/bots-contract.ts` 是双插件（bots-plus ⇄ paseo-im）通信契约的唯一事实来源；改契约必须双侧同步并在 PR 说明。
- **审计先于动作**：所有 mutation 先写审计行再执行（`server/audit.ts` 哈希链）。
- **flag 门禁**：新能力一律带 flag（`shared/flags.ts` 矩阵），默认关闭灰度。
- 文档：行为变更同步 `docs/design.md`；踩坑沉淀 `docs/research/p0-log.md` 对应节。

## 提交规范

Conventional Commits（`feat:`/`fix:`/`test:`/`chore:`/`docs:`）；实机 bug 修复三件套：代码 + 回归测试 + p0-log 沉淀。

**本仓风格补充**（2026-11-20 修订：subject 长度规范收紧）：
- **subject ≤72 字符**（超出 72 的细节下沉到 body 分点——`git log --oneline` 一屏可读为准则）；
- 组合 type 允许：`docs+scripts(scope):`（一个 commit 跨文档与脚本两域时，语义清晰优先于单 type 教条）；
- Revert/Merge 使用 git 原生 message 形态（保留 revert 指向语义，不适用长度规范）。
