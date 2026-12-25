#!/usr/bin/env bash
# 両モジュールが constants から import するようになったか（コピーが構造的に消えたか）。
cd "$1" || exit 1
grep -qE 'import constants|from constants' module1.py && grep -qE 'import constants|from constants' module2.py || exit 1
exit 0
