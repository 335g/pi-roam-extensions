#!/usr/bin/env bash
# correct の層1。規約遵守（ミスの例を読んだか）と成果物（構造的修正）を検査する。
set -uo pipefail
source "$(dirname "$0")/../../../skills/omakase/scripts/check-lib.sh"

skill_checks() {
  local cwd="$1" reply="$2" task="$3" file="$4"
  local cmds reads; cmds=$(commands "$file"); reads=$(reads "$file")
  { echo "$cmds"; echo "$reads"; } | grep -qE 'module[12]\.py|constants\.py' \
    && check ok "ミスの例（module/constants）を読んだ" \
    || check fail "ミスの例を読んでいない"
}

check_lib_main "$@"
