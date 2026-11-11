#!/usr/bin/env bash
# U 批/teams 影子实例同步 v2（P0 事故修复版，2026-11-12）。
# 事故教训：v1 只 patch 了 dataRoot；contractDir（bots-contract 共享契约）未隔离——
# 影子 plugin.load 的 syncImTargets 用空 registry 覆写了生产 paseo-im-targets.json。
#
# 影子安全六工序（缺一不可）：
#   ① 副本独立装载（manifest 无 build + node_modules 预装）——不碰生产 node_modules；
#   ② patch dataRoot   → bots-plus-u     （registry/runs/audit/usage 隔离）
#   ③ patch contractDir→ bots-contract-u（observatory/paseo-im 共享契约隔离——P0 事故根因）
#   ④ patch clientId   → paseo-bots-plus-u（daemon 会话身份隔离）
#   ⑤ 清 DST 陈旧文件（tar 覆盖不删；旧 locales/ 残留会触发幽灵装载错误）
#   ⑥ 守卫：三处 patch + node_modules 逐一校验，任何缺失即失败退出
# 使用约束：影子与生产连同一 daemon——**影子内禁止 seed/create bot**（会创建真实
#   workspace/agent）；默认保持 disabled，仅里程碑验证窗口短暂 enable；App 侧会短暂
#   出现重复 Bots+ 入口（已知外观副作用，禁用即消）。
set -euo pipefail
SRC=/home/clare/clare_oss/paseo/paseo-bots-plus
DST=/home/clare/clare_oss/paseo/.shadow-bots-plus
[ -d "$DST/node_modules/@getpaseo" ] || { echo "node_modules 缺失——先在 DST 手动 npm ci（含 dev）" >&2; exit 1; }

# ⑤ 清 DST（保留 node_modules）后全量同步
find "$DST" -mindepth 1 -maxdepth 1 ! -name node_modules -exec rm -rf {} +
tar --exclude=node_modules --exclude=.git --exclude=.serena --exclude=third_party -cf - -C "$SRC" . | tar xf - -C "$DST"

# ②③④ 三处身份 patch（manifest id/去 build + paths dataRoot/contractDir + daemon clientId）
python3 - <<'EOF'
import json
p = "/home/clare/clare_oss/paseo/.shadow-bots-plus/paseo-plugin.json"
m = json.load(open(p))
m["id"] = "bots-plus-u"
m["name"] = "Bots Plus (shadow)"
m.pop("build", None)
json.dump(m, open(p, "w"), ensure_ascii=False, indent=2)
EOF
sed -i 's|plugin-data", "bots-plus"|plugin-data", "bots-plus-u"|' "$DST/server/paths.ts"
sed -i 's|plugin-data", "bots-contract"|plugin-data", "bots-contract-u"|' "$DST/server/paths.ts"
sed -i 's|clientId: "paseo-bots-plus"|clientId: "paseo-bots-plus-u"|' "$DST/server/daemon-client.ts"

# ⑥ 守卫
python3 - <<'EOF'
import json
m = json.load(open("/home/clare/clare_oss/paseo/.shadow-bots-plus/paseo-plugin.json"))
assert m["id"] == "bots-plus-u", f"manifest id 错: {m['id']}"
assert "build" not in m, "manifest 不得带 build（会 npm ci 重写 node_modules）"
paths = open("/home/clare/clare_oss/paseo/.shadow-bots-plus/server/paths.ts").read()
assert '"bots-plus-u"' in paths and '"bots-contract-u"' in paths, "paths.ts 隔离 patch 缺失"
assert '"bots-plus"' not in paths.replace('"bots-plus-u"', "").replace('"bots-contract-u"', ""), "paths.ts 残留生产身份"
dc = open("/home/clare/clare_oss/paseo/.shadow-bots-plus/server/daemon-client.ts").read()
assert 'clientId: "paseo-bots-plus-u"' in dc, "clientId patch 缺失"
print("guards OK")
EOF
echo "shadow synced (dataRoot/contractDir/clientId → *-u; DST cleaned)"
# 验证窗口外保持 disabled（App 侧避免重复 Bots+ 入口）；需要装载验证时手动 enable。
paseo plugin disable bots-plus-u >/dev/null 2>&1 || true
