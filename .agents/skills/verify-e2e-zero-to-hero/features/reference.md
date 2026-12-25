# リファレンス

読者は、Playwright 経験者向けの主要 API 差分や、ロケータ優先順、expect マッチャー、request・ブラウザ制御、AI Agent API、CLI、設定テンプレートを早見表で確認し、目次で目的の節や関連章へ移動できる。

## Sub-features

- `reference-open`: ヘッダー、フッター、章の補助リンクや末尾、トップやカリキュラムの移行ガイドリンクから開ける。
- `reference-toc`: 目次から同じページ内の各節へ移動でき、対象の見出しが画面内に表示される。
- `reference-chapter-link`: 早見表や本文の関連章リンクから、対応する章や節を開ける。

## How to get to it (user POV)

- ヘッダーの「リファレンス」を選ぶ(幅 820px 未満の「メニューを開く」からの遷移は[ヘッダーのモバイルメニュー](./mobile-menu.md)で確かめる)。
- フッターの「リファレンス」を選ぶ。
- 章ページ右側の補助リンク(幅 1280px 以上)、または付録 A 末尾の「リファレンス」から選ぶ。
- トップページの「主要 API 差分・段階移行ガイド」またはカリキュラム一覧の「Playwright 経験者向けの差分・移行ガイド」から `/reference/#from-playwright` を開く。
- サイト内検索の結果から開く([サイト内検索](./site-search.md)で確かめる)。

## Driving it with site.mjs

Preconditions:

- `$site doctor` がすべて `OK`。

- **各入口から開く。** `$site goto /` `$site click 'role=navigation[name="メインナビゲーション"] >> role=link[name="リファレンス"]'` `$site expect-url /reference/` `$site expect 'role=heading[level=1]' 'リファレンス'` `$site goto /` `$site click 'role=contentinfo >> role=link[name="リファレンス"]'` `$site expect-url /reference/` `$site goto /chapters/02-locators/` `$site click 'role=complementary[name="目次と補助リンク"] >> role=link[name="リファレンス"]'` `$site expect-url /reference/` `$site goto /chapters/a1-appendix-tools-and-settings/` `$site click 'role=navigation[name="前後の章"] >> role=link[name=/リファレンス/]'` `$site expect-url /reference/` どの入口からもリファレンスが開く。
- **Playwright 差分ガイドへ直接移動する。** `$site goto /` `$site click 'role=main >> role=link[name="主要 API 差分・段階移行ガイド"]'` `$site expect-url /reference/#from-playwright` `$site expect-in-view 'role=heading[name="Playwright 経験者向けの主要 API 差分と段階移行"]'` `$site capture reference/from-playwright` `$site goto /curriculum/` `$site click 'role=main >> role=link[name="Playwright 経験者向けの差分・移行ガイド"]'` `$site expect-url /reference/#from-playwright` `$site expect-in-view 'role=heading[name="Playwright 経験者向けの主要 API 差分と段階移行"]'` 差分セクションの見出しが画面内に表示される。
- **目次で移動し、関連章を開く。** `$site click 'role=navigation[name="リファレンス目次"] >> role=link[name="CLI・ステップ実行"]'` `$site expect-url /reference/#cli` `$site expect-in-view 'role=heading[name="CLI コマンドとステップ実行デバッグ"]'` `$site capture reference/section` `$site click 'css=#from-playwright >> role=link[name="付録 A"]'` `$site expect-url /chapters/a1-appendix-tools-and-settings/#5-runner-apie2erunner` `$site expect-in-view 'role=heading[level=3][name=/runner API/]'` 目的の節へ移動でき、関連章のアンカーにも到達する。
- **狭い画面で目次と表を確かめる。** `$site resize 390 844` `$site goto /reference/` `$site click 'role=navigation[name="リファレンス目次"] >> role=link[name="AI Agent API"]'` `$site expect-url /reference/#agent` `$site expect-in-view 'role=heading[name="AI Agent API とリプレイキャッシュ"]'` `$site capture reference/mobile` `$site resize 1440 900` 狭い画面でも上部の目次から節へ移動でき、表が横スクロールで読める。

## Gotchas

- 付録 A のページ見出し(`h1`)と節見出し(`h3`)の両方に `runner API` が含まれる。見出しを待つときは `role=heading[level=3][name=/runner API/]` のように見出しレベルを絞る。
- 目次は幅 1024px 以上では左に固定表示、1024px 未満では本文上部に横並びで表示される。どちらも `role=navigation[name="リファレンス目次"]` で選べる。
