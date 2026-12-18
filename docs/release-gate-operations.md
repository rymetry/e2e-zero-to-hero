# 公開ゲート・差分検証・配信後確認の運用手順

この文書は、PR の差分検証記録の追従、公開保留中のマージ制御（Release Gate）、Dependabot スキル同期の権限分離、および配信後の観点 18 リマインドの運用手順と設定復旧方法をまとめたものです。判定基準の正本は [公開前チェックリスト](./release-checklist.md)、記録様式の正本は [検証マトリクス](./curriculum-verification-matrix.md) に置きます。

## 責務の分離

3 つの事実を別々に管理します。

1. **差分検証記録の有無（`.github/workflows/pr-verification.yml`）**
   PR 本文・コメント・更新ログの記録と変更差分から、確認対象と記録の最新性を PR コメント 1 件で案内します。権限は `contents: read`・`pull-requests: read`・`issues: write` のみとし、公開許可は出しません。
2. **公開担当のマージ許可（`.github/workflows/release-gate.yml`）**
   台帳 Issue（`release-gate` ラベル・1 行目 `<!-- release-gate:state -->`）の世代管理と操作主体の照合を経て、対象 PR の `head` に対する Commit Status `release-gate` を発行・失効します。`issue_comment` や `workflow_dispatch` のジョブ成功自体は必須チェックに使いません。
3. **配信後の観点 18 確認（`.github/workflows/post-deploy-reminder.yml`）**
   `main` の第一親履歴と PR の `merge_commit_sha` を照合し、確定 SHA ごとに観点 18 の確認リマインドを 1 件ずつ残します。Workers Builds の成功だけでは `公開確認済み` にしません。

手動の `pnpm cf:deploy`（`wrangler deploy`）は GitHub のブランチ保護および Release Gate の管理外です。本番環境への直接実行は障害復旧など公開担当が明示した例外に限り、通常反映は必ず `main` への PR 経由で行います。

## 変更前の実設定スナップショット（2026-12-19 取得）

`rymetry/e2e-zero-to-hero` の設定変更前の基準値です。`main` HEAD は `c85a85e9841116d9dde0e36ec1e6f61965ae441e`、オープン中の PR・自動マージ予約・実行中ワークフローは 0 件でした。

| 対象 | 変更前の値 |
| --- | --- |
| リポジトリ設定 | `default_branch: main`、`visibility: public`、`allow_auto_merge: true`、`allow_merge_commit: true`、`allow_squash_merge: true`、`allow_rebase_merge: true`、`delete_branch_on_merge: true`、`allow_update_branch: false` |
| 共同作業者 | `rymetry`（`admin`、1 名のみ） |
| `main` ブランチ保護 | `required_status_checks: { strict: false, contexts: ["check"], checks: [{ context: "check", app_id: 15368 }] }`、`required_approving_review_count: 0`、`enforce_admins: false`、`allow_force_pushes: false`、`allow_deletions: false` |
| Repository Rulesets | なし（`[]`） |
| Actions ワークフロー権限 | `default_workflow_permissions: read`、`can_approve_pull_request_reviews: true` |
| Actions Variables / Environments | いずれも 0 件 |
| 本番配信先（`c85a85e`） | Cloudflare Workers Builds（Check Run `Workers Builds: e2e-zero-to-hero`、`app_id: 85455`、`success`）。プレビューブランチビルドは無効 |

### 変更前設定への復旧コマンド

保護設定やリポジトリ設定を上記基準値へ戻すときは、管理者権限のある `gh` で以下を実行します。

```bash
gh api -X PUT repos/rymetry/e2e-zero-to-hero/branches/main/protection --input - <<'JSON'
{
  "required_pull_request_reviews": {
    "required_approving_review_count": 0
  },
  "enforce_admins": false,
  "restrictions": null,
  "required_status_checks": {
    "strict": false,
    "checks": [
      { "context": "check", "app_id": 15368 }
    ]
  },
  "allow_force_pushes": false,
  "allow_deletions": false
}
JSON

gh api -X PUT repos/rymetry/e2e-zero-to-hero/actions/permissions/workflow --input - <<'JSON'
{
  "default_workflow_permissions": "read",
  "can_approve_pull_request_reviews": true
}
JSON
```

## Release Gate の操作と発行元の分離

### 状態とコマンド

台帳 Issue は `github-actions[bot]` または `RELEASE_GATE_OWNERS`（既定はリポジトリオーナー）が作成した `release-gate` ラベル付き open Issue 1 件のみを有効とします。0 件・2 件以上・JSON 破損・取得失敗時はすべてフェイルクローズ（`failure`）にします。

| 操作（`workflow_dispatch` の `command`） | 用途と前提 | 世代・失効の挙動 |
| --- | --- | --- |
| `init` | 初回の台帳 Issue を `globalHold.active: true`（公開保留）で作成 | `generation: 1`、`holdGeneration: 1` |
| `hold-start` | 全体の公開保留を開始（`reason`・`handoff_ref` 必須） | `generation` と `holdGeneration` を進め、既存の全 `active` 承認を `invalidated` にし、全 open PR へ `failure` を配信して読み戻し確認 |
| `hold-release` | 全体の公開保留を解除（`reason` 必須） | `generation` と `holdGeneration` を進める。旧承認は `invalidated` のまま再有効化しない |
| `approve-release` | `globalHold.active: false` 時の通常許可（`pr_number`・40 桁 `base_sha`・`head_sha`・`merge_candidate_sha`・`reason`・`decision_record_url`・`evidence_refs_json` 必須） | ライブ PR と証跡照合のうえ `release-gate = success` を配信 |
| `approve-early-merge` | `globalHold.active: true` 時の例外先行反映（上記に加えて `handoff_ref` と `acknowledges_deployment=true` 必須） | 公開保留を維持したまま指定 1 PR のみ `success` を配信。他の PR は `failure` を維持 |
| `revoke-pr` | 個別 PR の許可を取消（`pr_number`・`reason` 必須） | `generation` を進めて `revoked` 記録し、`failure` を配信して読み戻し確認 |
| `reconcile` | 1 PR または全 open PR の状態をライブ照合して Commit Status を再計算 | `success` 配信直前に最新台帳を再読込し、世代競合時は配信を中止 |

`hold-start` と `revoke-pr` では、要求時刻（`requestedAt`）、GitHub 上で `release-gate = failure` かつ未マージを確認した時刻（`rejectedConfirmedAt`）、および取消完了前に既に受理されたマージ（`alreadyMerged`）を区別して台帳コメントへ残します。既反映だった場合は、即座に配信後の観点 18 および不一致対応手順（[公開前チェックリスト](./release-checklist.md)）へ引き継ぎます。

### 発行元 App ID と専用 GitHub App の設計

`GITHUB_TOKEN` で投稿する Commit Status と通常の `pull_request` ワークフロージョブは、いずれも GitHub Actions（`app_id: 15368`）に属します。ブランチ保護で `checks: [{ context: "release-gate", app_id: 15368 }]` と指定した場合、別の `pull_request` ワークフローに同名ジョブ `release-gate` を足すと同一 App ID からの成功として扱われる恐れがあります。

`release-gate.yml` は専用 GitHub App の利用に対応しています。

- **専用 GitHub App の最小権限**: Repository permissions の `Commit statuses: Read and write` のみ付与します（`contents`・`issues`・`pull_requests` の書き込み権限は不要です）。
- **設定先**: Repository Variable `RELEASE_GATE_APP_ID` と Secret `RELEASE_GATE_APP_PRIVATE_KEY`（本番運用時は `main` ブランチ限定の GitHub Actions Environment 配下を推奨）を設定します。
- **ジョブ分離**: `update-gate-state` は `issues: write` のみで台帳を更新し、`statuses: write` も App 秘密鍵も持ちません。`evaluate-and-publish` のみが `RELEASE_GATE_STATUS_TOKEN` を使って `POST /repos/{owner}/{repo}/statuses/{sha}` を呼び出します。

`RELEASE_GATE_APP_ID` 未設定時は `GITHUB_TOKEN`（`app_id: 15368`）で動作し、検証先での比較実験ログに発行元 App ID を記録します。本番 `main` のブランチ保護適用前には、本番配信に接続しない検証先で以下を実証します。

1. 許可なし PR・予約済み PR・Dependabot PR が `check` 成功後もマージできないこと。
2. 別処理による同名ステータスまたは同名ジョブや、`workflow_dispatch` / `issue_comment` ジョブの成功だけでマージできないこと。
3. 許可後の `base` のみ更新（head が新旧 base を両方含む場合を含む）、追加 push、`hold-start`、`hold-release`（再有効化されないこと）、`revoke-pr`、遅延旧処理、証跡コメント削除・無関係コメント削除、独立証跡の理由付き再利用、および `approve-early-merge` の実マージ可否。

### 本番 `main` ブランチ保護の適用手順（第 6 段階）

検証先で許可・拒否・失効を実証し、公開担当の承認を得た後に適用します。

```bash
# <RELEASE_GATE_APP_ID> は検証済みの専用 GitHub App ID に置き換える。
# enforce_admins は運用方針に合わせて true（管理者にも必須チェック適用）を推奨。
gh api -X PUT repos/rymetry/e2e-zero-to-hero/branches/main/protection --input - <<'JSON'
{
  "required_pull_request_reviews": {
    "required_approving_review_count": 0
  },
  "enforce_admins": true,
  "restrictions": null,
  "required_status_checks": {
    "strict": true,
    "checks": [
      { "context": "check", "app_id": 15368 },
      { "context": "release-gate", "app_id": <RELEASE_GATE_APP_ID> }
    ]
  },
  "allow_force_pushes": false,
  "allow_deletions": false
}
JSON

# 適用直後に必ず読み戻して検証する
gh api repos/rymetry/e2e-zero-to-hero/branches/main/protection
```

設定後は `POST_DEPLOY_START_SHA`（初回照合開始 SHA）を Repository Variable へ設定し、`post-deploy-reminder.yml` が `main` の新規マージから追跡できるようにします。

## Dependabot スキル同期と自動マージの扱い

### スキル同期の権限分離

`.github/workflows/dependabot-auto-merge.yml` は `pull_request_target` で既定ブランチの定義を読み、2 ジョブに分離します。

1. **`prepare-skill-sync`（読み取り専用）**: `contents: read`・`pull-requests: read` のみで `pnpm install --frozen-lockfile --ignore-scripts` とベース側の `.github/scripts/sync-skills.sh` を実行し、純粋データ JSON（`skill-sync-bundle.json`）を Artifact として出力します。
2. **`apply-skill-sync`（書き込み・データ検証のみ）**: `contents: write`・`pull-requests: read`・`checks: read` を持ちますが、PR 側のコード・スクリプト・パッケージは一切実行しません。ライブ PR の番号・作成者（`dependabot[bot]`）・同一リポジトリ・最新 40 桁 `head` SHA・許可スキル配下の通常ファイル（`100644`）と許可 2 シンボリックリンクを `scripts/lib/skill-sync-guard.mjs` で検証してから反映・push します。

### 同期コミット後の必須 `check` 確認と手動対応手順

`GITHUB_TOKEN` による push や Dependabot PR の権限仕様により、同期後の新しい `head` SHA で `check` が自動起動しない（`missing`）または `action_required` になる場合があります。旧 `head` の `check` 成功は流用しません。

1. `apply-skill-sync` のジョブサマリーに表示された **新 `head` SHA** を確認します。
2. `action_required` の場合は、GitHub Actions の対象実行画面でコミット差分と新 `head` SHA を確認したうえで **Approve and run**（または該当実行の再実行）を行います。
3. `missing` の場合は、該当 PR を一度 Close して Reopen する（または `git commit --allow-empty` / `@dependabot recreate` ではなく手元確認後に空コミットを push する）ことで、`pull_request` イベントによる新 `head` SHA の `check` を起動します。
4. 新 `head` SHA に対して GitHub Actions（`app_id: 15368`）の `check` が `success` になったことを確認してから、通常の差分検証・Release Gate の判断へ進みます。

### 自動承認・自動マージの停止と再開条件

- **現在の状態**: 公開保留中の意図しない本番配信を防ぐため、`.github/workflows/dependabot-auto-merge.yml` の自動承認と自動マージ予約を停止しています。
- **再開条件**: (1) 初回全件検証と公開阻害事項の解消により `globalHold.active` が `false` へ移行していること、(2) 本番 `main` ブランチ保護で `release-gate` と `strict: true` が有効化されていること、(3) 保留開始・個別取消と GitHub auto-merge 予約の競合が起きない構成を検証先で実証済みであること。これらを満たすまでは停止を継続します。

## ローカルフックの採否

- **採否**: 軽量案内フック `.agents/hooks/pre-tool-use-pr-reminder.sh` を **採用** し、`.claude/settings.json` と `.codex/hooks.json` の `PreToolUse`（`timeout: 5`）に登録します。
- **理由**: `gh pr create` は `.github/PULL_REQUEST_TEMPLATE.md` を自動展開しないため、PR 作成直前に短い 1 行案内（`{"systemMessage": "..."}`）を出すことで記録の付け忘れを早期に防げます。通常コマンドは `case` の高速分岐で `jq` を起動せず `p50=8.3ms`、`gh pr create` でも `p50=29.1ms`（最大 `55.6ms`）と 5 秒制限に対して十分軽量です。
- **制約**: 常に終了コード `0` を返し、PR 作成を拒否せず、`pnpm check`・`pnpm test`・`pnpm build` などの重い検査も実行しません。既存ポリシー（`pre-tool-use-policy.sh`）と分離しており、不要と判断した場合は `.claude/settings.json` と `.codex/hooks.json` から当該エントリを削除するだけで即座に無効化できます。
