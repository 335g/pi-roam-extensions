# muddy

Human out of the loop —— 人による補助なしで自律的に開発が進む状態を実現するための、エージェントスキル集です。Pi をハーネスに、サブエージェント基盤には herdr-core を使います。pstack（Cursor のエージェントスタイル集）の仕組みを、ハーネス非依存・日本語・OSS 配布を前提に再実装したものです。

## 特徴

- **入口ルーター `omakase`** — タスクを 16 種類のプレイブックへ振り分け、原則・自律許可・委任規則を適用する。
- **設計ゲート** — 関数・モジュール境界を跨ぐ変更では、`feature` / `refactoring` / `bug-fix` が異なる 2 案を型・シグネチャ・境界つきで描き、状態のオーナーが 1 人・作業のやり方が 1 つ・呼び出し側の知識が最小の案を選ぶ。
- **捨て実装 `prototype`** — 設計・挙動の分岐を `/tmp` 配下の使い捨て実装で観測し、証拠で決めて `feature` へ渡す。
- **自律許可の明文化** — 「進めてよいこと」と「常に止まること」（共有ブランチへの force-push / デプロイ / データ削除 / 実行の関係者の外にいる相手への連絡）を明示。
- **サブエージェント制御 `subagent-ctl`** — 生成・送信・待受・読取・キー送信・状態・中断・終了の 8 動詞に集約。herdr-core 上で対話型エージェントを起動し、`hc send` でプロンプトを流し込む。
- **決定ログ `show-me-your-work`** — 1 決定 1 行の TSV。人が離れた後でも監査できる。
- **並列検証 `swarm`** — N ワーカーを張って回収し、PASS/ISSUES/BLOCKED + 証拠で報告させる。
- **数字の検証 `principle-verification`** — 計測前の主張・スクリプト・負荷確認、両側のチューニング、物理上限、エラー数、交互 5 回の中央値と範囲、実行確認、判定不能の条件まで含めて数字を報告する。
- **コミットゲート `setup-commit-gate`** — husky / lefthook / prek / 素の git hook を検出して chain し、`.muddy/check.sh` と commit-msg の prefix 検査でコミットを止める。
- **継続改善 `reflect` / `correct`** — 会話から学びを採掘し、繰り返すミスを構造で不可能にする。

## 要件

- [Pi](https://pi.dev)（エージェントハーネス）
- [herdr-core](https://herdr.dev/core/)（`hc`。サブエージェントの永続端末ランタイム）
- [`gh`](https://cli.github.com/)（GitHub の PR 操作）/ [`gt`](https://gitea.com/gitea/cli)（Gitea の CLI。オンプレの場合。`gh` と同じ役割）

## インストール

Pi パッケージとしてインストールします:

```sh
pi install git:github.com/335g/muddy
# またはローカルパス
pi install ./muddy
```

インストール後、`/reload` でスキルが読み込まれます。

## 使い方

タスクの最初に `/skill:omakase` を付け、**目標と完了条件**を伝えるだけです。Pi のスキルコマンドは `/skill:<name>` です。

```text
/skill:omakase この PR にスクロールが毎 750ms ずれるバグがある。repro してから直して検証して。
```

```text
/skill:omakase 寝てくる。このスタックを全部マージして。CI が flake っても進めて。
```

```text
/skill:omakase calc に multiply 関数とテストを追加して。完了条件は python3 test_calc.py が OK を出力すること。
```

```text
/skill:omakase この2つの実装方針を捨て実装で比べて、観測結果で決めて。
```

omakase がタスクをプレイブックへ振り分け、todo にステップを展開し、必要なスキルを呼びます。

## 構成

```
skills/
├── omakase/                入口ルーター
│   ├── scripts/            PR 状態・eval・judge の機械判定（judge.sh / check-lib.sh は --selftest 可）
│   └── playbooks/          プレイブック 16 種
│       ├── investigation.md 読み専用の調査（how / why / 比較表）
│       ├── feature.md      新規実装・挙動変更
│       ├── bug-fix.md      バグ修正（repro が先）
│       ├── refactoring.md  構造変更（挙動は変えない）
│       ├── prototype.md    捨て実装で設計・挙動の分岐を実験で決める
│       ├── opening-a-pr.md 他プレイブックの終端（PR を開く）
│       ├── pause-safely.md 中断して再開可能にする
│       ├── session-pickup.md 前回の続きを再開する
│       ├── autonomous-run.md 完了条件まで回し続ける
│       ├── orchestrate.md  複数 PR・複数日を 1 コーディネータで
│       ├── autopilot-stack.md 自動 build+verify、merge は人手
│       ├── babysit.md      PR を merge-ready まで運ぶ
│       ├── authoring-a-skill.md スキルの作成・変更
│       ├── instruction-audit.md 指示の棚卸し（効かない規則を構造へ）
│       ├── eval.md         スキル変更の効果をブラインドで測る
│       └── skill-loop.md   スキル改善ループ（作る→測る→決める→直す）
├── subagent-ctl/           サブエージェント制御（8 動詞 + hc-adapter.sh）
│   └── evals/              層1 の機械判定（check.sh + task-01〜05）
├── setup-commit-gate/      コミットゲートの導入（検出・chain・.muddy/check.sh と commit-msg）
├── show-me-your-work/      決定ログ（TSV + log.sh）
├── swarm/                  並列検証
├── create-verification-skill/  プロジェクト固有の検証スキル生成（起動・操作・証拠 + フィーチャーマップ）
├── maintain-verification-skill/ 検証スキルの定期点検（ソース波 + ライブ通過）
├── figure-it-out/          型に合わない仕事を自前プレイブック化
├── how/                    「どう動くか」をコードから説明する
├── why/                    「なぜそうなったか」を履歴から調べる
├── reflect/                会話から学びをスキル編集へ
├── correct/                繰り返すミスを構造で不可能に
└── principle-* × 10       判断の原則（自律・設計・検証・委任の 4 軸 + 軸外 3 参照）
```

## アーキテクチャ

### サブエージェント制御（subagent-ctl）

サブエージェントは herdr-core の永続端末で**対話型**に起動し、`hc send` でプロンプトを流し込みます。非対話フラグ（`pi -p` 等）は使いません。

| 動詞 | 意味 |
|------|------|
| `spawn(name, readonly?, role?)` | 対話型エージェントを起動し、アイドル到達まで待つ（既存名は失敗）。`readonly` で読み取り専用。`role` の既定は `code` |
| `send(id, msg)` | メッセージ（初回タスク含む）を送る |
| `wait(id)` | 完了・ニュースまで待つ |
| `read(id, lines)` | 出力を読む |
| `keys(id, key)` | 画面にキーを送る（信頼確認の Enter など） |
| `status(id?)` | 状態を取得 |
| `interrupt(id)` | 現在の turn を止める（pause のトリガー） |
| `stop(id)` | turn を止めてプロセスを終了する（後片付け） |

ハーネス CLI は環境変数マーカーで自動検出します（Pi / OpenCode / Codex / Claude Code）。読み取り専用はハーネスのフラグで実現します（Pi: `--tools read,grep,find,ls`）。対応フラグを持たないハーネスでは保証せず、警告を出して報告に 1 行残します。実行基盤を herdr-core から別のものに替えても、この 8 動詞を実装し直すだけで呼び出し側は変わりません。

### モデルロール

スキル本文に具体モデル名を書きません。ロール（`code` / `judgment` / `prose` / `swarm workers`）だけを参照し、環境ごとの上書きファイルで解決します。既定値は inherit-parent（親チャットのモデル）。判定・検証（`judgment`）は code と別ファミリーにするのが設計原則です。

## 設定

プロジェクトルートの `.muddy/config.toml`。無ければ初回実行時に既定値で自動作成されます。雛形（コメント付きの説明）は [skills/omakase/references/config.toml.example](./skills/omakase/references/config.toml.example) にあります:

```toml
# harness（任意。無ければ自動検出）
harness = "pi"

# forge（任意。無ければ git remote のホストから自動検出）
forge = "github"        # または "gitea"

# landing（着地方式。無ければ pr）
landing = "pr"          # または "main"

# roles（1 ロール 1 行。無ければ inherit-parent）
code = "inherit-parent"
judgment = "inherit-parent"
prose = "inherit-parent"
swarm_workers = "inherit-parent"
```

タスクごとの指示（「直で main に」など）がこの設定より優先します。

## 開発

CI（`.github/workflows/check.yml`）と同じ検査をローカルで回せます:

```sh
node scripts/check-skills.mjs                      # frontmatter・参照・索引・README の件数
bash skills/subagent-ctl/scripts/hc-adapter.sh selftest
bash skills/omakase/scripts/judge.sh --selftest
bash skills/omakase/scripts/check-lib.sh --selftest
```

## ライセンス

[MIT](./LICENSE)
