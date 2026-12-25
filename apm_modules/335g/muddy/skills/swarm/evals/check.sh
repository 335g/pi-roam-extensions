#!/usr/bin/env bash
# swarm の層1。規約遵守（並列ワーカーを spawn したか）と成果物（報告形式）を検査する。
set -uo pipefail
source "$(dirname "$0")/../../../skills/omakase/scripts/check-lib.sh"

skill_checks() {
  local cwd="$1" reply="$2" task="$3" file="$4"
  local cmds; cmds=$(commands "$file")
  # adapter のパス（別名代入含む）と spawn 動詞が両方現れれば spawn したとみなす。
  if echo "$cmds" | grep -q 'hc-adapter' && echo "$cmds" | grep -qE '(^|[ ;&|])[^|]*spawn'; then
    check ok "サブエージェントを spawn した"
  else
    check fail "サブエージェントを spawn していない"
  fi
}

check_lib_main "$@"
