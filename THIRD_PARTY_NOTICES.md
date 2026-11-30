# Third Party Notices

本仓库吸收/冻结的第三方代码与其许可。对应设计约束：research 04-execution §4.4（v1.5.1）、02-design §3.9 红线⑨。

## 1. oliexe/paseo-bots @ 0.2.0（vendor 快照）

- 来源：`npm pack @oliexe/paseo-bots@0.2.0`（tarball 带完整性哈希）；解包存档于 本地 workspace 解包存档（`reference/paseo-bots@0.2.0/`，不入库——薄引用政策）（**不入库**——薄引用政策，索引见 workspace `reference/README.md`；本仓不重复拷贝，机制移植时按文件引入并在此登记）。
- 入库口径（2026-11-12 两仓分工拍板）：上游开源可再获取，**默认不入库**（机制按文件移植）；如出现真实需要（上游消失/离线构建/互导测试需要稳定基线），按 §2 agent-lobby 快照惯例冻结到 `third_party/paseo-bots@0.2.0/` 并在本节登记。当前不快照。
- 许可：MIT。版权与许可全文如下（原样保留自其 LICENSE）：

```
MIT License

Copyright (c) 2026 Ondrej Rehacek

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 2. agent-lobby @ 0.1.6（像素办公室吸收源；快照冻结于 `third_party/agent-lobby@0.1.6/`）

- 来源：本机 Paseo 插件安装的 git checkout（`~/.paseo/plugins/lobby/a3d7201d-…/checkout`，commit `e23536c1dd5493d422579d833a77658403b1b4a9`，2026-10-22）。**上游仓库（linmh8/agent-lobby）已在调研期间删除**，无法取得上游 LICENSE 文件——快照内无 LICENSE，仅有 `package.json` 的 `"license": "MIT"` 声明（2026-11-11 记录）。
- 备注（2026-11-12）：本地安装仍在盘（`~/.paseo/plugins/lobby/a3d7201d-be0b-42df-a5cd-be0f6e06ff20/checkout`，v0.1.6）且开源（MIT）——快照入库属其他考虑（移植期 diff 参照），当前保留；如无其他考虑，可按两仓分工转薄引用（研究仓登记 + 按文件移植），转出前需拍板。
- 版权人：按 git author 记 **linmhq**（commit e23536c 显示 `linmhh`，两处拼写并存，如实记录）。
- 快照处置：已剥离 `.git/` 与 `.github/`；仅源码与文档（1.3 MB）。pixel 位图为代码生成，无独立素材资产。
- 许可：按 package.json 声明为 MIT。其许可全文以上方第 1 节的 MIT 文本为准（标准 MIT 模板，版权行替换为上述版权人）。**法律注记**：无上游 LICENSE 原文的MIT 声明效力弱于完整 LICENSE 文件；若后续取得明确许可或原文，以取得的文本替换本注记。吸收代码（02 §3.9 U 批/P3 teams）随每次引入在此登记文件清单。

### 已吸收文件登记（随批更新）

| 批次 | 引入文件（自快照） | 用途 |
|---|---|---|
| U1（加速·窗口期） | `client/controls/`（源：reference/paseo-bots@0.2.0 `client/panel/controls.tsx` + native/theme/typography/Menu；**Tooltip 未移植**——DOM 气泡实现，按 RN 纪律剔除，hover 提示能力随 web.ts 桥评估） | E 批 UI 质量底座（编辑器族共用） |
| U 批（advisor 放行） | `client/avatar.tsx`（源：reference/paseo-bots@0.2.0 `shared/avatar.ts` + `shared/pixel.ts` 子集 + `client/Avatar.tsx`） | bot 卡片/详情像素头像渲染器（确定性 seed→sprite） |
| T1（加速·窗口期） | `client/pixel/`、`client/motion.tsx`、`client/wake.ts`、`client/office-model.ts`（源：third_party/agent-lobby@0.1.6 `client/pixel`、`motion.tsx`、`wake.ts`、`ui.tsx` 呼吸/淡入、`scene-model.ts` crispScale/snap、`office-model.ts`+测试） | P3 teams 办公室渲染底座 |
| T2（加速·窗口期） | `client/model.ts`、`client/crew-state.ts`、`client/feed-plan.ts`、`client/feed-hub.ts`、`client/use-feed.ts`、`client/office-view.tsx`、`client/office-panel.tsx`（源：同快照 `model.ts`、`directory-controller.ts`/`use-directory.ts`、`feed-plan.ts`、`feed-hub.ts`、`use-feed.ts`、`office.tsx`/`scene-model.ts`/`backdrop`、`crew-view.tsx`/`header-buttons.ts`；**feed 语义修正：slot=共享 list 流注意力位+timeline.refetch 回填，替代被 daemon 门控的 per-agent 订阅**） | 办公室视图+订阅层 |

## 3. nanoMuse（思想来源）

- 许可：GPL-3.0+——**只学机制禁拷码**（记忆文件策略、触发器分类）。THIRD_PARTY_NOTICES 注明思想来源，无代码引入。

## 4. 同生态参考项目（非依赖，设计参考）

| 项目 | 许可证 | 使用方式 |
| --- | --- | --- |
| [paseo-im](https://github.com/ClarePhang/paseo-im) | MIT | 同作者姊妹插件：双插件契约文件通信协议（`bots-contract.ts` 单源）与 `server/daemon.ts` 直连先例；本插件消费其审批卡片/通知链 |
| Paseo 宿主（[getpaseo/cli](https://www.npmjs.com/package/@getpaseo/cli)） | 见其许可 | 运行时宿主：plugin API（manifest/client/server 布局、`@getpaseo/client` DaemonClient）与本插件 SDK 0.18.1 语义对齐的来源 |
