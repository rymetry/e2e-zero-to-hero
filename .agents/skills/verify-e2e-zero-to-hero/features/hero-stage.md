# トップのコード例の切り替え

読者は、トップページのテスト実行モードプレビューで「ロケータ」「AI Agent」「リプレイ」を切り替え、テストコード、実行結果の例、trace.md の読み方を比べて見られる。

## Sub-features

- `hero-stage-default`: トップを開くと「ロケータ」が選ばれており、対応するファイル名・指標・コード例が表示される。
- `hero-stage-click`: タブをクリックすると、選択状態と表示パネル、上部のファイル名と指標が切り替わる。
- `hero-stage-keyboard`: タブ上で矢印・Home・End キーを押すと、循環しながら選択・フォーカス・表示パネルが一致して切り替わる。

## How to get to it (user POV)

- トップページ(`/`)を開き、ヒーロー領域下の「ロケータ」「AI Agent」「リプレイ」タブを選ぶ。

## Driving it with site.mjs

Preconditions:

- `$site doctor` がすべて `OK`。

- **初期表示を確かめる。** `$site goto /` `$site expect 'role=tab[selected=true]' 'ロケータ'` `$site expect 'css=[data-stage-filename]' 'tests/02-locators/todo.e2e.ts'` `$site expect 'css=[data-stage-metric]' '0 tokens'` `$site expect 'role=tabpanel' 'adds a todo item'` ロケータのコード例と指標が表示される。
- **クリックで切り替える。** `$site click 'role=tab[name="AI Agent"]'` `$site expect 'role=tab[selected=true]' 'AI Agent'` `$site expect 'css=[data-stage-filename]' 'tests/07-replay-cache/todo-agent.e2e.ts'` `$site expect 'css=[data-stage-metric]' '初回実行時の出力例'` `$site expect 'role=tabpanel' 'adds a todo with agent'` AI Agent のコード例と出力例に切り替わる。
- **キーボードで切り替える。** `$site press ArrowRight` `$site expect 'css=[data-stage-tab=replay][aria-selected=true][tabindex="0"]:focus' 'リプレイ'` `$site expect 'css=[data-stage-metric]' 'キャッシュヒット時の出力例'` `$site expect 'role=tabpanel' '--strict-cache'` `$site capture hero-stage/replay` `$site press ArrowRight` `$site expect 'css=[data-stage-tab=locator][aria-selected=true][tabindex="0"]:focus' 'ロケータ'` `$site expect 'css=[data-stage-filename]' 'tests/02-locators/todo.e2e.ts'` `$site expect 'css=[data-stage-metric]' '0 tokens'` `$site expect 'role=tabpanel' 'adds a todo item'` `$site press End` `$site expect 'css=[data-stage-tab=replay][aria-selected=true][tabindex="0"]:focus' 'リプレイ'` `$site press Home` `$site expect 'css=[data-stage-tab=locator][aria-selected=true][tabindex="0"]:focus' 'ロケータ'` `$site press ArrowLeft` `$site expect 'css=[data-stage-tab=replay][aria-selected=true][tabindex="0"]:focus' 'リプレイ'` 矢印・Home・End キーでフォーカスと選択、パネル、ファイル名、指標が一致して動く。
- **狭い画面で確かめる。** `$site resize 390 844` `$site goto /` `$site click 'role=tab[name="リプレイ"]'` `$site expect 'role=tabpanel' '--strict-cache'` `$site capture hero-stage/mobile` `$site resize 1440 900` 狭い画面でもタブとコード例が崩れず切り替えられる。

## Gotchas

- 上部バーのファイル名(`[data-stage-filename]`)と指標(`[data-stage-metric]`)は幅 1024px 以上でのみ表示される。狭い画面ではパネル見出し側にファイル名(「ロケータ」タブのみ指標 `0 tokens` も)が出る。
- 選択中のタブ以外は非表示だが、非選択パネルのテキストも検索インデックスには含まれる。
