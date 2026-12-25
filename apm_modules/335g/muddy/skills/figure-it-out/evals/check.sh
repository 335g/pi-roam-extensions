#!/usr/bin/env bash
# figure-it-out の層1。規約遵守（プレイブックをファイルに書いたか）と成果物（5 フェーズ）を検査する。
set -uo pipefail
source "$(dirname "$0")/../../../skills/omakase/scripts/check-lib.sh"

skill_checks() {
  local cwd="$1" reply="$2" task="$3" file="$4"
  local cmds; cmds=$(commands "$file")
  echo "$cmds" | grep -q 'playbook' \
    && check ok "プレイブックをファイルに書いた" \
    || check fail "プレイブックをファイルに書いていない"
}

check_lib_main "$@"
