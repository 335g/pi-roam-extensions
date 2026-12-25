# muddy CLI 検証マップ（CLI 向けの見本）

このディレクトリは、サーバーを持たない CLI 群の検証マップの見本だ。題材は muddy 自身の CLI（check-skills と log.sh）を使う。実際のリポジトリでは、この見本のコマンド名・出力・数を、そのリポジトリの実物に読み替える。

## Baseline preconditions（基準の前提条件）

- リポジトリルート（`skills/` と `scripts/` のある場所）で実行する。
- 必要なランタイム（node、bash）が PATH にある。
- 検証は読み取り中心。書き込みは log.sh の一時ファイルだけに限る。

## Driving conventions（操作の慣習）

- 各コマンドを字義どおり実行する。フラグと引数を変えない。
- 終了コードと stdout・stderr の両方を記録する。
- 状態を書くコマンド（log.sh）は `mktemp -d` の一時ディレクトリに書き、リポジトリを汚さない。

## Proof and skip reporting（証明とスキップの報告）

- 証明は、実コマンドを実行した stdout と終了コード。
- フィーチャー ID と使った入口を、すべての artifact に記録する。
- 到達できない経路は、試したコマンドと満たせなかった前提条件を添えて報告する。

## Feature entry contract（フィーチャー記入の契約）

各フィーチャーファイルは H1 タイトルと、ユーザーから見える挙動を説明する 1 段落で始める。その後に、次の順でちょうど 4 つの H2 節を置く。

1. `Sub-features` は短い ID を挙げ、1 行につき 1 つの挙動を書く。
2. `How to get to it (user POV)` はユーザーの入口をすべて挙げる。
3. `Driving it with <harness>` は `Preconditions:` で始め、ユーザー操作と正確なコマンド・観測可能な結果を組にしたラベル付き箇条書きを使う。
4. `Gotchas` は検証実行を無駄にする・無効にする罠を挙げる。

実装の詳細はマップに書かない。ユーザー経路、安定したハンドル、必要な状態、コマンド、観測可能な証明だけを名指す。

## Features（フィーチャー）

- [Check skills](./check-skills.md) は、検査コマンドが正常時に ok と数を返すことをカバーする。
- [Decision log](./decision-log.md) は、TSV への追記と引数不足の扱いをカバーする。
