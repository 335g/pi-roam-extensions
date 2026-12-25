# Check skills（スキル構造の検査）

check-skills は、スキル集が構造的に壊れていないかを 1 コマンドで確かめる機能。壊れていれば exit 1 と理由を返す。

## Sub-features

- `check-ok` は、正常なリポジトリで `check-skills: ok` とスキル数・プレイブック数を返す。
- `check-fail` は、壊れた参照や索引のずれを検出して exit 1 と理由を返す。

## How to get to it (user POV)

- リポジトリルートで `node scripts/check-skills.mjs` を実行する。

## Driving it with bash

Preconditions:

- リポジトリルートにいる。
- node が PATH にある。

- **正常実行**: `node scripts/check-skills.mjs` を実行する。exit 0 で、stdout が `check-skills: ok (N skills, M playbooks)` の形になる。N と M はスキル・プレイブックの増減で変わる。
- **証明**: stdout を artifact に保存し、exit 0 を記録する。

## Gotchas

- スキル数・プレイブック数をハードコードしない。N と M は増減する。
- 参照整合の壊れ（存在しないパス）や索引のずれは exit 1。このときの stdout が修正すべき対象の一覧。
- 負のケース（意図的に壊して検出を確かめる）はこのマップでは行わない。プロジェクトの evals が担う。
