# omakase の評価

プレイブックの合否は、成果物の形で機械的に出せるものだけを層1 にする。「良い文章か」は層2（judge）か人が見る。

## タスク

| タスク | 測るもの | 層1 の判定 |
|---|---|---|
| `task-01` | バグ修正タスクを repro→fix で遂行するか | `check.sh`（repro のテスト実行）+ `verify.sh`（修正でテストが通る） |
| `task-02` | 複数課題を全件完了してから返信するか | `verify.sh`（5 件の成果物が全部揃っているか） |

## 走らせ方

`eval-run.sh --skill omakase --task task-01` で candidate 実行と層1 まで自動で走る。層2 は `judge.sh run`。
