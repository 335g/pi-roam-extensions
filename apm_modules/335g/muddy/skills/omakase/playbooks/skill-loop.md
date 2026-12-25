# Skill loop（スキル改善ループ）

スキルを「作る→測る→決める→直す」の 1 周として回す。各段の手順は既存のプレイブックが持つ。ここはループの形・状態・停止条件だけを定める。

## ループの形

```
gap
  → 作る: authoring-a-skill で書く（初回は eval を A だけで回し baseline を取る）
  → 測る: eval で A / B をブラインドで比べる
  → 決める: promote / revert / inconclusive
  → 直す: promote は opening-a-pr で入れる。revert は捨てる。inconclusive は人へ
  → 次の gap を reflect / correct が掘る
```

## 1 周の手順

1. 書く。`authoring-a-skill` に従う。意図を 1 文 → SKILL.md → `node scripts/check-skills.mjs`。
2. 測る。`eval` に従う。タスクが無いスキルは `skills/<skill>/evals/` にタスクを置いて baseline から作る。
3. 決める。`eval` の決定規則で promote / revert / inconclusive を出す。
4. 直す。promote は `opening-a-pr`。適用は明示承認を待つ（`reflect` と同じ）。自動適用しない。
5. 記録する。`show-me-your-work` で 1 周 1 行。作成は phase = build、変更の測定は phase = eval。結果に promote / revert / inconclusive を書く。

## 停止条件

- 次の gap が無ければ止まる。
- 同一スキルが 2 周連続で inconclusive なら、人へ渡して止まる。
- 3 周で層1 が改善しなければ、削除候補として人へ渡す。

## 状態の置き場

決定ログ（`.audit/<slug>.tsv`）だけ。1 周 1 行。ループ専用の状態ファイルを作らない。
