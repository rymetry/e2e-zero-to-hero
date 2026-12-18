/**
 * @typedef {{
 *   kind: 'issue-comment',
 *   commentId: number,
 *   evidenceIds: string[],
 *   authorLogin?: string,
 *   url: string,
 * }} IssueCommentEvidenceRef
 *
 * @typedef {{
 *   kind: 'independent-url',
 *   url: string,
 *   evidenceIds: string[],
 *   reuseReason: string,
 *   expired?: boolean,
 * }} IndependentUrlEvidenceRef
 *
 * @typedef {IssueCommentEvidenceRef | IndependentUrlEvidenceRef} EvidenceRef
 *
 * @typedef {'release' | 'early-merge'} ApprovalMode
 * @typedef {'active' | 'revoked' | 'invalidated'} ApprovalStatus
 *
 * @typedef {{
 *   prNumber: number,
 *   mode: ApprovalMode,
 *   status: ApprovalStatus,
 *   generation: number,
 *   holdGeneration: number,
 *   baseSha: string,
 *   headSha: string,
 *   mergeCandidateSha: string,
 *   approvedBy: string,
 *   approvedAt: string,
 *   reason: string,
 *   handoffRef: string,
 *   acknowledgesDeployment: boolean,
 *   decisionRecordUrl: string,
 *   evidenceRefs: EvidenceRef[],
 *   revokedAt: string | null,
 *   revokedBy: string | null,
 *   revocationReason: string | null,
 * }} ApprovalRecord
 *
 * @typedef {{
 *   active: boolean,
 *   generation: number,
 *   reason: string,
 *   updatedAt: string,
 *   updatedBy: string,
 *   handoffRef: string,
 * }} GlobalHoldState
 *
 * @typedef {{
 *   version: 1,
 *   generation: number,
 *   releaseOwners: string[],
 *   globalHold: GlobalHoldState,
 *   approvals: Record<string, ApprovalRecord>,
 * }} GateState
 *
 * @typedef {{ login: string, type?: string }} GitHubUser
 * @typedef {string | { name?: string }} GitHubLabel
 *
 * @typedef {{
 *   number: number,
 *   state: string,
 *   body: string | null,
 *   user: GitHubUser | null,
 *   labels: GitHubLabel[],
 *   pull_request?: object,
 *   html_url?: string,
 * }} LedgerIssue
 *
 * @typedef {{
 *   id: number,
 *   body: string,
 *   user: GitHubUser | null,
 *   expiredEvidenceIds?: string[],
 * }} PrComment
 *
 * @typedef {{
 *   number: number,
 *   state: string,
 *   merged: boolean,
 *   mergeable: boolean | null,
 *   baseSha: string | null,
 *   headSha: string | null,
 *   mergeCandidateSha: string | null,
 *   mergeCommitSha?: string | null,
 *   mergedAt?: string | null,
 * }} PrSnapshot
 *
 * @typedef {{
 *   state: string,
 *   context?: string,
 *   statuses?: Array<{ context?: string, state?: string }>,
 * }} ObservedStatus
 *
 * @typedef {
 *   | { type: 'hold-start', actor: string, timestamp: string, reason: string, handoffRef: string }
 *   | { type: 'hold-release', actor: string, timestamp: string, reason: string, handoffRef?: string }
 *   | {
 *       type: 'approve-release',
 *       actor: string,
 *       timestamp: string,
 *       prNumber: number,
 *       baseSha: string,
 *       headSha: string,
 *       mergeCandidateSha: string,
 *       reason: string,
 *       handoffRef?: string,
 *       acknowledgesDeployment?: boolean,
 *       decisionRecordUrl: string,
 *       evidenceRefs: EvidenceRef[],
 *     }
 *   | {
 *       type: 'approve-early-merge',
 *       actor: string,
 *       timestamp: string,
 *       prNumber: number,
 *       baseSha: string,
 *       headSha: string,
 *       mergeCandidateSha: string,
 *       reason: string,
 *       handoffRef: string,
 *       acknowledgesDeployment: boolean,
 *       decisionRecordUrl: string,
 *       evidenceRefs: EvidenceRef[],
 *     }
 *   | { type: 'revoke-pr', actor: string, timestamp: string, prNumber: number, reason: string }
 *   | { type: 'invalidate-pr', actor: string, timestamp: string, prNumber: number, reason: string }
 * } GateCommand
 *
 * @typedef {{
 *   type: GateCommand['type'],
 *   generation: number,
 *   holdGeneration: number,
 *   actor: string,
 *   timestamp: string,
 *   reason: string,
 *   prNumber?: number,
 *   handoffRef?: string,
 *   invalidatedPrNumbers?: number[],
 * }} AuditEntry
 *
 * @typedef {{ ok: true, nextState: GateState, auditEntry: AuditEntry }
 *   | { ok: false, code: string, message: string }} CommandResult
 *
 * @typedef {{
 *   allowed: boolean,
 *   commitState: 'success' | 'failure',
 *   code: string,
 *   description: string,
 *   skipPublish: boolean,
 *   alreadyMerged: boolean,
 *   generation?: number,
 *   mode?: ApprovalMode,
 * }} GateEvaluation
 *
 * @typedef {{
 *   outcome: 'rejected-confirmed' | 'already-merged' | 'rejection-unconfirmed',
 *   prNumber: number,
 *   requestedAt: string,
 *   rejectedConfirmedAt: string | null,
 *   alreadyMerged: boolean,
 *   mergeCommitSha: string | null,
 *   mergedAt: string | null,
 *   postDeployFollowUpRequired: boolean,
 *   observedState: string | null,
 * }} RevocationAudit
 */

export const LEDGER_MARKER = '<!-- release-gate:state -->';
export const LEDGER_LABEL = 'release-gate';
export const LEDGER_VERSION = 1;
export const DEFAULT_STATUS_CONTEXT = 'release-gate';
export const COMMIT_STATUS_DESCRIPTION_LIMIT = 140;

const FULL_SHA_PATTERN = /^[0-9a-f]{40}$/;
const JSON_FENCE_PATTERN = /^```json\r?\n([\s\S]*?)\r?\n```$/gm;
const HTML_COMMENT_PATTERN = /<!--[\s\S]*?-->/g;
const EXPIRED_EVIDENCE_PATTERN =
  /<!-- release-gate:evidence-expired ([^\s<>]+) -->/g;
const PLACEHOLDER_ONLY_PATTERN =
  /^(?:tbd|todo|wip|n\/a|pending|placeholder|確認中|後で追記|後で貼る|\.{2,}|-+)$/i;

/** @param {unknown} value */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @param {unknown} value */
function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/** @param {unknown} value */
function isNonNegativeInteger(value) {
  return Number.isInteger(value) && /** @type {number} */ (value) >= 0;
}

/** @param {unknown} value */
function isPositiveInteger(value) {
  return Number.isInteger(value) && /** @type {number} */ (value) >= 1;
}

/** @param {unknown} value */
export function isValidFullSha(value) {
  return typeof value === 'string' && FULL_SHA_PATTERN.test(value);
}

/** @param {unknown} value */
function isValidHttpsUrl(value) {
  if (typeof value !== 'string' || value.trim() !== value) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** @param {string | null | undefined} text */
function firstLine(text) {
  return typeof text === 'string' ? text.split(/\r?\n/, 1)[0] : undefined;
}

/** @param {string} text */
export function formatStatusDescription(text) {
  if (text.length <= COMMIT_STATUS_DESCRIPTION_LIMIT) return text;
  return `${text.slice(0, COMMIT_STATUS_DESCRIPTION_LIMIT - 3)}...`;
}

/** @param {unknown} value */
function isValidEvidenceIdList(value) {
  if (!Array.isArray(value) || value.length === 0) return false;
  return value.every(isNonEmptyString);
}

/** @param {unknown} ref */
export function isValidEvidenceRef(ref) {
  if (!isPlainObject(ref)) return false;
  if (ref.kind === 'issue-comment') {
    if (!isPositiveInteger(ref.commentId)) return false;
    if (!isValidEvidenceIdList(ref.evidenceIds)) return false;
    if (!isValidHttpsUrl(ref.url)) return false;
    if (ref.authorLogin !== undefined && !isNonEmptyString(ref.authorLogin)) {
      return false;
    }
    return true;
  }
  if (ref.kind === 'independent-url') {
    if (!isValidHttpsUrl(ref.url)) return false;
    if (!isValidEvidenceIdList(ref.evidenceIds)) return false;
    if (!isNonEmptyString(ref.reuseReason)) return false;
    if (ref.expired !== undefined && typeof ref.expired !== 'boolean') {
      return false;
    }
    return true;
  }
  return false;
}

/**
 * @param {EvidenceRef[]} refs
 * @returns {EvidenceRef[]}
 */
function cloneEvidenceRefs(refs) {
  return refs.map((ref) =>
    ref.kind === 'issue-comment'
      ? {
          kind: 'issue-comment',
          commentId: ref.commentId,
          evidenceIds: [...ref.evidenceIds],
          url: ref.url,
          ...(ref.authorLogin !== undefined
            ? { authorLogin: ref.authorLogin }
            : {}),
        }
      : {
          kind: 'independent-url',
          url: ref.url,
          evidenceIds: [...ref.evidenceIds],
          reuseReason: ref.reuseReason,
          ...(ref.expired !== undefined ? { expired: ref.expired } : {}),
        },
  );
}

/**
 * @param {string} key
 * @param {unknown} record
 * @param {number} stateGeneration
 * @param {number} holdGeneration
 */
function validateApprovalRecord(key, record, stateGeneration, holdGeneration) {
  if (!isPlainObject(record)) return '承認レコードがオブジェクトではありません';
  if (!isPositiveInteger(record.prNumber) || String(record.prNumber) !== key) {
    return `承認レコードのキー ${key} と prNumber が一致しません`;
  }
  if (record.mode !== 'release' && record.mode !== 'early-merge') {
    return `PR #${key} の mode が不正です`;
  }
  if (
    record.status !== 'active' &&
    record.status !== 'revoked' &&
    record.status !== 'invalidated'
  ) {
    return `PR #${key} の status が不正です`;
  }
  if (
    !isNonNegativeInteger(record.generation) ||
    record.generation > stateGeneration
  ) {
    return `PR #${key} の generation が不正です`;
  }
  if (
    !isNonNegativeInteger(record.holdGeneration) ||
    record.holdGeneration > holdGeneration
  ) {
    return `PR #${key} の holdGeneration が不正です`;
  }
  if (typeof record.acknowledgesDeployment !== 'boolean') {
    return `PR #${key} の acknowledgesDeployment が真偽値ではありません`;
  }
  if (typeof record.handoffRef !== 'string') {
    return `PR #${key} の handoffRef が文字列ではありません`;
  }
  if (!Array.isArray(record.evidenceRefs)) {
    return `PR #${key} の evidenceRefs が配列ではありません`;
  }

  if (record.status === 'active') {
    if (
      !isValidFullSha(record.baseSha) ||
      !isValidFullSha(record.headSha) ||
      !isValidFullSha(record.mergeCandidateSha)
    ) {
      return `PR #${key} の SHA が 40 桁の小文字 16 進ではありません`;
    }
    if (
      !isNonEmptyString(record.approvedBy) ||
      !isNonEmptyString(record.approvedAt) ||
      !isNonEmptyString(record.reason)
    ) {
      return `PR #${key} の承認メタデータが不足しています`;
    }
    if (!isValidHttpsUrl(record.decisionRecordUrl)) {
      return `PR #${key} の decisionRecordUrl が不正です`;
    }
    if (
      record.evidenceRefs.length === 0 ||
      !record.evidenceRefs.every(isValidEvidenceRef)
    ) {
      return `PR #${key} の evidenceRefs が不正です`;
    }
    if (
      record.revokedAt !== null ||
      record.revokedBy !== null ||
      record.revocationReason !== null
    ) {
      return `PR #${key} が active なのに取り消し情報が入っています`;
    }
    return null;
  }

  for (const shaField of ['baseSha', 'headSha', 'mergeCandidateSha']) {
    const val = record[shaField];
    if (val !== '' && !isValidFullSha(val)) {
      return `PR #${key} の ${shaField} が不正です`;
    }
  }
  if (
    typeof record.approvedBy !== 'string' ||
    typeof record.approvedAt !== 'string' ||
    typeof record.reason !== 'string' ||
    typeof record.decisionRecordUrl !== 'string'
  ) {
    return `PR #${key} の承認項目が文字列ではありません`;
  }
  if (!record.evidenceRefs.every(isValidEvidenceRef)) {
    return `PR #${key} の evidenceRefs に不正な要素があります`;
  }
  if (
    !isNonEmptyString(record.revokedAt) ||
    !isNonEmptyString(record.revokedBy) ||
    !isNonEmptyString(record.revocationReason)
  ) {
    return `PR #${key} の取り消しメタデータが不足しています`;
  }
  return null;
}

/**
 * @param {unknown} value
 * @returns {{ ok: true } | { ok: false, message: string }}
 */
export function validateGateState(value) {
  if (!isPlainObject(value)) {
    return { ok: false, message: '台帳状態がオブジェクトではありません' };
  }
  if (value.version !== LEDGER_VERSION) {
    return { ok: false, message: '台帳の version が未対応です' };
  }
  if (!isNonNegativeInteger(value.generation)) {
    return { ok: false, message: '台帳の generation が非負整数ではありません' };
  }
  if (
    !Array.isArray(value.releaseOwners) ||
    value.releaseOwners.length === 0 ||
    !value.releaseOwners.every(isNonEmptyString) ||
    new Set(value.releaseOwners).size !== value.releaseOwners.length
  ) {
    return { ok: false, message: 'releaseOwners が不正です' };
  }
  if (!isPlainObject(value.globalHold)) {
    return { ok: false, message: 'globalHold がオブジェクトではありません' };
  }
  const hold = value.globalHold;
  if (typeof hold.active !== 'boolean') {
    return { ok: false, message: 'globalHold.active が真偽値ではありません' };
  }
  if (!isNonNegativeInteger(hold.generation)) {
    return {
      ok: false,
      message: 'globalHold.generation が非負整数ではありません',
    };
  }
  if (
    !isNonEmptyString(hold.reason) ||
    !isNonEmptyString(hold.updatedAt) ||
    !isNonEmptyString(hold.updatedBy)
  ) {
    return { ok: false, message: 'globalHold の更新情報が不足しています' };
  }
  if (typeof hold.handoffRef !== 'string') {
    return {
      ok: false,
      message: 'globalHold.handoffRef が文字列ではありません',
    };
  }
  if (hold.active && !isNonEmptyString(hold.handoffRef)) {
    return {
      ok: false,
      message: '保留中は globalHold.handoffRef が必須です',
    };
  }
  if (!isPlainObject(value.approvals)) {
    return { ok: false, message: 'approvals がオブジェクトではありません' };
  }
  for (const [key, record] of Object.entries(value.approvals)) {
    const error = validateApprovalRecord(
      key,
      record,
      value.generation,
      hold.generation,
    );
    if (error) return { ok: false, message: error };
  }
  return { ok: true };
}

/**
 * @param {string[]} releaseOwners
 * @returns {string[]}
 */
export function allowedStateAuthors(releaseOwners) {
  return [
    ...new Set([
      'github-actions[bot]',
      ...releaseOwners.filter(isNonEmptyString),
    ]),
  ];
}

/**
 * @param {{
 *   releaseOwners: string[],
 *   reason: string,
 *   handoffRef: string,
 *   updatedBy: string,
 *   updatedAt: string,
 * }} input
 * @returns {{ ok: true, state: GateState } | { ok: false, code: string, message: string }}
 */
export function createInitialState({
  releaseOwners,
  reason,
  handoffRef,
  updatedBy,
  updatedAt,
}) {
  if (
    !Array.isArray(releaseOwners) ||
    releaseOwners.length === 0 ||
    !releaseOwners.every(isNonEmptyString) ||
    new Set(releaseOwners).size !== releaseOwners.length
  ) {
    return {
      ok: false,
      code: 'INVALID_RELEASE_OWNERS',
      message:
        'releaseOwners には重複のない 1 件以上のログイン名を指定してください',
    };
  }
  if (!releaseOwners.includes(updatedBy)) {
    return {
      ok: false,
      code: 'UNAUTHORIZED_ACTOR',
      message: `${updatedBy} は releaseOwners に含まれていません`,
    };
  }
  if (!isNonEmptyString(reason)) {
    return { ok: false, code: 'REASON_REQUIRED', message: 'reason が必要です' };
  }
  if (!isNonEmptyString(handoffRef)) {
    return {
      ok: false,
      code: 'HANDOFF_REF_REQUIRED',
      message: 'handoffRef が必要です',
    };
  }
  if (!isNonEmptyString(updatedAt)) {
    return {
      ok: false,
      code: 'INVALID_TIMESTAMP',
      message: 'updatedAt が必要です',
    };
  }
  /** @type {GateState} */
  const state = {
    version: LEDGER_VERSION,
    generation: 1,
    releaseOwners: [...releaseOwners],
    globalHold: {
      active: true,
      generation: 1,
      reason: reason.trim(),
      updatedAt,
      updatedBy,
      handoffRef: handoffRef.trim(),
    },
    approvals: {},
  };
  return { ok: true, state };
}

/**
 * @param {GateState} state
 * @returns {string}
 */
export function renderLedgerBody(state) {
  const activeCount = Object.values(state.approvals).filter(
    (entry) => entry.status === 'active',
  ).length;
  const holdText = state.globalHold.active ? '保留中' : '解除済み';
  return [
    LEDGER_MARKER,
    '# Release Gate Ledger',
    '',
    `- 状態: ${holdText}（holdGeneration: ${state.globalHold.generation}）`,
    `- 世代: ${state.generation}`,
    `- 有効な承認数: ${activeCount}`,
    `- 最終更新: ${state.globalHold.updatedAt} (${state.globalHold.updatedBy})`,
    '',
    '```json',
    JSON.stringify(state, null, 2),
    '```',
  ].join('\n');
}

/**
 * @param {string | null | undefined} body
 * @returns {{ ok: true, state: GateState } | { ok: false, code: string, message: string }}
 */
export function parseLedgerBody(body) {
  if (typeof body !== 'string' || firstLine(body) !== LEDGER_MARKER) {
    return {
      ok: false,
      code: 'INVALID_LEDGER_MARKER',
      message: '台帳 Issue の 1 行目が管理マーカーと一致しません',
    };
  }
  const matches = [...body.matchAll(JSON_FENCE_PATTERN)];
  if (matches.length !== 1) {
    return {
      ok: false,
      code: 'INVALID_LEDGER_FORMAT',
      message: `台帳本文の json コードブロックが 1 件ではありません（${matches.length} 件）`,
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(matches[0][1]);
  } catch {
    return {
      ok: false,
      code: 'INVALID_LEDGER_JSON',
      message: '台帳本文の JSON を解釈できません',
    };
  }
  const validation = validateGateState(parsed);
  if (!validation.ok) {
    return {
      ok: false,
      code: 'INVALID_LEDGER_SCHEMA',
      message: validation.message,
    };
  }
  return { ok: true, state: /** @type {GateState} */ (parsed) };
}

/** @param {GitHubLabel[] | undefined} labels */
function hasLedgerLabel(labels) {
  if (!Array.isArray(labels)) return false;
  return labels.some(
    (label) =>
      (typeof label === 'string' ? label : label?.name) === LEDGER_LABEL,
  );
}

/**
 * @template {LedgerIssue} T
 * @param {T[]} issues
 * @param {string[]} allowedAuthors
 * @returns {T[]}
 */
export function findLedgerIssues(issues, allowedAuthors) {
  const authorSet = new Set(allowedAuthors.filter(isNonEmptyString));
  return issues.filter(
    (issue) =>
      !issue.pull_request &&
      issue.state === 'open' &&
      hasLedgerLabel(issue.labels) &&
      firstLine(issue.body) === LEDGER_MARKER &&
      typeof issue.user?.login === 'string' &&
      authorSet.has(issue.user.login),
  );
}

/**
 * @template {LedgerIssue} T
 * @param {T[]} issues
 * @param {string[]} allowedAuthors
 * @returns {{ ok: true, issue: T, state: GateState }
 *   | { ok: false, code: string, message: string, issueNumbers?: number[] }}
 */
export function resolveLedgerState(issues, allowedAuthors) {
  const candidates = findLedgerIssues(issues, allowedAuthors);
  if (candidates.length === 0) {
    return {
      ok: false,
      code: 'LEDGER_NOT_FOUND',
      message: '有効な Release Gate 台帳 Issue が見つかりません',
    };
  }
  if (candidates.length > 1) {
    const issueNumbers = candidates.map((issue) => issue.number);
    return {
      ok: false,
      code: 'MULTIPLE_LEDGERS',
      message: `Release Gate 台帳 Issue が複数あります（${issueNumbers.map((num) => `#${num}`).join(', ')}）`,
      issueNumbers,
    };
  }
  const [ledgerIssue] = candidates;
  const parsed = parseLedgerBody(ledgerIssue.body);
  if (!parsed.ok) return parsed;

  const stateAuthors = allowedStateAuthors(parsed.state.releaseOwners);
  if (!ledgerIssue.user || !stateAuthors.includes(ledgerIssue.user.login)) {
    return {
      ok: false,
      code: 'UNAUTHORIZED_LEDGER_AUTHOR',
      message: '台帳 Issue の作成者が許可リストに含まれていません',
    };
  }
  return { ok: true, issue: ledgerIssue, state: parsed.state };
}

/**
 * @param {GateState} state
 * @param {GateCommand} command
 * @returns {CommandResult}
 */
export function applyGateCommand(state, command) {
  const stateCheck = validateGateState(state);
  if (!stateCheck.ok) {
    return { ok: false, code: 'INVALID_STATE', message: stateCheck.message };
  }
  if (!isPlainObject(command)) {
    return {
      ok: false,
      code: 'UNKNOWN_COMMAND',
      message: 'コマンドがオブジェクトではありません',
    };
  }
  if (
    !isNonEmptyString(command.actor) ||
    !state.releaseOwners.includes(command.actor)
  ) {
    return {
      ok: false,
      code: 'UNAUTHORIZED_ACTOR',
      message: '操作実行者が releaseOwners に含まれていません',
    };
  }
  if (!isNonEmptyString(command.timestamp)) {
    return {
      ok: false,
      code: 'INVALID_TIMESTAMP',
      message: 'timestamp が必要です',
    };
  }

  const nextGeneration = state.generation + 1;
  const actor = command.actor;
  const timestamp = command.timestamp;

  if (command.type === 'hold-start') {
    if (!isNonEmptyString(command.reason)) {
      return {
        ok: false,
        code: 'REASON_REQUIRED',
        message: '保留開始の理由（reason）が必要です',
      };
    }
    if (!isNonEmptyString(command.handoffRef)) {
      return {
        ok: false,
        code: 'HANDOFF_REF_REQUIRED',
        message: '保留開始の引き継ぎ参照（handoffRef）が必要です',
      };
    }
    const nextHoldGeneration = state.globalHold.generation + 1;
    /** @type {Record<string, ApprovalRecord>} */
    const nextApprovals = {};
    /** @type {number[]} */
    const invalidatedPrNumbers = [];
    for (const [key, record] of Object.entries(state.approvals)) {
      if (record.status === 'active') {
        invalidatedPrNumbers.push(record.prNumber);
        nextApprovals[key] = {
          ...record,
          evidenceRefs: cloneEvidenceRefs(record.evidenceRefs),
          status: 'invalidated',
          generation: nextGeneration,
          revokedAt: timestamp,
          revokedBy: actor,
          revocationReason: 'global-hold-started',
        };
      } else {
        nextApprovals[key] = {
          ...record,
          evidenceRefs: cloneEvidenceRefs(record.evidenceRefs),
        };
      }
    }
    const reason = command.reason.trim();
    const handoffRef = command.handoffRef.trim();
    /** @type {GateState} */
    const nextState = {
      version: LEDGER_VERSION,
      generation: nextGeneration,
      releaseOwners: [...state.releaseOwners],
      globalHold: {
        active: true,
        generation: nextHoldGeneration,
        reason,
        updatedAt: timestamp,
        updatedBy: actor,
        handoffRef,
      },
      approvals: nextApprovals,
    };
    return {
      ok: true,
      nextState,
      auditEntry: {
        type: 'hold-start',
        generation: nextGeneration,
        holdGeneration: nextHoldGeneration,
        actor,
        timestamp,
        reason,
        handoffRef,
        invalidatedPrNumbers,
      },
    };
  }

  if (command.type === 'hold-release') {
    if (!isNonEmptyString(command.reason)) {
      return {
        ok: false,
        code: 'REASON_REQUIRED',
        message: '保留解除の理由（reason）が必要です',
      };
    }
    const nextHoldGeneration = state.globalHold.generation + 1;
    /** @type {Record<string, ApprovalRecord>} */
    const nextApprovals = {};
    /** @type {number[]} */
    const invalidatedPrNumbers = [];
    for (const [key, record] of Object.entries(state.approvals)) {
      if (record.status === 'active') {
        invalidatedPrNumbers.push(record.prNumber);
        nextApprovals[key] = {
          ...record,
          evidenceRefs: cloneEvidenceRefs(record.evidenceRefs),
          status: 'invalidated',
          generation: nextGeneration,
          revokedAt: timestamp,
          revokedBy: actor,
          revocationReason: 'global-hold-released',
        };
      } else {
        nextApprovals[key] = {
          ...record,
          evidenceRefs: cloneEvidenceRefs(record.evidenceRefs),
        };
      }
    }
    const reason = command.reason.trim();
    const handoffRef =
      typeof command.handoffRef === 'string'
        ? command.handoffRef.trim()
        : state.globalHold.handoffRef;
    /** @type {GateState} */
    const nextState = {
      version: LEDGER_VERSION,
      generation: nextGeneration,
      releaseOwners: [...state.releaseOwners],
      globalHold: {
        active: false,
        generation: nextHoldGeneration,
        reason,
        updatedAt: timestamp,
        updatedBy: actor,
        handoffRef,
      },
      approvals: nextApprovals,
    };
    return {
      ok: true,
      nextState,
      auditEntry: {
        type: 'hold-release',
        generation: nextGeneration,
        holdGeneration: nextHoldGeneration,
        actor,
        timestamp,
        reason,
        handoffRef,
        invalidatedPrNumbers,
      },
    };
  }

  if (command.type === 'approve-release') {
    if (state.globalHold.active) {
      return {
        ok: false,
        code: 'GLOBAL_HOLD_ACTIVE',
        message: '公開保留中は approve-release を実行できません',
      };
    }
    if (!isPositiveInteger(command.prNumber)) {
      return {
        ok: false,
        code: 'INVALID_PR_NUMBER',
        message: '正の整数の prNumber が必要です',
      };
    }
    if (!isValidFullSha(command.baseSha)) {
      return {
        ok: false,
        code: 'INVALID_BASE_SHA',
        message: 'baseSha は 40 桁の小文字 16 進 SHA で指定してください',
      };
    }
    if (!isValidFullSha(command.headSha)) {
      return {
        ok: false,
        code: 'INVALID_HEAD_SHA',
        message: 'headSha は 40 桁の小文字 16 進 SHA で指定してください',
      };
    }
    if (!isValidFullSha(command.mergeCandidateSha)) {
      return {
        ok: false,
        code: 'INVALID_MERGE_CANDIDATE_SHA',
        message:
          'mergeCandidateSha は 40 桁の小文字 16 進 SHA で指定してください',
      };
    }
    if (!isNonEmptyString(command.reason)) {
      return {
        ok: false,
        code: 'REASON_REQUIRED',
        message: '承認理由（reason）が必要です',
      };
    }
    if (!isValidHttpsUrl(command.decisionRecordUrl)) {
      return {
        ok: false,
        code: 'INVALID_DECISION_RECORD_URL',
        message: 'decisionRecordUrl は https URL で指定してください',
      };
    }
    if (
      !Array.isArray(command.evidenceRefs) ||
      command.evidenceRefs.length === 0 ||
      !command.evidenceRefs.every(isValidEvidenceRef)
    ) {
      return {
        ok: false,
        code: 'INVALID_EVIDENCE_REFS',
        message: '1 件以上の有効な evidenceRefs が必要です',
      };
    }
    const reason = command.reason.trim();
    const handoffRef =
      typeof command.handoffRef === 'string' ? command.handoffRef.trim() : '';
    /** @type {ApprovalRecord} */
    const approval = {
      prNumber: command.prNumber,
      mode: 'release',
      status: 'active',
      generation: nextGeneration,
      holdGeneration: state.globalHold.generation,
      baseSha: command.baseSha,
      headSha: command.headSha,
      mergeCandidateSha: command.mergeCandidateSha,
      approvedBy: actor,
      approvedAt: timestamp,
      reason,
      handoffRef,
      acknowledgesDeployment: command.acknowledgesDeployment === true,
      decisionRecordUrl: command.decisionRecordUrl,
      evidenceRefs: cloneEvidenceRefs(command.evidenceRefs),
      revokedAt: null,
      revokedBy: null,
      revocationReason: null,
    };
    /** @type {GateState} */
    const nextState = {
      version: LEDGER_VERSION,
      generation: nextGeneration,
      releaseOwners: [...state.releaseOwners],
      globalHold: { ...state.globalHold },
      approvals: {
        ...cloneApprovals(state.approvals),
        [String(command.prNumber)]: approval,
      },
    };
    return {
      ok: true,
      nextState,
      auditEntry: {
        type: 'approve-release',
        generation: nextGeneration,
        holdGeneration: state.globalHold.generation,
        actor,
        timestamp,
        reason,
        prNumber: command.prNumber,
      },
    };
  }

  if (command.type === 'approve-early-merge') {
    if (!state.globalHold.active) {
      return {
        ok: false,
        code: 'GLOBAL_HOLD_NOT_ACTIVE',
        message: '公開保留中でないため approve-early-merge を実行できません',
      };
    }
    if (!isPositiveInteger(command.prNumber)) {
      return {
        ok: false,
        code: 'INVALID_PR_NUMBER',
        message: '正の整数の prNumber が必要です',
      };
    }
    if (!isValidFullSha(command.baseSha)) {
      return {
        ok: false,
        code: 'INVALID_BASE_SHA',
        message: 'baseSha は 40 桁の小文字 16 進 SHA で指定してください',
      };
    }
    if (!isValidFullSha(command.headSha)) {
      return {
        ok: false,
        code: 'INVALID_HEAD_SHA',
        message: 'headSha は 40 桁の小文字 16 進 SHA で指定してください',
      };
    }
    if (!isValidFullSha(command.mergeCandidateSha)) {
      return {
        ok: false,
        code: 'INVALID_MERGE_CANDIDATE_SHA',
        message:
          'mergeCandidateSha は 40 桁の小文字 16 進 SHA で指定してください',
      };
    }
    if (!isNonEmptyString(command.reason)) {
      return {
        ok: false,
        code: 'REASON_REQUIRED',
        message: '早期マージ承認の理由（reason）が必要です',
      };
    }
    if (!isNonEmptyString(command.handoffRef)) {
      return {
        ok: false,
        code: 'HANDOFF_REF_REQUIRED',
        message: '早期マージ承認の引き継ぎ参照（handoffRef）が必要です',
      };
    }
    if (command.acknowledgesDeployment !== true) {
      return {
        ok: false,
        code: 'DEPLOYMENT_ACK_REQUIRED',
        message:
          'デプロイ反映への明示同意（acknowledgesDeployment=true）が必要です',
      };
    }
    if (!isValidHttpsUrl(command.decisionRecordUrl)) {
      return {
        ok: false,
        code: 'INVALID_DECISION_RECORD_URL',
        message: 'decisionRecordUrl は https URL で指定してください',
      };
    }
    if (
      !Array.isArray(command.evidenceRefs) ||
      command.evidenceRefs.length === 0 ||
      !command.evidenceRefs.every(isValidEvidenceRef)
    ) {
      return {
        ok: false,
        code: 'INVALID_EVIDENCE_REFS',
        message: '1 件以上の有効な evidenceRefs が必要です',
      };
    }
    const reason = command.reason.trim();
    const handoffRef = command.handoffRef.trim();
    /** @type {ApprovalRecord} */
    const approval = {
      prNumber: command.prNumber,
      mode: 'early-merge',
      status: 'active',
      generation: nextGeneration,
      holdGeneration: state.globalHold.generation,
      baseSha: command.baseSha,
      headSha: command.headSha,
      mergeCandidateSha: command.mergeCandidateSha,
      approvedBy: actor,
      approvedAt: timestamp,
      reason,
      handoffRef,
      acknowledgesDeployment: true,
      decisionRecordUrl: command.decisionRecordUrl,
      evidenceRefs: cloneEvidenceRefs(command.evidenceRefs),
      revokedAt: null,
      revokedBy: null,
      revocationReason: null,
    };
    /** @type {GateState} */
    const nextState = {
      version: LEDGER_VERSION,
      generation: nextGeneration,
      releaseOwners: [...state.releaseOwners],
      globalHold: { ...state.globalHold },
      approvals: {
        ...cloneApprovals(state.approvals),
        [String(command.prNumber)]: approval,
      },
    };
    return {
      ok: true,
      nextState,
      auditEntry: {
        type: 'approve-early-merge',
        generation: nextGeneration,
        holdGeneration: state.globalHold.generation,
        actor,
        timestamp,
        reason,
        handoffRef,
        prNumber: command.prNumber,
      },
    };
  }

  if (command.type === 'revoke-pr') {
    if (!isPositiveInteger(command.prNumber)) {
      return {
        ok: false,
        code: 'INVALID_PR_NUMBER',
        message: '正の整数の prNumber が必要です',
      };
    }
    if (!isNonEmptyString(command.reason)) {
      return {
        ok: false,
        code: 'REASON_REQUIRED',
        message: '取り消し理由（reason）が必要です',
      };
    }
    const key = String(command.prNumber);
    const existing = state.approvals[key];
    const reason = command.reason.trim();
    /** @type {ApprovalRecord} */
    const revokedRecord = existing
      ? {
          ...existing,
          evidenceRefs: cloneEvidenceRefs(existing.evidenceRefs),
          status: 'revoked',
          generation: nextGeneration,
          revokedAt: timestamp,
          revokedBy: actor,
          revocationReason: reason,
        }
      : {
          prNumber: command.prNumber,
          mode: state.globalHold.active ? 'early-merge' : 'release',
          status: 'revoked',
          generation: nextGeneration,
          holdGeneration: state.globalHold.generation,
          baseSha: '',
          headSha: '',
          mergeCandidateSha: '',
          approvedBy: '',
          approvedAt: '',
          reason: '',
          handoffRef: '',
          acknowledgesDeployment: false,
          decisionRecordUrl: '',
          evidenceRefs: [],
          revokedAt: timestamp,
          revokedBy: actor,
          revocationReason: reason,
        };
    /** @type {GateState} */
    const nextState = {
      version: LEDGER_VERSION,
      generation: nextGeneration,
      releaseOwners: [...state.releaseOwners],
      globalHold: { ...state.globalHold },
      approvals: {
        ...cloneApprovals(state.approvals),
        [key]: revokedRecord,
      },
    };
    return {
      ok: true,
      nextState,
      auditEntry: {
        type: 'revoke-pr',
        generation: nextGeneration,
        holdGeneration: state.globalHold.generation,
        actor,
        timestamp,
        reason,
        prNumber: command.prNumber,
      },
    };
  }

  if (command.type === 'invalidate-pr') {
    if (!isPositiveInteger(command.prNumber)) {
      return {
        ok: false,
        code: 'INVALID_PR_NUMBER',
        message: '正の整数の prNumber が必要です',
      };
    }
    if (!isNonEmptyString(command.reason)) {
      return {
        ok: false,
        code: 'REASON_REQUIRED',
        message: '失効理由（reason）が必要です',
      };
    }
    const key = String(command.prNumber);
    const existing = state.approvals[key];
    if (existing?.status !== 'active') {
      return {
        ok: false,
        code: 'NO_ACTIVE_APPROVAL',
        message: `PR #${command.prNumber} に有効な承認がありません`,
      };
    }
    const reason = command.reason.trim();
    /** @type {GateState} */
    const nextState = {
      version: LEDGER_VERSION,
      generation: nextGeneration,
      releaseOwners: [...state.releaseOwners],
      globalHold: { ...state.globalHold },
      approvals: {
        ...cloneApprovals(state.approvals),
        [key]: {
          ...existing,
          evidenceRefs: cloneEvidenceRefs(existing.evidenceRefs),
          status: 'invalidated',
          generation: nextGeneration,
          revokedAt: timestamp,
          revokedBy: actor,
          revocationReason: reason,
        },
      },
    };
    return {
      ok: true,
      nextState,
      auditEntry: {
        type: 'invalidate-pr',
        generation: nextGeneration,
        holdGeneration: state.globalHold.generation,
        actor,
        timestamp,
        reason,
        prNumber: command.prNumber,
      },
    };
  }

  return {
    ok: false,
    code: 'UNKNOWN_COMMAND',
    message: `未対応のコマンドです: ${String(/** @type {{ type?: unknown }} */ (command).type)}`,
  };
}

/**
 * @param {Record<string, ApprovalRecord>} approvals
 * @returns {Record<string, ApprovalRecord>}
 */
function cloneApprovals(approvals) {
  /** @type {Record<string, ApprovalRecord>} */
  const cloned = {};
  for (const [key, record] of Object.entries(approvals)) {
    cloned[key] = {
      ...record,
      evidenceRefs: cloneEvidenceRefs(record.evidenceRefs),
    };
  }
  return cloned;
}

/** @param {GitHubUser | null | undefined} user */
function isBotUser(user) {
  if (!user || !isNonEmptyString(user.login)) return true;
  return user.type === 'Bot' || user.login.endsWith('[bot]');
}

/**
 * @param {EvidenceRef[]} evidenceRefs
 * @param {PrComment[]} prComments
 * @param {string[]} allowedEvidenceAuthors
 * @returns {{ ok: true } | { ok: false, code: string, message: string }}
 */
export function verifyEvidenceRefs(
  evidenceRefs,
  prComments,
  allowedEvidenceAuthors,
) {
  if (!Array.isArray(evidenceRefs) || evidenceRefs.length === 0) {
    return {
      ok: false,
      code: 'EVIDENCE_MISSING',
      message: '証跡参照が指定されていません',
    };
  }
  const commentsById = new Map(
    prComments.map((comment) => [comment.id, comment]),
  );
  const allowedAuthors = new Set(
    allowedEvidenceAuthors.filter(isNonEmptyString),
  );

  for (const ref of evidenceRefs) {
    if (!isValidEvidenceRef(ref)) {
      return {
        ok: false,
        code: 'EVIDENCE_MISSING',
        message: '証跡参照の形式が不正です',
      };
    }
    if (ref.kind === 'independent-url') {
      if (ref.expired === true) {
        return {
          ok: false,
          code: 'EVIDENCE_EXPIRED',
          message: `独立 URL 証跡が失効しています: ${ref.url}`,
        };
      }
      continue;
    }

    const comment = commentsById.get(ref.commentId);
    if (!comment) {
      return {
        ok: false,
        code: 'EVIDENCE_COMMENT_MISSING',
        message: `証跡コメント #${ref.commentId} が見つかりません`,
      };
    }
    if (isBotUser(comment.user) || !allowedAuthors.has(comment.user.login)) {
      return {
        ok: false,
        code: 'EVIDENCE_UNAUTHORIZED_AUTHOR',
        message: `証跡コメント #${ref.commentId} の投稿者が許可されていません`,
      };
    }
    if (
      ref.authorLogin !== undefined &&
      comment.user.login !== ref.authorLogin
    ) {
      return {
        ok: false,
        code: 'EVIDENCE_UNAUTHORIZED_AUTHOR',
        message: `証跡コメント #${ref.commentId} の投稿者が承認時の記録と一致しません`,
      };
    }

    const body = typeof comment.body === 'string' ? comment.body : '';
    const expiredIds = new Set(
      Array.isArray(comment.expiredEvidenceIds)
        ? comment.expiredEvidenceIds
        : [],
    );
    for (const match of body.matchAll(EXPIRED_EVIDENCE_PATTERN)) {
      expiredIds.add(match[1]);
    }
    const visibleBody = body.replace(HTML_COMMENT_PATTERN, '').trim();
    if (
      visibleBody.length === 0 ||
      PLACEHOLDER_ONLY_PATTERN.test(visibleBody)
    ) {
      return {
        ok: false,
        code: 'EVIDENCE_MISSING',
        message: `証跡コメント #${ref.commentId} の本文が空または仮置きです`,
      };
    }
    for (const evidenceId of ref.evidenceIds) {
      if (expiredIds.has(evidenceId)) {
        return {
          ok: false,
          code: 'EVIDENCE_EXPIRED',
          message: `証跡 ${evidenceId} は失効済みです`,
        };
      }
      if (!visibleBody.includes(evidenceId)) {
        return {
          ok: false,
          code: 'EVIDENCE_MISSING',
          message: `証跡コメント #${ref.commentId} に ${evidenceId} が含まれていません`,
        };
      }
    }
  }
  return { ok: true };
}

/**
 * @param {string} code
 * @param {string} detail
 * @param {{ skipPublish?: boolean, alreadyMerged?: boolean }} [extra]
 * @returns {GateEvaluation}
 */
function failureEvaluation(code, detail, extra = {}) {
  return {
    allowed: false,
    commitState: 'failure',
    code,
    description: formatStatusDescription(`${code}: ${detail}`),
    skipPublish: extra.skipPublish === true,
    alreadyMerged: extra.alreadyMerged === true,
  };
}

/**
 * @param {{
 *   state: GateState | null | undefined,
 *   pr: PrSnapshot | null | undefined,
 *   comments: PrComment[],
 *   allowedEvidenceAuthors: string[],
 *   expectedGeneration?: number,
 * }} input
 * @returns {GateEvaluation}
 */
export function evaluatePrGate({
  state,
  pr,
  comments,
  allowedEvidenceAuthors,
  expectedGeneration,
}) {
  const stateCheck = validateGateState(state);
  if (!stateCheck.ok) {
    return failureEvaluation('STATE_UNAVAILABLE', stateCheck.message);
  }
  const validState = /** @type {GateState} */ (state);

  if (
    expectedGeneration !== undefined &&
    validState.generation !== expectedGeneration
  ) {
    return failureEvaluation(
      'STALE_GENERATION',
      `expected=${expectedGeneration} live=${validState.generation}`,
      { skipPublish: true },
    );
  }

  if (pr?.state !== 'open' || pr.merged === true) {
    return failureEvaluation(
      'PR_ALREADY_MERGED_OR_CLOSED',
      pr?.merged === true ? 'PR はマージ済みです' : 'PR は open ではありません',
      { alreadyMerged: pr?.merged === true },
    );
  }

  if (
    !isValidFullSha(pr.baseSha) ||
    !isValidFullSha(pr.headSha) ||
    !isValidFullSha(pr.mergeCandidateSha) ||
    pr.mergeable === false
  ) {
    return failureEvaluation(
      'MERGE_CANDIDATE_UNAVAILABLE',
      'base/head/mergeCandidate SHA または mergeable 状態が未確定です',
    );
  }

  const approval = validState.approvals[String(pr.number)];
  if (!approval) {
    return failureEvaluation(
      'NO_ACTIVE_APPROVAL',
      `gen=${validState.generation} PR #${pr.number} は未承認です`,
    );
  }
  if (approval.status === 'revoked') {
    return failureEvaluation(
      'APPROVAL_REVOKED',
      `gen=${validState.generation} 承認は取り消されました`,
    );
  }
  if (approval.status === 'invalidated') {
    return failureEvaluation(
      'APPROVAL_INVALIDATED',
      `gen=${validState.generation} 承認は失効しました`,
    );
  }

  if (validState.globalHold.active) {
    if (approval.mode !== 'early-merge') {
      return failureEvaluation(
        'BLOCKED_BY_GLOBAL_HOLD',
        `gen=${validState.generation} 公開保留中のため停止しています`,
      );
    }
    if (approval.holdGeneration !== validState.globalHold.generation) {
      return failureEvaluation(
        'STALE_HOLD_GENERATION',
        `approval=${approval.holdGeneration} current=${validState.globalHold.generation}`,
      );
    }
    if (
      approval.acknowledgesDeployment !== true ||
      !isNonEmptyString(approval.handoffRef) ||
      !isNonEmptyString(approval.reason)
    ) {
      return failureEvaluation(
        'BLOCKED_BY_GLOBAL_HOLD',
        '早期マージ承認の必須条件が不足しています',
      );
    }
  } else {
    if (approval.mode !== 'release') {
      return failureEvaluation(
        'INVALID_APPROVAL_MODE',
        `保留解除後は release 承認が必要です（mode=${approval.mode}）`,
      );
    }
    if (approval.holdGeneration !== validState.globalHold.generation) {
      return failureEvaluation(
        'STALE_HOLD_GENERATION',
        `approval=${approval.holdGeneration} current=${validState.globalHold.generation}`,
      );
    }
  }

  if (approval.baseSha !== pr.baseSha) {
    return failureEvaluation(
      'BASE_SHA_MISMATCH',
      `approved=${approval.baseSha.slice(0, 7)} live=${pr.baseSha.slice(0, 7)}`,
    );
  }
  if (approval.headSha !== pr.headSha) {
    return failureEvaluation(
      'HEAD_SHA_MISMATCH',
      `approved=${approval.headSha.slice(0, 7)} live=${pr.headSha.slice(0, 7)}`,
    );
  }
  if (approval.mergeCandidateSha !== pr.mergeCandidateSha) {
    return failureEvaluation(
      'MERGE_CANDIDATE_MISMATCH',
      `approved=${approval.mergeCandidateSha.slice(0, 7)} live=${pr.mergeCandidateSha.slice(0, 7)}`,
    );
  }

  const evidenceResult = verifyEvidenceRefs(
    approval.evidenceRefs,
    comments,
    allowedEvidenceAuthors,
  );
  if (!evidenceResult.ok) {
    return failureEvaluation(evidenceResult.code, evidenceResult.message);
  }

  const code =
    approval.mode === 'early-merge'
      ? 'APPROVED_EARLY_MERGE'
      : 'APPROVED_RELEASE';
  const description = formatStatusDescription(
    `gen=${validState.generation} ${approval.mode} base=${pr.baseSha.slice(0, 7)} cand=${pr.mergeCandidateSha.slice(0, 7)}`,
  );
  return {
    allowed: true,
    commitState: 'success',
    code,
    description,
    skipPublish: false,
    alreadyMerged: false,
    generation: validState.generation,
    mode: approval.mode,
  };
}

/**
 * @param {ObservedStatus | null | undefined} observedStatus
 * @param {string} context
 * @returns {string | null}
 */
function resolveObservedContextState(observedStatus, context) {
  if (!observedStatus || typeof observedStatus !== 'object') return null;
  if (Array.isArray(observedStatus.statuses)) {
    const matched = observedStatus.statuses.find(
      (entry) => entry?.context === context,
    );
    return typeof matched?.state === 'string' ? matched.state : null;
  }
  if (
    observedStatus.context !== undefined &&
    observedStatus.context !== context
  ) {
    return null;
  }
  return typeof observedStatus.state === 'string' ? observedStatus.state : null;
}

/**
 * @param {{
 *   pr: Pick<PrSnapshot, 'number' | 'merged' | 'mergeCommitSha' | 'mergedAt'>,
 *   requestedAt: string,
 *   rejectedConfirmedAt: string | null,
 *   observedStatus: ObservedStatus | null | undefined,
 *   context?: string,
 * }} input
 * @returns {RevocationAudit}
 */
export function buildRevocationAudit({
  pr,
  requestedAt,
  rejectedConfirmedAt,
  observedStatus,
  context = DEFAULT_STATUS_CONTEXT,
}) {
  const observedState = resolveObservedContextState(observedStatus, context);
  if (pr.merged === true) {
    return {
      outcome: 'already-merged',
      prNumber: pr.number,
      requestedAt,
      rejectedConfirmedAt: null,
      alreadyMerged: true,
      mergeCommitSha: pr.mergeCommitSha ?? null,
      mergedAt: pr.mergedAt ?? null,
      postDeployFollowUpRequired: true,
      observedState,
    };
  }
  if (observedState === 'failure' && isNonEmptyString(rejectedConfirmedAt)) {
    return {
      outcome: 'rejected-confirmed',
      prNumber: pr.number,
      requestedAt,
      rejectedConfirmedAt,
      alreadyMerged: false,
      mergeCommitSha: null,
      mergedAt: null,
      postDeployFollowUpRequired: false,
      observedState: 'failure',
    };
  }
  return {
    outcome: 'rejection-unconfirmed',
    prNumber: pr.number,
    requestedAt,
    rejectedConfirmedAt: null,
    alreadyMerged: false,
    mergeCommitSha: null,
    mergedAt: null,
    postDeployFollowUpRequired: false,
    observedState,
  };
}

/**
 * @param {AuditEntry} entry
 * @returns {string}
 */
export function renderAuditComment(entry) {
  const lines = [
    `<!-- release-gate:audit gen=${entry.generation} type=${entry.type} -->`,
    `### ${entry.type} (generation ${entry.generation})`,
    '',
    `- 実行者: \`${entry.actor}\``,
    `- 時刻: ${entry.timestamp}`,
    `- holdGeneration: ${entry.holdGeneration}`,
    `- 理由: ${entry.reason}`,
  ];
  if (entry.prNumber !== undefined) {
    lines.push(`- 対象 PR: #${entry.prNumber}`);
  }
  if (entry.handoffRef) {
    lines.push(`- 引き継ぎ参照: ${entry.handoffRef}`);
  }
  if (entry.invalidatedPrNumbers && entry.invalidatedPrNumbers.length > 0) {
    lines.push(
      `- 失効した承認: ${entry.invalidatedPrNumbers.map((num) => `#${num}`).join(', ')}`,
    );
  }
  return lines.join('\n');
}

/**
 * @param {RevocationAudit} audit
 * @returns {string}
 */
export function renderRevocationAuditComment(audit) {
  const lines = [
    `<!-- release-gate:revocation-audit pr=${audit.prNumber} outcome=${audit.outcome} -->`,
    `### 取り消し・保留の反映確認 (PR #${audit.prNumber})`,
    '',
    `- 結果: \`${audit.outcome}\``,
    `- 要求時刻: ${audit.requestedAt}`,
    `- GitHub 拒否確認時刻: ${audit.rejectedConfirmedAt ?? '未確認'}`,
    `- 観測ステータス: ${audit.observedState ?? 'なし'}`,
  ];
  if (audit.alreadyMerged) {
    lines.push(
      `- マージ済み検知: mergeCommitSha=\`${audit.mergeCommitSha ?? 'unknown'}\` / mergedAt=${audit.mergedAt ?? 'unknown'}`,
      '- 事後対応: デプロイ影響確認とロールバック要否の判断が必要です',
    );
  }
  return lines.join('\n');
}
