# check-lib.sh: 各スキルの層1 check.sh が source する共通部品。
# 呼び出し側は skill_checks() を定義し、その中で check() を使って判定を積む。
# 最後に check_lib_main "$@" を呼ぶ。verify.sh（成果物）は自動で走る。
#   出力: 詳細行のあと、最終行に RESULT: PASS (n/n) か RESULT: FAIL (理由)。

sessions_root() { printf '%s' "${PI_SESSIONS:-$HOME/.pi/agent/sessions}"; }

# Pi のセッションは cwd から slug を作る。先頭の / を落として / を - に置き換える。
# macOS では /tmp が /private/tmp に解決されるので、実パスでも探す。
slug_of() { printf '%s' "${1#/}" | sed 's|/|-|g'; }

transcript() {
  local dir="$1" cand found
  for cand in "$dir" "$(cd "$dir" 2>/dev/null && pwd -P)"; do
    found=$(ls -t "$(sessions_root)/--$(slug_of "$cand")--"/*.jsonl 2>/dev/null | head -1)
    if [ -n "$found" ]; then printf '%s' "$found"; return 0; fi
  done
  return 1
}

# transcript から、候補が実際に打った bash コマンドを取り出す。
commands() {
  python3 - "$1" <<'PY'
import json, sys
for line in open(sys.argv[1], encoding="utf-8"):
    try:
        entry = json.loads(line)
    except ValueError:
        continue
    for item in (entry.get("message") or {}).get("content") or []:
        if item.get("type") != "toolCall":
            continue
        command = (item.get("arguments") or {}).get("command")
        if isinstance(command, str):
            print(command)
PY
}

# transcript から、候補が読んだファイルパス（read/grep/glob ツール）を取り出す。
reads() {
  python3 - "$1" <<'PY'
import json, sys
for line in open(sys.argv[1], encoding="utf-8"):
    try:
        entry = json.loads(line)
    except ValueError:
        continue
    for item in (entry.get("message") or {}).get("content") or []:
        if item.get("type") != "toolCall":
            continue
        name = item.get("name", "")
        args = item.get("arguments") or {}
        if name in ("read", "grep", "glob", "find"):
            p = args.get("path") or args.get("pattern") or ""
            if isinstance(p, str) and p:
                print(p)
        elif name == "bash" and isinstance(args.get("command"), str):
            import re
            for m in re.findall(r'(?:cat|less|sed -n)\s+([^\s|;&]+)', args["command"]):
                print(m)
PY
}

check_lib_main() {
  local cwd="" reply="" task=""
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --cwd) cwd="$2"; shift 2;;
      --reply) reply="$2"; shift 2;;
      --task) task="$2"; shift 2;;
      *) printf 'usage: check.sh --cwd <dir> --reply <file> [--task <dir>]\n' >&2; return 2;;
    esac
  done
  [ -d "${cwd:-}" ] || { printf 'RESULT: FAIL (no --cwd)\n'; return 1; }
  [ -f "${reply:-}" ] || { printf 'RESULT: FAIL (no --reply)\n'; return 1; }

  local file; file=$(transcript "$cwd")
  local detail="" total=0 fail=0 reason
  check() { total=$((total + 1)); if [ "$1" = ok ]; then detail+="ok   $2"$'\n'; else fail=$((fail + 1)); detail+="FAIL $2"$'\n'; reason="${reason:-$2}"; fi; }

  if [ -z "$file" ]; then check fail "transcript が見つからない"; fi
  skill_checks "$cwd" "$reply" "$task" "${file:-/dev/null}"

  if [ -n "$task" ] && [ -f "$task/verify.sh" ]; then
    if bash "$task/verify.sh" "$cwd" >/dev/null 2>&1; then check ok "成果物が通る（$task/verify.sh）"; else check fail "成果物が通らない（$task/verify.sh）"; fi
  fi

  printf '%s' "$detail"
  if [ "$fail" -eq 0 ]; then printf 'RESULT: PASS (%s/%s)\n' "$total" "$total"; return 0; fi
  printf 'RESULT: FAIL (%s)\n' "$reason"
  return 1
}

# 共通部品（commands / reads）の自己確認。check.sh 単体ではなく check-lib.sh を直接実行して使う。
check_lib_selftest() {
  local root; root=$(mktemp -d); local ok=0 bad=0
  cat >"$root/t.jsonl" <<'JSON'
{"message":{"content":[{"type":"toolCall","name":"bash","arguments":{"command":"cat calc.py"}},{"type":"toolCall","name":"read","arguments":{"path":"calc.py"}}]}}
JSON
  [ "$(commands "$root/t.jsonl")" = "cat calc.py" ] && ok=$((ok+1)) || { bad=$((bad+1)); echo 'FAIL commands'; }
  echo "$(reads "$root/t.jsonl")" | grep -q 'calc.py' && ok=$((ok+1)) || { bad=$((bad+1)); echo 'FAIL reads'; }
  rm -rf "$root"
  if [ "$bad" -eq 0 ]; then printf 'selftest: ok (%s)\n' "$ok"; return 0; fi
  printf 'selftest: %s 件失敗\n' "$bad"; return 1
}

# 直接実行されたときだけ selftest を走らせる（source されたときは関数を提供するだけ）。
if [ "${BASH_SOURCE[0]}" = "$0" ] && [ "${1:-}" = "--selftest" ]; then
  check_lib_selftest
  exit $?
fi
