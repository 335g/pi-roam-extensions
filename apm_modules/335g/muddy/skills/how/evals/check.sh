#!/usr/bin/env bash
# how の層1。規約遵守（コードを読んだか・証拠を引用したか）を検査する。
set -uo pipefail
source "$(dirname "$0")/../../../skills/omakase/scripts/check-lib.sh"

skill_checks() {
  local cwd="$1" reply="$2" task="$3" file="$4"
  local cmds reads; cmds=$(commands "$file"); reads=$(reads "$file")
  { echo "$cmds"; echo "$reads"; } | grep -q 'calc\.py' \
    && check ok "calc.py を読んだ" \
    || check fail "calc.py を読んでいない"
  grep -qE 'calc\.py:[0-9]+' "$reply" \
    && check ok "説明に file:line を引用した" \
    || check fail "説明に file:line を引用していない"
}

check_lib_main "$@"
