# Create a note（ノートの作成）

ノートの作成は、ユーザーが題と本文の付いたノートをブラウザまたは CLI から保存し、未完成の下書きを破棄し、保存したノートをもう一つのユーザー向け画面から確認できる機能だ。

## Sub-features

- `create-open` は、各ブラウザの入口から空のエディタを開く。
- `create-save` は題と本文を永続化する。
- `create-cancel` は未完成のブラウザ下書きを破棄する。
- `create-cli` は同じ形のノートを端末から作る。

## How to get to it (user POV)

- ブラウザのツールバーで `New note` ボタンを選ぶ。
- 編集フィールドの外にフォーカスがある状態でブラウザ上で `n` を押す。
- 端末で `notes create --title <title> --body <body>` を実行する。

## Driving it with control-notes

Preconditions:

- Notes が `http://127.0.0.1:4173` で健全に動いている。
- `Release checklist` という題のノートが無い。
- `control-notes doctor` が、期待する URL と使い捨てデータディレクトリを報告する。

- **エディタを開く**: `New note` を選ぶ。`control-notes browser click --role button --name "New note"` を実行する。`Note editor` という名前のフォームが現れ、`Title` テキストボックスにフォーカスが入る。
- **内容を入力する**: 題と本文を入力する。`control-notes browser fill --role textbox --name "Title" --value "Release checklist"` と `control-notes browser fill --role textbox --name "Body" --value "Tag and publish"` を実行する。`Save note` ボタンが有効になる。
- **保存する**: `Save note` を選ぶ。`control-notes browser click --role button --name "Save note"` を実行する。`Note saved` という名前のステータスが現れ、見出しが `Release checklist` になる。
- **永続化を確認する**: ノート一覧へ戻り、ノートを開き直す。`control-notes browser click --role link --name "All notes"` と `control-notes browser click --role link --name "Release checklist"` を実行する。エディタが保存した両方の値を表示する。
- **下書きを破棄する**: 新しいノートを開き、`Discard me` と入力し、`Cancel` を選ぶ。`control-notes browser click --role button --name "New note"`、`control-notes browser fill --role textbox --name "Title" --value "Discard me"`、`control-notes browser click --role button --name "Cancel"` を実行する。ノート一覧へ戻り、`Discard me` のリンクが無い。
- **CLI から作成**: 2 つ目のノートを作る。`control-notes cli -- notes create --title "CLI note" --body "Created from terminal" --format json` を実行する。終了コード `0` で、stdout に新しいノート ID と題が含まれる。
- **証明**: 保存した両方のノートを `All notes` から開き直す。`control-notes browser snapshot --aria --path artifacts/create-note/list.aria.txt` と `control-notes browser screenshot --path artifacts/create-note/list.png` を実行する。artifact に `Release checklist` と `CLI note` が映る。

## Gotchas

- テキストボックスにフォーカスがある状態で `n` を押すと、新しいエディタを開かずに文字が入力される。
- 題は保存時に先頭末尾の空白が取り除かれる。下書きの入力値ではなく、表示された題を検証する。
- 保存ステータスだけでは証明に足りない。一覧からノートを開き直す。
- fixture の後片付けで `Release checklist` と `CLI note` を消すが、証明の artifact は残す。
