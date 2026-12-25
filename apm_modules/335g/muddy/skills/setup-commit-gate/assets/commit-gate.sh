#!/bin/sh
# muddy のコミットゲート。方式非依存の検証ロジック（1 本）。
# フック（pre-commit など）から exec され、exit 非 0 でコミットを止める。
# muddy では「skills/ か scripts/ の変更 → scripts/check-skills.mjs」を走らせる。
# 他のリポジトリに注入するときは、この本体の検証コマンドをそのリポジトリのものに書き換える。
# 型（prefix）ごとの検証ルーティングは commit-msg と pre-push / CI が担う。

set -eu

root="$(git rev-parse --show-toplevel)"
cd "$root"

staged="$(git diff --cached --name-only)"
[ -n "$staged" ] || exit 0

if ! printf '%s\n' "$staged" | grep -qE '^(skills|scripts)/'; then
  exit 0
fi

echo "commit-gate: skills/ か scripts/ の変更を検出 → scripts/check-skills.mjs を実行します"
exec node scripts/check-skills.mjs
