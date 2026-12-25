#!/bin/sh
# prek を使うリポジトリに muddy のコミットゲートを chain する（既存設定を壊さない・冪等）。
#   1. prek.toml 末尾に repo = "local" の muddy フックを追記（導入済みなら何もしない）
#   2. .muddy/check.sh と .muddy/commit-msg.sh を assets から配置
#   3. prek install --hook-type pre-commit --hook-type commit-msg
# 使い方: setup-prek.sh [config]（config 既定: prek.toml）

set -eu

root="$(git rev-parse --show-toplevel)"
cd "$root"
config="${1:-prek.toml}"
assets="$(cd "$(dirname "$0")" && pwd)"

command -v prek >/dev/null 2>&1 || { echo "setup-prek: prek が見つかりません" >&2; exit 1; }
[ -f "$config" ] || { echo "setup-prek: $config が見つかりません" >&2; exit 1; }

if grep -q 'id = "muddy-gate"' "$config"; then
  echo "setup-prek: 導入済み（スキップ）"
else
  cat >> "$config" <<'EOF'

[[repos]]
repo = "local"
hooks = [
  { id = "muddy-gate", name = "muddy commit gate", entry = ".muddy/check.sh", language = "system", pass_filenames = false, stages = ["pre-commit"] },
  { id = "muddy-commit-msg", name = "muddy commit message gate", entry = ".muddy/commit-msg.sh", language = "system", always_run = true, stages = ["commit-msg"] },
]
EOF
  echo "setup-prek: $config に muddy の local hooks を追記"
fi

mkdir -p .muddy
cp "$assets/commit-gate.sh" .muddy/check.sh
cp "$assets/commit-msg" .muddy/commit-msg.sh
chmod +x .muddy/check.sh .muddy/commit-msg.sh
echo "setup-prek: .muddy/check.sh と .muddy/commit-msg.sh を配置"

prek install --hook-type pre-commit --hook-type commit-msg
echo "setup-prek: prek install 完了"
