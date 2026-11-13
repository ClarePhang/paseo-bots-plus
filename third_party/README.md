# third_party — 第三方快照（入库惯例）

产品仓惯例：第三方依赖如需整体冻结，快照放 `<name>@<version>/` **入库跟踪**；登记与许可见 [`../THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md)，吸收/移植代码逐批在 notices 对应节登记。

| 快照 | 上游 | 许可 | 用途 |
|---|---|---|---|
| agent-lobby@0.1.6 | linmh8/agent-lobby（上游已删，但**本地安装仍在**：`~/.paseo/plugins/lobby/a3d7201d-be0b-42df-a5cd-be0f6e06ff20/checkout`，commit `e23536c1dd5493d422579d833a77658403b1b4a9`，v0.1.6） | MIT（`package.json` 声明；无原文，法律注记见 notices §2） | 像素办公室/crew 机制吸收源（已按文件移植进 `client/`） |
| paseo-bots@0.2.0 | oliexe/paseo-bots @ 0.2.0（npm pack tarball，完整性哈希登记于 notices §1；tarball 可再获取但快照自研究仓迁入，2026-11-13） | MIT（存档 `LICENSE`：Copyright (c) 2026 Ondrej Rehacek；法律注记见 notices §1） | 上游机制映射源：ask_bot 工具族/relay 语义/provisionPrimaryChat/BotSchema-label 映射（02 §3.10 等）；索引原在研究仓 `reference/README.md`（现 `docs/research/reference/README.md`） |

**入库判据**：上游消失/不可再生，或离线构建/互导测试需要稳定基线 → 快照入库；上游开源可再获取 → 不快照，研究仓薄引用 + 按文件移植（当前 `paseo-bots@0.2.0` 属此类，见 notices §1）。

两仓分工：产品仓（本仓）=执行/代码/落地，快照按上述判据入库；研究仓（workspace `research/paseo-bots-plus`）=设计/规划/文档核心，参考/依赖只留薄引用不入库（其 `reference/README.md` 为索引）。

**备注（2026-11-12）**：agent-lobby **本地安装且开源**（MIT）——快照入库属其他考虑（移植期 diff 参照/存档），当前保留不动；如无其他考虑，可按两仓分工转薄引用（研究仓 `reference/README.md` 已登记 + 按文件移植），转出前需拍板。本地安装路径即另一份在盘来源，快照并非不可再生。
