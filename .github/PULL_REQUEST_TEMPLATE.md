## 变更说明

<!-- 一段话说清「改了什么 + 为什么」。实机 bug 修复需附三件套：代码 + 回归测试 + p0-log 沉淀节。 -->

## 门禁

- [ ] `npm run typecheck && npm test` 全绿
- [ ] `npm run design-check` 通过（UI 变更时）
- [ ] `node scripts/check-i18n.mjs` 通过（文案变更时）
- [ ] `node scripts/check-redaction.mjs` 通过（**必须**）
- [ ] 契约变更：paseo-im 侧同步 + 双侧门禁全绿

## 范围

- [ ] 行为变更已同步 `docs/design.md`
- [ ] 踩坑已沉淀 `docs/research/p0-log.md`
- [ ] 新能力已带 flag 并写入 `shared/flags.ts` 矩阵
- [ ] mutation 已按「审计先于动作」模式（`server/audit.ts` 哈希链）

## Agent 参与声明（Harness-Model 格式）

<!-- agent 贡献者必填；纯人类贡献可删本节。 -->

```yaml
participants:
  - role: impl        # impl / review / advise
    agent: true       # 是否 agent
    harness: omp      # claude-code / codex / omp / grok / kimi / …
    model: <provider/model>
    disclosure: 全代理实现 | 人类主导 agent 辅助 | 审查辅助
```
