# reference — 上游参考库薄引用（不入库）

本目录存放参考/依赖的**本地源码存档**；按薄引用政策**不纳入版本控制**（clare_workspace `.gitignore`：`research/paseo-bots-plus/reference/*/`）——版本控制内仅保留本 README：只记位置与用途，不拷贝内容。

| 参考库 | 准确路径 | 上游 | 许可 | 用途 |
|---|---|---|---|---|
| paseo-bots@0.2.0 | `/home/clare/workspace/clare_workspace/research/paseo-bots-plus/reference/paseo-bots@0.2.0/`（本地存档，未跟踪） | oliexe/paseo-bots @ 0.2.0（`npm pack @oliexe/paseo-bots@0.2.0`，tarball 完整性哈希登记于主仓 `THIRD_PARTY_NOTICES.md` §1） | MIT（Copyright (c) 2026 Ondrej Rehacek；原文在存档 `LICENSE`） | 上游机制映射源：ask_bot 工具族、relay 语义、provisionPrimaryChat、BotSchema/label 映射等（02 §3.10 等）；文档引用一律用函数/常量锚点，不用行号 |
| agent-lobby@0.1.6 | 本机安装：`~/.paseo/plugins/lobby/a3d7201d-be0b-42df-a5cd-be0f6e06ff20/checkout`（commit e23536c1…）；产品仓另有入库快照 `third_party/agent-lobby@0.1.6/`（备注见其 README 与 notices §2） | linmh8/agent-lobby（上游已删；本地安装仍在） | MIT（`package.json` 声明，无原文——法律注记见产品仓 notices §2） | 像素办公室/crew 机制吸收源（02 §3.9）；已按文件移植进产品仓 `client/` |

规则：新增参考/依赖 = 在此表加一行（位置+用途），不拷贝内容入库；存档缺失时按「上游」列重新获取。

两仓分工：本仓（研究仓）=设计/规划/文档核心，参考/依赖**始终只留薄引用**；产品仓（`/home/clare/clare_oss/paseo/paseo-bots-plus`）=执行/代码/落地，如需整体冻结依赖按其 `third_party/<name>@<version>/` 快照惯例入库并登记其 `THIRD_PARTY_NOTICES.md`（paseo-bots@0.2.0 当前不快照，判据见该文件 §1）。
