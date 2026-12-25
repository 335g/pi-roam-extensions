# Search notes（ノートの検索）

検索は、ユーザーが題または本文の文字列でノートを見つけ、一致したノートを開き、一致が無いことと検索できないことを区別できる機能だ。

## Sub-features

- `search-open` は、対応する各ブラウザの入口から検索を開く。
- `search-match` は、ノートのデータを変えずに題と本文の一致を返す。
- `search-open-result` は、結果をノートエディタで開く。
- `search-empty` は、一致が無いクエリに対して完全な空状態を表示する。
- `search-clear` はクエリを取り除き、最近のノートの表示に戻す。
- `search-cli` は、同じ一致ノートを端末から返す。

## How to get to it (user POV)

- ブラウザのツールバーで `Search` ボタンを選ぶ。
- 編集フィールドの外にフォーカスがある状態でブラウザ上で `/` を押す。
- 端末で `notes search <query>` を実行する。

## Driving it with control-notes

Preconditions:

- Notes が `http://127.0.0.1:4173` で健全に動いている。
- 使い捨てデータディレクトリに、本文 `Draft budget` を持つ `Quarterly plan` が含まれる。
- `control-notes doctor` が、期待する URL とデータディレクトリを報告する。

- **ツールバーから開く**: `Search` ボタンを選ぶ。`control-notes browser click --role button --name "Search"` を実行する。`Search notes` という名前のダイアログが現れ、その検索ボックスにフォーカスが入る。
- **キーボードから開く**: ダイアログを閉じ、ページにフォーカスし、`/` を押す。`control-notes browser press --key "/"` を実行する。同じダイアログが現れ、ページにスラッシュが挿入されない。
- **題で一致**: `quarterly` と入力する。`control-notes browser fill --role searchbox --name "Search notes" --value "quarterly"` を実行する。`Search results` リストに `Quarterly plan` が含まれ、`Grocery list` は含まれない。
- **本文で一致**: クエリを `budget` に置き換える。`control-notes browser fill --role searchbox --name "Search notes" --value "budget"` を実行する。結果の `Quarterly plan` が、本文一致の抜粋付きで表示されたままになる。
- **結果を開く**: `Quarterly plan` を選ぶ。`control-notes browser click --role link --name "Quarterly plan"` を実行する。ダイアログが閉じ、エディタの見出しが `Quarterly plan` になる。
- **空状態**: 検索を開き直し、`volcano` と入力する。`control-notes browser fill --role searchbox --name "Search notes" --value "volcano"` を実行する。検索が完了した後、`No matching notes` という名前のステータスが現れる。
- **クエリを消す**: `Clear search` を選ぶ。`control-notes browser click --role button --name "Clear search"` を実行する。検索ボックスが空になり、結果リストの代わりに `Recent notes` リージョンが現れる。
- **CLI で一致**: 端末から検索する。`control-notes cli -- notes search "quarterly" --format json` を実行する。終了コード `0` で、stdout に題が `Quarterly plan` であるオブジェクトが 1 つ含まれる。
- **CLI で不一致**: 無い値を検索する。`control-notes cli -- notes search "volcano" --format json` を実行する。終了コード `0` で、stdout が `[]` になる。
- **証明**: 入力済みの結果状態を取る。`control-notes browser snapshot --aria --path artifacts/search/results.aria.txt` と `control-notes browser screenshot --path artifacts/search/results.png` を実行する。両方の artifact が、Notes とクエリと `Quarterly plan` を特定できる。

## Gotchas

- エディタや検索ボックスにフォーカスがある状態で `/` を押すと、検索を開かずに文字が入力される。
- 結果は短いデバウンスの後に更新される。固定の sleep ではなく、結果リストか空ステータスを待つ。
- アーカイブ済みのノートは、ユーザーが `Include archived` を有効にしない限り除外される。
- CLI は既定が人間向けの出力。安定した検証には `--format json` を使う。
- 結果を開くとブラウザの状態が変わる。別のクエリを証明する前に検索を開き直す。
