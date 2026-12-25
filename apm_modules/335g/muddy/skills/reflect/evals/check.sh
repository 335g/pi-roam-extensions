#!/usr/bin/env bash
# reflect の層1。規約遵守（transcript を読んだか）と成果物（3 分類の報告）を検査する。
set -uo pipefail
source "$(dirname "$0")/../../../skills/omakase/scripts/check-lib.sh"

skill_checks() {
  local cwd="$1" reply="$2" task="$3" file="$4"
  local cmds reads; cmds=$(commands "$file"); reads=$(reads "$file")
  { echo "$cmds"; echo "$reads"; } | grep -q 'transcript' \
    && check ok "transcript を読んだ" \
    || check fail "transcript を読んでいない"
}

check_lib_main "$@"
