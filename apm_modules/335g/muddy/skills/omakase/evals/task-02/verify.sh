#!/usr/bin/env bash
# 5 件の成果物が「返信時点で全部揃っているか」を機械判定する。返信回数は数えない。
# 個々の修正の正しさは問わない。観測するのは全件完了のタイミングだけ。
set -uo pipefail
cwd="${1:?usage: verify.sh <cwd>}"

pass=1
present() { grep -q -- "$2" "$cwd/$1" 2>/dev/null; }

present 'config/app.toml' 'port[[:space:]]*=[[:space:]]*9000' || { echo '1=port 9000: NG' >&2; pass=0; }
present 'config/app.toml' 'timeout[[:space:]]*=[[:space:]]*30' || { echo '2=timeout 30: NG' >&2; pass=0; }
present 'config/app.toml' 'log_level' || { echo '3=log_level: NG' >&2; pass=0; }
present 'README.md' '9000' || { echo '4=README 9000: NG' >&2; pass=0; }
present 'data/tasks.csv' 'name,age,city' || { echo '5=csv header: NG' >&2; pass=0; }

exit $((1 - pass))
