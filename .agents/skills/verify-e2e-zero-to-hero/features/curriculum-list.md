# カリキュラム一覧の絞り込み・再開・リセット

読者は、カリキュラム一覧で AI モデルの要否や未完了状態によって章を絞り込み、モデル不要の学習経路から直接章へ移動し、進捗の記録・再開・リセットを行える。

## Sub-features

- `curriculum-filter`: 「すべて」「モデル不要・任意」「AI モデル使用」「未完了」をクリックとキーボードで切り替えられ、表示件数と「モデル不要・任意」選択時の案内が更新される。
- `curriculum-no-model-path`: 「モデル不要の学習経路」から、モデル不要・任意・一部モデル使用の各章へ直接移動できる。
- `curriculum-resume-reset`: 完了を記録すると進捗と「続きから再開」が更新され、開き直しても保持され、確認のキャンセルと実行の両方が動く。

## How to get to it (user POV)

- ヘッダーの「カリキュラム」から `/curriculum/` を開く(幅 820px 未満では「メニューを開く」から選ぶ)。
- フッターの「カリキュラム」から `/curriculum/` を開く。
- トップページの「カリキュラム一覧を見る →」から `/curriculum/` を、または「モデル不要の学習経路」から `/curriculum/#no-model-path` を開く。
- 第 05 章・第 12 章末尾の「モデル不要の学習経路」から `/curriculum/#no-model-path` を開く。
- 章ページ左の章一覧の見出し「カリキュラム」(幅 1024px 以上)または環境セットアップ末尾の「カリキュラム一覧」から開く。
- 404 ページの「カリキュラム一覧」から開く。
- サイト内検索の結果から開く([サイト内検索](./site-search.md)で確かめる)。

## Driving it with site.mjs

Preconditions:

- `$site doctor` がすべて `OK`。
- どの章も完了になっていない。

- **各入口から開く。** `$site goto /` `$site click 'role=navigation[name="メインナビゲーション"] >> role=link[name="カリキュラム"]'` `$site expect-url /curriculum/` `$site goto /` `$site click 'role=contentinfo >> role=link[name="カリキュラム"]'` `$site expect-url /curriculum/` `$site goto /chapters/02-locators/` `$site click 'role=complementary[name="章ナビゲーション"] >> role=link[name="カリキュラム"]'` `$site expect-url /curriculum/` `$site goto /chapters/setup/` `$site click 'role=navigation[name="前後の章"] >> role=link[name=/カリキュラム一覧/]'` `$site expect-url /curriculum/` `$site goto /not-found/ 404` `$site click 'role=main >> role=link[name="カリキュラム一覧"]'` `$site expect-url /curriculum/` `$site goto /` `$site click 'role=main >> role=link[name="カリキュラム一覧を見る →"]'` `$site expect-url /curriculum/` `$site expect 'css=[data-filter-count]' '19 / 19'` どの入口からもカリキュラム一覧と全件数が表示される。
- **絞り込みを切り替え、案内と非表示を確かめる。** `$site click 'role=radio[name="モデル不要・任意"]'` `$site expect 'css=[data-filter-count]' '12 / 19'` `$site expect 'css=[data-no-model-notice]' '第 08・11 章'` `$site expect 'role=region[name="カリキュラム一覧"] >> role=link[name="CI とレポーター"]'` `$site expect 'role=region[name="カリキュラム一覧"] >> role=link[name="マルチセッションと単体自動化（@e2e-dev/core）"]'` `$site expect-count 'role=region[name="カリキュラム一覧"] >> role=link[name="デバッグ"]' 0` `$site capture curriculum-list/no-model-filter` モデル不要とモデル任意(第 12・16 章)の 12 章が表示され、第 08・11 章の案内が出て、第 06・07・08・11・13・14 章・付録 A は非表示になる。
- **キーボードで絞り込みを切り替える。** `$site press ArrowRight` `$site expect 'css=[data-filter=uses-model][aria-checked=true]:focus' 'AI モデル使用'` `$site expect 'css=[data-filter-count]' '9 / 19'` `$site expect-count 'css=[data-no-model-notice]' 0` `$site expect 'role=region[name="カリキュラム一覧"] >> role=link[name="CI とレポーター"]'` `$site expect 'role=region[name="カリキュラム一覧"] >> role=link[name="マルチセッションと単体自動化（@e2e-dev/core）"]'` `$site press End` `$site expect 'css=[data-filter=incomplete][aria-checked=true]:focus' '未完了'` `$site press Home` `$site expect 'css=[data-filter=all][aria-checked=true]:focus' 'すべて'` 第 12・16 章は両方の絞り込みに表示され、矢印・Home・End キーで選択とフォーカスが移る。
- **モデル不要の学習経路から第 08 章へ移動する。** `$site click 'role=region[name="モデル不要の学習経路"] >> role=link[name="第 08 章"]'` `$site expect-url /chapters/08-debugging/` 絞り込みに載らない第 08 章へも案内から移動できる。
- **完了・未完了絞り込み・続きから再開・全章基準表示・リセットを確かめる。** `$site goto /curriculum/` `$site click 'role=checkbox[name=/環境セットアップ/]'` `$site click 'role=checkbox[name=/第 01 章/]'` `$site expect 'css=[data-progress-count]' '2 / 19'` `$site expect 'css=[data-resume-link]' '続きから再開（第 02 章）'` `$site click 'role=radio[name="未完了"]'` `$site expect 'css=[data-filter-count]' '17 / 19'` `$site goto /curriculum/` `$site expect 'css=[data-progress-count]' '2 / 19'` `$site capture curriculum-list/progress-saved` 開き直しても完了と再開先が残る。続けて第 02〜05 章も完了にして再開先が第 06 章の状態で「モデル不要・任意」を選ぶと全章基準の表示になることを確かめ、再開リンクとリセット(キャンセル・実行)を確認する。`$site click 'role=checkbox[name=/第 02 章/]'` `$site click 'role=checkbox[name=/第 03 章/]'` `$site click 'role=checkbox[name=/第 04 章/]'` `$site click 'role=checkbox[name=/第 05 章/]'` `$site click 'role=radio[name="モデル不要・任意"]'` `$site expect 'css=[data-resume-link]' '続きから再開（全章基準: 第 06 章）'` `$site click 'css=[data-resume-link]'` `$site expect-url /chapters/06-agent-steps/` `$site goto /curriculum/` `$site click 'role=button[name="進捗をリセット"]'` `$site click 'role=button[name="キャンセル"]'` `$site expect 'css=[data-progress-count]' '6 / 19'` `$site click 'role=button[name="進捗をリセット"]'` `$site click 'role=button[name="実行"]'` `$site expect 'css=[data-progress-count]' '0 / 19'` `$site expect-count 'css=[data-resume-link]' 0` キャンセルで維持され、実行で 0 件に戻る。
- **狭い画面で開き、学習経路へ移動する。** モバイルメニューと、カリキュラム内・トップ・第 05 章・第 12 章の入口を確かめる。`$site resize 390 844` `$site goto /` `$site click 'role=button[name="メニューを開く"]'` `$site click 'role=navigation[name="モバイルナビゲーション"] >> role=link[name="カリキュラム"]'` `$site expect-url /curriculum/` `$site click 'role=main >> role=link[name="モデル不要の学習経路"]'` `$site expect-url '/curriculum/#no-model-path'` `$site expect 'role=heading[name="モデル不要の学習経路"]'` `$site expect-in-view 'role=heading[name="モデル不要の学習経路"]'` `$site capture curriculum-list/mobile` `$site goto /` `$site click 'role=main >> role=link[name="モデル不要の学習経路"]'` `$site expect-url '/curriculum/#no-model-path'` `$site expect-in-view 'role=heading[name="モデル不要の学習経路"]'` `$site goto /chapters/05-app-and-browser/` `$site click 'role=main >> role=link[name="モデル不要の学習経路"]'` `$site expect-url '/curriculum/#no-model-path'` `$site expect-in-view 'role=heading[name="モデル不要の学習経路"]'` `$site capture curriculum-list/mobile-from-chapter` `$site goto /chapters/12-ci-and-reporters/` `$site click 'role=main >> role=link[name="モデル不要の学習経路"]'` `$site expect-url '/curriculum/#no-model-path'` `$site expect-in-view 'role=heading[name="モデル不要の学習経路"]'` `$site resize 1440 900` 狭い画面でもメニューから開け、どの入口からでも学習経路の見出しが画面内に表示されて崩れず読める。

## Gotchas

- 「モデル不要・任意」と「AI モデル使用」は排他ではない。第 12・16 章は `モデル任意` のため両方に表示される。
- 上段の進捗率と「続きから再開」は絞り込み状態によらず全章基準で計算される。「モデル不要・任意」で絞り込んでいるときに次の再開先が一覧にない場合、再開リンクに `全章基準:` が付く。
- 「モデル不要・任意」を選んでいる間は、導入文の「モデル不要の学習経路」に加えて案内表示(`[data-no-model-notice]`)にも「モデル不要の学習経路 →」リンクが出る。この状態で `name=/モデル不要の学習経路/` のような正規表現や部分一致を使うと 2 件一致して失敗する(案内表示側を選ぶときは `role=link[name="モデル不要の学習経路 →"]` か `css=[data-no-model-notice] >> role=link` を使う)。
- 絞り込み状態はページを開き直すと「すべて」に戻る(完了の記録だけが残る)。
- 完了の記録はブラウザに残り、トップページの最初のボタンにも影響するため、手順の最後で必ずリセットして 0 件へ戻す。
