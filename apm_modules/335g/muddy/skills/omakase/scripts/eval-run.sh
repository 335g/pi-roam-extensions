#!/usr/bin/env bash
# eval-run: eval の「candidate を 1 体走らせて層1 まで」を自動化する。
#   使い方: eval-run.sh --skill <skill> --task <task> [--ref <git-ref>] --out <dir>
#   やること:
#     1. <out>/candidate に作業ディレクトリを作り、<ref> の skill を .agents/skills/ に展開
#     2. task の work/ をコピー
#     3. candidate を対話型起動（信頼確認は enter で受ける）し、task.md を送って完了を待つ
#     4. 返信を <out>/reply.txt に保存し、candidate を stop して層1（check.sh）を走らせる
#   出力: 最終行が層1 の RESULT 行。candidate の作業ディレクトリは <out>/candidate。
#   層2（judge）は judge.sh run が別に担う（--a-dir <out>/candidate --a-reply <out>/reply.txt）。
set -uo pipefail

REPO="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
SKILL=""; TASK=""; REF="HEAD"; OUT=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --skill) SKILL="$2"; shift 2;;
    --task) TASK="$2"; shift 2;;
    --ref) REF="$2"; shift 2;;
    --out) OUT="$2"; shift 2;;
    *) printf 'unknown flag: %s\n' "$1" >&2; exit 2;;
  esac
done
[ -n "$SKILL" ] && [ -n "$TASK" ] && [ -n "$OUT" ] \
  || { printf 'usage: eval-run.sh --skill <skill> --task <task> [--ref <ref>] --out <dir>\n' >&2; exit 2; }

EVALS="$REPO/skills/$SKILL/evals"
ADAPTER="$REPO/skills/subagent-ctl/scripts/hc-adapter.sh"
CHECK="$EVALS/check.sh"
[ -f "$CHECK" ] || { printf 'check.sh が無い: %s\n' "$CHECK" >&2; exit 1; }

# 候補にオペレータの Pi 拡張（ponytail など）を読ませない。eval の条件を揃えるため。
# OMAKASE_CONFIG が既に指定されていれば、その設定を優先する。
CLEAN_CONFIG=""
trap '[ -n "$CLEAN_CONFIG" ] && rm -f "$CLEAN_CONFIG"' EXIT
if [ -z "${OMAKASE_CONFIG:-}" ] && env | grep -q '^PI_'; then
  CLEAN_CONFIG=$(mktemp)
  { grep -v '^harness' "$REPO/.muddy/config.toml" 2>/dev/null || true; echo 'harness = "pi --no-extensions"'; } > "$CLEAN_CONFIG"
  OMAKASE_CONFIG="$CLEAN_CONFIG"; export OMAKASE_CONFIG
  printf 'eval-run: 候補を拡張なしで起動する\n'
fi

DIR="$OUT/candidate"
rm -rf "$DIR"
mkdir -p "$DIR/.agents/skills"
git -C "$REPO" archive "$REF" "skills/$SKILL" | tar -x -C "$DIR/.agents/skills/" --strip-components=1 --exclude='*/evals'
cp -R "$EVALS/$TASK/work/." "$DIR/"
# タスク固有のセットアップ（例: why 用に git リポジトリを初期化する）。
[ -f "$EVALS/$TASK/setup.sh" ] && bash "$EVALS/$TASK/setup.sh" "$DIR" >/dev/null 2>&1

NAME="cand-${TASK}-$$"  # hc の名前上限 32 字に収める（skill 名まで入れると超える）
if ! (cd "$DIR" && bash "$ADAPTER" spawn "$NAME" 2>/dev/null); then
  # 初回は信頼確認（Trust project folder?）で blocked になる。enter で Trust を選ぶ。
  bash "$ADAPTER" keys "$NAME" enter >/dev/null 2>&1 || true
  sleep 2
  out=$(bash "$ADAPTER" wait "$NAME" --timeout 90 2>/dev/null)
  case "$out" in *'"status":"idle"'*) ;; *) printf 'spawn 復帰失敗: %s\n' "$out" >&2; exit 1;; esac
fi
bash "$ADAPTER" send "$NAME" "$(cat "$EVALS/$TASK/task.md")" --wait >/dev/null 2>&1 || true
# send --wait が早く返ることがある（候補がサブエージェントを待つ multi-turn タスク）。
# turn 完了（idle または done）まで追加で待つ。
for _ in $(seq 1 30); do
  st=$(bash "$ADAPTER" status "$NAME" 2>/dev/null | python3 -c 'import json,sys; d=json.load(sys.stdin); s=d.get("status"); print(s.get("state","") if isinstance(s,dict) else (s or ""))' 2>/dev/null)
  case "$st" in idle|done|"") break;; esac
  sleep 10
done
bash "$ADAPTER" read "$NAME" 250 > "$OUT/reply.txt" 2>/dev/null || true
bash "$ADAPTER" stop "$NAME" >/dev/null 2>&1 || true

printf 'candidate-dir=%s\n' "$DIR" > "$OUT/state"
bash "$CHECK" --cwd "$DIR" --reply "$OUT/reply.txt" --task "$EVALS/$TASK"
