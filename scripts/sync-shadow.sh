#!/usr/bin/env bash
# 影子实例同步 v3（H2 安全隔离修复版）：
#   - 先复制到独立 mktemp 临时 staging 目录，在 staging 内完成 patch 与全部守卫校验；
#   - staging 守卫全过之后才清理/同步 DST（保留 DST/node_modules），绝不在校验前 rm -rf 活目录；
#   - 所有路径经环境变量/参数传入 Python（sys.argv），禁止 heredoc 内字面量 home 路径。
# 隔离面：dataRoot→bots-plus-u、contractDir→bots-contract-u、clientId→paseo-bots-plus-u、
#   manifest id→bots-plus-u 且去 build（防宿主 npm ci 重写 node_modules）。
# 使用约束：影子与生产连同一 daemon——影子内禁止 seed/create bot；默认保持 disabled。
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
SRC_RAW="${BOTS_PLUS_SHADOW_SRC:-$(dirname "$SCRIPT_DIR")}"
[ -d "$SRC_RAW" ] || { echo "SRC 不存在：$SRC_RAW" >&2; exit 1; }
SRC="$(cd "$SRC_RAW" && pwd -P)"
DST_RAW="${BOTS_PLUS_SHADOW_DST:-$(dirname "$SRC")/.shadow-bots-plus}"
[ "$DST_RAW" != "/" ] || { echo "拒绝把 DST 设为根目录" >&2; exit 1; }
mkdir -p "$(dirname "$DST_RAW")"
DST_PARENT="$(cd "$(dirname "$DST_RAW")" && pwd -P)"
DST="$DST_PARENT/$(basename "$DST_RAW")"

# 安全边界：SRC != DST、DST 不在 SRC 内、双方均不得落在任何 plugin-data 生产数据目录内
[ "$SRC" != "$DST" ] || { echo "拒绝 SRC == DST（$SRC）" >&2; exit 1; }
case "$DST" in "$SRC"/*) echo "拒绝 DST 位于 SRC 内部：$DST" >&2; exit 1 ;; esac
case "$SRC" in */plugin-data|*/plugin-data/*) echo "拒绝 SRC 位于 plugin-data 内：$SRC" >&2; exit 1 ;; esac
case "$DST" in */plugin-data|*/plugin-data/*) echo "拒绝 DST 位于 plugin-data 内：$DST" >&2; exit 1 ;; esac
mkdir -p "$DST"

# node_modules 预检（绝不从 SRC 复制/清空 node_modules）：DST 缺失时可软链 SRC/node_modules 兜底
if [ ! -d "$DST/node_modules/@getpaseo" ]; then
  if [ ! -e "$DST/node_modules" ] && [ ! -L "$DST/node_modules" ] && [ -d "$SRC/node_modules/@getpaseo" ]; then
    ln -s "$SRC/node_modules" "$DST/node_modules"
  else
    echo "DST node_modules 缺失——请先在 DST 执行 npm ci（含 dev）或提供可用的 SRC/node_modules" >&2
    exit 1
  fi
fi

STAGING="$(mktemp -d "$DST_PARENT/.shadow-staging.XXXXXX")"
trap 'rm -rf -- "$STAGING"' EXIT

# 复制源码到 staging（排除 node_modules/.git/third_party 等）
tar --exclude=node_modules --exclude=.git --exclude=.serena --exclude=third_party -cf - -C "$SRC" . | tar -xf - -C "$STAGING"

# ① staging 内 patch + ② 全部隔离守卫（全在临时目录完成，失败不影响现有 DST）
python3 - "$STAGING" <<'PY'
import json
import os
import sys

root = os.path.abspath(os.path.expanduser(sys.argv[1]))


def replace_once(path: str, old: str, new: str) -> None:
    with open(path, encoding="utf-8") as fh:
        text = fh.read()
    assert old in text, f"未找到待替换片段 {old}（{path}）"
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(text.replace(old, new))


manifest_path = os.path.join(root, "paseo-plugin.json")
with open(manifest_path, encoding="utf-8") as fh:
    manifest = json.load(fh)
manifest["id"] = "bots-plus-u"
manifest["name"] = "Bots Plus (shadow)"
manifest.pop("build", None)
with open(manifest_path, "w", encoding="utf-8") as fh:
    json.dump(manifest, fh, ensure_ascii=False, indent=2)

replace_once(os.path.join(root, "server", "paths.ts"), '"plugin-data", "bots-plus"', '"plugin-data", "bots-plus-u"')
replace_once(os.path.join(root, "server", "paths.ts"), '"plugin-data", "bots-contract"', '"plugin-data", "bots-contract-u"')
replace_once(os.path.join(root, "server", "daemon-client.ts"), 'clientId: "paseo-bots-plus"', 'clientId: "paseo-bots-plus-u"')

# 防御性兼容：若源码仍用 dataRoot/../bots-contract 拼接，同步改到隔离目录（若已改走 contractDir 则此处为 no-op）
for rel in ("server/decisions.ts", "server/outbox.ts"):
    p = os.path.join(root, rel)
    if os.path.isfile(p):
        with open(p, encoding="utf-8") as fh:
            src_text = fh.read()
        src_text = src_text.replace('path.join(dataRoot, "..", "bots-contract"', 'path.join(dataRoot, "..", "bots-contract-u"')
        with open(p, "w", encoding="utf-8") as fh:
            fh.write(src_text)

# ── 守卫（必须在切换 DST 之前全部通过）──
with open(manifest_path, encoding="utf-8") as fh:
    m = json.load(fh)
assert m["id"] == "bots-plus-u", f"manifest id 错: {m['id']}"
assert m["name"] == "Bots Plus (shadow)", "manifest name 未隔离"
assert "build" not in m, "manifest 不得带 build（会触发安装期重写 node_modules）"

paths = open(os.path.join(root, "server", "paths.ts"), encoding="utf-8").read()
assert '"bots-plus-u"' in paths and '"bots-contract-u"' in paths, "paths.ts 隔离 patch 缺失"
stripped = paths.replace('"bots-plus-u"', "").replace('"bots-contract-u"', "")
assert '"bots-plus"' not in stripped and '"bots-contract"' not in stripped, "paths.ts 残留生产 dataRoot/contractDir 身份"

dc = open(os.path.join(root, "server", "daemon-client.ts"), encoding="utf-8").read()
assert 'clientId: "paseo-bots-plus-u"' in dc, "clientId patch 缺失"
assert 'clientId: "paseo-bots-plus"' not in dc, "clientId 残留生产身份"
assert not os.path.lexists(os.path.join(root, "node_modules")), "staging 不得自带 node_modules"

print("guards OK")
PY

# ③ staging 守卫全过 → 同步到 DST（只清非 node_modules 陈旧文件；node_modules 始终保留）
find "$DST" -mindepth 1 -maxdepth 1 ! -name node_modules -exec rm -rf -- {} +
tar --exclude=node_modules -cf - -C "$STAGING" . | tar -xf - -C "$DST"

# ④ 落盘 DST 复核（含 node_modules 仍在）
python3 - "$DST" <<'PY'
import json
import os
import sys

root = os.path.abspath(os.path.expanduser(sys.argv[1]))
m = json.load(open(os.path.join(root, "paseo-plugin.json"), encoding="utf-8"))
assert m["id"] == "bots-plus-u" and "build" not in m
paths = open(os.path.join(root, "server", "paths.ts"), encoding="utf-8").read()
assert '"bots-plus-u"' in paths and '"bots-contract-u"' in paths
dc = open(os.path.join(root, "server", "daemon-client.ts"), encoding="utf-8").read()
assert 'clientId: "paseo-bots-plus-u"' in dc
assert os.path.isdir(os.path.join(root, "node_modules", "@getpaseo")), "DST node_modules 丢失"
print("dst guards OK")
PY

echo "shadow synced (dataRoot/contractDir/clientId → *-u; staged & verified before swap)"
# 验证窗口外保持 disabled（App 侧避免重复 Bots+ 入口）；需要装载验证时手动 enable。
paseo plugin disable bots-plus-u >/dev/null 2>&1 || true
