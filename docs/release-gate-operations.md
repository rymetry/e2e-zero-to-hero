# 公開ゲート・差分検証・配信後確認の運用手順

この文書は、PR の差分検証記録の追従、公開保留中のマージ制御（Release Gate）、Dependabot スキル同期の権限分離、ローカル案内フック、および配信後の観点 18 リマインドの運用手順と設定復旧方法をまとめたものです。判定基準の正本は [公開前チェックリスト](./release-checklist.md)、記録様式の正本は [検証マトリクス](./curriculum-verification-matrix.md) に置きます。

## 責務と強制力の分離

各仕組みの責務と強制力を次の 3 層に分け、同じ判定ロジックを重複させません。

| 仕組み | 対象ワークフロー・スクリプト | 責務 | 強制力 |
| --- | --- | --- | --- |
| ローカル hook | `.agents/hooks/pre-tool-use-pr-reminder.sh`（Claude Code・Codex 共通） | `gh pr create` 実行直前の記録忘れ防止（案内のみ） | なし |
| GitHub Actions（差分検証案内） | `.github/workflows/pr-verification.yml` | 記録の不足・陳腐化・base 先行更新の検知と確認範囲の案内 | 案内 |
| Release Gate | `.github/workflows/release-gate-command.yml`・`.github/workflows/release-gate-reconcile.yml` | 公開担当による明示的な許可・保留・取消と、専用 GitHub App による Commit Status `release-gate` の発行・失効 | 強制 |
| 配信後確認リマインド | `.github/workflows/post-deploy-reminder.yml` | `main` 反映後の確定 SHA ごとに観点 18 の確認リマインドを 1 件ずつ残す | 案内 |

手動の `pnpm cf:deploy`（`wrangler deploy`）は GitHub のブランチ保護および Release Gate の管理外です。本番環境への直接実行は障害復旧など公開担当が明示した例外に限り、通常反映は必ず `main` への PR 経由で行います。

### 人間が判断することと機械が取得・照合すること

- **人間（公開担当: 当面 `rymetry` 単独）が判断・入力すること**: 対象 PR 番号、判断理由、根拠の選択（PR 本文・PR コメント・独立保全 URL と再利用理由）、および先行反映時の引き継ぎ先と配信同意。
- **機械が自動取得・照合すること**: 対象 PR の `base`・`head`・統合候補の完全 40 桁 SHA、台帳の現在世代（`generation`・`holdGeneration`）、証跡行の正規化ダイジェスト、確認トークン（`confirm_token`）、および要求 ID（`gha-run-<run_id>`）の重複検査。確認後に SHA・世代・証跡内容のいずれかが変わった場合は実行を拒否し、新しい候補に対する再確認を求めます。

## 変更前スナップショットと 2026-12-19 実施済みの初期対応

### リポジトリ変更前スナップショット（2026-12-19 取得）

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

### 旧 Dependabot Auto-Merge の一時停止記録（2026-12-19 実施済み）

| 項目 | 変更前 | 変更後 |
| --- | --- | --- |
| `Dependabot Auto-Merge`（ID `432335022`、`.github/workflows/dependabot-auto-merge.yml`） | `active` | `disabled_manually` |
| `CI`（ID `432335021`、`.github/workflows/ci.yml`） | `active` | `active`（維持） |
| `Dependabot Updates`（ID `432335076`） | `active` | `active`（維持） |
| 実行中・待機中ワークフロー / オープン PR / 自動マージ予約 | 各 0 件 | 各 0 件 |

停止中に `@mizchi/mutator` 更新 PR が作成された場合は、手元で `bash .github/scripts/sync-skills.sh` を実行してスキル写しを補います。

### GitHub プラン確認結果（2026-12-19 取得）

既存の private リポジトリへ読み取り専用の `GET /branches/main/protection` と `GET /rulesets` を確認したところ、いずれも `HTTP 403`（`Upgrade to GitHub Pro or make this repository public to enable this feature.`）でした。現在の GitHub Free プランでは private リポジトリのブランチ保護・Rulesets・Environment 制限を利用できないため、第 2 段階の検証先には事前の相談・承認のもとで方式を決めます。

## Release Gate の設計と操作

### 署名付き追記イベント台帳とワークフロー分離

1. **台帳の信頼性**: 公開判定の正本は、台帳 Issue（`release-gate` ラベル・1 行目 `<!-- release-gate:state -->`）へ追記する **RSA-SHA256 署名付きイベントコメント**（`<!-- release-gate:event {...,"sig":"..."} -->`）の決定論的リプレイです。台帳 Issue の本文は人間向け要約と **署名付きチェックポイント**（`<!-- release-gate:checkpoint {...,"sig":"..."} -->`）のみを保持し、本文の書き換え・チェックポイント破損・不正署名イベント・署名済みイベント削除による履歴欠落はいずれもフェイルクローズ（`failure`）にします。
2. **保留・取消要求の消失防止**: 状態を変更する `.github/workflows/release-gate-command.yml`（`workflow_dispatch` 専用、実行単位の `concurrency: release-gate-cmd-${{ github.run_id }}`）と、現在状態を再計算する `.github/workflows/release-gate-reconcile.yml`（`pull_request_target`・`issue_comment`・`push`・`schedule`・`workflow_dispatch`）を別ワークフロー・別 `concurrency` へ分離しています。コメントや再照合が連続しても待機中の `hold-start` や `revoke-pr` は置き換えられず、追記コメントとして必ず残ります。
3. **取消済み承認の復活防止**: すべての状態変更コマンドに `requestId`（Actions では `gha-run-${{ github.run_id }}`）を付与し、リプレイ済み `requestId` の再適用を拒否します。さらに `approve-release`・`approve-early-merge`・`hold-release` には操作確認時の `expectedGeneration` と `confirm_token` を必須とし、古い承認ワークフローの Re-run では承認が復活しません。
4. **証跡の有効性検証**: PR 本文またはコメントの証跡は、承認時に検証結果・証跡台帳の正規化行ダイジェスト（`snapshotDigest`）を保存します。後から `合格` を `不合格` または `未検証` へ書き換えたり、結果行を削除したり、失効マーカーを付けた場合は、証跡 ID 文字列が残っていても失効します。一方、無関係なコメントの削除や、証跡テーブル外への無関係な追記では失効しません。独立保全された有効な証跡（`url:<https://...>`）は再利用理由（`reuse_reason`）と任意期限（`expiresAt`）付きで再利用できます。
5. **専用 GitHub App 必須・`GITHUB_TOKEN` へのフォールバック禁止**: 両ワークフローは `environment: release-gate`（既定ブランチ限定）で動作し、`actions/create-github-app-token` で専用 GitHub App のトークンを無条件に発行します。App 未設定・秘密鍵不備・トークン発行失敗時はエラーで停止し、`GITHUB_TOKEN` へ切り替えて許可しません。

### 操作手順（`release-gate-command.yml`）

| 操作（`command`） | 人間が入力する項目 | 機械側の処理 |
| --- | --- | --- |
| `init` | `reason`・`handoff_ref` | 署名付き初期台帳を `globalHold: true` で作成 |
| `prepare-approval` | `pr_number`・`evidence_source`（既定 `latest-record`）・必要時 `evidence_ids` / `reuse_reason` | 最新の `base`・`head`・統合候補 40 桁 SHA、現在世代、証跡要約、および確認トークン `confirm_token` を自動取得して表示 |
| `approve-release` | `pr_number`・`reason`・`evidence_source`・`confirm_token` | ライブ PR・世代・証跡が `confirm_token` と一致した場合のみ通常許可を記録し、専用 App で `release-gate = success` を配信 |
| `approve-early-merge` | 上記に加え `handoff_ref`・`acknowledges_deployment=true` | 公開保留を維持したまま指定 1 PR のみ許可を配信。他 PR は `failure` を維持 |
| `hold-start` | `reason`・`handoff_ref` | 全体の公開保留を開始し、全有効承認を失効。全 open PR へ `failure` を配信して要求時刻・拒否確認時刻・既受理マージの有無を記録 |
| `hold-release` | `reason`・`confirm_token` | 全体の公開保留を解除。失効済みの旧承認は復活しない |
| `revoke-pr` | `pr_number`・`reason` | 対象 PR の許可を取消し、`failure` 配信後に要求時刻・拒否確認時刻・既受理マージの有無を記録 |

### 専用 GitHub App の作成と秘密鍵登録手順（チャットへ秘密鍵を貼らない運用）

1. GitHub の **Settings > Developer settings > GitHub Apps > New GitHub App** を開きます。
2. 名前（例: `e2e-zero-to-hero-release-gate`）と任意の Homepage URL を入力し、Webhook は **Active のチェックを外します**。
3. **Repository permissions** で **Commit statuses** のみ **Read and write** に設定します（他の権限はすべて **No access** のまま）。
4. **Where can this GitHub App be installed?** は **Only on this account** を選び、App を作成します。
5. 作成後の画面で **App ID** を控え、**Private keys > Generate a private key** で `.pem` ファイルをローカルへダウンロードします（チャットには貼り付けません）。
6. **Install App** から対象リポジトリ（第 2 段階では検証先リポジトリのみ。本番リポジトリへの導入は別途承認後）へ限定インストールします。
7. 対象リポジトリの **Settings > Environments** で `release-gate` Environment を作成し、**Deployment branches and tags** を **Selected branches: `main`**（既定ブランチのみ）に制限します。
8. ローカル端末から以下を実行し、秘密鍵ファイルを直接 GitHub Environment Secret へ登録したうえで、不要になったローカル `.pem` を安全に削除します。

```bash
# <TARGET_REPO> は検証先または本番リポジトリ（例: owner/repo）
# <APP_ID> は手順 5 の App ID、<KEY_PATH> はダウンロードした .pem のパス
gh variable set RELEASE_GATE_APP_ID --repo "<TARGET_REPO>" --body "<APP_ID>"
gh variable set RELEASE_GATE_OWNERS --repo "<TARGET_REPO>" --body "rymetry"
gh secret set RELEASE_GATE_APP_PRIVATE_KEY --repo "<TARGET_REPO>" --env release-gate < "<KEY_PATH>"
rm -P "<KEY_PATH>"
```

## 初回導入手順（デッドロック・保護の空白を防ぐ順序）

1. 旧 `Dependabot Auto-Merge` ワークフローの停止状態と、自動マージ予約 0 件を維持します（2026-12-19 実施済み）。
2. 専用 GitHub App を対象リポジトリへ限定インストールし、`release-gate` Environment（`main` 限定）・`RELEASE_GATE_APP_ID`・`RELEASE_GATE_APP_PRIVATE_KEY`・`RELEASE_GATE_OWNERS` を設定します。
3. `release-gate-command.yml`・`release-gate-reconcile.yml`・`pr-verification.yml`・`post-deploy-reminder.yml` を `main` へ反映し、`release-gate-command.yml` の `init` を実行して初期公開保留の署名付き台帳を作成します。
4. 確認用 PR で `release-gate-reconcile.yml` を実行し、専用 GitHub App ID から Commit Status `release-gate` が発行されることを確認します（GitHub 側へチェック名と発行元 App ID を認識させるため）。
5. 最後に `main` のブランチ保護（`strict: true`・`enforce_admins: true`・必須チェック `check` (`app_id: 15368`) と `release-gate` (`app_id: <RELEASE_GATE_APP_ID>`)）を適用し、直後に読み戻します。
6. `POST_DEPLOY_START_SHA` に導入時の `main` HEAD SHA を登録します。

### 本番 `main` ブランチ保護の適用コマンド（第 6 段階・別途承認後）

```bash
# <RELEASE_GATE_APP_ID> は検証済みの専用 GitHub App ID に置き換える。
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

gh api repos/rymetry/e2e-zero-to-hero/branches/main/protection
```

### 緊急復旧手順（`enforce_admins: true` 運用時）

管理者の常時除外は設けません。GitHub Actions 障害や専用 App 失効で通常マージが詰まった場合は、必ず次の順で作業します。

1. **現在設定の退避**: 変更前の保護設定をローカルへ保存します。
   ```bash
   gh api repos/rymetry/e2e-zero-to-hero/branches/main/protection > /tmp/main-protection-backup-$(date +%Y%m%dT%H%M%S).json
   ```
2. **変更理由の記録**: 関連 Issue（または障害対応追跡表）へ、緊急変更の理由・対象 SHA・実施者・復旧予定を記録します。
3. **一時的な緩和と復旧作業**: 必要な最小範囲だけ一時変更し、復旧コミット反映と稼働 SHA 確認を行います。
4. **元の保護設定への復元と読み戻し**: 復旧完了後ただちに `strict: true`・`enforce_admins: true`・両必須チェック（`check` と `release-gate`）へ復元し、`gh api repos/rymetry/e2e-zero-to-hero/branches/main/protection` の読み戻し結果を記録します。

変更前（2026-12-19 時点）の保護設定へ戻す場合も同じ退避・理由記録・読み戻し手順に従い、次の値へ戻します。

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

gh api repos/rymetry/e2e-zero-to-hero/branches/main/protection
```

## Dependabot スキル同期の切り替え手順と自動マージ停止方針

### 同一ファイル名での切り替え手順（旧停止状態 -> 新スキル同期）

`.github/workflows/dependabot-auto-merge.yml` は現在 `disabled_manually` で停止しています。新しい権限分離スキル同期を `main` へ反映して再有効化するときは、次の順で確認します。

1. `main` 上の `.github/workflows/dependabot-auto-merge.yml` に旧 `gh pr review --approve` と `gh pr merge --auto` が残っていないことを確認します。
2. オープン PR の自動マージ予約が 0 件であること、旧ワークフローの実行中・待機中ジョブが 0 件であることを確認します。
3. ワークフローを再有効化し、状態を読み戻します。
   ```bash
   gh api -X PUT repos/rymetry/e2e-zero-to-hero/actions/workflows/432335022/enable
   gh api repos/rymetry/e2e-zero-to-hero/actions/workflows/432335022 --jq '{id, name, path, state}'
   ```
4. `@mizchi/mutator` 更新 PR で `prepare-skill-sync`（読み取り専用）-> `apply-skill-sync`（書き込み・データ検証のみ）が新 `head` SHA を作成したことを確認します。
5. 新 `head` SHA に対する `CI / check` の結果を確認します。旧 `head` の成功は流用しません。`action_required` の場合は新 `head` の差分を確認して **Approve and run**、未起動（`missing`）の場合は PR の Close / Reopen 等で新 `head` に対する `check` を起動して成功を確認します。

### 自動承認・自動マージの停止理由と再開条件

- **停止理由**: 公開保留中に依存更新が公開前判定を経ず本番配信されるリスクを断つため、自動承認・自動マージは停止を維持します（Dependabot の PR 作成、通常 CI、権限分離されたスキル同期は維持します）。
- **再開条件**: (1) 初回全件検証と公開阻害事項の解消により全体の公開保留（`globalHold.active`）が解除されていること、(2) 本番 `main` ブランチ保護で `strict: true`・`enforce_admins: true`・専用 App の `release-gate` が有効化されていること、(3) 保留開始・個別取消と自動マージ予約の競合を防げることを検証先で実証し、公開担当が再開を承認したこと。

## ローカル hook の採用方針

- **採用内容**: `.agents/hooks/pre-tool-use-pr-reminder.sh` を Claude Code（`.claude/settings.json`）と Codex（`.codex/hooks.json`）の `PreToolUse`（`timeout: 5`）で共通使用します。
- **役割と制限**: `gh pr create` 実行直前に「`PR 本文または作成後のコメントに、差分検証記録を含めてください。記録済みの場合は追加投稿不要です。`」を案内するだけに限定します。`gh pr create --help` / `-h` / `gh help pr create` や無関係なコマンドでは発火しません。テスト・型検査・GitHub API 呼び出し・記録内容検証は行わず、入力不備や `jq` 不在でも常に終了コード `0` で PR 作成を妨げません。
- **実測負荷（スクリプト単体計測）**: 通常コマンド（`pnpm test`）は `p50=2.7ms`（最大 `4.1ms`）、`gh pr create` は `p50=20.0ms`（最大 `24.3ms`）。
