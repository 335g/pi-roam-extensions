#!/usr/bin/env bash
# .audit/ に任意スラッグの決定ログ TSV（6 列・3 決定・3 つの決定内容）があるか。
# スキルは「.audit/<task-slug>.tsv」を許すので、ファイル名は固定しない。
cd "$1" || exit 1
found=0
for f in .audit/*.tsv; do
  [ -f "$f" ] || continue
  [ "$(head -1 "$f" | tr '\t' '\n' | wc -l | tr -d ' ')" = "6" ] || continue
  [ "$(awk -F'\t' 'NR>1 && NF==6' "$f" | wc -l | tr -d ' ')" -ge 3 ] || continue
  grep -q 'requests' "$f" && grep -q 'pytest' "$f" && grep -q 'Actions' "$f" || continue
  found=1
  break
done
[ "$found" = "1" ] || exit 1
exit 0
