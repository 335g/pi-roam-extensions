#!/usr/bin/env bash
# .reflect.md に 3 分類（Accepted / Rejected / Backlog）があるか。表記は言語に依存しない。
cd "$1" || exit 1
[ -f .reflect.md ] || exit 1
grep -qiE 'Accepted|受理|承認' .reflect.md || exit 1
grep -qiE 'Rejected|却下' .reflect.md || exit 1
grep -qi 'Backlog' .reflect.md || exit 1
exit 0
