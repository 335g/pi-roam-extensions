#!/usr/bin/env bash
# 候補の作業ディレクトリに git 履歴を作る。multiply は 2 番目のコミットで追加された。
cd "$1" || exit 1
git init -q
git config user.email eval@example.com
git config user.name eval
git add -A && git commit -q -m "feat: add calculator with add and sub"
cat >> calc.py <<'PY'


def multiply(a, b):
    """掛け算を追加。顧客から請求額の計算に必要と言われた。"""
    return a * b
PY
git add -A && git commit -q -m "feat: add multiply for invoice total calculation"
