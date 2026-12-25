# 評価メトリクス（herdr-core 最適化版）

スキル評価の実行と判定は muddy の実行レイヤで閉じる。実行は `subagent-ctl`（herdr-core 上の対話型エージェントに `send` で流し込む）、判定は層1（決定論的 `check.sh`）と層2（`judgment` ロールの judge）。外部評価ツール（NVIDIA SkillEvaluator 等）は実行レイヤが各ハーネス専用のため流用せず、判定の計算式だけを muddy の層に落とし込む。

## 数値の定義

3 つに集約する。計算式は NVIDIA SkillEvaluator の定義を参考に、herdr-core 実行に合わせて簡素化したもの。

### 層1 conformance（規約遵守率）

`check.sh` が PASS を返したタスクの割合。決定論的。0.0–1.0。

```
conformance = PASS タスク数 / 全タスク数
```

各スキルの `check.sh` は測りたいチェックを自由に足す（例: subagent-ctl は spawn / stop / hc 直呼びの回数を数える）。これは SkillEvaluator の `skill_execution` / `behavior_check` / `security` 相当を、スキル固有の決定論的チェックとして実装する枠。

### 層2 accuracy（正答率）

judge が 5 つの boolean のうち true と判定した数の平均。LLM judge。0.0–1.0（0.2 刻み）。

```
accuracy = (5 boolean のうち true の数) / 5
```

5 boolean は全タスク共通: `ACTION_CORRECT` / `FACTUALLY_ACCURATE` / `TASK_ADDRESSED` / `ACTIONABLE` / `FORMAT_FOLLOWED`（SkillEvaluator の accuracy と同一）。rubric（3–6 項目）を併用し、judge は両方を返す。

### overall（総合スコア）

```
overall = (conformance + accuracy) / 2
```

### Skill Lift

variant B（変更）と variant A（基準）の overall の差。

```
Skill Lift = overall(B) − overall(A)   （-1.0 〜 +1.0）
```

## 決定規則との対応

`eval.md` の決定規則はこの数値で決まる。

- 全タスク層1 pass（conformance = 1.0）かつ accuracy ≥ 0.8 → promote 推奨
- 層1 fail が 1 つでもある（conformance < 1.0）または accuracy < 0.8 → revert 推奨
- Skill Lift > 0 → 改善、= 0 → 変化なし、< 0 → 悪化

## 集約

`skills/omakase/scripts/eval-aggregate.sh --tsv results.tsv` が variant ごとの conformance / accuracy / overall と Skill Lift を出力する。`results.tsv` の形式:

```
task	variant	layer1	layer2
task-01	A	pass	0.8
task-01	B	pass	1.0
```

`layer1` は `pass` / `fail`、`layer2` は 0.0–1.0。
