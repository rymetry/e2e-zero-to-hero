/**
 * @typedef {{
 *   number: number,
 *   title: string,
 *   mergedAt: string | null,
 *   mergeCommitSha: string | null,
 *   baseRef: string,
 *   state: string,
 * }} PullRequestSummary
 *
 * @typedef {{
 *   firstParentShas: readonly string[],
 *   prsByCommit: Readonly<Record<string, readonly PullRequestSummary[]>>,
 *   lookupFailedShas?: readonly string[],
 * }} ResolveLandedTargetsInput
 *
 * @typedef {{
 *   kind: 'pr',
 *   prNumber: number,
 *   prTitle: string,
 *   targetSha: string,
 *   mergedAt: string,
 * } | {
 *   kind: 'unmatched',
 *   targetSha: string,
 *   reason: string,
 * }} LandedTarget
 *
 * @typedef {'公開可能' | '公開保留'} PreReleaseDecision
 * @typedef {'公開可能' | '公開保留' | '未確認'} ReminderPreReleaseDecision
 * @typedef {'success' | 'failure' | 'cancelled' | 'timed_out' | 'in_progress' | 'missing' | 'unknown'} WorkersBuildStatus
 * @typedef {'same' | 'older' | 'newer' | 'other' | 'unknown'} LiveShaRelation
 * @typedef {'not_started' | 'focused_only' | 'full_pass' | 'fail' | 'unverifiable'} Viewpoint18Result
 * @typedef {'未配信' | '配信済み・未検証' | '配信済み・不合格' | '公開確認済み'} PostDeployStatus
 *
 * @typedef {{
 *   targetSha: string,
 *   preReleaseDecision: PreReleaseDecision,
 *   workersBuildStatus: WorkersBuildStatus,
 *   liveRunningSha: string | null,
 *   liveShaRelation?: LiveShaRelation,
 *   viewpoint18Result: Viewpoint18Result,
 *   rolledBackToSha?: string | null,
 * }} PostDeployObservation
 *
 * @typedef {'ROLLED_BACK_AFTER_FAILURE'
 *   | 'VIEWPOINT_18_FAILED'
 *   | 'BUILD_FAILED'
 *   | 'WORKERS_SUCCESS_LIVE_SHA_UNVERIFIED'
 *   | 'DELIVERY_UNKNOWN'
 *   | 'SUPERSEDED_BY_NEWER_SHA'
 *   | 'DIFFERENT_SHA_RUNNING'
 *   | 'AWAITING_VIEWPOINT_18'
 *   | 'FOCUSED_CHECK_ONLY'
 *   | 'VIEWPOINT_18_UNVERIFIABLE'
 *   | 'HOLD_BLOCKS_VERIFIED_STATUS'
 *   | 'VERIFIED_PUBLISHED'} PostDeployReasonCode
 *
 * @typedef {{
 *   postDeployStatus: PostDeployStatus,
 *   reasonCode: PostDeployReasonCode,
 *   summary: string,
 *   historyPreserved: boolean,
 * }} PostDeployClassification
 *
 * @typedef {{
 *   id?: number,
 *   name: string,
 *   status: string,
 *   conclusion: string | null,
 * }} CheckRunSummary
 *
 * @typedef {{
 *   preReleaseDecision: ReminderPreReleaseDecision,
 *   mergeCandidateSha: string | null,
 * }} ReleaseGateContext
 *
 * @typedef {{
 *   workersBuildStatus?: WorkersBuildStatus,
 *   preReleaseDecision?: ReminderPreReleaseDecision,
 *   mergeCandidateSha?: string | null,
 * }} TargetMetadata
 *
 * @typedef {{ login: string }} Actor
 *
 * @typedef {{
 *   body: string | null,
 *   user: Actor | null,
 * }} GitHubComment
 *
 * @typedef {{
 *   number: number,
 *   title: string,
 *   body: string | null,
 *   user: Actor | null,
 *   pull_request?: object,
 * }} GitHubIssue
 *
 * @typedef {{
 *   targets: readonly LandedTarget[],
 *   commentsByPr: Readonly<Record<number, readonly GitHubComment[]>>,
 *   fallbackIssueCandidates: readonly GitHubIssue[],
 *   fallbackIssueComments: readonly GitHubComment[],
 *   metadataBySha?: Readonly<Record<string, TargetMetadata>>,
 *   botLogin?: string,
 * }} PlanPostDeployRemindersInput
 *
 * @typedef {{
 *   kind: 'comment-pr',
 *   prNumber: number,
 *   targetSha: string,
 *   body: string,
 * } | {
 *   kind: 'create-fallback-issue',
 *   title: string,
 *   body: string,
 *   notifications: readonly { targetSha: string, body: string }[],
 * } | {
 *   kind: 'comment-fallback-issue',
 *   issueNumber: number,
 *   targetSha: string,
 *   body: string,
 * } | {
 *   kind: 'fail',
 *   message: string,
 * }} ReminderAction
 */

export const POST_DEPLOY_BOT_LOGIN = 'github-actions[bot]';
export const POST_DEPLOY_LABEL = 'post-deploy-check';
export const WORKERS_BUILDS_CHECK_NAME = 'Workers Builds: e2e-zero-to-hero';
export const UNMATCHED_ISSUE_MARKER = '<!-- post-deploy-check:unmatched -->';
export const UNMATCHED_ISSUE_TITLE =
  '配信後確認（観点 18）: 対象 PR 未特定コミットの追跡';

const MAIN_BRANCH = 'main';
const SHA40_PATTERN = /^[0-9a-f]{40}$/;
const REMINDER_MARKER_LINE = /^<!-- post-deploy-check:v1 (.*) -->$/;
const RELEASE_GATE_MARKER = '<!-- release-gate:state -->';
const JSON_FENCE_PATTERN = /^```json\r?\n([\s\S]*?)\r?\n```$/gm;

const LOOKUP_FAILED_REASON =
  'PR 照会に失敗したため対象 PR を特定できませんでした';
const UNMATCHED_COMMIT_REASON =
  '対応するマージ済み PR を特定できませんでした（直接 push または PR 紐付けなし）';

/** @type {ReadonlySet<WorkersBuildStatus>} */
const FAILED_BUILD_STATUSES = new Set(['failure', 'cancelled', 'timed_out']);

/** @type {Readonly<Record<string, WorkersBuildStatus>>} */
const COMPLETED_BUILD_STATUS_MAP = {
  success: 'success',
  failure: 'failure',
  cancelled: 'cancelled',
  timed_out: 'timed_out',
};

/** @type {Readonly<Record<WorkersBuildStatus, string>>} */
const WORKERS_BUILD_LABELS = {
  success:
    '成功（`success`。Workers Builds の成功だけでは `公開確認済み` になりません）',
  failure: '失敗（`failure`）',
  cancelled: 'キャンセル（`cancelled`）',
  timed_out: 'タイムアウト（`timed_out`）',
  in_progress: '実行中（`in_progress`）',
  missing: '未検出（`missing`）',
  unknown: '不明（`unknown`）',
};

/** @type {Readonly<Record<'not_started' | 'focused_only' | 'unverifiable', PostDeployClassification>>} */
const LIVE_MATCH_PENDING_CLASSIFICATIONS = {
  not_started: {
    postDeployStatus: '配信済み・未検証',
    reasonCode: 'AWAITING_VIEWPOINT_18',
    summary:
      '公開 URL で対象 SHA が稼働していますが、観点 18 が未着手のため「配信済み・未検証」です',
    historyPreserved: false,
  },
  focused_only: {
    postDeployStatus: '配信済み・未検証',
    reasonCode: 'FOCUSED_CHECK_ONLY',
    summary:
      '影響箇所の重点確認のみ完了しているため、第 12 節・観点 18 の全項目合格まで「配信済み・未検証」です',
    historyPreserved: false,
  },
  unverifiable: {
    postDeployStatus: '配信済み・未検証',
    reasonCode: 'VIEWPOINT_18_UNVERIFIABLE',
    summary:
      '公開環境での観点 18 確認が完了できないため「配信済み・未検証」として記録します',
    historyPreserved: false,
  },
};

/** @param {string | null | undefined} text */
function firstLine(text) {
  return text?.split(/\r?\n/, 1)[0];
}

/** @param {PullRequestSummary} pr */
function isMergedToMain(pr) {
  return (
    pr.baseRef === MAIN_BRANCH &&
    typeof pr.mergedAt === 'string' &&
    pr.mergedAt.length > 0
  );
}

/**
 * @param {string} sha
 * @param {number | null} prNumber
 */
export function formatReminderMarker(sha, prNumber) {
  return `<!-- post-deploy-check:v1 ${JSON.stringify({ sha, pr: prNumber })} -->`;
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * @param {string | null | undefined} text
 * @returns {{ sha: string, pr: number | null } | null}
 */
export function parseReminderMarker(text) {
  const line = firstLine(text);
  if (!line) return null;
  const match = REMINDER_MARKER_LINE.exec(line);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1]);
    if (!isPlainObject(parsed)) return null;
    if (typeof parsed.sha !== 'string' || !SHA40_PATTERN.test(parsed.sha)) {
      return null;
    }
    if (
      parsed.pr !== null &&
      !(
        typeof parsed.pr === 'number' &&
        Number.isInteger(parsed.pr) &&
        parsed.pr > 0
      )
    ) {
      return null;
    }
    return { sha: parsed.sha, pr: parsed.pr };
  } catch {
    return null;
  }
}

/**
 * @template {GitHubIssue} T
 * @param {readonly T[]} issues
 * @returns {T[]}
 */
export function findUnmatchedIssueCandidates(issues) {
  return issues.filter(
    (issue) =>
      !issue.pull_request && firstLine(issue.body) === UNMATCHED_ISSUE_MARKER,
  );
}

/**
 * @param {readonly CheckRunSummary[]} checkRuns
 * @param {string} [checkName]
 * @returns {WorkersBuildStatus}
 */
export function extractWorkersBuildStatus(
  checkRuns,
  checkName = WORKERS_BUILDS_CHECK_NAME,
) {
  const matching = checkRuns.filter((run) => run.name === checkName);
  if (matching.length === 0) return 'missing';

  let latest = matching[0];
  for (let index = 1; index < matching.length; index += 1) {
    const candidate = matching[index];
    const latestId =
      typeof latest.id === 'number' ? latest.id : Number.NEGATIVE_INFINITY;
    const candidateId =
      typeof candidate.id === 'number'
        ? candidate.id
        : Number.NEGATIVE_INFINITY;
    if (candidateId >= latestId) {
      latest = candidate;
    }
  }

  if (latest.status !== 'completed') return 'in_progress';
  if (
    typeof latest.conclusion === 'string' &&
    Object.hasOwn(COMPLETED_BUILD_STATUS_MAP, latest.conclusion)
  ) {
    return COMPLETED_BUILD_STATUS_MAP[latest.conclusion];
  }
  return 'unknown';
}

/**
 * @param {readonly GitHubIssue[]} issues
 * @param {number | null} [prNumber]
 * @returns {ReleaseGateContext}
 */
export function extractReleaseGateContext(issues, prNumber = null) {
  /** @type {ReleaseGateContext} */
  const unconfirmed = { preReleaseDecision: '未確認', mergeCandidateSha: null };
  const candidates = issues.filter(
    (issue) =>
      !issue.pull_request && firstLine(issue.body) === RELEASE_GATE_MARKER,
  );
  if (candidates.length !== 1) return unconfirmed;

  const fenceMatches = [
    .../** @type {string} */ (candidates[0].body).matchAll(JSON_FENCE_PATTERN),
  ];
  if (fenceMatches.length !== 1) return unconfirmed;

  let parsed;
  try {
    parsed = JSON.parse(fenceMatches[0][1]);
  } catch {
    return unconfirmed;
  }
  if (!isPlainObject(parsed)) return unconfirmed;

  const globalHold = parsed.globalHold;
  if (!isPlainObject(globalHold) || typeof globalHold.active !== 'boolean') {
    return unconfirmed;
  }

  const approvals = isPlainObject(parsed.approvals) ? parsed.approvals : null;
  const rawApproval =
    prNumber !== null && approvals && Object.hasOwn(approvals, String(prNumber))
      ? approvals[String(prNumber)]
      : null;
  const approval = isPlainObject(rawApproval) ? rawApproval : null;

  const mergeCandidateSha =
    typeof approval?.mergeCandidateSha === 'string' &&
    SHA40_PATTERN.test(approval.mergeCandidateSha)
      ? approval.mergeCandidateSha
      : null;

  if (globalHold.active || approval?.mode === 'early-merge') {
    return { preReleaseDecision: '公開保留', mergeCandidateSha };
  }
  if (approval?.mode === 'release' && approval?.status === 'active') {
    return { preReleaseDecision: '公開可能', mergeCandidateSha };
  }
  return { preReleaseDecision: '未確認', mergeCandidateSha };
}

/**
 * @param {ResolveLandedTargetsInput} input
 * @returns {LandedTarget[]}
 */
export function resolveLandedTargets({
  firstParentShas,
  prsByCommit,
  lookupFailedShas = [],
}) {
  const failedSet = new Set(lookupFailedShas);
  /** @type {string[]} */
  const uniqueShas = [];
  const seenShas = new Set();
  for (const sha of firstParentShas) {
    if (seenShas.has(sha)) continue;
    seenShas.add(sha);
    uniqueShas.push(sha);
  }

  /** @type {Map<number, string>} */
  const exactShaByPr = new Map();
  /** @type {Map<number, string>} */
  const lastShaByPr = new Map();
  /** @type {Map<string, PullRequestSummary[]>} */
  const mergedPrsBySha = new Map();

  for (const sha of uniqueShas) {
    if (failedSet.has(sha)) continue;
    const rawPrs = prsByCommit[sha] ?? [];
    /** @type {Map<number, PullRequestSummary>} */
    const deduped = new Map();
    for (const pr of rawPrs) {
      if (!isMergedToMain(pr)) continue;
      if (!deduped.has(pr.number)) {
        deduped.set(pr.number, pr);
      }
      lastShaByPr.set(pr.number, sha);
      if (pr.mergeCommitSha === sha) {
        exactShaByPr.set(pr.number, sha);
      }
    }
    mergedPrsBySha.set(
      sha,
      [...deduped.values()].sort((a, b) => a.number - b.number),
    );
  }

  /** @type {LandedTarget[]} */
  const targets = [];

  for (const sha of uniqueShas) {
    if (failedSet.has(sha)) {
      targets.push({
        kind: 'unmatched',
        targetSha: sha,
        reason: LOOKUP_FAILED_REASON,
      });
      continue;
    }

    const mergedPrs = mergedPrsBySha.get(sha);
    if (!mergedPrs || mergedPrs.length === 0) {
      targets.push({
        kind: 'unmatched',
        targetSha: sha,
        reason: UNMATCHED_COMMIT_REASON,
      });
      continue;
    }

    for (const pr of mergedPrs) {
      const canonicalSha = exactShaByPr.has(pr.number)
        ? exactShaByPr.get(pr.number)
        : pr.mergeCommitSha !== null && failedSet.has(pr.mergeCommitSha)
          ? null
          : lastShaByPr.get(pr.number);

      if (canonicalSha !== sha) continue;

      targets.push({
        kind: 'pr',
        prNumber: pr.number,
        prTitle: pr.title,
        targetSha: sha,
        mergedAt: /** @type {string} */ (pr.mergedAt),
      });
    }
  }

  return targets;
}

/**
 * @param {PostDeployObservation} observation
 * @returns {PostDeployClassification}
 */
export function classifyPostDeployObservation(observation) {
  const {
    targetSha,
    preReleaseDecision,
    workersBuildStatus,
    liveRunningSha,
    liveShaRelation = 'unknown',
    viewpoint18Result,
    rolledBackToSha = null,
  } = observation;

  if (viewpoint18Result === 'fail') {
    if (typeof rolledBackToSha === 'string' && rolledBackToSha.length > 0) {
      return {
        postDeployStatus: '配信済み・不合格',
        reasonCode: 'ROLLED_BACK_AFTER_FAILURE',
        summary: `観点 18 で不合格となり ${rolledBackToSha} へ切り戻されましたが、対象 SHA の履歴は「配信済み・不合格」として保持します`,
        historyPreserved: true,
      };
    }
    return {
      postDeployStatus: '配信済み・不合格',
      reasonCode: 'VIEWPOINT_18_FAILED',
      summary:
        '公開環境での観点 18 確認で不合格となりました。原因と対応方針を記録し、履歴を保持します',
      historyPreserved: true,
    };
  }

  if (
    FAILED_BUILD_STATUSES.has(workersBuildStatus) &&
    liveRunningSha !== targetSha
  ) {
    return {
      postDeployStatus: '未配信',
      reasonCode: 'BUILD_FAILED',
      summary: `Workers Builds の結果が ${workersBuildStatus} であり、対象 SHA は本番環境へ未配信です`,
      historyPreserved: false,
    };
  }

  if (liveRunningSha === null) {
    if (workersBuildStatus === 'success') {
      return {
        postDeployStatus: '配信済み・未検証',
        reasonCode: 'WORKERS_SUCCESS_LIVE_SHA_UNVERIFIED',
        summary:
          'Workers Builds は成功していますが、公開 URL の稼働 SHA と観点 18 が未確認のため「配信済み・未検証」です',
        historyPreserved: false,
      };
    }
    return {
      postDeployStatus: '未配信',
      reasonCode: 'DELIVERY_UNKNOWN',
      summary:
        '本番環境への到達と稼働 SHA を確認できていないため「未配信」として扱います',
      historyPreserved: false,
    };
  }

  if (liveRunningSha !== targetSha) {
    if (
      liveShaRelation === 'newer' &&
      (workersBuildStatus === 'success' || workersBuildStatus === 'unknown')
    ) {
      return {
        postDeployStatus: '配信済み・未検証',
        reasonCode: 'SUPERSEDED_BY_NEWER_SHA',
        summary:
          '公開 URL では後続 SHA が稼働していますが、対象 SHA の未配信は断定できないため「配信済み・未検証」とします',
        historyPreserved: false,
      };
    }
    return {
      postDeployStatus: '未配信',
      reasonCode: 'DIFFERENT_SHA_RUNNING',
      summary:
        '公開 URL では別の SHA が稼働しているため、対象 SHA は「未配信」です',
      historyPreserved: false,
    };
  }

  if (viewpoint18Result === 'full_pass') {
    if (preReleaseDecision === '公開可能') {
      return {
        postDeployStatus: '公開確認済み',
        reasonCode: 'VERIFIED_PUBLISHED',
        summary:
          '公開前判定が「公開可能」であり、同一稼働 SHA で観点 18 の全項目に合格したため「公開確認済み」です',
        historyPreserved: false,
      };
    }
    return {
      postDeployStatus: '配信済み・未検証',
      reasonCode: 'HOLD_BLOCKS_VERIFIED_STATUS',
      summary:
        '観点 18 に合格しても公開前判定が「公開保留」のため「公開確認済み」にはせず「配信済み・未検証」を維持します',
      historyPreserved: false,
    };
  }

  return LIVE_MATCH_PENDING_CLASSIFICATIONS[viewpoint18Result];
}

/**
 * @param {LandedTarget} target
 * @param {TargetMetadata} [metadata]
 * @returns {string}
 */
export function renderReminderComment(target, metadata = {}) {
  const prNumber = target.kind === 'pr' ? target.prNumber : null;
  const workersBuildStatus = metadata.workersBuildStatus ?? 'unknown';
  const preReleaseDecision = metadata.preReleaseDecision ?? '未確認';
  const mergeCandidateSha = metadata.mergeCandidateSha ?? null;

  const targetRow =
    target.kind === 'pr'
      ? `| 対象 PR | #${target.prNumber}（${target.prTitle}） |`
      : `| 対象 PR | 特定不可（${target.reason}） |`;

  const mergeCandidateCell = mergeCandidateSha
    ? `\`${mergeCandidateSha}\``
    : '未取得（PR コメントまたは版ごとの公開判定記録で確認）';

  const lines = [
    formatReminderMarker(target.targetSha, prNumber),
    '## 配信後の公開環境確認（第 12 節・観点 18）リマインド',
    '',
    'このコミットが `main` へ取り込まれました。デプロイ後の公開 URL で `docs/release-checklist.md` 第 12 節（観点 18）を確認してください。',
    '',
    '| 項目 | 内容 |',
    '| --- | --- |',
    `| 確定 SHA | \`${target.targetSha}\` |`,
    targetRow,
    `| 統合候補 SHA | ${mergeCandidateCell} |`,
    `| ${WORKERS_BUILDS_CHECK_NAME} | ${WORKERS_BUILD_LABELS[workersBuildStatus]} |`,
    `| 公開前判定 | \`${preReleaseDecision}\` |`,
    '',
  ];

  if (preReleaseDecision === '公開保留') {
    lines.push(
      '> 注意: 公開前判定が `公開保留` の版は、観点 18 に合格しても `公開確認済み` にしません。`配信済み・未検証`（異常時は `配信済み・不合格`）として記録してください。',
      '',
    );
  } else if (preReleaseDecision === '未確認') {
    lines.push(
      '> 補足: 公開前判定が自動取得できていないため、PR コメントと版ごとの公開判定記録で確認してください。`公開保留` の版は観点 18 に合格しても `公開確認済み` にしません。',
      '',
    );
  }

  lines.push(
    '### 確認チェックリスト',
    '',
    `- [ ] 統合候補 SHA と確定 SHA（\`${target.targetSha}\`）の差分を確認し、差があれば影響を再判定して公開判定記録へ追記する（正本手順 5）。`,
    `- [ ] \`${WORKERS_BUILDS_CHECK_NAME}\` の結果と公開 URL の稼働 SHA を照合し、ビルド失敗・到達不明・別 SHA 稼働を切り分けて記録する（後続 SHA が稼働しているだけでは旧候補を \`未配信\` と断定しない）。`,
    '- [ ] ローカルとは独立したブラウザ環境（PC 幅・モバイル幅）で `docs/release-checklist.md` 第 12 節・観点 18 を実施する。影響箇所の重点確認のみでは `配信済み・未検証` とし、`公開前判定` が `公開可能` かつ同一稼働 SHA で全項目に合格した場合のみ `公開確認済み` へ更新する。異常や前回安定版への切り戻し時も、不合格だった候補 SHA は `配信済み・不合格` のまま履歴を保持する。',
    '',
    '確認結果はこのコメントを編集せず、新しいコメントおよび `docs/curriculum-verification-matrix.md` の様式に沿った公開判定記録へ追記してください。',
  );

  return lines.join('\n');
}

/** @returns {string} */
export function renderUnmatchedIssueBody() {
  return [
    UNMATCHED_ISSUE_MARKER,
    '## 目的',
    '',
    '`main` ブランチへ取り込まれたコミットのうち、マージ済み PR を特定できなかったコミット（直接 push、PR 紐付けなし、または PR 照会失敗）について、配信後の公開環境確認（`docs/release-checklist.md` 第 12 節・観点 18）を追跡する Issue です。',
    '',
    '## 運用ルール',
    '',
    '- 1 行目の管理マーカーは自動処理が識別するため削除しないでください。',
    '- 各コミットのリマインドコメントは編集せず、確認結果は新しいコメントまたは版ごとの公開判定記録へ追記してください。',
  ].join('\n');
}

/**
 * @param {readonly GitHubComment[]} comments
 * @param {string | null} trustedAuthor
 * @param {number | null} expectedPrNumber
 * @returns {Set<string>}
 */
function collectNotifiedShas(comments, trustedAuthor, expectedPrNumber) {
  /** @type {Set<string>} */
  const notified = new Set();
  if (trustedAuthor === null) return notified;

  for (const comment of comments) {
    if (comment.user?.login !== trustedAuthor) continue;
    const marker = parseReminderMarker(comment.body);
    if (!marker) continue;
    if (marker.pr !== expectedPrNumber) continue;
    notified.add(marker.sha);
  }
  return notified;
}

/**
 * @param {PlanPostDeployRemindersInput} input
 * @returns {ReminderAction[]}
 */
export function planPostDeployReminders({
  targets,
  commentsByPr,
  fallbackIssueCandidates,
  fallbackIssueComments,
  metadataBySha = {},
  botLogin = POST_DEPLOY_BOT_LOGIN,
}) {
  if (fallbackIssueCandidates.length > 1) {
    const numbers = fallbackIssueCandidates
      .map((issue) => `#${issue.number}`)
      .join(', ');
    return [
      {
        kind: 'fail',
        message: `管理マーカー付きの open な ${POST_DEPLOY_LABEL} Issue が複数あります（${numbers}）。1 件だけ残して再実行してください`,
      },
    ];
  }

  /** @type {ReminderAction[]} */
  const actions = [];
  /** @type {Map<number, Set<string>>} */
  const notifiedByPr = new Map();
  /** @type {Extract<LandedTarget, { kind: 'unmatched' }>[]} */
  const unmatchedTargets = [];
  const seenUnmatchedShas = new Set();

  for (const target of targets) {
    if (target.kind === 'unmatched') {
      if (seenUnmatchedShas.has(target.targetSha)) continue;
      seenUnmatchedShas.add(target.targetSha);
      unmatchedTargets.push(target);
      continue;
    }

    let notifiedShas = notifiedByPr.get(target.prNumber);
    if (!notifiedShas) {
      notifiedShas = collectNotifiedShas(
        commentsByPr[target.prNumber] ?? [],
        botLogin,
        target.prNumber,
      );
      notifiedByPr.set(target.prNumber, notifiedShas);
    }

    if (notifiedShas.has(target.targetSha)) continue;
    notifiedShas.add(target.targetSha);

    actions.push({
      kind: 'comment-pr',
      prNumber: target.prNumber,
      targetSha: target.targetSha,
      body: renderReminderComment(target, metadataBySha[target.targetSha]),
    });
  }

  if (unmatchedTargets.length === 0) return actions;

  const [fallbackIssue] = fallbackIssueCandidates;
  if (!fallbackIssue) {
    actions.push({
      kind: 'create-fallback-issue',
      title: UNMATCHED_ISSUE_TITLE,
      body: renderUnmatchedIssueBody(),
      notifications: unmatchedTargets.map((target) => ({
        targetSha: target.targetSha,
        body: renderReminderComment(target, metadataBySha[target.targetSha]),
      })),
    });
    return actions;
  }

  const notifiedUnmatched = collectNotifiedShas(
    fallbackIssueComments,
    fallbackIssue.user?.login ?? null,
    null,
  );

  for (const target of unmatchedTargets) {
    if (notifiedUnmatched.has(target.targetSha)) continue;
    actions.push({
      kind: 'comment-fallback-issue',
      issueNumber: fallbackIssue.number,
      targetSha: target.targetSha,
      body: renderReminderComment(target, metadataBySha[target.targetSha]),
    });
  }

  return actions;
}
