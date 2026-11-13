# [source] 本地基线实测 — 2026-11-10

采集方式：`paseo plugin ls`、`paseo daemon status --json`（只读 CLI）+ 本地文件 glob/read。全部一手实测，可复现。

## 守护进程

```
home: /home/clare/.paseo   pid: 652   listen: 127.0.0.1:6767   serverId: srv_8cYWGip_vLrO
hostname: LAPTOP-FNUBRU2L   daemonVersion: 0.15.3
daemonNode: /home/clare/.nvm/versions/node/v24.14.1/bin/node   startedAt: 2026-11-09T10:51:43Z
providers（节选）: pi available=true / omp available=true
```

复现：`paseo daemon status --json`

## 插件安装基线（61 个已装，23 个 running）

| 与本方案直接相关 | 状态 | 来源/版本 | 路径 |
|---|---|---|---|
| **paseo-bots** | **disabled** | npm:@oliexe/paseo-bots **0.2.0** | `~/.paseo/plugins/paseo-bots/6d75409e-a85d-462b-9343-55a52c1ae673/node_modules/@oliexe/paseo-bots`（**v1.2 更正：源码完整在盘**——LICENSE/client/server/shared/index.* 等；早期本档"安装目录为空"系 find 过滤器 `-not -path '*/node_modules/*'` 误排除了包本体，advisor 审查已核实并据此给出文件：行号级引用） |
| **lobby**（=linmh8/agent-lobby） | **running** | plugins.paseo.sh/linmh8/agent-lobby @ e23536c1 | `~/.paseo/plugins/lobby/a3d7201d-be0b-42df-a5cd-be0f6e06ff20/checkout`（**上游已删库，此为唯一完整副本**） |
| agent-observatory（自研） | running | 本地源码 | `/home/clare/clare_oss/paseo/paseo-plugins/agent-observatory` |
| paseo-im（自研） | running | 本地源码 | `/home/clare/clare_oss/paseo/paseo-im` |
| paseo-prompt-kit（自研） | running | 本地源码 | `/home/clare/clare_oss/paseo/paseo-prompt-kit` |
| vivid-activity（自研） | running | `~/.paseo/vivid-activity-install`（源码 `…/paseo-plugins/vivid-activity`） | — |

复现：`paseo plugin ls`

## 自有资产能力摘要（一手 README/源码证据）

### agent-lobby（`checkout/`，16,612 行 TS，纯客户端插件）

- 定位（OVERVIEW.md 原文要点）："Agent Lobby shows your agents as a small pixel-art office. Each workspace is a room, each agent has a desk, and a character's pose tells you what its agent is doing…"
- 六态编码：typing/needs-you（问号+权限请求气泡）/failed（错误屏+叉）/finished（餐pantry 聚集）/idle（lounge 休息→睡觉）/closed（走出+文件柜计数）
- agent 间消息画为气泡+信封动画；**只信 daemon 记录的带验证发送者的消息**；角色标签 `ghostline/role`（overseer/nexus/meow）只改轮廓不改权限
- 规模（wc -l TOP）：office-model.ts 1200 / pixel.test.ts 1059 / office.tsx 1041 / office-model.test.ts 876 / pixel/props.ts 770 / exchanges.ts 630 / crew-view.tsx 560 …；`tests/` 含 pixel/office-model/scene-model/chat-model/exchanges/feed-hub 六个测试文件
- 资源治理：每连接至多 8 个 timeline 订阅、多视图共享、隐藏页零定时器/订阅/请求；要求 Paseo ≥0.11.2

### paseo-im（`/home/clare/clare_oss/paseo/paseo-im`，MIT）

- 定位（README 原文要点）："把 12 个 IM 渠道接入 Paseo agent：飞书、微信、钉钉、企业微信智能机器人、企业微信自建应用、QQ、Slack、Telegram、Discord、WhatsApp、iMessage、Matrix。IM 消息进来 → 桥接到绑定的 Paseo agent → 回复以渠道原生形态送回"
- 实机状态：QQ/Telegram/微信 ✅ 实机验收；其余 9 渠道适配器+单测齐备
- 安全：私聊名单、群触发 @/回复、群接入审批制；机密存 `$PASEO_HOME/plugin-data/paseo-im/secrets/<id>.json`（0600）、连接配置不含机密+乐观锁；派发防重放（确定性 id+时间线回查）；超时补发（明确失败最多三次，结果不明确不重试）；agent clarification 转发 IM 序号代答
- 工程：`server/channels/<channel>/` 每渠道适配器；桥接引擎 policy/routing/queue/progress/deferred/bridge/manager；`tests/` 全部假传输无真实网络；双 tsconfig typecheck；`node --test`（Node 22.18+ 原生跑 TS）
- 参考出处：渠道协议移植自 xmanrui/dsh-im（MIT），插件组织形式模板自 Daaaaave/paseo-telegram（MIT）

### agent-observatory（v2.18.1，要求 Paseo ≥0.11.1，MIT）

- 能力（README 要点）：「需要处理」优先级分组（待审批/提问/计划待批/异常/额度用尽/空轮/未收尾/完成未读/待回复）；**停因分类**（额度或限流用尽读出恢复时间、空轮、可能未收尾、原地打转、可能卡住）；**恢复后续跑**（一次性心跳按 UTC 时刻 + 续跑证据核验 + 到点忙时 6 小时内自动再试）；**交给另一个 Provider**；**就地审批**（完整命令/参数/文件可见，批/拒/拒并中断）；**快捷回复**（句式匹配不调模型、轮次绑定防过期）；**发送账本**（同消息单飞行、按 Agent 状态再判断、幂等重试）；提示音/侧栏标签/缓存倒计时/定时发送；多 harness token 遥测（omp/kimi/zcode/opencode/gemini/cline/codebuddy/hermes…）；i18n 英/简中/自定义语言；界面分片（每 RPC ≤128KiB）
- 工程契约：`npm run check` 重建 generated 并拒绝陈旧产物、常驻桩 48 KiB 体积预算、无 `class`、入口导出检查

### paseo-plugins 单仓工程约定（新插件骨架的参照）

- 布局：`paseo-plugin.json` + 双入口 `index.client.tsx`/`index.server.ts` + `shared/`（契约+locales）+ `server/`/`client/` + 顶层 `tests/`（node:test，假传输）+ `shared/generated`/`server/generated`（构建产物提交，`npm run check` 拒绝陈旧）+ `docs/`
- i18n：`shared/locales/en.json` + `zh-CN.json`；observatory 另支持用户自定义语言目录

## 对本方案的含义

1. daemon 0.15.3 ≥ 方案 requirements（v1.2：`>=0.15.2 <0.16.0`），环境前置满足；
2. paseo-bots 本地源码**完整在盘**（v1.2 更正）→ compat/golden fixture 可直接从本地副本提取；P0-0 vendor 仍走 `npm pack`（可复现性），二者互为印证；
3. agent-lobby 上游已删 → 任何"外部插件能力"一律先 vendor/本地化再依赖（R9）；
4. 自研三层（渠道/观测/工程规范）就位，但 **v1.2（advisor 实证）：平台无插件间调用面**，两资产需先加版本化契约（B1 决策=改自有资产）才真正可复用——"零新建"修正为"契约改造 0.5–1 人日/资产后复用"。
