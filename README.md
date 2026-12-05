# paseo-bots-plus

<p align="center">
  <img src="assets/icon.svg" width="128" alt="Bots Plus logo" />
</p>

Personal bots for Paseo: flags-first features, routines, memory, approvals, skills/MCP library, and bridges to paseo-im (IM channels) and Agent Observatory (stop-reason watchdog & telemetry).

方案与调研文档：`docs/`（design = 分层架构+设计细节；execution = 批次计划与状态；self-test = 方法论与用例；flags = 特性矩阵运行时权威）与 `docs/research/`（README = 总览+D1–D10 决策；landscape = 调研全景；p0-log = 过程日志；proposals-p3 = 过程稿；sources/ = 证据存档；reference/ = 上游快照索引）。上游 0.2.0 快照：`third_party/paseo-bots@0.2.0/`。

## 状态

P0（5 spike + walking skeleton）✅；A-D 修复批 ✅（每批走「实施→自审查→顾问审查→复核」pipeline，顾问驳回复核全量采纳）；E 批插件 UI ✅（commit `30b9fc0`）：Bots 面板/详情、审批卡（memory-write 批准→dream.apply）、Doctor 页、Flags 设置（Settings → Bots+ Flags）、侧边栏 + ⌘K 入口。

门禁基线：typecheck 0（双 tsconfig）/ **402 tests** / i18n 551 键（AST 未翻译扫描 0）/ daemon 注册 25 RPC（LD-4 实测）。窗口 bot（`bot_window_probe`）每日例行运行至 2026-11-17 复盘；过程记录：`docs/research/p0-log.md`。

插件发布契约（是什么、怎么工作、环境与启用、能力与设置、已声明限制）：见 OVERVIEW.md。

## 开发

```sh
npm install
npm run typecheck   # server + client 双 tsconfig
npm test            # node --test tests/
npm run check:i18n  # 键集一致 + client 代码 t() 引用扫描
paseo plugin install "$PWD" && paseo plugin ls   # 冒烟
```

要求：Paseo daemon ≥0.18.0（<0.19.0，本机 0.18.1）；Node ≥22.18。

## License

MIT
