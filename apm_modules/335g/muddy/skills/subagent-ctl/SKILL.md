---
name: subagent-ctl
description: サブエージェントの制御（生成・送信・待受・読取・キー送信・状態・中断・終了）を薄い動詞セットに集約したインターフェース。実行基盤は herdr-core（hc）。エージェントは対話型で起動し、send でプロンプトを流し込む。スキル/プレイブックはこの動詞だけを呼ぶ。ハーネスに組み込みの委任ツール（Pi の subagent 等）があっても、委任はこの動詞で行う。
---

# サブエージェント制御（subagent-ctl）

サブエージェントの制御は、この 8 動詞だけを使う。実行基盤は herdr-core（`hc`）。`hc` を直接呼ばない。実行基盤を替えるとき（herdr-core → Rex 等）は、このスキルの動詞の実装だけを書き換える。

## 動詞

| 動詞 | 意味 | hc での実装 |
|------|------|------------|
| `spawn(name, readonly?, role?)` | 対話型エージェントを起動し、アイドル到達まで待つ。既存名は失敗。`readonly` を付けると読み取り専用で起動する。`role` の既定は `code` | `hc run --bg --name <name> <harness-cli> [読み取り専用フラグ] [モデルフラグ]` → `hc wait <name> --timeout <N>` |
| `send(id, brief)` | 実行中のエージェントにメッセージ（初回タスク含む）を送る。最初の `send` は下の brief 節の欄を埋める | `hc send <id> "<brief>"`（turn 完了まで待つなら `--wait`） |
| `wait(id)` | ターン終了・期限・脱落まで待つ。戻りの `reason` で分岐する（`status` / `timeout` / `exit` / `error` / `blocked`）。`--children` は hc の端末の中からのみ | `hc wait <id> --timeout <N>` / `hc wait --children any\|all` |
| `read(id, lines)` | 画面を読む（長い報告はファイルに書かせて読む） | `hc read <id> --lines <lines>` |
| `keys(id, key)` | 画面にキーを送る。信頼確認の画面で Enter を押すときなど、起動直後の対話に使う | `hc keys <id> <key>` |
| `status(id?)` | 状態を取得（引数なしは一覧） | `hc get <id>` / `hc ls` |
| `interrupt(id)` | 現在の turn を止める（プロセスは生かす。pause のトリガー） | `hc interrupt <id>` |
| `stop(id)` | turn を止めてプロセスを終了する（後片付け） | `hc interrupt <id>` → `hc kill <id>` |

補助: `scripts/hc-adapter.sh` がこの動詞を薄く包む。待ちの既定は 90 秒（`OMAKASE_SPAWN_TIMEOUT` で変更）。読み取り専用フラグとモデル解決の対応表は `hc-adapter.sh selftest` で確かめられる。

## brief（send に渡す文）

brief は子が読む唯一の文面。子は親の文脈も権限も継承しないので、brief に無いことは子には分からないし、してよいことにもならない。次の欄を埋める。値は呼び出し側（playbook・原則）が決め、ここは欄の定義だけを持つ。

- **目的と完了条件**。何ができたら終わりかを、実行できる確認の形で。
- **書いてよいパス**。読み取り専用なら「なし」。
- **委任の可否**。既定は不可。
- **決定を所有するのは誰か**。子に任せる範囲と、親に返す判断。
- **返す形**。形式・報告先・期限。

親が読む。子には brief だけを渡し、このスキルやプレイブックを読ませない。`hc-adapter.sh send` は書いてよいパスと返す形の欠けを警告する。

例外: `eval` が候補へ流す `task.md` は委任ではないので、この契約の対象外（ユーザー依頼の形のまま）。

## spawn の手順（対話型）

1. `spawn(name)` はタスクを渡さず、**対話型**エージェントを起動する（非対話フラグを付けない）。
2. **起動完了の述語は `reason=status` かつ `status=idle`。** `hc wait` は死んだプログラムでも
   期限切れでも exit 0 を返すので、戻り値を読まずに成功とみなしてはいけない。戻りが
   `exit` / `error` / `blocked` / `timeout` なら spawn の失敗として扱い、`hc get <name>` の
   状態を添えて報告する。
3. **名前は端末の id。** 既存名を渡すと `spawn` は失敗する（同名の端末が 2 つできると
   `send` の宛先が決まらない）。同じ名前を使い直したいときは先に `stop` する。
4. 初回タスクは `send(id, task)` で投入する。以降の指示・ステアリングも `send`。
5. turn を止めたいときは `interrupt(id)`。プロセスは生きているので、`send` で再開・指示できる。
6. 仕事が終わったら `stop(id)` でプロセスを終了する。`interrupt` だけではリソースが残る。

## ハーネス CLI 検出（3 段）

`spawn` の `<harness-cli>` を次の順で決める。**対話型で起動する**。

1. `.muddy/config.toml` の `harness` に明示があれば最優先。
2. 無ければ、いま自分を起動しているハーネスを環境変数マーカーで自動検出。
3. 検出不能なら PATH にあるハーネス CLI を順に探索。それも無ければ 1 回だけ人に聞く（`contact_supervisor`）。

## 検出テーブル（保守用。ハーネス追加は 1 行）

| マーカー | ハーネス | 起動コマンド（対話型） | 読み取り専用フラグ |
|----------|----------|------------------------|--------------------|
| `PI_*` | Pi | `pi` | `--tools read,grep,find,ls` |
| `OPENCODE_*` | OpenCode | `opencode` | なし（保証しない） |
| `CODEX_*` | Codex | `codex` | `--sandbox read-only` |
| `CLAUDE_*` / `ANTHROPIC_*` | Claude Code | `claude` | `--permission-mode plan` |

Pi 以外のフラグは実機で未検証。読み取り専用フラグが無いハーネスでは、`spawn --readonly` は警告を出して通常起動に落ちる（保証しない）。その場合は指示文で読み取り専用を伝え、報告に「読み取り専用は未保証」と 1 行残す。

モデルの指定は `spawn --role <role>` で行う。ロールの値は `.muddy/config.toml` の同名の行を読む（`code` / `judgment` / `prose` / `swarm workers`。キーは `swarm_workers`）。既定のロールは `code`。行が無い、値が空、値が `inherit-parent` のときはモデルを指定せず、親チャットのモデルを継承する。

モデルフラグを渡せるのは `pi` だけ（`pi --model <provider/id>`）。pi 以外のハーネスはモデル指定が実機未検証なので、`spawn` は警告を 1 行出して指定を無視する（親のモデルで起動する）。

## ルール

- スキル・プレイブックはこの 8 動詞だけを呼び、`hc` を直接呼ばない（差し替え耐性）。
- ハーネス組み込みの委任ツール（Pi の `subagent` など）を使わない。使うと動詞が 2 系統になり、`stop` の後片付けと `reason` の判定が効かなくなる。
- サブエージェントには brief だけを渡し、このスキルとプレイブックを読ませない（子が受け取るのは brief の欄だけ）。
- 実行基盤を替える場合は、このスキルと `scripts/hc-adapter.sh` だけを書き換える。呼び出し側は変えない。
