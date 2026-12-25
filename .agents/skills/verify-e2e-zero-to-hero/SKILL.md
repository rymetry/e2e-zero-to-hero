---
name: verify-e2e-zero-to-hero
description: このサイト(e2e Zero to Hero)を本番と同じ形でビルド・配信し、ブラウザで利用者と同じ操作をして、動作の証跡(スクリーンショット、アクセシビリティスナップショット、操作ログ)を残す手順。サイトの変更を確かめるとき、不具合を再現するとき、「動作確認して」「ブラウザで確かめて」「証跡を残して」と依頼されたときに使う。
---

# サイトの動作検証

`pnpm check` と `pnpm test` では分からない、ビルド後のサイトの動作をブラウザで確かめる。操作はすべて `scripts/site.mjs` で行い、確かめる内容は [features/README.md](features/README.md) の検証マップから選ぶ。

このスキルはローカルビルド・プレビュー限定のサイト操作検証であり、[docs/release-checklist.md](../../../docs/release-checklist.md) 第 10 節で参照する手順として使う。デプロイ後の公開環境を確認する観点 18 の代替には使わない。

コマンドはリポジトリのルートで実行する。以下の `$site` は次の値を指す。

```bash
site=.agents/skills/verify-e2e-zero-to-hero/scripts/site.mjs
```

## Launch

初回と依存の更新後は、依存とブラウザを入れる。

```bash
pnpm install
pnpm exec e2e-web install chromium
```

起動する。環境変数やシークレットは要らない。

```bash
$site up
```

`up` は `pnpm build`、空きポートでの `pnpm preview`、ヘッドレスの Chromium を順に起動する。トップと検索インデックスの両方を配信でき、ブラウザに接続できたら「起動しました」と表示して終わる。途中で失敗したときは、起動したものを止めてから、原因とログの場所を表示する。

- ソースを変えたら `down` と `up` をやり直す。起動中のサイトには反映されない。
- 1 つの作業ツリーで動かせるのは 1 つだけで、2 つ目の `up` は失敗する。並行して確かめるときは worktree を分ける。
- `up` は `dist/` を作り直す。同じ作業ツリーで利用者が `pnpm preview` を使っているときは、先に知らせる。

## Doctor

操作を始める前と、操作が失敗したときに実行する。読み取りだけで、状態は変えない。

```bash
$site doctor
```

自分が起動したプロセスか、手元の `dist/` を配信しているか、ビルド後にソースが変わっていないか、ブラウザに接続できるかを調べる。`NG` が 1 つでもあれば操作を続けず、`down` と `up` でやり直す。

## Drive

1. 変更が影響する機能を検証マップで選び、そのファイルの手順を上から実行する。マップにある入口は省かない。
2. 手順のコマンドは、途中の失敗で止まるように `bash -eu` でまとめて実行する。

```bash
bash -eu <<'SH'
site=.agents/skills/verify-e2e-zero-to-hero/scripts/site.mjs
$site goto /errors/
$site fill 'role=searchbox[name="キーワード検索"]' 'locator_amb'
$site expect-count 'css=tr[data-error-code]' 1
$site capture error-lookup/query
SH
```

| コマンド | 動作 |
| --- | --- |
| `goto <パス> [ステータス]` | ページを開く。ステータスが 200(指定時はその値)でなければ失敗する |
| `click <ロケータ>` | 選ぶ |
| `fill <ロケータ> <値>` | 入力欄の値を置き換える |
| `press <キー>` | フォーカスのある場所でキーを押す(例: `Escape`、`Control+k`) |
| `resize <幅> <高さ>` | 表示領域を変える。次に変えるまで続く |
| `expect <ロケータ> [文字列]` | 1 つだけ見えていて、文字列を含むまで待つ |
| `expect-in-view <ロケータ>` | スクロールが止まった後に、要素の全体が画面内に見え、ほかの要素に隠れていないことを確かめる |
| `expect-count <ロケータ> <数>` | 見えている要素がその数になるまで待つ。`0` は見えないことの確認 |
| `expect-url <パス>` | そのパス(`#` 以降も含む)に移動するまで待つ |
| `capture <機能 ID>/<状態>` | 今の画面を証跡として保存する |

ロケータは Playwright の書式で、`role=button[name="検索を閉じる"]`、`text="解答例を見る"`、`css=[data-error-count]` のように書き、`>>` で範囲を絞る。どのコマンドも約 5 秒以内に成り立たなければ失敗し、終了コード 1 を返す。操作中にページで例外が起きたときも失敗する。

`expect` は、画面の外にある要素でも成功する。画面内に見えることは `expect-in-view` で確かめ、見出しや段落などのブロックを指定する。文中で折り返したリンクやコードと、半透明やぼかしの効果の中にある要素(サイトのヘッダーなど)は、見えていても失敗することがある。

マップにない画面を確かめるときも、同じコマンドを使う。使えるロケータは、`capture` が保存する `.aria.txt` で調べる。

## Evidence

証跡は `.verify/<起動日時>/` に残る。Git の対象外で、`down` でも消えない。

- `<機能 ID>/<状態>.png` と `.aria.txt`: `capture` した画面と、URL、タイトル、アクセシビリティスナップショット。
- `actions.jsonl`: 実行した操作、結果、その時点の URL。失敗した操作も残る。
- `build.log`、`preview.log`、`browser.log`: 起動のログ。

証跡として認めるのは次を満たすものだけ。

- 利用者と同じ操作で到達している。`localStorage` の書き換えや内部関数の呼び出しで状態を作らない。
- 操作と、その結果の画面がそろっている。`capture` の前に `expect` 系で結果を確かめる。
- スクリーンショットを自分で開き、崩れや欠けがないことを見ている。`expect` は見た目の崩れを検出しない。
- 保存を伴う操作は、開き直した後の画面でも確かめている。

報告には、確かめた機能 ID、証跡のパス、失敗した操作、実施できなかった入口を書く。公開判定では `.verify/` のローカル一時ファイルだけに依存せず、秘密情報を除いた要約と共有可能な保管先を [docs/curriculum-verification-matrix.md](../../../docs/curriculum-verification-matrix.md) の様式に沿って記録する。

## Cleanup

検証が終わったら、失敗したときも含めて必ず止める。

```bash
$site down
```

`up` で起動したプロセスと、ブラウザの一時プロファイルだけを片付ける。プロセス名を指定した `pkill` などは、ほかの作業のサーバーも止めるので使わない。古い `.verify/<起動日時>/` は、不要になったら手で消す。

## Helpers

`scripts/site.mjs` が唯一の補助スクリプトで、引数なしで実行すると使い方を表示する。ブラウザの操作には、`@e2e-dev/web` に含まれる Playwright を使う。ブラウザ操作はローカルで実行し、時計を制御した期限のテストは CI の `pnpm test` でも実行する。

`site.mjs` を変えたら、検証マップの手順に加えて、`expect` と `expect-in-view` が見えていない要素で失敗し、`resize` が使えない大きさを受け付けず、失敗した操作も記録に残ることを確かめる。`expect` の条件が接続開始から 4,999 ms または 5,000 ms で成立すると成功し、5,001 ms で成立すると失敗することも確認する。

```bash
bash -eu <<'SH'
pnpm exec vitest run scripts/site-deadline.test.ts
site=.agents/skills/verify-e2e-zero-to-hero/scripts/site.mjs
$site resize 390 844
$site goto /curriculum/
# 画面に収まらない要素
$site expect-in-view 'role=main' 2>&1 | grep '全体が見えていません'
test "${PIPESTATUS[0]}" -eq 1
# 検索の画面に隠れた要素
$site expect-in-view 'role=heading[level=1]'
$site click 'role=button[name="サイト内検索を開く"]'
$site expect-in-view 'css=h1' 2>&1 | grep '全体が見えていません'
test "${PIPESTATUS[0]}" -eq 1
$site press Escape
# スクロールの途中で通り過ぎる要素
$site click 'role=main >> role=link[name="モデル不要の学習経路"]'
$site expect-in-view 'role=main >> role=link[name=/runner API/]' 2>&1 | grep '全体が見えていません'
test "${PIPESTATUS[0]}" -eq 1
# 使えない大きさ
for size in '0 844' '390.5 844' '10001 844' '390 10001'; do
  $site resize $size 2>&1 | grep '1 以上 10000 以下の整数'
  test "${PIPESTATUS[0]}" -eq 1
done
$site resize 10000 10000
$site resize 1440 900
# 読み込みから約 3 秒間は画面内に見え、スクロールが終わると画面の外にある要素。
# sticky は画面内の位置が、inner はページのスクロール位置が、途中で変わらない。
# data: の画面はステータスがなく undefined になる
sticky='data:text/html,<main style="height:2400px"><h1 style="position:sticky;top:0;height:40px;margin:0">sticky</h1></main><p style="height:1000px"></p><script>setInterval(() => scrollBy(0, 40), 50)</script>'
inner='data:text/html,<div style="height:300px;overflow:auto"><p style="height:240px;margin:0"></p><h1 style="height:40px;margin:0">inner</h1><p style="height:320px;margin:0"></p></div><script>setInterval(() => document.querySelector("div").scrollBy(0, 4), 50)</script>'
for moving in "$sticky" "$inner"; do
  $site goto "$moving" undefined
  $site expect-in-view css=h1 2>&1 | grep '全体が見えていません'
  test "${PIPESTATUS[0]}" -eq 1
done
# 3 秒後から 1 秒間だけ loading と見え、隠れている間に done に変わり、7 秒後にまた見える要素
late='data:text/html,<h1 hidden>loading</h1><script>const h1 = document.querySelector("h1"); setTimeout(() => { h1.hidden = false; }, 3000); setTimeout(() => { h1.hidden = true; h1.textContent = "done"; }, 4000); setTimeout(() => { h1.hidden = false; }, 7000)</script>'
$site goto "$late" undefined
$site expect css=h1 loading
$site goto "$late" undefined
$site expect css=h1 done 2>&1 | grep 'TimeoutError'
test "${PIPESTATUS[0]}" -eq 1
# 応答が 10 秒間止まるページ
$site goto 'data:text/html,<h1>busy</h1><script>setTimeout(() => { const end = Date.now() + 10000; while (Date.now() < end); }, 200)</script>' undefined
sleep 1
$site expect css=h1 2>&1 | grep 'ブラウザが応答しません'
test "${PIPESTATUS[0]}" -eq 1
tail -n 1 "$(ls -t .verify/*/actions.jsonl | head -n 1)" | grep '"ok":false,"result":"ブラウザが応答しません。"'
SH
```
