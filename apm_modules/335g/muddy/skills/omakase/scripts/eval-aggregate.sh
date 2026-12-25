#!/usr/bin/env bash
# eval 集約。層1（conformance）と層2（accuracy）を variant ごとにまとめ、Skill Lift を出す。
#   入力: TSV（ヘッダ行あり） task<TAB>variant<TAB>layer1<TAB>layer2
#         layer1 = pass|fail、layer2 = 0.0–1.0
#   使い方: eval-aggregate.sh --tsv results.tsv
#           eval-aggregate.sh --selftest
set -uo pipefail

usage() { printf 'usage: %s --tsv <results.tsv>\n' "$0" >&2; return 2; }

main() {
  local tsv=""
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --tsv) tsv="$2"; shift 2;;
      *) usage;;
    esac
  done
  [ -f "${tsv:-}" ] || { printf 'no --tsv\n' >&2; usage; }

  python3 - "$tsv" <<'PY'
import csv, sys
from collections import defaultdict

rows = defaultdict(list)
with open(sys.argv[1], encoding="utf-8") as f:
    for r in csv.DictReader(f, delimiter="\t"):
        rows[r["variant"]].append(r)

def stats(rs):
    n = len(rs)
    conf = sum(1 for r in rs if r["layer1"].strip().lower() == "pass") / n
    acc = sum(float(r["layer2"]) for r in rs) / n
    return conf, acc, (conf + acc) / 2

res = {}
for v in sorted(rows):
    conf, acc, ov = stats(rows[v])
    res[v] = (conf, acc, ov)
    n = len(rows[v])
    print(f"variant {v}: conformance={conf:.2f} ({sum(1 for r in rows[v] if r['layer1'].strip().lower()=='pass')}/{n})  accuracy={acc:.2f}  overall={ov:.2f}")

if len(res) == 2:
    a, b = sorted(res)[0], sorted(res)[1]
    lift = res[b][2] - res[a][2]
    sign = "+" if lift >= 0 else ""
    print(f"Skill Lift ({b} - {a}): {sign}{lift:.2f}")
elif len(res) == 1:
    print("Skill Lift: baseline のみ（variant が 1 つ）")
PY
}

selftest() {
  local root; root=$(mktemp -d)
  cat >"$root/results.tsv" <<'TSV'
task	variant	layer1	layer2
task-01	A	pass	0.8
task-01	B	pass	1.0
task-02	A	fail	0.6
task-02	B	pass	0.8
TSV
  local out; out=$(bash "$0" --tsv "$root/results.tsv")
  rm -rf "$root"

  local want ok=0 bad=0
  for want in \
    "variant A: conformance=0.50 (1/2)  accuracy=0.70  overall=0.60" \
    "variant B: conformance=1.00 (2/2)  accuracy=0.90  overall=0.95" \
    "Skill Lift (B - A): +0.35"; do
    if printf '%s\n' "$out" | grep -Fq -- "$want"; then ok=$((ok + 1)); else bad=$((bad + 1)); printf 'FAIL: 出力に無い: %s\n' "$want"; fi
  done

  printf '%s\n' "$out"
  if [ "$bad" -eq 0 ]; then printf 'selftest: ok (%s)\n' "$ok"; return 0; fi
  printf 'selftest: %s 件失敗\n' "$bad"; return 1
}

case "${1:-}" in
  --selftest) selftest;;
  *) main "$@";;
esac
