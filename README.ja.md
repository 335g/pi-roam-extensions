# pi-roam-plugins

[English](./README.md) | 日本語

335g による Pi Roam プラグイン集です。`plugins/` 配下のフォルダ1つが1つのプラグインで、`@earendil-works/pi-roam` を使ってビルド・テストされます。

## プラグイン

| プラグイン | プラグインID | 内容 |
| --- | --- | --- |
| [By the way](./plugins/bytheway/README.ja.md) | `g335g.bytheway` | セッションを変えずにセッションについて質問できるサイドスペース。そこで整理した内容をセッションへ渡せる。 |
| [Answer](./plugins/answer/README.ja.md) | `g335g.answer` | 直前の AI コメントから質問と決定事項を抽出し、推奨の選択肢と自由入力で回答して、組み立てたプロンプトをメイン会話へ送る。 |
| [Bash approvals](./plugins/approvals/README.ja.md) | `g335g.approvals` | 柔軟な bash ルール（パターン、フォルダスコープのブロック、プレイス間の継承）と分かりやすい承認カード・Inbox・回答シート。許可されたコマンドはすぐ実行され、確認が必要なものは人の回答を待ち、拒否されたものは実行されない。 |
| [Autocommit](./plugins/autocommit/README.ja.md) | `g335g.autocommit` | エージェントの変更をチェックポイントとして自動コミットし、実行終了時に論理的な Conventional Commits へ再編成する。 |
| [Summary](./plugins/summary/README.ja.md) | `g335g.summary` | 選んだ開始コメントから最新のコメントまでセッションの発言を要約し、話者（人と AI）を区別し続ける。 |
| [Todo](./plugins/todo/README.ja.md) | `g335g.todo` | 仕事がある場所に住むタスク管理。状態と任意の深さのメモの木を持つタスク kind、エージェントのツールとライブのプロンプト節、mention、全セッションの最小タスクペイン。 |

各プラグインが何を追加し、どんな操作とルールを持つかは、それぞれの README に書いてあります。

## 必要な環境

- Node.js `>=26.15.1`（各プラグインの `engines`）
- `@earendil-works/pi-roam`（peer 依存 `^1.10.0`、このリポジトリの開発は `1.11.0`）

## 構成

- `package.json` — npm workspaces（`plugins/*`）と、Pi Roam にそれらを指す `chord.plugins` の一覧
- `plugins/<name>/` — ワークスペースパッケージ `@335g/pi-roam-<name>` 1つ。内容は:
  - `plugin.json` — プラグインのマニフェスト（id、タイトル、説明、`requires`）
  - `contract.ts` — プラグインが定義する kind・control・request
  - `worker.ts` / `server.ts` — プラグインのセッションワーカー側・サーバー側
  - `web.tsx`、`pane.tsx`、`*.tsx` — ページ側（ペイン、フォーム、設定）
  - `test/` — `node:test` のテスト（`*.test.ts`、`*.test.tsx` は `test:page` が実行）
- `.gitignore` は `plugins/` 配下のソース・設定・ドキュメント（`.ts`、`.tsx`、`.css`、`.json`、`.md`）だけを管理対象にしている

## 開発

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```

各スクリプトは `plugins/` 配下のすべてのワークスペースパッケージで実行されます。`format` は Biome を、`check` は `tsc`・`biome check`・`pi-roam plugin check` を、`test` はワーカー側のテストを、`test:page` はページのテスト（jsdom）を実行します。

## ライセンス

[MIT](./LICENSE)
