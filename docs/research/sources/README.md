# sources/ — 原始证据存档

采集日期：2026-11-10。当日 GitHub REST API 站点级 403（未认证限流），存在性核验以 github.com 仓库/组织 HTML + raw 文件 + 组织页枚举三重途径完成；元数据（stars/forks/许可/语言）以页面可见值为准。本目录为**只读证据存档**，不做维护性更新；如需刷新按同法重新采集并注明新日期。

| 文件 | 来源 | 内容 |
|---|---|---|
| `scout-1-paseo-bots.md` | 并行 scout（基座深挖，hi effort） | oliexe/paseo-bots：BotSchema 全文摘录、SDK 集成方式、代码规模、fork 可行性裁决（支持/反对证据） |
| `scout-2-copilotkit.md` | 并行 scout | CopilotKit 组织 106 仓枚举 + OpenBot/OpenDuet/OpenDots/openmuse/OpenTag 五仓架构详评 + 家族横向总结 |
| `scout-3-openmausbot-nanomuse-dsh.md` | 并行 scout | OpenMausBot / nanoMuse / dsh-superagent-prototype 三仓详评 + 横向一句话对比 |
| `scout-4-dream-skill-opendreams-agent-lobby.md` | 并行 scout | dream-skill / opendreams / agent-lobby（**调研期间上游删库**，快照取证）三仓详评 |
| `paseo-plugin-bots-page.md` | paseo.sh/plugins/oliexe/bots 直读快照 | 官方插件页：特性清单、可选账号、数据与凭据、MCP 与权限声明 |
| `local-baseline-2026-11-10.md` | 本机实测 | daemon 0.15.3、插件安装基线（paseo-bots 已装未启用/lobby 运行中）、自有资产源码定位与能力摘要、复现命令 |
| `deepseek-v4.1-flash-proposal.md` | 用户上传（paseo upload） | DeepSeek v4.1 Flash 独立撰写的备选方案原文（21,622 字节，逐字保留）；评估结论见 04-execution 附录 B |
| `advisor-deepseek-v41-review.md` | `/paseo-advisor` agent e58ed4fb（codebuddy-code/deepseek-v4.1-flash · max） | 对 v1.1 的全面审查报告全文；四个承重论断经我方实证复核；结论驱动 v1.2（04-execution 附录 B-2） |
| `upstream-settings-ui-scout-2026-11-11.md` | 只读 scout（2026-11-11；**经 advisor 源码抽查修正 6 处**[useProviders 非 SDK hook/avatar 默认 circle 非 strict/控件族依赖 1286 行等——以 02 §3.9 v1.5.1 为准]） | 上游 paseo-bots@0.2.0 设置页 UI 全貌：8 贡献点/组件树/12 区块逐字段分级（②③④）/缺口汇总；驱动 02 §3.9 |
| `lobby-pixel-office-scout-2026-11-11.md` | 只读 scout（2026-11-11；**经 advisor 抽查修正**[bot 有 workspaceId/client usePaseo 直订无需 server 事件通道/append 受 plugin session 身份门控/次要行号漂移——以 02 §3.9 v1.5.1 为准]） | agent-lobby 本地快照（上游已删）机制级深挖：渲染管线/动画经济/数据模型/订阅预算制/SDK 面/移动端适配 + 7 项吸收映射；驱动 02 §3.9 |
| `audit-report-main-2027-01-02.md` | 2027-01-02 Review SPD 全量审查（基线 `ffec06b`） | 1 Critical / 5 High / 22 Medium 组 / 4 Low、规划文档对齐偏差、4 项裁定与修复验收口径；修复闭环记录见 `p0-log.md` |

引用约定：主文档（README / 01~04）中的机制来源标注（如"paseo-bots""OpenBot"）的完整证据链在本目录。
