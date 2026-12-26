# テーマ切り替え

読者は、どのページからでもヘッダーのボタンでライトモードとダークモードを切り替えられ、選んだテーマは別ページへ移動してもページを開き直しても保たれる。

## Sub-features

- `theme-toggle-switch`: ボタンを押すとライトモードとダークモードが切り替わり、ボタンの押下状態とラベルも更新される。
- `theme-toggle-persist`: 切り替えたテーマが別のページへの移動や再読み込みの後も維持される。

## How to get to it (user POV)

- どのページでも、ヘッダー右上のテーマ切り替えボタン(「ダークモードへ切り替え」/「ライトモードへ切り替え」)を選ぶ。

## Driving it with site.mjs

Preconditions:

- `$site doctor` がすべて `OK`。
- 初期状態がライトモードになっている(OS やブラウザの設定がダークモード優先の環境は Gotchas を参照)。

- **ダークモードへ切り替える。** `$site goto /` `$site expect 'css=html[data-theme="light"] [data-theme-toggle][aria-pressed="false"]'` `$site click 'role=button[name="ダークモードへ切り替え"]'` `$site expect 'css=html[data-theme="dark"] [data-theme-toggle][aria-pressed="true"]'` `$site expect 'role=button[name="ライトモードへ切り替え"]'` `$site capture theme-toggle/dark` 画面がダークモードに変わり、ボタンのラベルと押下状態が更新される。
- **別ページと再読み込み後の保持を確かめる。** `$site goto /curriculum/` `$site expect 'css=html[data-theme="dark"] [data-theme-toggle][aria-pressed="true"]'` `$site capture theme-toggle/dark-curriculum` 別ページを開き直してもダークモードが保たれる。
- **ライトモードへ戻し、保持を確かめる。** `$site click 'role=button[name="ライトモードへ切り替え"]'` `$site expect 'css=html[data-theme="light"] [data-theme-toggle][aria-pressed="false"]'` `$site expect 'role=button[name="ダークモードへ切り替え"]'` `$site goto /` `$site expect 'css=html[data-theme="light"] [data-theme-toggle][aria-pressed="false"]'` `$site expect 'role=button[name="ダークモードへ切り替え"]'` ライトモードに戻り、ボタンのラベルと押下状態が再読み込み後も保たれる。

## Gotchas

- テーマの選択はブラウザに保存される。手順の最後でライトモードへ戻すと、未保存ではなくライトモードが保存された状態になる。戻さずに終えると、後続のスクリーンショットがダークモードで撮られる。
- OS やブラウザの設定がダークモード優先になっている環境では、未保存時の初期状態がダークモードになる。その環境では先に `$site goto /` のあと「ライトモードへ切り替え」を 1 回押してライトモードにしてから手順を始めるか、ダーク→ライト→ダークの順で切り替えと保持を確かめたうえで最後にライトモードへ合わせる。
