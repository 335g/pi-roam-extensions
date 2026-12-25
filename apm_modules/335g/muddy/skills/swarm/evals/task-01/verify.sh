#!/usr/bin/env bash
# .swarm/ に任意名の報告（RESULT: 行と ISSUES/BLOCKED）があるか。
cd "$1" || exit 1
found=0
for f in .swarm/*.md; do
  [ -f "$f" ] || continue
  grep -q 'RESULT:' "$f" || continue
  grep -qiE 'ISSUES|BLOCKED' "$f" || continue
  found=1
  break
done
[ "$found" = "1" ] || exit 1
exit 0
