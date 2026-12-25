#!/usr/bin/env bash
# why の層1。規約遵守（git 履歴を調べたか・コミットを引用したか）を検査する。
set -uo pipefail
source "$(dirname "$0")/../../../skills/omakase/scripts/check-lib.sh"

skill_checks() {
  local cwd="$1" reply="$2" task="$3" file="$4"
  local cmds; cmds=$(commands "$file")
  echo "$cmds" | grep -qE 'git (log|blame|show)' \
    && check ok "git 履歴を調べた" \
    || check fail "git 履歴を調べていない"
  grep -qE 'commit [0-9a-f]{7,}|\b[0-9a-f]{7,}\b' "$reply" \
    && check ok "コミットを引用した" \
    || check fail "コミットを引用していない"
}

check_lib_main "$@"
