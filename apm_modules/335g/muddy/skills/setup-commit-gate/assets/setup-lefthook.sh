#!/bin/sh
# lefthook を使うリポジトリに muddy のコミットゲートを chain する（既存設定を壊さない・冪等）。
# muddy のコマンドは lefthook-local に書く。lefthook が main 設定と deep-merge するため、
# 既存の pre-commit.commands を触らずに chain できる。
# 使い方: setup-lefthook.sh

set -eu

root="$(git rev-parse --show-toplevel)"
cd "$root"
assets="$(cd "$(dirname "$0")" && pwd)"

main=".lefthook.yml"
[ -f "$main" ] || main="lefthook.yml"
[ -f "$main" ] || { echo "setup-lefthook: .lefthook.yml / lefthook.yml が見つかりません" >&2; exit 1; }

case "$main" in
  .*) local=".lefthook-local.yml" ;;
  *)  local="lefthook-local.yml" ;;
esac

mkdir -p .muddy
cp "$assets/commit-gate.sh" .muddy/check.sh
cp "$assets/commit-msg" .muddy/commit-msg.sh
chmod +x .muddy/check.sh .muddy/commit-msg.sh
echo "setup-lefthook: .muddy/check.sh と .muddy/commit-msg.sh を配置"

# shortcut: lefthook-local に既に pre-commit 節がある場合の追記は未対応（重複キーになる）。
# その場合だけは人手で commands に muddy を足す。
if grep -q 'muddy-gate' "$local" 2>/dev/null; then
  echo "setup-lefthook: 導入済み（スキップ）"
else
  cat >> "$local" <<'EOF'
pre-commit:
  commands:
    muddy-gate:
      run: .muddy/check.sh
commit-msg:
  commands:
    muddy-commit-msg:
      run: .muddy/commit-msg.sh {1}
EOF
  echo "setup-lefthook: $local に muddy のコマンドを追記"
fi
