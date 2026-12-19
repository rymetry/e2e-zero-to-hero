# 公開制御・本番配信・配信後確認の運用手順（案 C 改）

この文書は、PR 段階の公開判定とマージ連動の自動本番配信（案 C 改）、固定の保留管理 Issue による公開保留制御、Dependabot 自動マージおよび共通スキル同期、配信後確認（観点 18）の運用と復旧手順を定めます。公開可否の判定基準（23 観点）は [docs/release-checklist.md](./release-checklist.md)、記録様式は [docs/curriculum-verification-matrix.md](./curriculum-verification-matrix.md) を正本とします。

## 1. 全体構成と責務の分離

単一ブランチ `main` 上で「マージ可否」と「本番配信可否」を独立して制御し、通常 PR は PR 上の公開判定とマージだけで追加承認なしに本番配信します。専用 GitHub App、秘密鍵、RSA 署名付き台帳、独自マージ許可コマンドは採用しません。

| 仕組み | ファイル | 責務 |
| --- | --- | --- |
| ローカル hook | `.agents/hooks/pre-tool-use-pr-reminder.sh` | Claude Code / Codex 共通で `gh pr create` 直前に記録忘れを軽量案内（ブロックなし） |
| PR Verification | `.github/workflows/pr-verification.yml` | 差分検証メモの不足・旧 SHA・未配信累積差分・影響範囲・貼り付けスニペット・自動配信見込みを案内 |
| CI | `.github/workflows/ci.yml` | `pnpm check`・`pnpm test`・`pnpm build`・`sync-skills.sh --check` の機械検証（API `context: "check"`, `app_id: 15368`, UI 表示 `CI / check`） |
| 通常自動配信＋無人照合 | `.github/workflows/deploy-production.yml` | `push: [main]` と 30 分間隔の定期実行（ベストエフォート）で、公開条件を満たす通常 PR・Dependabot PR を 3 ジョブ分離で自動配信。あわせて読み取り専用の稼働 SHA 乖離・未確定検知を無人実行 |
| 承認付き例外操作 | `.github/workflows/deploy-production-manual.yml` | `production-manual` Environment（Required Reviewer あり）で `catch-up` / `early-deploy` / `rollback` / `seed-baseline` / `reconcile` を実行 |
| 保留状態通知 | `.github/workflows/release-hold-status.yml` | 固定の保留管理 Issue の Reopen / Close 時に停止確認状態（4 状態）や解除結果を即時コメント |
| 配信後確認（観点 18） | `.github/workflows/post-deploy-reminder.yml` | 実配信（`production-release` の `SUCCESS`、かつ `baseline`・`notifyPostDeploy: false` 除外）1 回につき 1 件の観点 18 リマインドを単一追跡 Issue へ収束 |
| Dependabot 自動マージ | `.github/workflows/dependabot-auto-merge.yml` | 公開保留中も通常 npm patch/minor（`0.x`・ルート開発用 `wrangler` 含む）と許可済み非 major Actions（案 2a）を自動承認・自動マージ |
| 共通スキル同期 | `.github/workflows/dependabot-skill-sync.yml` | `@mizchi/mutator` と `e2e`（`LICENSE`・`NOTICE` 含む）の同梱スキルを権限分離して `.agents/skills/` へ同期 |

## 2. 公開状態（固定の保留管理 Issue）と停止確認

公開状態の正本は、Repository Variable `RELEASE_HOLD_ISSUE_NUMBER` で指定する本リポジトリの固定 Issue（ラベル `release-hold`、タイトルに `Closes # で参照禁止` を明記）です。

- **公開可能（`HOLD_RELEASED`）**: 対象が本リポジトリの通常 Issue であり、`state === 'CLOSED'`、`stateReason === 'COMPLETED'`、作成者が許可オーナー（`vars.RELEASE_OWNERS || github.repository_owner`）、かつ GraphQL `timelineItems(itemTypes: [CLOSED_EVENT], last: 1)` の最新 `ClosedEvent` について `actor ∈ 許可オーナー` かつ `closer === null`（PR/コミットの `Closes #` 自動クローズを拒否）のすべてを満たす場合のみ。
- **フェイルクローズ**: 上記を 1 つでも欠く場合（`OPEN`・自動クローズ・非オーナー操作・API 取得失敗・変数未設定）は自動配信を停止します。`ClosedEvent.id` は同一性照合（`===`）のみに使い、時系列比較には使いません。
- **停止確認の 4 状態**:
  - `STOP_CONFIRMED`: 正しい管理 Issue が `OPEN` で、`deploy-production.yml` と `deploy-production-manual.yml` の両方に実行中 `deploy` ジョブが 0 件、かつ未確定の `production-release` Deployment が 0 件とライブ確認できた状態。
  - `STOP_PENDING_IN_FLIGHT`: 管理 Issue は `OPEN` だが、未確定 Deployment または実行中 `deploy` ジョブが残存している状態（停止完了とは扱わない）。
  - `STOP_INDETERMINATE`: 管理 Issue や一覧の取得不能・不正、または非オーナーによるクローズ等で確認不能な状態（配信は止めつつ停止完了とは扱わない）。
  - `NOT_ON_HOLD`: 公開可能状態。

## 3. PR 段階の公開判定・取消モデル・実マージ差分照合

- **正本と取消**: マージ前の PR 単位の公開判定と取消は、削除不能な **PR 本文の単一セクション `### 差分検証メモ`** に集約します。長大な検証証跡を PR コメントへ置く場合も、PR 本文から `#issuecomment-<id>` で参照し、参照先が消えた場合は即座に配信を止めます（別の古い記録へ戻りません）。マージ後の停止と全体の緊急停止は保留管理 Issue の再オープンで行います。単独コメントの `公開保留` 投稿は正式な取消条件に含めず、PR Verification が正式な停止手順を注意喚起します。
- **保留解除後の明示的な判定限定**: `### 差分検証メモ` に `保留解除基準`（最新 `ClosedEvent.id`、`pr-verification.yml` のスニペットからコピー）を記入します。GraphQL `UserContentEdit.diff`（各リビジョンの全文スナップショット）から `(公開前判定 === '公開可能', 保留解除基準 === liveHoldEventId, base SHA, head SHA, 前回配信 SHA)` が最終本文まで途切れず成立し始めた最初の時刻を算出し、`holdReleasedAt < decisionEstablishedAt < pr.mergedAt`（境界同時刻は拒否）を必須とします。証跡リンクの表示名や理由・本文の誤字訂正だけでは成立時刻を進めません。
- **実マージ差分照合（Squash / Merge commit 両対応）**: `targetSha === pr.merge_commit_sha`、記録した `base SHA === pr.base.sha === git rev-parse "${targetSha}^1"`、記録した `head SHA === pr.head.sha`、検証対象ツリーとマージ結果ツリーの一致（`targetSha^{tree} === pr.head.sha^{tree}`）、前回配信 SHA からの累積差分をすべて照合します。`push` と 30 分間隔の定期実行（ベストエフォート）は同一の選定ロジックを使い、未処理の適格な通常 PR も補完します。

## 4. 配信環境分離・排他・切り戻し・一意復旧

- **Environment と配信記録の分離**: 秘密情報を保持する `production`（通常自動配信・承認者なし・`main` 限定）と `production-manual`（例外操作・Required Reviewer `rymetry`・`prevent_self_review: false`・`main` 限定）はともに `deployment: false` とし、明示的な配信記録は別環境名 `production-release`（`payload.schema === "deploy-record-v2"`）へ記録します。
- **Worker 単位の共有排他**: `deploy-production.yml` と `deploy-production-manual.yml` の `deploy` ジョブは同一の `concurrency: { group: production-deploy, queue: max, cancel-in-progress: false }` を共有します。実行順に依存せず `isAncestor(targetSha, liveLastDeployedSha)` で古い候補を `ALREADY_SUPERSEDED` として除外します。
- **稼働版順序と一意復旧**: 稼働版（`lastDeployedSha`）の順序は Cloudflare の実配信時刻（`cfDeployedAt`）のみを使い、GitHub 登録時刻で代用しません。配信は 2 段階（Phase 1: `queued` `v1 phase=pre-fence` → Dekker フェンス → Phase 2: `in_progress` `v1 phase=cf-dispatch-started` → 隔離済み `.github/wrangler/` の `wrangler deploy`）で記録します。
  - **配信開始前の中断（`phase=pre-fence` のみ）**: 実行元 run が `completed` かつ `phase=cf-dispatch-started` 未到達かつ Cloudflare API 一致 0 件を証明できた場合のみ、`deploy-production-manual.yml` の `reconcile` が未配信として監査記録を残し解消します。
  - **配信開始後の中断（`phase=cf-dispatch-started` 到達後）**: Cloudflare REST API で要求 ID の完全一致（重複キー・前方一致不可）・対象版と 100% 配信割合一致・要求時刻（`claimedAt`）以降・1 件のみ一致を満たす場合だけ再配信せず実配信時刻で記録と観点 18 の不足分を補完します。`build-info.json` と時刻だけで任意の Deployment を選ばず、一致 0 件や複数一致・API エラー時は停止を維持して Cloudflare 手動確認手順を表示します。
- **切り戻し（`rollback`）**: 事前に保留管理 Issue を Reopen し、`deploy-production-manual.yml` の `rollback` を実行します。共有排他取得後に同じ run の別ジョブを除外せず自分の `(runId, jobId)` だけを除外して `STOP_CONFIRMED` を再確認し、`wrangler rollback <version_id>` で既知版へ復帰します。切り戻し後の旧候補は「保留解除境界」と「切り戻し境界（`lastRollback.rollbackFromSha` / `cfDeployedAt`）」の両方で再配信を遮断します。切り戻し先の `build-info.json` と今回の切り戻し要求 ID（`rb-...`）は別々に追跡します。

## 5. Dependabot 自動マージ・スキル同期・緊急停止

- **自動マージ対象**: 公開保留中・公開可能時とも、通常 npm patch/minor（`0.x` minor・ルート開発用 `wrangler` 含む、cooldown なし）と許可済み非 major Actions（案 2a: 7 日 cooldown・許可 Action・40 桁 SHA 固定・GitHub Tags API 実コミット照合・バージョン更新のみの差分）を自動承認・自動マージします。`pnpm-lock.yaml` は標準 `YAML.safe_load` で直接解決版と peer 依存を区別します（PR #39 回帰対策）。
- **手動確認対象**: `major`、`e2e`、`@e2e-dev/*`、`@mizchi/mutator`、隔離した配信用 `.github/wrangler/`（7 日 cooldown）、およびこれらを 1 件でも含むグループ更新。`e2e` と `@mizchi/mutator` は同期差分がない場合も手動確認を維持します。
- **共通スキル同期**: 単一マニフェスト（`scripts/lib/skill-sync-manifest.json`）で `@mizchi/mutator` と `e2e` を `.agents/skills/` へ同期し、`.claude/skills/` は相対シンボリックリンクで管理します。ローカルでも `bash .github/scripts/sync-skills.sh` / `--check` を利用できます。
- **独立緊急停止**: Repository Variable `DEPENDABOT_AUTO_MERGE_PAUSED=true` で Dependabot 自動マージのみを停止できます（通常 CI とスキル同期は継続）。停止時は既存の自動マージ予約も `gh pr merge --disable-auto` で解除し、状態を `gh api` で読み戻して確認します。
- **60 日無更新時の注意**: 公開リポジトリでは 60 日間コミットがないと GitHub が `schedule` ワークフロー（`deploy-production.yml`・`post-deploy-reminder.yml`）を自動停止します。長期無更新後は Actions 画面または `gh workflow enable` で再有効化してください。

## 6. 本番移行手順（別途承認後に実施）

`#77` 自身が旧 Workers Builds 経路で誤配信される事故を防ぎ、基準登録前に保護設定を確定するため、以下の順序を厳守します。

1. 実リポジトリの旧 `Dependabot Auto-Merge`（`432335022`）停止状態を維持する。
2. **旧配信経路の停止と稼働版確定**: Cloudflare Workers Builds の `main` 自動本番デプロイを停止し、進行中の処理が 0 件であることと、現在の実稼働 SHA・Cloudflare Version ID・Deployment ID・実配信時刻（`created_on`）を確認・記録する。
3. **マージ前のフェイルクローズ準備**: オーナーが固定の保留管理 Issue を **Open（公開保留中）** で作成し、Repository Variable `RELEASE_HOLD_ISSUE_NUMBER` と `SITE_URL` を設定する。`production`（`main` 限定・承認者なし）と `production-manual`（`main` 限定・Required Reviewer `rymetry`・`prevent_self_review: false`）Environment を作成し、この Worker 専用に権限を絞った `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` を登録する。
4. **PR の `main` マージ**: 旧経路停止済み・新経路は「管理 Issue Open」かつ「`lastDeployedSha === null`」の二重フェイルクローズ状態でマージし、本番稼働版が変わらないことを確認する。
5. **ブランチ保護・マージ設定の適用と読み戻し（基準登録より先に実施）**:
   - 現行設定を退避する:
     ```bash
     gh api repos/rymetry/e2e-zero-to-hero/branches/main/protection > /tmp/main-protection-backup.json
     ```
   - Rebase merge を無効化し、`strict: true`・`enforce_admins: true`・必須チェック API `context: "check"`（`app_id: 15368`, UI 表示 `CI / check`）のみを適用する:
     ```bash
     gh repo edit rymetry/e2e-zero-to-hero --enable-rebase-merge=false
     gh api -X PUT repos/rymetry/e2e-zero-to-hero/branches/main/protection --input - <<'JSON'
     {
       "required_status_checks": {
         "strict": true,
         "checks": [{ "context": "check", "app_id": 15368 }]
       },
       "enforce_admins": true,
       "required_pull_request_reviews": {
         "required_approving_review_count": 0
       },
       "restrictions": null,
       "allow_force_pushes": false,
       "allow_deletions": false
     }
     JSON
     ```
   - 適用後に読み戻して一致を確認する:
     ```bash
     gh api repos/rymetry/e2e-zero-to-hero/branches/main/protection --jq '{required_status_checks, enforce_admins: .enforce_admins.enabled, allow_force_pushes: .allow_force_pushes.enabled, allow_deletions: .allow_deletions.enabled}'
     ```
6. **基準登録（`seed-baseline`）**: `deploy-production-manual.yml` の `seed-baseline`（`production-manual` 承認付き）で手順 2 の稼働 SHA・Version ID・Deployment ID・Cloudflare 実配信時刻を `production-release` へ登録する（`notifyPostDeploy: false` のため観点 18 通知は出ない）。
7. **Cloudflare 実環境確認（本番通常運用前）**: 実 Cloudflare Worker に対する `wrangler deploy --tag --message` と `wrangler rollback --message` の注釈保持、切り戻し、および部分失敗復旧の動作を確認する。
8. **分離確認と Dependabot 自動マージ再有効化**: 公開保留（Issue Open）のままテスト変更または依存更新をマージし、本番稼働版が不変かつ通知ゼロであることを確認してから新 `dependabot-auto-merge.yml` を有効化する。

## 7. ブランチ保護の緊急復旧手順

管理者の常時除外は設けません。障害対応等でやむを得ず `main` ブランチ保護を一時変更する場合は、必ず以下を実施します。

1. 変更前に現行保護設定を退避し、変更理由・対象時刻・復旧予定を Issue 等へ記録する（`gh api repos/rymetry/e2e-zero-to-hero/branches/main/protection > /tmp/main-protection-backup.json`）。
2. 最小限の変更のみを実施する。
3. 対応完了後、ただちに手順 6-5 の `PUT .../branches/main/protection` で元の設定（`strict: true`, `enforce_admins: true`, `checks: [{ "context": "check", "app_id": 15368 }]`）へ復元し、`gh api` による読み戻し結果を確認・記録する。
