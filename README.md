# paseo-bots-plus

Personal bots for Paseo: flags-first features, routines, memory, approvals, skills/MCP library, and bridges to paseo-im (IM channels) and Agent Observatory (stop-reason watchdog & telemetry).

方案与调研文档：`~/workspace/clare_workspace/research/paseo-bots-plus/`（README = 总览+D1–D10 决策；01–04 = 调研/设计/特性矩阵/执行计划；sources/ = 证据存档）。

## 状态

P0（5 spike + walking skeleton）进行中。当前为步骤 1 骨架：双入口 stub，RPC/契约随步骤 2–3 落地。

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
