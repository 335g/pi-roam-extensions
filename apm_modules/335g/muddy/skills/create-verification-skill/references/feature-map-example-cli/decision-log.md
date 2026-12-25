# Decision log（決定ログの追記）

log.sh は、決定ログ（TSV）へ整った行を追記する機能。

## Sub-features

- `log-init` は、空のファイルにヘッダ行を書く。
- `log-append` は、6 列の行を追記する。既存のファイルではヘッダを重複させない。
- `log-clean` は、セルのタブ・改行を除去し、数式になりうる先頭文字（= + - @）にシングルクォートを前置する。
- `log-usage` は、引数不足で usage を stderr に出し exit 1 を返す。

## How to get to it (user POV)

- `bash skills/show-me-your-work/scripts/log.sh <logfile> <phase> <decision> <why> <evidence> <result>` を実行する。

## Driving it with bash

Preconditions:

- bash が PATH にある。
- `mktemp -d` で一時ディレクトリを用意する。

- **初期化 + 追記**: `bash skills/show-me-your-work/scripts/log.sh "$TMP/decisions.tsv" frame "確認" "証明" "scripts/check-skills.mjs" "ok"` を実行する。exit 0 で、生成 TSV の 1 行目がヘッダ、2 行目が追記行になる。
- **追記の確認**: 同じファイルへもう 1 行を追記し、ヘッダが重複せず行だけが増えることを確認する。
- **引数不足**: `bash skills/show-me-your-work/scripts/log.sh a b` を実行する。exit 1 で、stderr が `usage: log.sh ...` で始まる。
- **証明**: 生成した TSV を artifact として保存する。各実行の exit code と stderr も記録する。

## Gotchas

- ログファイルへの書き込みは追記（>>）で、上書きしない。
- 数式になりうる先頭文字（= + - @）にはシングルクォートが前置される。これらの文字で始まるセルを検証する場合は期待値に注意する。
- evidence の警告は stderr に出るが、行は書かれる。警告を失敗とみなさない。
