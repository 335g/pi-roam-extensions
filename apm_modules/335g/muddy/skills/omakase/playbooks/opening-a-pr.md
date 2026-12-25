# Opening a PR

他プレイブックの終端で呼ばれる共通手順。

**着地方式（landing）。** `.muddy/config.toml` の `landing`（`pr` か `main`）で決める。タスク指示がこれを上書きする。ファイルが無いときは `pr`。

- `pr`（既定）: 以下の手順で PR を開く。
- `main`: PR を開かず main へ直接 push する。検証（`principle-verification`）→ 小さい順序だったコミット（conventional commits）→ `git push`（非 force）。force-push は常に止まる。main への push が CI/CD で自動デプロイに直結するなら、それはデプロイ（常に止まる）として扱い、push 前に人に確認する。push したらここで終わり、以降の PR 固有の節は飛ばす。

**PR を開けない環境。** git リポジトリでない、リモートが無い、forge CLI が無いのいずれかなら、この手順を飛ばし、決定ログ（`show-me-your-work`）と再実行できる検証コマンドを残す。飛ばした理由を返信に 1 行書く。

**ワークツリー。** main から git worktree を切って作業する。サブエージェントはそれを引き継ぐ。

**コミット。** こまめにコミットし、PR を開く前に小さく順序だったコミットへ rebase する。各コミットは将来の PR 単位（着地可能で、ストーリーが伝わる順）。修正が直前のコミットに属するなら amend、分離できるなら新コミット。コミット本文は件名を繰り返さない。

**タイトル。** Conventional Commits `type(scope): subject`。末尾ピリオドなし。type は feat / fix / docs / refactor / test / chore / perf など。scope は対象領域。subject は短く命令形。

**本文。** 差分を持つレビュアー向けの、1 分で読める briefing。なぜ存在するか・何を外したか・何を壊しうるか・どう証明したかを書く。短い平文。squash コミット本文になるので 40 行以内。`##` 見出しをこの順で使い、書くことが無い節は省く:

- `## Why`: 問題と方針、1〜3 文。
- `## What changed`: 1〜3 の短い bullet。
- `## Scope`: 必ず。対象と、意図的に外したものを 1〜3 項目。
- `## Tradeoffs`: レビュアーが聞きそうな、棄却した代替案のみ。
- `## Blast Radius`: 誰に・何に触れるか、なぜ安全か 1〜2 文。
- `## Verification`: 実際の実行経路と結果を 1〜3 bullet。

**forge。** PR 操作は、リポジトリのホストに応じて CLI を決める。GitHub は `gh`、Gitea（オンプレ）は `gt`（Gitea の CLI。`gitea.com/gitea/cli`）。

- 最初の PR 操作の前に 1 回解決し、以降同じ CLI を使う。
- 優先順: `.muddy/config.toml` の `forge = "github" | "gitea"` 明示 → `git remote get-url origin` のホスト（`github.com` → `gh`、それ以外 → `gt`）→ CLI の存在確認（`command -v gh` / `command -v gt`）。
- `gt` のサブコマンド体系は未検証。最初に 1 回叩いて `--help` を見てから使う。
- 対応表: `gh pr create` ↔ `gt pr create`、`gh pr view <n>` ↔ `gt pr view <n>`、`gh pr checks` ↔ `gt pr checks`（Gitea 側は未検証）。

**サイズとスタック。** 大きい PR 1 本より狭い PR 5 本を優先。スタックは base-branch チェーン（子ブランチは親の tip に rebase、PR は親ブランチを base にする）。独立した作業は trunk から切る。

**readiness。** 常に ready で開く。draft にしない。

**babysit。** PR を開いても babysit は始めない。URL を貼ってビルドを続ける。ユーザーが明示的に頼んだときだけ別途行う。
