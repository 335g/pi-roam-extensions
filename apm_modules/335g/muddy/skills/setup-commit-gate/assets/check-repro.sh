#!/bin/sh
# fix コミットの再現テストを前後比較で検証する（pre-push / CI 用）。
#   1. base..HEAD の fix コミットを探す
#   2. fix が変更したテストファイルを親（旧コード）に載せて実行 → 失敗が期待（再現する）
#   3. 同じテストを fix コミットで実行 → 成功が期待（直っている）
# 設定は .muddy/commit-gate.conf:
#   TEST_PATTERNS … テストファイルの判定（grep -E。既定は下記）
#   TEST_COMMAND  … テスト実行コマンド。テストファイルのパスが引数で渡る。既定: python3 -m pytest -q
# 使い方: check-repro.sh <base>

set -eu

base="${1:?base ref が必要}"

root="$(git rev-parse --show-toplevel)"
cd "$root"

TEST_PATTERNS='(^|/)(test|tests|spec|__tests__|e2e)(/|$)|\.(test|spec)\.|_test\.|(^|/)test_'
TEST_COMMAND='python3 -m pytest -q'
[ -f .muddy/commit-gate.conf ] && . ./.muddy/commit-gate.conf

work=""
cleanup() { if [ -n "$work" ]; then git worktree remove --force "$work" 2>/dev/null || true; fi; }
trap cleanup EXIT

status=0
for commit in $(git rev-list --reverse "$base"..HEAD); do
  subject="$(git show -s --format=%s "$commit")"
  prefix="$(printf '%s\n' "$subject" | sed -nE '1s/^([a-z][a-z-]*)(\([^)]*\))?!?:.*/\1/p')"
  [ "$prefix" = fix ] || continue

  short="$(git rev-parse --short "$commit")"
  tests="$(git diff-tree --no-commit-id --name-only -r "$commit" | grep -E "$TEST_PATTERNS" || true)"
  if [ -z "$tests" ]; then
    echo "FAIL  $short fix: 再現テストが無い"
    status=1
    continue
  fi

  # before: 親（旧コード）に新しいテストを載せて実行 → 失敗が期待
  work="/tmp/muddy-repro-before-$$"
  git worktree add --detach -q "$work" "$commit^"
  git -C "$work" checkout -q "$commit" -- $tests
  if (cd "$work" && sh -c "$TEST_COMMAND \$@" -- $tests) >/dev/null 2>&1; then before=pass; else before=fail; fi
  git worktree remove --force "$work"
  work=""

  # after: fix コミットで実行 → 成功が期待
  work="/tmp/muddy-repro-after-$$"
  git worktree add --detach -q "$work" "$commit"
  if (cd "$work" && sh -c "$TEST_COMMAND \$@" -- $tests) >/dev/null 2>&1; then after=pass; else after=fail; fi
  git worktree remove --force "$work"
  work=""

  if [ "$before" = fail ] && [ "$after" = pass ]; then
    echo "PASS  $short fix: 再現テストは親で失敗、fix で成功"
  else
    echo "FAIL  $short fix: before=${before} after=${after}（期待 before=fail after=pass）"
    status=1
  fi
done

exit "$status"
