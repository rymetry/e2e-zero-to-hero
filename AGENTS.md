# Agent Context

**e2e Zero to Hero**（`rymetry/e2e-zero-to-hero`）は、e2e inc. が提供するエージェント型 E2E テストフレームワーク `e2e`（`e2e@0.26.1` / `@e2e-dev/web@0.17.2` / `@e2e-dev/core@0.26.1` 基準）をゼロから実務レベルまで学べる日本語ハンズオンサイトです。Astro（完全 SSG）+ Tailwind CSS v4 + Pagefind で構築し、Cloudflare Workers Static Assets へ配信します。

## コマンド

- Dev: `pnpm dev`（`astro dev`）
- Build: `pnpm build`（`astro build && pagefind --site dist`）
- Preview (Workers ローカル): `pnpm preview`（`wrangler dev`）
- Deploy (手動): `pnpm cf:deploy`（`wrangler deploy`）
- Check (型・Astro・解答例・Biome): `pnpm check`（`astro check && tsc -p tsconfig.solutions.json && biome check .`）
- Test (Vitest 5): `pnpm test`（`vitest run`）
- Mutation: `pnpm mutate`（`mutator --since origin/main`）
- Release diff (上流 `e2e-inc/e2e` 差分確認): `pnpm release:diff`（ロック更新は `pnpm release:diff -- --update <tag>`）

## ルール

### 文章

- ドキュメント、コメント、返答は日本語で書く。識別子とテスト名は英語にする。
- 冗長にしない。人が読みやすく、AI が判断に迷わない粒度にとどめる。
- 検証結果には確認できた根拠を添える。未確認の点は未確認と明記する。
- サイトに掲載する文章（章の本文・解説ページ・UI の説明文）は、読者の隣で落ち着いて教えるような、自然で読みやすい「です・ます」調を基本とする。事実や理由を簡潔に伝え、命令口調や過度な敬語を避ける。
  - 本文、導入・補足説明、文として読ませる箇条書き（「まとめ」や手順の要件など）、文で説明するエラー逆引き（`src/lib/errors.ts`）、UI の説明文やメッセージは「です・ます」調で書く。
  - 見出し、表のタイトル・列見出し、早見表や「よくある失敗」など一覧性を重視する表のセル、短い項目を並べる箇条書き（「この章で分かること」「参考ドキュメント」のラベルなど）、ボタン・タブなどの短い UI ラベル、コードブロック内のコメントは、名詞句・体言止め・常体などの簡潔な表現でよい。同じ表の同じ列や同じリスト内では、文体と句点（`。`）の有無をそろえる。
  - 同じ語尾が続いて単調になるときは、文のつなぎ方や言い回しを整えて読みやすくする。語尾を変えるためだけに「〜ましょう」「〜してください」へ置き換えて、主語・並列感・注意の強弱を崩さない。
  - 大げさな表現（「革命的な」「魔法のような」「劇的に」「非常に重要」「不可欠」など）、翻訳調・定型句（「いかがでしたでしょうか」「〜の世界へようこそ」「さあ、始めましょう！」「結論から言うと」、締めの「最後に」など）、絵文字は使わない。箇条書きを機械的にすべて「太字: 説明」にそろえない。
  - 文体を整えるときは、事実・意味の強弱・API や設定の表記・コード例・リンク・frontmatter・見出し構成を変えない。
  - 見出しやラベルは中身を端的に表す表現にし、章の実態とずれる言い回しや「新・最新・刷新された」など時期に依存する修飾を避ける。
- サイト生成 HTML・`<title>`・UI コピーには em ダッシュ（`—`）およびスペース付き en ダッシュ（` – `）を使わない。MDX の見出しは Setext 形式（`=======`）を禁止し ATX 見出し（`##`, `###`）のみを使う。
- 章 MDX の TypeScript コードブロックでは、ファイルとして保存・実行する完結したコード例だけにファイル名の `title=`（`.ts` / `.mts`）を付け、部分抜粋には `title=` を付けない（`title=` 付きコード例は `pnpm test` で `strict` 型検査される）。

### コーディング

- 実装では次を守る。
  - 変更が届く範囲(呼び出し元・テスト・設定)を先に洗い出す。
  - 既存の部品、標準機能、導入済みの依存、最小限の新しいコードの順に選ぶ。頼まれていない機能・抽象化・依存は足さない。
  - 検証、データの保護、セキュリティ、アクセシビリティは削らない。
- 構成の正本は [docs/architecture/overview.md](docs/architecture/overview.md)。最初の土台を作る前、新しい種類の I/O(DB・外部 API・LLM など)を足す前、構造を変える前に `deciding-architecture` スキルを読む。overview.md の層と入口に反しないと実装できないときは、勝手に変えずに相談する。
- 命名は、名前から役割が分かるようにし、言語とフレームワークの慣習に従う。製品名・人名・チケット番号などの固有名詞を避け、内容や役割で名付ける。
- コメントには、コードから読み取れない理由だけを簡潔に書く。Issue 番号や変更の経緯は書かない(コミットと PR に書く)。
- テストコードを書く・直す前に `writing-tests` スキルを読む。条件の反転、境界値のずれ、処理の削除といった変異が入ったら失敗するテストにする。変異テストの実行は `mutator`、生き残った変異への対応は `mutation-test-loop` スキルに従う。

### 作業の進め方

- `main` へ直接 push しない。変更は PR 経由で反映する。コミットの書き方は [CONTRIBUTING.md](CONTRIBUTING.md) に従う。
- 完了を報告する前にテストと lint を実行し、結果を示す。
- PR を作る前に差分を見直し、なくても受け入れ条件を満たす行・抽象化・依存を削る。
- 「レビューして」と依頼されたら `change-review` スキルに従う。

### 安全

- Secrets やローカル環境固有の状態をコミットしない。`.env` などの実ファイルは読まず、設定名は `.env.example` で確認する。
- `main` への force push は禁止(hook でブロックされる)。
- コンフリクトマーカーを残したまま作業を終えない(hook で検出される)。

## 構成

- スキルの正本は `.agents/skills/`、hook の正本は `.agents/hooks/` に置く。
- サイト構成の詳細は [docs/architecture/overview.md](docs/architecture/overview.md) と [README.md](README.md) を参照する。
