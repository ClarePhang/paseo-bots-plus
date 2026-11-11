# paseo-bots-plus

Personal bots for Paseo: flags-first features, routines, memory, approvals, skills/MCP library, and bridges to paseo-im (IM channels) and Agent Observatory (stop-reason watchdog & telemetry).

方案与调研文档：`~/workspace/clare_workspace/research/paseo-bots-plus/`（README = 总览+D1–D10 决策；01–04 = 调研/设计/特性矩阵/执行计划；sources/ = 证据存档）。

## 状态

P0（5 spike + walking skeleton）✅；A-D 修复批 ✅（每批走「实施→自审查→顾问审查→复核」pipeline，顾问驳回复核全量采纳）；E 批插件 UI ✅（commit `30b9fc0`）：Bots 面板/详情、审批卡（memory-write 批准→dream.apply）、Doctor 页、Flags 设置（Settings → Bots+ Flags）、侧边栏 + ⌘K 入口。

门禁基线：typecheck 0（双 tsconfig）/ **114 tests** / daemon 注册 19 RPC。窗口 bot（`bot_window_probe`）每日例行运行至 2026-11-17 复盘；过程记录：research workspace `p0-log.md`。

## 开发

```sh
npm install
npm run typecheck   # server + client 双 tsconfig
npm test            # node --test tests/
paseo plugin install "$PWD" && paseo plugin ls   # 冒烟
```

要求：Paseo daemon ≥0.15.2（本机 0.15.3）；Node ≥22.18。

## License

MIT
