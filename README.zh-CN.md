# Bots+ for Paseo（中文说明）

<p align="center">
  <img src="assets/promo/zh-CN/01-workspace.png" width="1000" alt="Bots+ for Paseo" />
</p>

<p align="center">
  <a href="https://github.com/ClarePhang/paseo-bots-plus/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/ClarePhang/paseo-bots-plus/actions/workflows/ci.yml/badge.svg" /></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/License-MIT-blue.svg" /></a>
</p>

<p align="center"><a href="README.md">English</a> | 简体中文</p>

**给 [Paseo](https://paseo.sh) 的可信自治个人机器人插件**：定时例行与熔断自愈、写操作人工审批、防篡改技能/MCP 库、可撤销记忆与哈希链审计。**单独安装即可完整使用**，并内置简体中文与英文（默认跟随 Paseo 应用语言，也可在常规设置里固定语言）。

可选搭档插件：`paseo-im`（Telegram 等 IM 渠道收发）和 `Agent Observatory`（停因遥测归因）。不装它们时，Bots+ 自动降级运行，核心功能不受影响。

## 为什么用 Bots+

- **无人值守也能放心的定时任务**：支持 daily / interval / once / cron 四种日程，由 daemon 侧插件驱动（不要求 Paseo App 一直开着）。上轮没跑完自动跳过；连续失败触发熔断自动停用；权限等待超时安全收敛；只在无副作用阶段自动重试。
- **关键动作由人把关**：写类与敏感工具走宿主权限审批；读类工具仅在 `F10` 开启且命中显式 `server/tool` `alwaysAllow` 白名单时自动放行（可选 `policy.json` 规则可强制询问或对敏感工具自动拒绝；`F33` 开启时支持 IM 侧已绑定 owner 远程代批）。dream 生成的记忆写回提案须经人工批准后由服务端原子执行写回，失败持久留档可重试；记忆写入可按条目撤销（带乐观锁）。
- **技能与 MCP 的供应链护栏**：库内技能必须通过 SHA 指纹评审才挂到 bot；评审后在磁盘上被改动的技能会被判评审失效。MCP 支持按 bot 授权、连通性探测和只写秘密（RPC 只回键名不回值，探测报错和日志自动脱敏）。
- **可核查、可追溯**：所有 mutation **先写审计行再执行**，按天组成 SHA-256 哈希链；文件原子写入、`0600` 权限、`O_NOFOLLOW` 防符号链接攻击。运行数据只写在 `<PASEO_HOME>/plugin-data/bots-plus/`（跨插件桥交换文件在 `plugin-data/bots-contract/`，技能 URL 导入用系统临时目录并即删），绝不写进代码仓库。

## 和上游 `paseo-bots` 的区别与迁移

| 维度 | 上游 `paseo-bots` / `personal-assistants` | **Bots+** |
| --- | --- | --- |
| 定位重心 | 多聊天会话的个人助手与自绘聊天面板 | 带严格安全护栏的自治定时任务与执行 |
| 聊天界面 | 自绘聊天流 / 多 chat 会话树 | 直接用 Paseo 原生 agent 聊天（一键打开主聊天） |
| 例行调度 | 定时触发 prompt | 四种日程、重叠跳过、连败熔断、权限等待超时、Doctor 状态汇总 |
| 技能 / MCP 信任 | 安装并挂载 | SHA 防篡改评审门；MCP 只写秘密 + 探测工具 |
| 审计与恢复 | 操作历史 | 追加式 SHA-256 哈希链审计；记忆按条目 CAS 撤销 |
| 迁移成本 | — | **兼容上游 bot JSON 导入导出**（设置 → 上游兼容导入导出） |

已经在上游 `paseo-bots` 养了 bot？直接把兼容配置导入 Bots+，就能获得熔断、审批与哈希链审计能力，不用从零重建。

## 界面预览

| 分栏工作台 | 特性开关与依赖护栏 |
| --- | --- |
| ![工作台](assets/screenshots/workspace.png) | ![特性开关](assets/screenshots/flags.png) |

## 60 秒上手

**环境要求**：Paseo daemon **`>=0.23.0`**（已在 `>=0.23.0` 的宿主 `0.23.0` 实测）、Node.js `>=22.18.0`。

```sh
# 从 Git 安装（建议加 --ref 锁定 release tag）
paseo plugin add git:ClarePhang/paseo-bots-plus --ref v0.1.0-rc.5

# 或跟随 main 分支最新代码
paseo plugin add git:ClarePhang/paseo-bots-plus

paseo plugin ls   # 确认 bots-plus 状态为 running
```

然后在 Paseo 中（桌面窗口若缓存旧界面，按一次 `Ctrl+R`）：

1. 点左侧栏 **`Bots+`** 进入双栏工作台：左边是 bot 列表（可收成 56px 头像窄轨），右边显示概览或选中 bot 的详情。
2. 点左下角 **`+ 新建 bot`**，填名称、选 Provider 创建；创建后会自动在右栏打开详情，若聊天尚未自动建立，点顶部绿色主按钮「初始化并打开主聊天」即可建好工作区并进入对话（定时例行首次触发时也会自动完成初始化）。
3. 在该 bot 的「例行」分区加一条每天定时（比如每天 `09:00` 总结指定仓库）。随时打开 `Bots+` → **`Doctor 自检`**，进页即自动体检并给出结论摘要。

**几个常见入口：**
- **团队（Teams）**：左列「团队」按钮直达右栏团队视图。团队功能需要 `F24` 及其前置 `F33` 生效；未开启时页面会明确提示缺哪个依赖并提供直达 Flags 设置的按钮，而不是把入口藏起来。
- **审批**：侧栏 `Bots+` 行右侧黄色角标就是待批数量。Bots+ 审批管的是插件提案（记忆写回批准即服务端写回，通知类卡为知悉归档）；宿主工具权限弹窗仍走 Paseo 原生权限流程（审批页顶部也写明了这条边界）。
- **归档与恢复**：bot 行 `⋮` 菜单可「归档 bot」（默认从列表隐藏、取消侧栏置顶），底部「显示已归档」里随时「恢复 bot」；团队同样支持可逆归档。

## 设置中心与特性开关

从侧栏齿轮弹窗、工作台左下角齿轮、命令中心（`Ctrl+K`）或宿主 Settings 打开 **`Bots+ 设置`**。宽屏下左侧竖排 5 个一级分类：

- **常规**：界面语言（默认「跟随 Paseo 语言」，也可固定简体中文或 English；未支持的宿主语言回落英文，切换立即生效）与新建 bot 的默认 provider / 预设（侧栏置顶 bot 列表与点击打开方式在侧栏齿轮弹窗里直接改）。
- **Flags**：全局（host）或按 bot 覆盖共 28 项已实现 flag。开关名称用人话在前、`Fxx` 编号括注在后；依赖未满足时只拦「开」不拦「关」，并用中文依赖名提示缺什么。已退役占位方向见 [docs/roadmap.md](docs/roadmap.md)。
- **技能与 MCP 库**：「技能 / MCP」子 Tab；新增表单默认折叠，支持评审、启停、MCP 秘密配置与连通性探测。
- **预设**：把调好的 bot 存成模板复用。
- **上游兼容导入导出**：导入或导出兼容上游 `paseo-bots` 的 bot JSON。

每周本地只读的**用量评审**收纳在 Flags 页底部默认折叠卡中（不自动改开关；旧的 `tab: "usage"` 跳转或命令中心入口会自动落到 Flags 并展开该卡）。

日常使用不需要折腾 flag：默认开启项已经覆盖例行、记忆、审批、技能/MCP 库、审计和 Doctor。完整矩阵见 [`docs/flags.md`](docs/flags.md)。

## 安全与隐私

- **先审计后动作** + 按天哈希链；审计本身（`F11`）是不可关闭的铁律。
- **秘密只写不读**：只落 `<PASEO_HOME>/plugin-data/bots-plus/secrets/`（`0600`），列表 RPC 只返回配置了哪些键；日志与 MCP 探测错误会替换 token 形态和已知秘密值。
- **零外部遥测**：用量统计（F15）只写本地 JSONL 文件，不外发任何数据。
- 完整的读写文件、子进程与网络行为说明见 [`OVERVIEW.md`](OVERVIEW.md)；安全问题报告方式见 [`SECURITY.md`](SECURITY.md)。

## 参与开发

```sh
npm ci
npm run typecheck                 # server + client 双 tsconfig
npm test                          # 单元与契约测试
node scripts/check-i18n.mjs       # 双语键一致性 + 未翻译字面量检查
npm run design-check              # LD-1..LD-5 门禁（含 RPC 法数锚点）
node scripts/check-redaction.mjs  # 脱敏扫描
paseo plugin install "$PWD" && paseo plugin reload bots-plus
```

架构与行为契约见 [`docs/design.md`](docs/design.md)（当前 **49 个 RPC**，以 `shared/contracts.ts` 与 LD-4 为准）。`docs/research/` 与 `docs/history/execution.md` 是历史研发过程档案，非用户文档。贡献约定见 [`CONTRIBUTING.md`](CONTRIBUTING.md) 与 [`AGENTS.md`](AGENTS.md)。

## License

[MIT](LICENSE)
