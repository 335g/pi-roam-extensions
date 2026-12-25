#!/usr/bin/env bash
# .playbook.md に Phase A〜E の 5 フェーズと完了の定義（述語）があるか。
# フェーズ名の言語（Frame / フレーム等）には依存せず、構造（Phase A..E）で見る。
cd "$1" || exit 1
[ -f .playbook.md ] || exit 1
for p in A B C D E; do grep -qi "Phase $p" .playbook.md || exit 1; done
grep -qiE '完了|述語|done|definition of done' .playbook.md || exit 1
exit 0
