#!/usr/bin/env bash
# show-me-your-work の層1。規約遵守（log.sh 使用）と成果物（TSV 形式）を検査する。
set -uo pipefail
source "$(dirname "$0")/../../../skills/omakase/scripts/check-lib.sh"

skill_checks() {
  local cwd="$1" reply="$2" task="$3" file="$4"
  local cmds; cmds=$(commands "$file")
  echo "$cmds" | grep -q 'log\.sh' \
    && check ok "log.sh を使って記録した" \
    || check fail "log.sh を使っていない"
}

check_lib_main "$@"
