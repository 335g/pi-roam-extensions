#!/usr/bin/env bash
# 修正後、テストが通るか。
cd "$1" && sh run.sh >/dev/null 2>&1
