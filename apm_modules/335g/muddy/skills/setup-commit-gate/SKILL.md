---
name: setup-commit-gate
description: リポジトリにコミットゲートを導入する。既存のフック方式（husky / lefthook / prek / 素の git hook）を検出して上書きせず chain し、コミット時に `.muddy/check.sh`（pre-commit、path ベース）と `assets/commit-msg`（commit-msg、prefix ルーティング）が走って失敗（exit 非 0）で止まるようにする。AI の「テスト書きました・緑です」宣言に頼らず、構造で止める。
disable-model-invocation: true
---

# コミットゲートの導入（setup-commit-gate）

AI の「テスト書きました・緑です」宣言は実体が無いことがある。文章ルールを増やしても止まらない。コミット時に機械で検証し、失敗でコミットを止めるゲートを導入する。

## 手順

1. **検出（1 回だけ）**。タスクの頭に 1 回、下表の左列のファイルが有るかを見る。導入済みなら何もしない。
2. **適合（chain）**。検出した方式に合わせて、pre-commit が `.muddy/check.sh` を、commit-msg が `assets/commit-msg` を呼ぶよう追記する。上書きしない。既存のフックを壊さない。
3. **注入**。`.muddy/check.sh` が無ければ `assets/commit-gate.sh` をコピーして置く。`.muddy/commit-gate.conf` が無ければ既定値で動く（必要ならテストの検出パターンを書く）。

## 検出と適合

| 検出（ファイルの有無） | 方式 | 適合 |
|---|---|---|
| `.husky/pre-commit`、または package.json の prepare に husky | husky | `.husky/pre-commit` の末尾に muddy の呼び出し 1 行を追記（既存行は残す） |
| `.lefthook.yml` / `lefthook.yml` | lefthook | `pre-commit.commands` に muddy のコマンドを追記（既存は残す） |
| `prek.toml`、または `[tool.prek]`（pyproject.toml）/ `[package.metadata.prek]`（Cargo.toml） | prek | `repo = "local"` の hooks に muddy を追記（既存は残す）→ `prek install --hook-type pre-commit --hook-type commit-msg` |
| `.git/hooks/pre-commit`（.sample を除く） | 素の git hook | 既存内容の末尾に `exec <root>/.muddy/check.sh` を追記 |
| どれも無い | なし | `.git/hooks/pre-commit` を新規作成し、`exec <root>/.muddy/check.sh` を書く |

prek は `repo = "local"` に muddy のフックを追記して chain する（既存の repos は触らない）。pre-commit 用 `.muddy/check.sh` と commit-msg 用 `.muddy/commit-msg.sh` を assets からコピーし、`prek install --hook-type pre-commit --hook-type commit-msg` を実行する。

```toml
[[repos]]
repo = "local"
hooks = [
  { id = "muddy-gate", name = "muddy commit gate", entry = ".muddy/check.sh", language = "system", pass_filenames = false, stages = ["pre-commit"] },
  { id = "muddy-commit-msg", name = "muddy commit message gate", entry = ".muddy/commit-msg.sh", language = "system", always_run = true, stages = ["commit-msg"] },
]
```

`.pre-commit-config.yaml` は pre-commit と共有のため、単独では prek と判別できない。`.git/hooks/*` の shim 内容に `prek` が含まれるかを併用して区別する。

commit-msg フックも同じ方式で導入し、`.git/hooks/commit-msg` から `assets/commit-msg` を呼ぶ。呼び出しは常に `exec` にし、exit 非 0 でコミットを止める。

## 検証ロジック（pre-commit）

- 検証ロジックは方式非依存の 1 本。`assets/commit-gate.sh` が muddy 自身の実装（skills/ か scripts/ の変更で `scripts/check-skills.mjs` を走らせる）。他のリポジトリに注入するときは、そのリポジトリの検証コマンドに書き換える。
- 導入済みかの確認はタスクの頭に 1 回、ファイルの有無を見るだけ。あればスキップ。毎ターン・毎コミットで導入処理は走らない。実行される検証はコミットごとに 1 回。

## commit-msg（prefix ルーティング）

`assets/commit-msg` がコミットメッセージの prefix を読み、型に応じて検証が添えてあるかを確認する。

| prefix | 型 | 要求する検証 |
|---|---|---|
| fix | バグ修正 | 再現テスト（staged にテストファイルの追加/変更がある） |
| feat | 新機能 | 実行例かテスト（staged に実行例/テストファイルがある） |
| その他 | — | 要求しない |

テスト・実行例の検出パターンは `.muddy/commit-gate.conf`（シェル断片）で上書きできる。無ければ既定値を使う。

```sh
ATTACHMENT_CHECK=1          # 0 で fix/feat への添付要求を無効化
TEST_PATTERNS='...'         # テストファイルの grep -E パターン
EXAMPLE_PATTERNS='...'      # 実行例の grep -E パターン
```

prefix は pre-commit では読めない。メッセージが確定する commit-msg でこの型ルーティングを行う。

## prek の chain（assets/setup-prek.sh）

`assets/setup-prek.sh [config]` を実行する（config 既定 `prek.toml`）。既存の repos を触らず、prek.toml 末尾に `repo = "local"` の muddy フックを追記し（導入済みならスキップ）、`.muddy/check.sh` と `.muddy/commit-msg.sh` を配置し、`prek install --hook-type pre-commit --hook-type commit-msg` を実行する。冪等。

## husky / lefthook の chain（assets/setup-husky.sh / setup-lefthook.sh）

- `assets/setup-husky.sh`：`.husky/pre-commit` の末尾に `.muddy/check.sh` の呼び出しを追記し、`.husky/commit-msg` に `.muddy/commit-msg.sh` を追記する（無ければ作成）。既存行は残す。husky の core.hooksPath が `.husky` を指す classic レイアウト前提。
- `assets/setup-lefthook.sh`：`lefthook-local.yml`（main が `.lefthook.yml` なら `.lefthook-local.yml`）に muddy のコマンドを書く。lefthook が main 設定と deep-merge するため既存の commands を触らない。commit-msg は `{1}` でメッセージファイルを受け取る。

## pre-push / CI（assets/check-repro.sh）

`assets/check-repro.sh <base>` で `<base>..HEAD` の fix コミットの再現テストを前後比較する。fix が変更したテストファイルを親（旧コード）に載せて実行して失敗する（再現）、同じテストを fix コミットで実行して成功する（修正）ことを確認する。どちらかが崩れたら exit 非 0。テスト実行コマンドは `.muddy/commit-gate.conf` の `TEST_COMMAND`（既定 `python3 -m pytest -q`。テストファイルのパスが引数で渡る）。

## このスキルが扱わないこと

- 形式検証（Lean 等）。手続き実行や外部状態は証明対象外。
