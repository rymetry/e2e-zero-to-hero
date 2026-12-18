## 変更内容

<!-- 何を変更したか簡潔に説明 -->

## 変更理由

<!-- なぜこの変更が必要か -->

## 確認事項

確認手順と公開可否の基準は [docs/release-checklist.md](https://github.com/rymetry/e2e-zero-to-hero/blob/main/docs/release-checklist.md)、記録様式は [docs/curriculum-verification-matrix.md](https://github.com/rymetry/e2e-zero-to-hero/blob/main/docs/curriculum-verification-matrix.md)、公開ゲートと配信後リマインドの運用は [docs/release-gate-operations.md](https://github.com/rymetry/e2e-zero-to-hero/blob/main/docs/release-gate-operations.md) を参照します。日常の軽微な変更では、該当する項目だけを記入します。下の `### 差分検証メモ` を PR 本文で満たせば、同じ記録を PR コメントへ二重投稿する必要はありません。

- [ ] `pnpm check`・`pnpm test`・`pnpm build` の成功を確認した
- [ ] `src/lib/` または `scripts/lib/` を変更した場合は `pnpm mutate` を確認した
- [ ] 変更に応じたローカル動作確認を実施した
- [ ] 破壊的変更がある場合は明記した

### 差分検証メモ

| 項目 | 内容 |
| --- | --- |
| 基準 SHA・比較元 SHA・対象 SHA | <!-- 例: 基準: なし / base: <40桁SHA> / head: <40桁SHA>（前回の公開判定記録の対象 SHA を基準 SHA とし、初回・基準喪失・運用開始前の先行反映時は「なし」。新規記録は完全 40 桁 SHA を記入） --> |
| 影響範囲と選定理由 | <!-- 変更箇所、影響する章・機能・経路と選定理由 --> |
| 確認結果・証跡リンク | <!-- 実施した確認結果と証跡要約または証跡リンク --> |
| 未検証の必須項目と理由 | <!-- なし、または未検証の必須項目と理由 --> |
| 該当する公開判定記録へのリンク | <!-- 該当する公開判定記録の URL や参照先（未作成時は「なし」） --> |

## 関連 Issue

<!-- Closes #123 など -->
