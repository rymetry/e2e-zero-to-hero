# ヘッダーのモバイルメニュー

読者は、幅 820px 未満の狭い画面でヘッダーのメニューボタンを開閉し、カリキュラム、エラーコード逆引き、リファレンスの各ページへ移動できる。

## Sub-features

- `mobile-menu-visibility`: 幅 820px 以上ではメニューボタンが表示されず、820px 未満で表示される。
- `mobile-menu-toggle`: メニューボタンをクリックまたはボタン上のキーボード操作で開閉でき、展開状態とラベルが切り替わる。
- `mobile-menu-navigate`: メニュー内のリンクから各主要ページへ移動できる。

## How to get to it (user POV)

- 幅 820px 未満の画面で、どのページでもヘッダー右上の「メニューを開く」を選ぶ。

## Driving it with site.mjs

Preconditions:

- `$site doctor` がすべて `OK`。

- **広い画面で見えないことを確かめる。** `$site goto /` `$site expect-count 'role=button[name="メニューを開く"]' 0` 幅 1440px ではモバイルメニューボタンは表示されない。
- **狭い画面で開く。** `$site resize 390 844` `$site goto /` `$site click 'role=button[name="メニューを開く"]'` `$site expect 'role=button[name="メニューを閉じる"][expanded=true]'` `$site expect 'role=navigation[name="モバイルナビゲーション"]' 'カリキュラム'` `$site expect 'role=navigation[name="モバイルナビゲーション"]' 'エラーコード逆引き'` `$site expect 'role=navigation[name="モバイルナビゲーション"]' 'リファレンス'` `$site capture mobile-menu/open` メニューが開き、主要 3 ページへのリンクが表示される。
- **ボタン上のキーボード操作で開閉する。** `$site press Enter` `$site expect-count 'role=navigation[name="モバイルナビゲーション"]' 0` `$site expect 'css=[data-mobile-menu-toggle][aria-expanded="false"]:focus'` `$site expect 'role=button[name="メニューを開く"]'` `$site press Enter` `$site expect 'role=button[name="メニューを閉じる"][expanded=true]'` `$site expect 'role=navigation[name="モバイルナビゲーション"]' 'リファレンス'` Enter で閉じてラベルと展開状態が戻りフォーカスがボタンに残り、再度 Enter で開く。
- **メニューのリンクで移動し、幅を戻す。** `$site click 'role=navigation[name="モバイルナビゲーション"] >> role=link[name="リファレンス"]'` `$site expect-url /reference/` `$site expect-count 'role=navigation[name="モバイルナビゲーション"]' 0` `$site resize 1440 900` 選んだページが開き、メニューが閉じた状態になる。

## Gotchas

- `role=` セレクタの末尾に `:focus` は付けられない。フォーカス確認には `css=[data-mobile-menu-toggle]:focus` のように CSS セレクタを使う。
- `Escape` キーによるメニュー閉じおよびボタンへのフォーカス復帰は未実装のため、`Escape` を前提とした手順は書かない。チェックリスト第 10 節(`X-06`)の該当観点は実装後に手順を追加する。
- 表示領域を 390x844 に変えたままにすると後続の広画面向け手順が失敗するため、必ず 1440x900 へ戻す。
