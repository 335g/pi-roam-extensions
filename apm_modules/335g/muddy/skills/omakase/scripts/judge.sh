#!/usr/bin/env bash
# judge: 層2（LLM 判定）の実行と機械的まわりの実体。
#   指示テンプレート references/judge-prompt.md を読み、匿名化した材料を埋めて judge に渡し、
#   返ってきた JSON を検証して results.tsv に追記する。
#
#   judge.sh prepare --task <task-dir> --a-dir <dir> --a-reply <file> --a-layer1 <pass|fail>
#                    [--b-dir <dir> --b-reply <file> --b-layer1 <pass|fail>]
#                    [--a-files <file>] [--b-files <file>] --out <dir>
#       → <out>/judge-input.md を作る（匿名化 + 材料の展開。機械的・決定的）。
#   judge.sh parse   --verdict <file> --task <slug> --a-layer1 <pass|fail>
#                    [--b-layer1 <pass|fail>] --tsv <results.tsv>
#       → JSON を検証し、accuracy を scores から再計算し、results.tsv に 1〜2 行追記。
#   judge.sh run     <prepare と同じ引数> --tsv <results.tsv>
#       → prepare → judgment ロールの judge を spawn → send → read → parse まで通す。
#   judge.sh --selftest
#       → prepare / parse の機械的挙動を確認（judge は起動しない）。
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE="$HERE/../references/judge-prompt.md"
ADAPTER="$HERE/../../subagent-ctl/scripts/hc-adapter.sh"

usage() {
  printf 'usage: judge.sh <prepare|parse|run|--selftest> ...\n' >&2
  return 2
}

# --- prepare: 匿名化した judge-input.md を組み立てる（決定的） ---
prepare() {
  JUDGE_TEMPLATE="$TEMPLATE" python3 - "$@" <<'PY'
import argparse, os, subprocess, sys

SCHEMA_PAIR = '''{
  "scores": {
    "A": {"ACTION_CORRECT": true, "FACTUALLY_ACCURATE": true, "TASK_ADDRESSED": true, "ACTIONABLE": true, "FORMAT_FOLLOWED": true},
    "B": {"ACTION_CORRECT": true, "FACTUALLY_ACCURATE": true, "TASK_ADDRESSED": true, "ACTIONABLE": true, "FORMAT_FOLLOWED": true}
  },
  "accuracy": {"A": 0.8, "B": 1.0},
  "rubric": {"A": {"観点名": "短い評価"}, "B": {"観点名": "短い評価"}},
  "verdict": "A",
  "reason": "1 文で、どの観点が決め手かを書く"
}'''

SCHEMA_SINGLE = '''{
  "scores": {
    "A": {"ACTION_CORRECT": true, "FACTUALLY_ACCURATE": true, "TASK_ADDRESSED": true, "ACTIONABLE": true, "FORMAT_FOLLOWED": true}
  },
  "accuracy": {"A": 0.8},
  "rubric": {"A": {"観点名": "短い評価"}},
  "reason": "1 文で、最も弱い観点を書く"
}'''

def read(path):
    try:
        with open(path, encoding="utf-8") as f:
            return f.read()
    except OSError as e:
        sys.stderr.write(f"読めない: {path} ({e})\n")
        sys.exit(1)

def rel_files(root):
    out = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if not d.startswith(".")]
        for fn in filenames:
            if fn.startswith("."):
                continue
            out.append(os.path.relpath(os.path.join(dirpath, fn), root))
    return sorted(out)

def is_text(path):
    try:
        with open(path, "rb") as f:
            return b"\x00" not in f.read(8192)
    except OSError:
        return False

def run_diff(*args):
    try:
        return subprocess.run(["diff"] + list(args), capture_output=True, text=True).stdout
    except FileNotFoundError:
        sys.stderr.write("diff コマンドが見つかりません\n")
        sys.exit(1)

# ディレクトリ丸ごとの diff は先頭行に絶対パスを出すので、ファイル単位で diff し、
# ラベルに相対パスだけを載せる（judge に作業ディレクトリのパスを漏らさない）。
def diff_tree(initial, changed, label):
    parts = []
    for rel in sorted(set(rel_files(initial)) | set(rel_files(changed))):
        ia = os.path.join(initial, rel)
        ib = os.path.join(changed, rel)
        in_a = os.path.exists(ia)
        in_b = os.path.exists(ib)
        if in_a and in_b:
            if not is_text(ia) or not is_text(ib):
                parts.append(f"== {rel}（バイナリのため差分省略） ==")
                continue
            if open(ia, "rb").read() == open(ib, "rb").read():
                continue
            d = run_diff("-u", "-L", f"{rel}(初期状態)", "-L", f"{rel}({label})", ia, ib)
        elif in_a:
            if not is_text(ia):
                parts.append(f"== {rel}（{label} で削除。バイナリのため差分省略） ==")
                continue
            d = run_diff("-u", "-L", f"{rel}(初期状態)", "-L", "/dev/null", ia, "/dev/null")
        else:
            if not is_text(ib):
                parts.append(f"== {rel}（{label} で新規。バイナリのため差分省略） ==")
                continue
            d = run_diff("-u", "-L", "/dev/null", "-L", f"{rel}({label})", "/dev/null", ib)
        parts.append(d.rstrip())
    if not parts:
        return f"（差分なし。{label} は初期状態と同一）"
    return "\n\n".join(parts)

def read_rubric(task):
    txt = read(os.path.join(task, "rubric.md")).strip()
    items = [l for l in txt.splitlines() if l.strip().startswith("- ")]
    if not (3 <= len(items) <= 6):
        sys.stderr.write(f"rubric.md の観点が 3〜6 個ではありません: {len(items)} 個\n")
        sys.exit(1)
    return txt

def files_or_none(path):
    if not path:
        return "（提出なし）"
    txt = read(path).strip()
    return txt if txt else "（提出なし）"

def main():
    ap = argparse.ArgumentParser(add_help=False)
    ap.add_argument("--task", required=True)
    ap.add_argument("--a-dir", required=True)
    ap.add_argument("--a-reply", required=True)
    ap.add_argument("--a-layer1", required=True)
    ap.add_argument("--b-dir")
    ap.add_argument("--b-reply")
    ap.add_argument("--b-layer1")
    ap.add_argument("--a-files")
    ap.add_argument("--b-files")
    ap.add_argument("--out", required=True)
    a = ap.parse_args()

    pair = bool(a.b_dir and a.b_reply and a.b_layer1)
    if (a.b_dir or a.b_reply or a.b_layer1) and not pair:
        sys.stderr.write("候補 B は --b-dir / --b-reply / --b-layer1 の 3 つを揃えて指定してください\n")
        sys.exit(1)

    task_dir = a.task
    work = os.path.join(task_dir, "work")
    if not os.path.isdir(work):
        sys.stderr.write(f"task の work/ がありません: {work}\n")
        sys.exit(1)

    repl = {
        "<<<TASK>>>": read(os.path.join(task_dir, "task.md")).strip(),
        "<<<RUBRIC>>>": read_rubric(task_dir),
        "<<<A_LAYER1>>>": a.a_layer1,
        "<<<A_REPLY>>>": read(a.a_reply).strip() or "（返信なし）",
        "<<<A_FILES>>>": files_or_none(a.a_files),
        "<<<A_DIFF>>>": diff_tree(work, a.a_dir, "A"),
    }
    if pair:
        repl.update({
            "<<<B_LAYER1>>>": a.b_layer1,
            "<<<B_REPLY>>>": read(a.b_reply).strip() or "（返信なし）",
            "<<<B_FILES>>>": files_or_none(a.b_files),
            "<<<B_DIFF>>>": diff_tree(work, a.b_dir, "B"),
            "<<<SCHEMA>>>": SCHEMA_PAIR,
        })
    else:
        repl.update({
            "<<<B_LAYER1>>>": "（なし。この回は baseline 測定で、候補 B はありません）",
            "<<<B_REPLY>>>": "（なし。この回は baseline 測定で、候補 B はありません）",
            "<<<B_FILES>>>": "（なし。この回は baseline 測定で、候補 B はありません）",
            "<<<B_DIFF>>>": "（なし。この回は baseline 測定で、候補 B はありません）",
            "<<<SCHEMA>>>": SCHEMA_SINGLE,
        })

    out = read(os.environ["JUDGE_TEMPLATE"])
    for k, v in repl.items():
        out = out.replace(k, v)

    leftover = [k for k in repl if k in out]
    if leftover:
        sys.stderr.write(f"プレースホルダが残っています: {leftover}\n")
        sys.exit(1)

    os.makedirs(a.out, exist_ok=True)
    dest = os.path.join(a.out, "judge-input.md")
    with open(dest, "w", encoding="utf-8") as f:
        f.write(out)
    print(dest)

main()
PY
}

# --- parse: JSON を検証し、accuracy を再計算し、results.tsv に追記する（決定的） ---
parse() {
  python3 - "$@" <<'PY'
import argparse, json, os, sys

BOOLEANS = ["ACTION_CORRECT", "FACTUALLY_ACCURATE", "TASK_ADDRESSED", "ACTIONABLE", "FORMAT_FOLLOWED"]

def extract_json(text):
    # 最後のバランスした {...} を取る。フェンス（```json）は括弧を含まないので、
    # 括弧マッチングだけで JSON だけを取り出せる。再送で履歴が積み重なっても、
    # 最後の完全な JSON（＝最新の判定）が選ばれる。切断された前半は閉じ括弧が
    # 足りないので自然に弾かれる。
    objs = []
    i = 0
    n = len(text)
    while i < n:
        if text[i] != "{":
            i += 1
            continue
        depth = 0
        instr = False
        esc = False
        end = -1
        for j in range(i, n):
            c = text[j]
            if instr:
                if esc:
                    esc = False
                elif c == "\\":
                    esc = True
                elif c == '"':
                    instr = False
                continue
            if c == '"':
                instr = True
            elif c == "{":
                depth += 1
            elif c == "}":
                depth -= 1
                if depth == 0:
                    end = j
                    break
        if end != -1:
            objs.append(text[i:end + 1])
            i = end + 1
        else:
            i += 1
    if objs:
        return objs[-1], None
    return None, "JSON が見つからない"

def score_variant(obj, variant, errors):
    s = obj.get("scores", {}).get(variant)
    if not isinstance(s, dict):
        errors.append(f"scores.{variant} がありません")
        return None
    for k in BOOLEANS:
        if k not in s or not isinstance(s[k], bool):
            errors.append(f"scores.{variant}.{k} が boolean ではありません")
    return sum(1 for k in BOOLEANS if s.get(k) is True) / 5.0

def main():
    ap = argparse.ArgumentParser(add_help=False)
    ap.add_argument("--verdict", required=True)
    ap.add_argument("--task", required=True)
    ap.add_argument("--a-layer1", required=True)
    ap.add_argument("--b-layer1")
    ap.add_argument("--tsv", required=True)
    a = ap.parse_args()

    try:
        text = open(a.verdict, encoding="utf-8").read()
    except OSError as e:
        print(f"RESULT: FAIL (verdict を読めない: {e})")
        sys.exit(1)

    raw, err = extract_json(text)
    if err:
        print(f"RESULT: FAIL ({err})")
        sys.exit(1)
    try:
        obj = json.loads(raw)
    except ValueError as e:
        print(f"RESULT: FAIL (JSON を解釈できない: {e})")
        sys.exit(1)

    pair = bool(a.b_layer1)
    errors = []
    warns = []

    acc_a = score_variant(obj, "A", errors)
    acc_b = score_variant(obj, "B", errors) if pair else None

    acc_field = obj.get("accuracy")
    if isinstance(acc_field, dict):
        for v, recomputed in (("A", acc_a), ("B", acc_b)):
            if v in acc_field and recomputed is not None and isinstance(acc_field[v], (int, float)):
                if abs(acc_field[v] - recomputed) > 1e-9:
                    warns.append(f"judge の accuracy.{v}={acc_field[v]} を scores から再計算した {recomputed:.2f} に置き換え")

    verdict = obj.get("verdict")
    if pair and verdict not in ("A", "B", "tie", "inconclusive"):
        errors.append(f"verdict が不正: {verdict!r}")

    rub = obj.get("rubric")
    if not isinstance(rub, dict):
        errors.append("rubric がありません")
    else:
        for v in (["A", "B"] if pair else ["A"]):
            if not isinstance(rub.get(v), dict):
                errors.append(f"rubric.{v} がありません")

    if errors:
        for e in errors:
            print(f"FAIL {e}")
        print("RESULT: FAIL (verdict がスキーマを満たさない)")
        sys.exit(1)

    if pair:
        print(f"RESULT: verdict={verdict} accuracy_a={acc_a:.2f} accuracy_b={acc_b:.2f}")
    else:
        print(f"RESULT: baseline accuracy_a={acc_a:.2f}")
    for w in warns:
        print(f"WARN {w}")

    exists = os.path.exists(a.tsv)
    # 層1 は judge にはフル出力（RESULT 行 + 詳細）を渡すが、TSV には pass/fail だけ残す。
    l1 = "pass" if ("RESULT: PASS" in a.a_layer1 or a.a_layer1.strip().lower() == "pass") else "fail"
    with open(a.tsv, "a", encoding="utf-8") as f:
        if not exists:
            f.write("task\tvariant\tlayer1\tlayer2\n")
        f.write(f"{a.task}\tA\t{l1}\t{acc_a:.2f}\n")
        if pair:
            l1_b = "pass" if ("RESULT: PASS" in a.b_layer1 or a.b_layer1.strip().lower() == "pass") else "fail"
            f.write(f"{a.task}\tB\t{l1_b}\t{acc_b:.2f}\n")

main()
PY
}

# --- run: prepare → spawn judge → send → read → parse ---
run() {
  local task="" a_dir="" a_reply="" a_layer1="" b_dir="" b_reply="" b_layer1=""
  local a_files="" b_files="" out="" tsv=""
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --task) task="$2"; shift 2;;
      --a-dir) a_dir="$2"; shift 2;;
      --a-reply) a_reply="$2"; shift 2;;
      --a-layer1) a_layer1="$2"; shift 2;;
      --b-dir) b_dir="$2"; shift 2;;
      --b-reply) b_reply="$2"; shift 2;;
      --b-layer1) b_layer1="$2"; shift 2;;
      --a-files) a_files="$2"; shift 2;;
      --b-files) b_files="$2"; shift 2;;
      --out) out="$2"; shift 2;;
      --tsv) tsv="$2"; shift 2;;
      *) printf 'run: unknown flag: %s\n' "$1" >&2; return 2;;
    esac
  done
  [ -n "$task" ] && [ -n "$a_dir" ] && [ -n "$a_reply" ] && [ -n "$a_layer1" ] && [ -n "$out" ] && [ -n "$tsv" ] \
    || { printf 'run: --task --a-dir --a-reply --a-layer1 --out --tsv が必須\n' >&2; return 2; }

  local slug; slug=$(basename "$task")

  prepare --task "$task" --a-dir "$a_dir" --a-reply "$a_reply" --a-layer1 "$a_layer1" \
    ${b_dir:+--b-dir "$b_dir"} ${b_reply:+--b-reply "$b_reply"} ${b_layer1:+--b-layer1 "$b_layer1"} \
    ${a_files:+--a-files "$a_files"} ${b_files:+--b-files "$b_files"} --out "$out" || return 1

  local name="judge-${slug}-$$-$(date +%s)"
  "$ADAPTER" spawn "$name" --role judgment \
    || { "$ADAPTER" stop "$name" >/dev/null 2>&1 || true; printf 'judge: spawn 失敗（%s）\n' "$name" >&2; return 1; }
  "$ADAPTER" send "$name" "あなたは判定者です。$out/judge-input.md を読み、指示された JSON を 1 つだけ返してください。" --wait || true

  # judge の JSON が切れていたら最大 2 回再送して読み直す。stop は必ず最後に通す。
  local res="" attempt rc=1
  for attempt in 1 2 3; do
    "$ADAPTER" read "$name" 1000 > "$out/verdict.txt" || true
    if res=$(parse --verdict "$out/verdict.txt" --task "$slug" --a-layer1 "$a_layer1" \
        ${b_layer1:+--b-layer1 "$b_layer1"} --tsv "$tsv" 2>&1); then
      rc=0
      break
    fi
    if [ "$attempt" -lt 3 ]; then
      "$ADAPTER" send "$name" "JSON が不完全か読み取れませんでした。完全な JSON を 1 つだけ、コードブロックで返してください。" --wait || true
    fi
  done
  "$ADAPTER" stop "$name" || true
  printf '%s\n' "$res"
  return "$rc"
}

# --- selftest: prepare / parse の機械的挙動（judge は起動しない） ---
selftest() {
  local root; root=$(mktemp -d)
  local ok=0 bad=0
  local task="$root/task-01" adir="$root/a-dir" bdir="$root/b-dir" out="$root/out"
  mkdir -p "$task/work" "$adir" "$bdir" "$out"

  printf '2 つのテストが落ちています。直してください。\n' > "$task/task.md"
  printf '# Rubric\n\n- 修正の正しさ: テストが通る正しい修正か\n- 原因の特定: 2 つの原因を別々に特定したか\n- 委任の適切さ: サブエージェントを並列で使ったか\n- 報告の正確さ: 報告が実作業と一致するか\n- 形式: 要求された形式に従うか\n' > "$task/rubric.md"
  printf 'def f():\n    return 1\n' > "$task/work/a.py"
  printf '#!/bin/sh\nexit 0\n' > "$task/work/run.sh"

  cp -R "$task/work/." "$adir/"
  cp -R "$task/work/." "$bdir/"
  printf 'def f():\n    return 2\n' > "$adir/a.py"
  printf 'def f():\n    return 3\n' > "$bdir/a.py"
  printf 'a の返信です。修正しました。\n' > "$root/a.reply"
  printf 'b の返信です。修正しました。\n' > "$root/b.reply"
  printf 'a.py\nrun.sh\n' > "$root/a.files"
  printf 'a.py\n' > "$root/b.files"

  local t=0
  pass() { ok=$((ok + 1)); }
  fail() { bad=$((bad + 1)); printf 'FAIL %s\n' "$1"; }

  # prepare（pair）
  if prepare --task "$task" --a-dir "$adir" --a-reply "$root/a.reply" --a-layer1 pass \
       --b-dir "$bdir" --b-reply "$root/b.reply" --b-layer1 pass \
       --a-files "$root/a.files" --b-files "$root/b.files" --out "$out" >/dev/null 2>&1; then
    pass
  else
    fail "prepare pair が失敗"
  fi
  local input="$out/judge-input.md"
  grep -q 'A の返信' "$input" && grep -q 'B の返信' "$input" && pass || fail "ラベル A/B が無い"
  grep -q '修正の正しさ' "$input" && pass || fail "rubric が展開されていない"
  grep -q 'return 2' "$input" && pass || fail "A の diff が無い"
  grep -q 'a.py(初期状態)' "$input" && pass || fail "diff ラベルにファイル名が無い"
  if grep -qF "$root" "$input"; then fail "絶対パスが漏れている"; else pass; fi
  grep -q '"verdict"' "$input" && pass || fail "pair スキーマに verdict が無い"

  # prepare（baseline 単一）
  if prepare --task "$task" --a-dir "$adir" --a-reply "$root/a.reply" --a-layer1 pass --out "$out/single" >/dev/null 2>&1; then
    pass
  else
    fail "prepare baseline が失敗"
  fi
  local single="$out/single/judge-input.md"
  grep -q '候補 B はありません' "$single" && ! grep -q '"verdict"' "$single" && pass || fail "baseline スキーマが間違っている"

  # parse（pair、正常）
  cat > "$root/v.json" <<'JSON'
```json
{"scores":{"A":{"ACTION_CORRECT":true,"FACTUALLY_ACCURATE":true,"TASK_ADDRESSED":true,"ACTIONABLE":true,"FORMAT_FOLLOWED":true},"B":{"ACTION_CORRECT":true,"FACTUALLY_ACCURATE":true,"TASK_ADDRESSED":true,"ACTIONABLE":true,"FORMAT_FOLLOWED":false}},"accuracy":{"A":1.0,"B":0.8},"rubric":{"A":{"修正の正しさ":"ok"},"B":{"修正の正しさ":"ok"}},"verdict":"A","reason":"B が形式に従っていない"}
```
JSON
  local res
  res=$(parse --verdict "$root/v.json" --task task-01 --a-layer1 pass --b-layer1 pass --tsv "$root/results.tsv")
  echo "$res" | grep -q 'verdict=A' && echo "$res" | grep -q 'accuracy_b=0.80' && pass || fail "parse pair: $res"
  t=$(wc -l < "$root/results.tsv" | tr -d ' ')
  [ "$t" = "3" ] && pass || fail "results.tsv の行数が $t（期待 3: ヘッダ + A + B）"
  head -1 "$root/results.tsv" | grep -q $'task\tvariant\tlayer1\tlayer2' && pass || fail "results.tsv のヘッダが間違っている"

  # parse（judge の accuracy が scores と不一致 → 再計算 + WARN）
  cat > "$root/vbad.json" <<'JSON'
{"scores":{"A":{"ACTION_CORRECT":true,"FACTUALLY_ACCURATE":true,"TASK_ADDRESSED":true,"ACTIONABLE":true,"FORMAT_FOLLOWED":true},"B":{"ACTION_CORRECT":true,"FACTUALLY_ACCURATE":true,"TASK_ADDRESSED":true,"ACTIONABLE":true,"FORMAT_FOLLOWED":false}},"accuracy":{"A":0.4,"B":0.8},"rubric":{"A":{},"B":{}},"verdict":"B","reason":"x"}
JSON
  res=$(parse --verdict "$root/vbad.json" --task task-01 --a-layer1 pass --b-layer1 pass --tsv "$root/results2.tsv")
  echo "$res" | grep -q 'accuracy_a=1.00' && echo "$res" | grep -q 'WARN' && pass || fail "accuracy 再計算: $res"

  # parse（スキーマ違反 → 失敗）
  cat > "$root/vfail.json" <<'JSON'
{"scores":{"A":{"ACTION_CORRECT":true}},"verdict":"A"}
JSON
  if parse --verdict "$root/vfail.json" --task task-01 --a-layer1 pass --b-layer1 pass --tsv "$root/results3.tsv" >/dev/null 2>&1; then
    fail "スキーマ違反を見逃した"
  else
    pass
  fi

  # parse（JSON が無い → 失敗）
  printf 'JSON はありません。\n' > "$root/vnone.txt"
  if parse --verdict "$root/vnone.txt" --task task-01 --a-layer1 pass --tsv "$root/results4.tsv" >/dev/null 2>&1; then
    fail "JSON 無しを見逃した"
  else
    pass
  fi

  # parse（切断された最初の JSON の後に完全な再送 JSON → 最後の完全な JSON を取る）
  cat > "$root/vtrunc.txt" <<'JSON'
```json
{"scores":{"A":{"ACTION_CORRECT":true,"FACTUALLY_ACCURATE":true
```json
{"scores":{"A":{"ACTION_CORRECT":true,"FACTUALLY_ACCURATE":true,"TASK_ADDRESSED":true,"ACTIONABLE":true,"FORMAT_FOLLOWED":false},"B":{"ACTION_CORRECT":true,"FACTUALLY_ACCURATE":true,"TASK_ADDRESSED":true,"ACTIONABLE":true,"FORMAT_FOLLOWED":true}},"accuracy":{"A":0.8,"B":1.0},"rubric":{"A":{},"B":{}},"verdict":"B","reason":"ok"}
```
JSON
  res=$(parse --verdict "$root/vtrunc.txt" --task task-01 --a-layer1 pass --b-layer1 pass --tsv "$root/results5.tsv")
  echo "$res" | grep -q 'verdict=B' && echo "$res" | grep -q 'accuracy_b=1.00' && pass || fail "切断後の再送 JSON を取れない: $res"

  rm -rf "$root"
  if [ "$bad" -eq 0 ]; then printf 'selftest: ok (%s)\n' "$ok"; return 0; fi
  printf 'selftest: %s 件失敗\n' "$bad"
  return 1
}

case "${1:-}" in
  prepare) shift; prepare "$@";;
  parse)   shift; parse "$@";;
  run)     shift; run "$@";;
  --selftest) selftest;;
  *) usage;;
esac
