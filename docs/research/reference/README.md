# reference — 上游参考库索引

> **迁移注记（2026-11-13）**：本目录原为研究仓的薄引用索引；快照实体已迁入主仓 [`third_party/paseo-bots@0.2.0/`](../../../third_party/paseo-bots@0.2.0/)（**入库跟踪**，登记见主仓 `third_party/README.md` 与 `THIRD_PARTY_NOTICES.md` §1）。原"薄引用不入库"政策随迁移废止（研究仓已退役，见下方两仓分工修订）。

| 参考库 | 准确路径 | 上游 | 许可 | 用途 |
|---|---|---|---|---|
| paseo-bots@0.2.0 | 主仓 [`third_party/paseo-bots@0.2.0/`](../../../third_party/paseo-bots@0.2.0/)（入库快照，130 文件） | oliexe/paseo-bots @ 0.2.0（`npm pack @oliexe/paseo-bots@0.2.0`，tarball 完整性哈希登记于主仓 `THIRD_PARTY_NOTICES.md` §1） | MIT（Copyright (c) 2026 Ondrej Rehacek；原文在存档 `LICENSE`） | 上游机制映射源：ask_bot 工具族、relay 语义、provisionPrimaryChat、BotSchema/label 映射等（design §3.10 等）；文档引用一律用函数/常量锚点，不用行号 |
| agent-lobby@0.1.6 | 主仓 [`third_party/agent-lobby@0.1.6/`](../../../third_party/agent-lobby@0.1.6/)；本机安装：`~/.paseo/plugins/lobby/a3d7201d-be0b-42df-a5cd-be0f6e06ff20/checkout`（commit e23536c1…） | linmh8/agent-lobby（上游已删；本地安装仍在） | MIT（`package.json` 声明，无原文——法律注记见主仓 notices §2） | 像素办公室/crew 机制吸收源（design §3.9）；已按文件移植进产品仓 `client/` |

规则：新增参考/依赖 = 主仓 `third_party/<name>@<version>/` 快照入库 + 登记（`third_party/README.md` 表行 + `THIRD_PARTY_NOTICES.md`）；本索引只记位置与用途。

两仓分工（迁移后修订）：研究仓已退役并全量迁入主仓 `docs/research/`；主仓（`/home/clare/clare_oss/paseo/paseo-bots-plus`）=设计/规划/文档/代码/落地单一场所，第三方依赖冻结按 `third_party/<name>@<version>/` 惯例入库并登记。
