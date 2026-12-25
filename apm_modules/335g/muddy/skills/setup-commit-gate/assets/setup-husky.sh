#!/bin/sh
# husky を使うリポジトリに muddy のコミットゲートを chain する（既存を壊さない・冪等）。
#   .husky/pre-commit の末尾に .muddy/check.sh の呼び出しを追記
#   .husky/commit-msg に .muddy/commit-msg.sh の呼び出しを追記（無ければ作成）
# husky の core.hooksPath が .husky を指している前提（classic レイアウト）。
# 使い方: setup-husky.sh

set -eu

root="$(git rev-parse --show-toplevel)"
cd "$root"
assets="$(cd "$(dirname "$0")" && pwd)"

[ -f .husky/pre-commit ] || { echo "setup-husky: .husky/pre-commit が見つかりません（husky を導入してください）" >&2; exit 1; }

mkdir -p .muddy
cp "$assets/commit-gate.sh" .muddy/check.sh
cp "$assets/commit-msg" .muddy/commit-msg.sh
chmod +x .muddy/check.sh .muddy/commit-msg.sh
echo "setup-husky: .muddy/check.sh と .muddy/commit-msg.sh を配置"

if grep -q '.muddy/check.sh' .husky/pre-commit; then
  echo "setup-husky: pre-commit 導入済み（スキップ）"
else
  printf '\n# muddy commit gate\n. "$(git rev-parse --show-toplevel)/.muddy/check.sh"\n' >> .husky/pre-commit
  echo "setup-husky: .husky/pre-commit に追記"
fi

if [ -f .husky/commit-msg ]; then
  if grep -q '.muddy/commit-msg.sh' .husky/commit-msg; then
    echo "setup-husky: commit-msg 導入済み（スキップ）"
  else
    printf '\n# muddy commit message gate\n. "$(git rev-parse --show-toplevel)/.muddy/commit-msg.sh" "$1"\n' >> .husky/commit-msg
    echo "setup-husky: .husky/commit-msg に追記"
  fi
else
  printf '#!/usr/bin/env sh\n# muddy commit message gate\n. "$(git rev-parse --show-toplevel)/.muddy/commit-msg.sh" "$1"\n' > .husky/commit-msg
  chmod +x .husky/commit-msg
  echo "setup-husky: .husky/commit-msg を作成"
fi
