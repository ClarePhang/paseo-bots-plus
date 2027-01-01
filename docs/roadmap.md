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

## 其他候选方向（从未入矩阵）

- **技能来源导入**（C2 v1 已于 2027-01-01 落地 GitHub / skills.sh URL → 评审门草稿，见 `docs/design.md` §3.35）：后续可选增强=多文件技能资源（脚本/模板）一并复制与上游 share 格式导入；仍绝不免审导入。
- **团队任务停滞升级提醒**：依赖 `F24` 团队面试点（absorb C3）。
- **例行投递模式增强**（`fresh-per-run` 已于 2026-12-30 作为 D2 落地）、**例行成功通知**（D3 已落地）。
- **服务端文案 i18n 全量覆盖**、**可重复隔离 E2E 回归集**、`index.server.ts` 领域拆分：见 `docs/research/full-roadmap-2026-12-30.md` 的 A1/A2/V 批规划。
