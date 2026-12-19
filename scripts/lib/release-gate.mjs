/**
 * @typedef {{
 *   kind: 'pr-body',
 *   evidenceIds: string[],
 *   url: string,
 *   snapshotDigest: string,
 *   authorLogin?: string,
 * }} PrBodyEvidenceRef
 *
 * @typedef {{
 *   kind: 'issue-comment',
 *   commentId: number,
 *   evidenceIds: string[],
 *   url: string,
 *   snapshotDigest: string,
 *   authorLogin?: string,
 * }} IssueCommentEvidenceRef
 *
 * @typedef {{
 *   kind: 'independent-url',
 *   url: string,
 *   evidenceIds: string[],
 *   reuseReason: string,
 *   expired?: boolean,
 *   expiresAt?: string,
 * }} IndependentUrlEvidenceRef
 *
 * @typedef {PrBodyEvidenceRef | IssueCommentEvidenceRef | IndependentUrlEvidenceRef} EvidenceRef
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
 *   body: string | null,
 *   user: GitHubUser | null,
 *   html_url?: string,
 *   expiredEvidenceIds?: string[],
 * }} IssueComment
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
 *   body?: string | null,
 *   author?: GitHubUser | null,
 * }} PrSnapshot
 *
 * @typedef {{
 *   state: string,
 *   context?: string,
 *   statuses?: Array<{ context?: string, state?: string }>,
 * }} ObservedStatus
 *
 * @typedef {'init'
 *   | 'hold-start'
 *   | 'hold-release'
 *   | 'approve-release'
 *   | 'approve-early-merge'
 *   | 'revoke-pr'} LedgerEventType
 *
 * @typedef {{
 *   version: 1,
 *   requestId: string,
 *   type: 'init',
 *   expectedGeneration: null,
 *   actor: string,
 *   timestamp: string,
 *   releaseOwners: string[],
 *   reason: string,
 *   handoffRef: string,
 * }} InitEventPayload
 *
 * @typedef {{
 *   version: 1,
 *   requestId: string,
 *   type: 'hold-start',
 *   expectedGeneration: null,
 *   actor: string,
 *   timestamp: string,
 *   reason: string,
 *   handoffRef: string,
 * }} HoldStartEventPayload
 *
 * @typedef {{
 *   version: 1,
 *   requestId: string,
 *   type: 'hold-release',
 *   expectedGeneration: number,
 *   actor: string,
 *   timestamp: string,
 *   reason: string,
 *   handoffRef?: string,
 *   confirmToken?: string,
 * }} HoldReleaseEventPayload
 *
 * @typedef {{
 *   version: 1,
 *   requestId: string,
 *   type: 'approve-release',
 *   expectedGeneration: number,
 *   actor: string,
 *   timestamp: string,
 *   prNumber: number,
 *   baseSha: string,
 *   headSha: string,
 *   mergeCandidateSha: string,
 *   confirmToken: string,
 *   reason: string,
 *   handoffRef?: string,
 *   acknowledgesDeployment?: boolean,
 *   decisionRecordUrl: string,
 *   evidenceRefs: EvidenceRef[],
 * }} ApproveReleaseEventPayload
 *
 * @typedef {{
 *   version: 1,
 *   requestId: string,
 *   type: 'approve-early-merge',
 *   expectedGeneration: number,
 *   actor: string,
 *   timestamp: string,
 *   prNumber: number,
 *   baseSha: string,
 *   headSha: string,
 *   mergeCandidateSha: string,
 *   confirmToken: string,
 *   reason: string,
 *   handoffRef: string,
 *   acknowledgesDeployment: true,
 *   decisionRecordUrl: string,
 *   evidenceRefs: EvidenceRef[],
 * }} ApproveEarlyMergeEventPayload
 *
 * @typedef {{
 *   version: 1,
 *   requestId: string,
 *   type: 'revoke-pr',
 *   expectedGeneration: null,
 *   actor: string,
 *   timestamp: string,
 *   prNumber: number,
 *   reason: string,
 * }} RevokePrEventPayload
 *
 * @typedef {InitEventPayload
 *   | HoldStartEventPayload
 *   | HoldReleaseEventPayload
 *   | ApproveReleaseEventPayload
 *   | ApproveEarlyMergeEventPayload
 *   | RevokePrEventPayload} LedgerEventPayload
 *
 * @typedef {LedgerEventPayload & { sig: string }} SignedLedgerEvent
 *
 * @typedef {{
 *   version: 1,
 *   eventCount: number,
 *   maxCommentId: number,
 *   generation: number,
 *   stateDigest: string | null,
 *   sig: string,
 * }} SignedLedgerCheckpoint
 *
 * @typedef {
 *   | { type: 'hold-start', requestId: string, actor: string, timestamp: string, reason: string, handoffRef: string }
 *   | { type: 'hold-release', requestId: string, expectedGeneration: number, actor: string, timestamp: string, reason: string, handoffRef?: string, confirmToken?: string }
 *   | {
 *       type: 'approve-release',
 *       requestId: string,
 *       expectedGeneration: number,
 *       actor: string,
 *       timestamp: string,
 *       prNumber: number,
 *       baseSha: string,
 *       headSha: string,
 *       mergeCandidateSha: string,
 *       confirmToken: string,
 *       reason: string,
 *       handoffRef?: string,
 *       acknowledgesDeployment?: boolean,
 *       decisionRecordUrl: string,
 *       evidenceRefs: EvidenceRef[],
 *     }
 *   | {
 *       type: 'approve-early-merge',
 *       requestId: string,
 *       expectedGeneration: number,
 *       actor: string,
 *       timestamp: string,
 *       prNumber: number,
 *       baseSha: string,
 *       headSha: string,
 *       mergeCandidateSha: string,
 *       confirmToken: string,
 *       reason: string,
 *       handoffRef: string,
 *       acknowledgesDeployment: boolean,
 *       decisionRecordUrl: string,
 *       evidenceRefs: EvidenceRef[],
 *     }
 *   | { type: 'revoke-pr', requestId: string, actor: string, timestamp: string, prNumber: number, reason: string }
 * } GateCommandInput
 *
 * @typedef {{
 *   commentId: number,
 *   requestId: string,
 *   type: string,
 *   code: string,
 *   message: string,
 * }} RejectedReplayEvent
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
 *
 * @typedef {(canonicalPayload: string) => string} SignPayloadFn
 * @typedef {(canonicalPayload: string, signature: string) => boolean} VerifySignatureFn
 * @typedef {(text: string) => string} HashTextFn
 */

export const LEDGER_MARKER = '<!-- release-gate:state -->';
export const CHECKPOINT_MARKER_PREFIX = '<!-- release-gate:checkpoint ';
export const EVENT_MARKER_PREFIX = '<!-- release-gate:event ';
export const LEDGER_LABEL = 'release-gate';
export const LEDGER_VERSION = 1;
export const DEFAULT_STATUS_CONTEXT = 'release-gate';
export const COMMIT_STATUS_DESCRIPTION_LIMIT = 140;

const FULL_SHA_PATTERN = /^[0-9a-f]{40}$/;
const JSON_FENCE_PATTERN = /^```json\r?\n([\s\S]*?)\r?\n```$/gm;
const CHECKPOINT_LINE_PATTERN = /^<!-- release-gate:checkpoint (\{.*\}) -->$/;
const EVENT_LINE_PATTERN = /^<!-- release-gate:event (\{.*\}) -->$/;
const HTML_COMMENT_PATTERN = /<!--[\s\S]*?-->/g;
const BR_TAG_PATTERN = /<br\s*\/?>/gi;
const EXPIRED_EVIDENCE_PATTERN =
  /<!-- release-gate:evidence-expired ([^\s<>]+) -->/g;
const TEMPLATE_PLACEHOLDER_PATTERN = /<(?!https?:\/\/)[^<>\n]{1,120}>/;
const FENCE_START_PATTERN = /^ {0,3}(`{3,}|~{3,})/;
const TABLE_SEPARATOR_CELL_PATTERN = /^:?-{3,}:?$/;
const EVIDENCE_ID_DISCOVERY_PATTERN =
  /(?<![A-Za-z0-9_-])(EV-[A-Za-z0-9][A-Za-z0-9._-]*)(?![A-Za-z0-9_-])/g;
const PASSING_JUDGMENT_PATTERN = /^(?:合格|対象外)(?:$|[（(])/;
const ANY_JUDGMENT_PATTERN = /^(?:合格|不合格|未検証|対象外)(?:$|[（(])/;
const MEMO_UNVERIFIED_PATTERN =
  /(?:^|[\s・、,（(:：])未検証(?:$|[\s・、,（()）:：])/;
const NEGATED_EXPIRATION_PATTERN =
  /(?:失効(?:が|は)?(?:ない|なし|ありません|していない)|未失効)/;
const PLACEHOLDER_ONLY_PATTERN =
  /^(?:tbd|todo|wip|n\/a|pending|placeholder|未記入|確認中|後で追記|後で貼る|\.{2,}|-+)$/i;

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

/** @param {unknown} value */
function isValidIsoTimestamp(value) {
  return isNonEmptyString(value) && Number.isFinite(Date.parse(value));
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

/**
 * 署名およびダイジェスト計算用の決定的な正規化 JSON 文字列を生成する。
 * @param {unknown} value
 * @returns {string}
 */
export function canonicalizeJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  if (isPlainObject(value)) {
    const entries = Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalizeJson(value[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * HTML コメント終端シーケンスをエスケープして 1 行 JSON を埋め込む。
 * @param {unknown} value
 * @returns {string}
 */
function encodeCommentJson(value) {
  return canonicalizeJson(value).replaceAll('-->', '--\\u003e');
}

/** @param {unknown} value */
function isValidEvidenceIdList(value) {
  if (!Array.isArray(value) || value.length === 0) return false;
  return value.every(isNonEmptyString);
}

/** @param {unknown} ref */
export function isValidEvidenceRef(ref) {
  if (!isPlainObject(ref)) return false;
  if (ref.kind === 'pr-body') {
    if (!isValidEvidenceIdList(ref.evidenceIds)) return false;
    if (!isValidHttpsUrl(ref.url)) return false;
    if (!isNonEmptyString(ref.snapshotDigest)) return false;
    if (ref.authorLogin !== undefined && !isNonEmptyString(ref.authorLogin)) {
      return false;
    }
    return true;
  }
  if (ref.kind === 'issue-comment') {
    if (!isPositiveInteger(ref.commentId)) return false;
    if (!isValidEvidenceIdList(ref.evidenceIds)) return false;
    if (!isValidHttpsUrl(ref.url)) return false;
    if (!isNonEmptyString(ref.snapshotDigest)) return false;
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
    if (ref.expiresAt !== undefined && !isValidIsoTimestamp(ref.expiresAt)) {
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
  return refs.map((ref) => {
    if (ref.kind === 'pr-body') {
      return {
        kind: 'pr-body',
        evidenceIds: [...ref.evidenceIds],
        url: ref.url,
        snapshotDigest: ref.snapshotDigest,
        ...(ref.authorLogin !== undefined
          ? { authorLogin: ref.authorLogin }
          : {}),
      };
    }
    if (ref.kind === 'issue-comment') {
      return {
        kind: 'issue-comment',
        commentId: ref.commentId,
        evidenceIds: [...ref.evidenceIds],
        url: ref.url,
        snapshotDigest: ref.snapshotDigest,
        ...(ref.authorLogin !== undefined
          ? { authorLogin: ref.authorLogin }
          : {}),
      };
    }
    return {
      kind: 'independent-url',
      url: ref.url,
      evidenceIds: [...ref.evidenceIds],
      reuseReason: ref.reuseReason,
      ...(ref.expired !== undefined ? { expired: ref.expired } : {}),
      ...(ref.expiresAt !== undefined ? { expiresAt: ref.expiresAt } : {}),
    };
  });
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
 * Commit Status の発行トークンが専用 GitHub App 由来の独立トークンであることを強制する。
 * @param {{ statusToken: string | null | undefined, ghToken: string | null | undefined }} input
 * @returns {{ ok: true } | { ok: false, code: string, message: string }}
 */
export function validateStatusPublisherToken({ statusToken, ghToken }) {
  if (!isNonEmptyString(statusToken)) {
    return {
      ok: false,
      code: 'APP_TOKEN_REQUIRED',
      message:
        '専用 GitHub App のトークン（RELEASE_GATE_STATUS_TOKEN）が未設定のため Commit Status を発行できません',
    };
  }
  if (
    isNonEmptyString(ghToken) &&
    /** @type {string} */ (statusToken).trim() ===
      /** @type {string} */ (ghToken).trim()
  ) {
    return {
      ok: false,
      code: 'APP_TOKEN_REQUIRED',
      message:
        'RELEASE_GATE_STATUS_TOKEN に GITHUB_TOKEN（GH_TOKEN）と同一のトークンは使用できません',
    };
  }
  return { ok: true };
}

/** @param {string} text */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * @param {string} text
 * @param {string} evidenceId
 */
function containsEvidenceId(text, evidenceId) {
  const pattern = new RegExp(
    `(?<![A-Za-z0-9_-])${escapeRegExp(evidenceId)}(?![A-Za-z0-9_-])`,
  );
  return pattern.test(text);
}

/** @param {string} raw */
function cleanCellText(raw) {
  return raw
    .replace(HTML_COMMENT_PATTERN, '')
    .replace(BR_TAG_PATTERN, ' ')
    .replace(/`+/g, '')
    .replace(/\*\*|__/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** @param {string} text */
function hasConcreteCell(text) {
  if (text.length === 0) return false;
  if (TEMPLATE_PLACEHOLDER_PATTERN.test(text)) return false;
  if (PLACEHOLDER_ONLY_PATTERN.test(text)) return false;
  return text.replace(/[|:\-\s]/g, '').length > 0;
}

/** @param {string} text */
function indicatesExpiration(text) {
  return text.includes('失効') && !NEGATED_EXPIRATION_PATTERN.test(text);
}

/** @param {string} text */
function hasInvalidMemoJudgment(text) {
  return text.includes('不合格') || MEMO_UNVERIFIED_PATTERN.test(text);
}

/** @param {string} line */
function splitTableCells(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cleanCellText(cell.replace(/\\\|/g, '|')));
}

/**
 * @param {string} line
 * @param {{ char: string | null, length: number }} fence
 */
function updateFenceState(line, fence) {
  const match = FENCE_START_PATTERN.exec(line);
  if (!match) return false;
  const marker = match[1];
  if (!fence.char) {
    fence.char = marker[0];
    fence.length = marker.length;
  } else if (
    marker[0] === fence.char &&
    marker.length >= fence.length &&
    line.trim().length === marker.length
  ) {
    fence.char = null;
    fence.length = 0;
  }
  return true;
}

/**
 * @param {string} headingTitle
 * @returns {'result' | 'evidence' | 'memo' | 'impact' | 'reuse' | 'other'}
 */
function classifyVerificationSection(headingTitle) {
  if (
    headingTitle.includes('再検証対象') ||
    headingTitle.includes('実施結果')
  ) {
    return 'result';
  }
  if (headingTitle.includes('証跡')) return 'evidence';
  if (headingTitle.includes('差分検証メモ')) return 'memo';
  if (headingTitle.includes('影響先') || headingTitle.includes('影響範囲')) {
    return 'impact';
  }
  if (headingTitle.includes('再利用')) return 'reuse';
  return 'other';
}

/**
 * 検証セクション配下の Markdown 表（ヘッダーとデータ行）を抽出する。
 * HTML コメント・コードフェンス外の表のみを対象とする。
 * @param {string} body
 * @returns {Array<{ section: 'result' | 'evidence' | 'memo' | 'impact' | 'reuse', headers: string[], rows: string[][] }>}
 */
function extractVerificationTables(body) {
  const cleanedBody = body
    .replace(/\r\n?/g, '\n')
    .replace(HTML_COMMENT_PATTERN, '');
  const lines = cleanedBody.split('\n');

  /** @type {'result' | 'evidence' | 'memo' | 'impact' | 'reuse' | 'other'} */
  let currentSection = 'other';
  /** @type {{ char: string | null, length: number }} */
  const fence = { char: null, length: 0 };
  /** @type {Array<{ section: 'result' | 'evidence' | 'memo' | 'impact' | 'reuse', headers: string[], rows: string[][] }>} */
  const tables = [];

  /** @type {string[] | null} */
  let pendingHeader = null;
  /** @type {{ section: 'result' | 'evidence' | 'memo' | 'impact' | 'reuse', headers: string[], rows: string[][] } | null} */
  let activeTable = null;

  for (const line of lines) {
    if (updateFenceState(line, fence) || fence.char) {
      pendingHeader = null;
      activeTable = null;
      continue;
    }

    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line);
    if (headingMatch) {
      currentSection = classifyVerificationSection(headingMatch[2].trim());
      pendingHeader = null;
      activeTable = null;
      continue;
    }

    if (currentSection === 'other') continue;

    const trimmed = line.trim();
    if (!trimmed.includes('|')) {
      pendingHeader = null;
      activeTable = null;
      continue;
    }

    const cells = splitTableCells(trimmed);
    if (cells.length < 2) {
      pendingHeader = null;
      activeTable = null;
      continue;
    }

    if (cells.every((cell) => TABLE_SEPARATOR_CELL_PATTERN.test(cell))) {
      if (pendingHeader) {
        activeTable = {
          section: currentSection,
          headers: pendingHeader,
          rows: [],
        };
        tables.push(activeTable);
        pendingHeader = null;
      }
      continue;
    }

    if (activeTable) {
      activeTable.rows.push(cells);
    } else {
      pendingHeader = cells;
    }
  }

  return tables;
}

/**
 * 検証セクションの表行から具体的な証跡 ID（EV-...）を重複なく抽出する。
 * @param {string | null | undefined} body
 * @returns {string[]}
 */
export function discoverEvidenceIds(body) {
  if (typeof body !== 'string' || body.trim().length === 0) return [];
  const tables = extractVerificationTables(body);
  /** @type {Set<string>} */
  const ids = new Set();
  for (const table of tables) {
    for (const row of table.rows) {
      if (!row.some(hasConcreteCell)) continue;
      const joined = row.join(' ');
      for (const match of joined.matchAll(EVIDENCE_ID_DISCOVERY_PATTERN)) {
        ids.add(match[1]);
      }
    }
  }
  return [...ids];
}

/**
 * 証跡本文から検証関連テーブル行のみを正規化抽出し、判定と失効を検査してダイジェストを算出する。
 * 本文末尾の無関係な補足追記ではダイジェストが変わらず、判定改変や行削除は必ず検出する。
 * @param {{
 *   body: string | null | undefined,
 *   evidenceIds: string[],
 *   hashText: HashTextFn,
 *   expiredEvidenceIds?: string[],
 * }} input
 * @returns {{ ok: true, snapshotDigest: string, canonicalRows: string[] }
 *   | { ok: false, code: 'EVIDENCE_EXPIRED' | 'EVIDENCE_JUDGMENT_INVALID' | 'EVIDENCE_MISSING', message: string }}
 */
export function extractEvidenceSnapshot({
  body,
  evidenceIds,
  hashText,
  expiredEvidenceIds = [],
}) {
  if (!isValidEvidenceIdList(evidenceIds)) {
    return {
      ok: false,
      code: 'EVIDENCE_MISSING',
      message: '証跡 ID が 1 件以上指定されていません',
    };
  }
  const rawBody = typeof body === 'string' ? body : '';
  const expiredSet = new Set(expiredEvidenceIds);
  for (const match of rawBody.matchAll(EXPIRED_EVIDENCE_PATTERN)) {
    expiredSet.add(match[1]);
  }
  for (const evidenceId of evidenceIds) {
    if (expiredSet.has(evidenceId)) {
      return {
        ok: false,
        code: 'EVIDENCE_EXPIRED',
        message: `証跡 ${evidenceId} は失効済みです`,
      };
    }
  }

  const visibleBody = rawBody.replace(HTML_COMMENT_PATTERN, '').trim();
  if (visibleBody.length === 0 || PLACEHOLDER_ONLY_PATTERN.test(visibleBody)) {
    return {
      ok: false,
      code: 'EVIDENCE_MISSING',
      message: '証跡本文が空または仮置きです',
    };
  }

  const tables = extractVerificationTables(rawBody);
  /** @type {Set<string>} */
  const matchedIds = new Set();
  /** @type {string[]} */
  const canonicalRows = [];

  for (const table of tables) {
    const judgmentColIndex = table.headers.findIndex((header) =>
      header.includes('判定'),
    );

    for (const row of table.rows) {
      if (!row.some(hasConcreteCell)) continue;
      const joinedRow = row.join(' ');
      const referencedIds = evidenceIds.filter((id) =>
        containsEvidenceId(joinedRow, id),
      );

      if (table.section === 'result') {
        const resolvedJudgmentIdx =
          judgmentColIndex >= 0
            ? judgmentColIndex
            : row.length >= 4
              ? row.length - 2
              : -1;
        const judgment =
          resolvedJudgmentIdx >= 0 && resolvedJudgmentIdx < row.length
            ? row[resolvedJudgmentIdx]
            : '';

        if (referencedIds.length > 0) {
          if (indicatesExpiration(joinedRow)) {
            return {
              ok: false,
              code: 'EVIDENCE_EXPIRED',
              message: `証跡 ${referencedIds[0]} の検証結果行に失効が記録されています`,
            };
          }
          if (!PASSING_JUDGMENT_PATTERN.test(judgment)) {
            return {
              ok: false,
              code: 'EVIDENCE_JUDGMENT_INVALID',
              message: `証跡 ${referencedIds[0]} の判定が合格・対象外ではありません（判定: ${judgment || '空'}）`,
            };
          }
          for (const id of referencedIds) matchedIds.add(id);
          canonicalRows.push(`result|${row.join('|')}`);
        } else if (ANY_JUDGMENT_PATTERN.test(judgment)) {
          canonicalRows.push(`result|${row.join('|')}`);
        }
        continue;
      }

      if (table.section === 'evidence') {
        if (referencedIds.length === 0) continue;
        if (indicatesExpiration(joinedRow)) {
          return {
            ok: false,
            code: 'EVIDENCE_EXPIRED',
            message: `証跡 ${referencedIds[0]} の証跡台帳行が失効しています`,
          };
        }
        if (hasInvalidMemoJudgment(joinedRow)) {
          return {
            ok: false,
            code: 'EVIDENCE_JUDGMENT_INVALID',
            message: `証跡 ${referencedIds[0]} の証跡台帳行に不合格または未検証が含まれます`,
          };
        }
        if (!hasConcreteCell(row[1])) {
          return {
            ok: false,
            code: 'EVIDENCE_MISSING',
            message: `証跡 ${referencedIds[0]} の要約欄が空または仮置きです`,
          };
        }
        for (const id of referencedIds) matchedIds.add(id);
        canonicalRows.push(`evidence|${row.join('|')}`);
        continue;
      }

      if (table.section === 'memo') {
        const key = row[0];
        const value = row[1];
        if (!hasConcreteCell(value)) continue;
        const isResultOrEvidenceKey =
          key.includes('確認結果') || key.includes('証跡');
        const isTrackedKey =
          isResultOrEvidenceKey ||
          key.includes('影響') ||
          key.includes('未検証') ||
          key.includes('公開判定');
        if (!isTrackedKey && referencedIds.length === 0) continue;

        if (referencedIds.length > 0) {
          if (indicatesExpiration(value)) {
            return {
              ok: false,
              code: 'EVIDENCE_EXPIRED',
              message: `証跡 ${referencedIds[0]} の差分検証メモに失効が記録されています`,
            };
          }
          if (hasInvalidMemoJudgment(value)) {
            return {
              ok: false,
              code: 'EVIDENCE_JUDGMENT_INVALID',
              message: `証跡 ${referencedIds[0]} の差分検証メモに不合格または未検証が含まれます`,
            };
          }
          for (const id of referencedIds) matchedIds.add(id);
        } else if (isResultOrEvidenceKey && hasInvalidMemoJudgment(value)) {
          return {
            ok: false,
            code: 'EVIDENCE_JUDGMENT_INVALID',
            message: '差分検証メモの確認結果に不合格または未検証が含まれます',
          };
        }
        canonicalRows.push(`memo|${key}|${value}`);
        continue;
      }

      if (table.section === 'reuse') {
        if (referencedIds.length > 0) {
          if (indicatesExpiration(joinedRow)) {
            return {
              ok: false,
              code: 'EVIDENCE_EXPIRED',
              message: `再利用証跡 ${referencedIds[0]} は失効しています`,
            };
          }
          const basisCell = row[row.length - 1];
          if (!hasConcreteCell(basisCell)) {
            return {
              ok: false,
              code: 'EVIDENCE_MISSING',
              message: `再利用証跡 ${referencedIds[0]} の有効根拠が空または仮置きです`,
            };
          }
          for (const id of referencedIds) matchedIds.add(id);
        }
        canonicalRows.push(`reuse|${row.join('|')}`);
        continue;
      }

      if (table.section === 'impact') {
        if (hasConcreteCell(row[0]) && hasConcreteCell(row[1])) {
          canonicalRows.push(`impact|${row.join('|')}`);
        }
      }
    }
  }

  for (const evidenceId of evidenceIds) {
    if (!matchedIds.has(evidenceId)) {
      return {
        ok: false,
        code: 'EVIDENCE_MISSING',
        message: `検証表の有効な行に証跡 ${evidenceId} が見つかりません`,
      };
    }
  }

  const snapshotDigest = hashText(canonicalRows.join('\n'));
  return { ok: true, snapshotDigest, canonicalRows };
}

/**
 * @param {EvidenceRef[]} evidenceRefs
 * @param {HashTextFn} hashText
 * @returns {string}
 */
export function computeEvidenceRefsDigest(evidenceRefs, hashText) {
  return hashText(canonicalizeJson(evidenceRefs));
}

/**
 * PR 承認用の確認トークン（PR・世代・3 SHA・証跡ダイジェストを束縛）を算出する。
 * @param {{
 *   prNumber: number,
 *   generation: number,
 *   holdGeneration: number,
 *   baseSha: string,
 *   headSha: string,
 *   mergeCandidateSha: string,
 *   evidenceDigest: string,
 *   hashText: HashTextFn,
 * }} input
 * @returns {string}
 */
export function computeConfirmationToken({
  prNumber,
  generation,
  holdGeneration,
  baseSha,
  headSha,
  mergeCandidateSha,
  evidenceDigest,
  hashText,
}) {
  const payload = canonicalizeJson({
    kind: 'pr-approval',
    prNumber,
    generation,
    holdGeneration,
    baseSha,
    headSha,
    mergeCandidateSha,
    evidenceDigest,
  });
  return `rg1-${hashText(payload).slice(0, 16)}`;
}

/**
 * 保留解除（hold-release）用の確認トークン（現在世代・保留世代を束縛）を算出する。
 * @param {{
 *   generation: number,
 *   holdGeneration: number,
 *   hashText: HashTextFn,
 * }} input
 * @returns {string}
 */
export function computeHoldReleaseToken({
  generation,
  holdGeneration,
  hashText,
}) {
  const payload = canonicalizeJson({
    kind: 'hold-release',
    generation,
    holdGeneration,
  });
  return `rg1-hr-${hashText(payload).slice(0, 16)}`;
}

/** @param {GitHubUser | null | undefined} user */
function isBotUser(user) {
  if (!user || !isNonEmptyString(user.login)) return true;
  return user.type === 'Bot' || user.login.endsWith('[bot]');
}

/**
 * 操作者が指定した証跡選択（latest-record / pr-body / comment:<id> / url:<https://...>）から
 * snapshotDigest 付きの EvidenceRef を解決する。
 * @param {{
 *   selection: string,
 *   prUrl: string,
 *   prBody: string | null | undefined,
 *   prAuthor: GitHubUser | null | undefined,
 *   prComments: IssueComment[],
 *   allowedEvidenceAuthors: string[],
 *   explicitEvidenceIds?: string[],
 *   reuseReason?: string,
 *   expiresAt?: string,
 *   nowIso?: string,
 *   hashText: HashTextFn,
 * }} input
 * @returns {{ ok: true, evidenceRef: EvidenceRef, decisionRecordUrl: string }
 *   | { ok: false, code: string, message: string }}
 */
export function resolveEvidenceSelection({
  selection,
  prUrl,
  prBody,
  prAuthor,
  prComments,
  allowedEvidenceAuthors,
  explicitEvidenceIds = [],
  reuseReason = '',
  expiresAt = '',
  nowIso,
  hashText,
}) {
  const normalizedSelection = isNonEmptyString(selection)
    ? selection.trim()
    : 'latest-record';
  const allowedAuthors = new Set(
    allowedEvidenceAuthors.filter(isNonEmptyString),
  );
  const explicitIds = explicitEvidenceIds
    .map((id) => id.trim())
    .filter((id) => id.length > 0);

  if (normalizedSelection.startsWith('url:')) {
    const url = normalizedSelection.slice('url:'.length).trim();
    if (!isValidHttpsUrl(url)) {
      return {
        ok: false,
        code: 'INVALID_EVIDENCE_REFS',
        message: '独立 URL 証跡は https:// URL で指定してください',
      };
    }
    if (explicitIds.length === 0) {
      return {
        ok: false,
        code: 'EVIDENCE_MISSING',
        message: '独立 URL 証跡には 1 件以上の evidenceIds が必要です',
      };
    }
    if (!isNonEmptyString(reuseReason)) {
      return {
        ok: false,
        code: 'REUSE_REASON_REQUIRED',
        message: '独立 URL 証跡には再利用理由（reuseReason）が必要です',
      };
    }
    const trimmedExpiresAt = expiresAt.trim();
    if (trimmedExpiresAt.length > 0) {
      if (!isValidIsoTimestamp(trimmedExpiresAt)) {
        return {
          ok: false,
          code: 'INVALID_EVIDENCE_REFS',
          message: 'expiresAt は有効な ISO 日時で指定してください',
        };
      }
      if (
        !isValidIsoTimestamp(nowIso) ||
        Date.parse(/** @type {string} */ (nowIso)) >
          Date.parse(trimmedExpiresAt)
      ) {
        return {
          ok: false,
          code: 'EVIDENCE_EXPIRED',
          message: `独立 URL 証跡の有効期限が切れています: ${url}`,
        };
      }
    }
    /** @type {IndependentUrlEvidenceRef} */
    const evidenceRef = {
      kind: 'independent-url',
      url,
      evidenceIds: explicitIds,
      reuseReason: reuseReason.trim(),
      ...(trimmedExpiresAt.length > 0 ? { expiresAt: trimmedExpiresAt } : {}),
    };
    return { ok: true, evidenceRef, decisionRecordUrl: url };
  }

  if (normalizedSelection === 'pr-body') {
    if (!isValidHttpsUrl(prUrl)) {
      return {
        ok: false,
        code: 'INVALID_DECISION_RECORD_URL',
        message: 'PR URL が https URL ではありません',
      };
    }
    if (
      isBotUser(prAuthor) ||
      !allowedAuthors.has(/** @type {GitHubUser} */ (prAuthor).login)
    ) {
      return {
        ok: false,
        code: 'EVIDENCE_UNAUTHORIZED_AUTHOR',
        message: 'PR 本文の作成者が証跡投稿者として許可されていません',
      };
    }
    const ids =
      explicitIds.length > 0 ? explicitIds : discoverEvidenceIds(prBody);
    const snapshot = extractEvidenceSnapshot({
      body: prBody,
      evidenceIds: ids,
      hashText,
    });
    if (!snapshot.ok) return snapshot;
    /** @type {PrBodyEvidenceRef} */
    const evidenceRef = {
      kind: 'pr-body',
      url: prUrl,
      evidenceIds: ids,
      snapshotDigest: snapshot.snapshotDigest,
      authorLogin: /** @type {GitHubUser} */ (prAuthor).login,
    };
    return { ok: true, evidenceRef, decisionRecordUrl: prUrl };
  }

  if (normalizedSelection.startsWith('comment:')) {
    const rawId = normalizedSelection.slice('comment:'.length).trim();
    const commentId = Number(rawId);
    if (!isPositiveInteger(commentId)) {
      return {
        ok: false,
        code: 'INVALID_EVIDENCE_REFS',
        message: `comment:<id> に正の整数を指定してください: ${rawId}`,
      };
    }
    const comment = prComments.find((entry) => entry.id === commentId);
    if (!comment) {
      return {
        ok: false,
        code: 'EVIDENCE_COMMENT_MISSING',
        message: `証跡コメント #${commentId} が見つかりません`,
      };
    }
    if (
      isBotUser(comment.user) ||
      !allowedAuthors.has(/** @type {GitHubUser} */ (comment.user).login)
    ) {
      return {
        ok: false,
        code: 'EVIDENCE_UNAUTHORIZED_AUTHOR',
        message: `証跡コメント #${commentId} の投稿者が許可されていません`,
      };
    }
    const ids =
      explicitIds.length > 0 ? explicitIds : discoverEvidenceIds(comment.body);
    const snapshot = extractEvidenceSnapshot({
      body: comment.body,
      evidenceIds: ids,
      hashText,
      expiredEvidenceIds: comment.expiredEvidenceIds,
    });
    if (!snapshot.ok) return snapshot;
    const url =
      comment.html_url && isValidHttpsUrl(comment.html_url)
        ? comment.html_url
        : `${prUrl}#issuecomment-${commentId}`;
    if (!isValidHttpsUrl(url)) {
      return {
        ok: false,
        code: 'INVALID_DECISION_RECORD_URL',
        message: '証跡コメント URL が https URL ではありません',
      };
    }
    /** @type {IssueCommentEvidenceRef} */
    const evidenceRef = {
      kind: 'issue-comment',
      commentId,
      url,
      evidenceIds: ids,
      snapshotDigest: snapshot.snapshotDigest,
      authorLogin: /** @type {GitHubUser} */ (comment.user).login,
    };
    return { ok: true, evidenceRef, decisionRecordUrl: url };
  }

  if (normalizedSelection === 'latest-record') {
    const sortedComments = [...prComments].sort((a, b) => b.id - a.id);
    for (const comment of sortedComments) {
      if (
        isBotUser(comment.user) ||
        !allowedAuthors.has(/** @type {GitHubUser} */ (comment.user).login)
      ) {
        continue;
      }
      const ids =
        explicitIds.length > 0
          ? explicitIds
          : discoverEvidenceIds(comment.body);
      if (ids.length === 0) continue;
      const snapshot = extractEvidenceSnapshot({
        body: comment.body,
        evidenceIds: ids,
        hashText,
        expiredEvidenceIds: comment.expiredEvidenceIds,
      });
      if (!snapshot.ok) continue;
      const url =
        comment.html_url && isValidHttpsUrl(comment.html_url)
          ? comment.html_url
          : `${prUrl}#issuecomment-${comment.id}`;
      if (!isValidHttpsUrl(url)) continue;
      /** @type {IssueCommentEvidenceRef} */
      const evidenceRef = {
        kind: 'issue-comment',
        commentId: comment.id,
        url,
        evidenceIds: ids,
        snapshotDigest: snapshot.snapshotDigest,
        authorLogin: /** @type {GitHubUser} */ (comment.user).login,
      };
      return { ok: true, evidenceRef, decisionRecordUrl: url };
    }

    if (
      !isBotUser(prAuthor) &&
      allowedAuthors.has(/** @type {GitHubUser} */ (prAuthor).login) &&
      isValidHttpsUrl(prUrl)
    ) {
      const ids =
        explicitIds.length > 0 ? explicitIds : discoverEvidenceIds(prBody);
      if (ids.length > 0) {
        const snapshot = extractEvidenceSnapshot({
          body: prBody,
          evidenceIds: ids,
          hashText,
        });
        if (snapshot.ok) {
          /** @type {PrBodyEvidenceRef} */
          const evidenceRef = {
            kind: 'pr-body',
            url: prUrl,
            evidenceIds: ids,
            snapshotDigest: snapshot.snapshotDigest,
            authorLogin: /** @type {GitHubUser} */ (prAuthor).login,
          };
          return { ok: true, evidenceRef, decisionRecordUrl: prUrl };
        }
      }
    }

    return {
      ok: false,
      code: 'EVIDENCE_MISSING',
      message:
        '許可された投稿者による有効な検証記録（合格済みの証跡 ID を含む PR コメントまたは PR 本文）が見つかりません',
    };
  }

  return {
    ok: false,
    code: 'INVALID_EVIDENCE_REFS',
    message: `未対応の証跡指定です: ${normalizedSelection}（latest-record / pr-body / comment:<id> / url:<https://...> を指定してください）`,
  };
}

/**
 * @param {{
 *   evidenceRefs: EvidenceRef[],
 *   prBody?: string | null,
 *   prAuthor?: GitHubUser | null,
 *   prComments: IssueComment[],
 *   allowedEvidenceAuthors: string[],
 *   nowIso?: string,
 *   hashText: HashTextFn,
 * }} input
 * @returns {{ ok: true } | { ok: false, code: string, message: string }}
 */
export function verifyEvidenceRefs({
  evidenceRefs,
  prBody = '',
  prAuthor = null,
  prComments,
  allowedEvidenceAuthors,
  nowIso,
  hashText,
}) {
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
      if (ref.expiresAt !== undefined) {
        if (
          !isValidIsoTimestamp(nowIso) ||
          Date.parse(/** @type {string} */ (nowIso)) > Date.parse(ref.expiresAt)
        ) {
          return {
            ok: false,
            code: 'EVIDENCE_EXPIRED',
            message: `独立 URL 証跡の有効期限が切れています: ${ref.url}`,
          };
        }
      }
      continue;
    }

    if (ref.kind === 'pr-body') {
      if (prAuthor !== null) {
        if (isBotUser(prAuthor) || !allowedAuthors.has(prAuthor.login)) {
          return {
            ok: false,
            code: 'EVIDENCE_UNAUTHORIZED_AUTHOR',
            message: 'PR 本文の作成者が許可されていません',
          };
        }
        if (
          ref.authorLogin !== undefined &&
          prAuthor.login !== ref.authorLogin
        ) {
          return {
            ok: false,
            code: 'EVIDENCE_UNAUTHORIZED_AUTHOR',
            message: 'PR 本文の作成者が承認時の記録と一致しません',
          };
        }
      }
      const snapshot = extractEvidenceSnapshot({
        body: prBody,
        evidenceIds: ref.evidenceIds,
        hashText,
      });
      if (!snapshot.ok) return snapshot;
      if (snapshot.snapshotDigest !== ref.snapshotDigest) {
        return {
          ok: false,
          code: 'EVIDENCE_CONTENT_CHANGED',
          message: 'PR 本文の検証記録内容が承認時点から変更されています',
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
    if (
      isBotUser(comment.user) ||
      !allowedAuthors.has(/** @type {GitHubUser} */ (comment.user).login)
    ) {
      return {
        ok: false,
        code: 'EVIDENCE_UNAUTHORIZED_AUTHOR',
        message: `証跡コメント #${ref.commentId} の投稿者が許可されていません`,
      };
    }
    if (
      ref.authorLogin !== undefined &&
      /** @type {GitHubUser} */ (comment.user).login !== ref.authorLogin
    ) {
      return {
        ok: false,
        code: 'EVIDENCE_UNAUTHORIZED_AUTHOR',
        message: `証跡コメント #${ref.commentId} の投稿者が承認時の記録と一致しません`,
      };
    }

    const snapshot = extractEvidenceSnapshot({
      body: comment.body,
      evidenceIds: ref.evidenceIds,
      hashText,
      expiredEvidenceIds: comment.expiredEvidenceIds,
    });
    if (!snapshot.ok) return snapshot;
    if (snapshot.snapshotDigest !== ref.snapshotDigest) {
      return {
        ok: false,
        code: 'EVIDENCE_CONTENT_CHANGED',
        message: `証跡コメント #${ref.commentId} の検証内容が承認時点から変更されています`,
      };
    }
  }
  return { ok: true };
}

/**
 * 初期台帳イベント（init）ペイロードを検証して構築する。
 * @param {{
 *   requestId: string,
 *   actor: string,
 *   timestamp: string,
 *   releaseOwners: string[],
 *   reason: string,
 *   handoffRef: string,
 * }} input
 * @returns {{ ok: true, payload: InitEventPayload } | { ok: false, code: string, message: string }}
 */
export function buildInitEvent({
  requestId,
  actor,
  timestamp,
  releaseOwners,
  reason,
  handoffRef,
}) {
  if (!isNonEmptyString(requestId)) {
    return {
      ok: false,
      code: 'REQUEST_ID_REQUIRED',
      message: 'requestId が必要です',
    };
  }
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
  if (!releaseOwners.includes(actor)) {
    return {
      ok: false,
      code: 'UNAUTHORIZED_ACTOR',
      message: `${actor} は releaseOwners に含まれていません`,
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
  if (!isNonEmptyString(timestamp)) {
    return {
      ok: false,
      code: 'INVALID_TIMESTAMP',
      message: 'timestamp が必要です',
    };
  }
  return {
    ok: true,
    payload: {
      version: LEDGER_VERSION,
      requestId: requestId.trim(),
      type: 'init',
      expectedGeneration: null,
      actor,
      timestamp,
      releaseOwners: [...releaseOwners],
      reason: reason.trim(),
      handoffRef: handoffRef.trim(),
    },
  };
}

/**
 * 現在状態に対してコマンドまたは署名済みイベントの内容を検証し、正規化済みペイロードを返す。
 * @param {GateState} currentState
 * @param {Record<string, unknown>} command
 * @param {string | undefined} expectedConfirmToken
 * @returns {{ ok: true, payload: Exclude<LedgerEventPayload, InitEventPayload> }
 *   | { ok: false, code: string, message: string }}
 */
function validateCommandPayload(currentState, command, expectedConfirmToken) {
  if (!isNonEmptyString(command.requestId)) {
    return {
      ok: false,
      code: 'REQUEST_ID_REQUIRED',
      message: 'requestId が必要です',
    };
  }
  const requestId = /** @type {string} */ (command.requestId).trim();
  if (
    !isNonEmptyString(command.actor) ||
    !currentState.releaseOwners.includes(/** @type {string} */ (command.actor))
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

  const actor = /** @type {string} */ (command.actor);
  const timestamp = /** @type {string} */ (command.timestamp);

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
    return {
      ok: true,
      payload: {
        version: LEDGER_VERSION,
        requestId,
        type: 'hold-start',
        expectedGeneration: null,
        actor,
        timestamp,
        reason: /** @type {string} */ (command.reason).trim(),
        handoffRef: /** @type {string} */ (command.handoffRef).trim(),
      },
    };
  }

  if (command.type === 'hold-release') {
    if (
      !isNonNegativeInteger(command.expectedGeneration) ||
      command.expectedGeneration !== currentState.generation
    ) {
      return {
        ok: false,
        code: 'EXPECTED_GENERATION_MISMATCH',
        message: `期待世代 ${String(command.expectedGeneration)} が現在世代 ${currentState.generation} と一致しません`,
      };
    }
    if (!isNonEmptyString(command.reason)) {
      return {
        ok: false,
        code: 'REASON_REQUIRED',
        message: '保留解除の理由（reason）が必要です',
      };
    }
    if (expectedConfirmToken !== undefined) {
      if (
        !isNonEmptyString(command.confirmToken) ||
        /** @type {string} */ (command.confirmToken).trim() !==
          expectedConfirmToken
      ) {
        return {
          ok: false,
          code: 'CONFIRMATION_MISMATCH',
          message:
            '確認トークン（confirmToken）が現在の台帳世代と一致しません。最新の状態を再確認してください',
        };
      }
    }
    const trimmedHandoff = isNonEmptyString(command.handoffRef)
      ? /** @type {string} */ (command.handoffRef).trim()
      : undefined;
    const trimmedConfirm = isNonEmptyString(command.confirmToken)
      ? /** @type {string} */ (command.confirmToken).trim()
      : undefined;
    return {
      ok: true,
      payload: {
        version: LEDGER_VERSION,
        requestId,
        type: 'hold-release',
        expectedGeneration: /** @type {number} */ (command.expectedGeneration),
        actor,
        timestamp,
        reason: /** @type {string} */ (command.reason).trim(),
        ...(trimmedHandoff !== undefined ? { handoffRef: trimmedHandoff } : {}),
        ...(trimmedConfirm !== undefined
          ? { confirmToken: trimmedConfirm }
          : {}),
      },
    };
  }

  if (
    command.type === 'approve-release' ||
    command.type === 'approve-early-merge'
  ) {
    if (
      !isNonNegativeInteger(command.expectedGeneration) ||
      command.expectedGeneration !== currentState.generation
    ) {
      return {
        ok: false,
        code: 'EXPECTED_GENERATION_MISMATCH',
        message: `期待世代 ${String(command.expectedGeneration)} が現在世代 ${currentState.generation} と一致しません`,
      };
    }
    if (command.type === 'approve-release' && currentState.globalHold.active) {
      return {
        ok: false,
        code: 'GLOBAL_HOLD_ACTIVE',
        message: '公開保留中は approve-release を実行できません',
      };
    }
    if (
      command.type === 'approve-early-merge' &&
      !currentState.globalHold.active
    ) {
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
        message: '承認理由（reason）が必要です',
      };
    }
    if (command.type === 'approve-early-merge') {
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
    if (!isNonEmptyString(command.confirmToken)) {
      return {
        ok: false,
        code: 'CONFIRMATION_MISMATCH',
        message: '確認トークン（confirmToken）が必要です',
      };
    }
    const confirmToken = /** @type {string} */ (command.confirmToken).trim();
    if (
      expectedConfirmToken !== undefined &&
      confirmToken !== expectedConfirmToken
    ) {
      return {
        ok: false,
        code: 'CONFIRMATION_MISMATCH',
        message:
          '確認トークン（confirmToken）が現在の PR SHA・台帳世代・証跡と一致しません。最新の状態を再確認してください',
      };
    }

    const prNumber = /** @type {number} */ (command.prNumber);
    const baseSha = /** @type {string} */ (command.baseSha);
    const headSha = /** @type {string} */ (command.headSha);
    const mergeCandidateSha = /** @type {string} */ (command.mergeCandidateSha);
    const decisionRecordUrl = /** @type {string} */ (command.decisionRecordUrl);
    const evidenceRefs = cloneEvidenceRefs(
      /** @type {EvidenceRef[]} */ (command.evidenceRefs),
    );
    const reason = /** @type {string} */ (command.reason).trim();

    if (command.type === 'approve-early-merge') {
      return {
        ok: true,
        payload: {
          version: LEDGER_VERSION,
          requestId,
          type: 'approve-early-merge',
          expectedGeneration: /** @type {number} */ (
            command.expectedGeneration
          ),
          actor,
          timestamp,
          prNumber,
          baseSha,
          headSha,
          mergeCandidateSha,
          confirmToken,
          reason,
          handoffRef: /** @type {string} */ (command.handoffRef).trim(),
          acknowledgesDeployment: true,
          decisionRecordUrl,
          evidenceRefs,
        },
      };
    }

    const trimmedHandoff = isNonEmptyString(command.handoffRef)
      ? /** @type {string} */ (command.handoffRef).trim()
      : undefined;
    return {
      ok: true,
      payload: {
        version: LEDGER_VERSION,
        requestId,
        type: 'approve-release',
        expectedGeneration: /** @type {number} */ (command.expectedGeneration),
        actor,
        timestamp,
        prNumber,
        baseSha,
        headSha,
        mergeCandidateSha,
        confirmToken,
        reason,
        ...(trimmedHandoff !== undefined ? { handoffRef: trimmedHandoff } : {}),
        ...(command.acknowledgesDeployment === true
          ? { acknowledgesDeployment: true }
          : {}),
        decisionRecordUrl,
        evidenceRefs,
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
    return {
      ok: true,
      payload: {
        version: LEDGER_VERSION,
        requestId,
        type: 'revoke-pr',
        expectedGeneration: null,
        actor,
        timestamp,
        prNumber: /** @type {number} */ (command.prNumber),
        reason: /** @type {string} */ (command.reason).trim(),
      },
    };
  }

  return {
    ok: false,
    code: 'UNKNOWN_COMMAND',
    message: `未対応のコマンドです: ${String(command.type)}`,
  };
}

/**
 * 新規コマンドを署名・追記する前に現在状態・requestId・世代・確認トークンを検証する。
 * @param {{
 *   currentState: GateState,
 *   processedRequestIds: ReadonlySet<string>,
 *   command: GateCommandInput,
 *   expectedConfirmToken?: string,
 * }} input
 * @returns {{ ok: true, payload: Exclude<LedgerEventPayload, InitEventPayload> }
 *   | { ok: false, code: string, message: string }}
 */
export function prepareCommandEvent({
  currentState,
  processedRequestIds,
  command,
  expectedConfirmToken,
}) {
  const stateCheck = validateGateState(currentState);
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
    isNonEmptyString(command.requestId) &&
    processedRequestIds.has(command.requestId.trim())
  ) {
    return {
      ok: false,
      code: 'DUPLICATE_REQUEST_ID',
      message: `requestId "${command.requestId.trim()}" は処理済みのため再実行できません`,
    };
  }
  return validateCommandPayload(
    currentState,
    /** @type {Record<string, unknown>} */ (command),
    expectedConfirmToken,
  );
}

/**
 * イベントペイロードを正規化 JSON 化して署名する。
 * @template {LedgerEventPayload} T
 * @param {T} payload
 * @param {SignPayloadFn} signPayload
 * @returns {T & { sig: string }}
 */
export function signLedgerEvent(payload, signPayload) {
  const { sig: _ignored, ...unsigned } = /** @type {T & { sig?: unknown }} */ (
    payload
  );
  const canonical = canonicalizeJson(unsigned);
  const sig = signPayload(canonical);
  return /** @type {T & { sig: string }} */ ({ ...unsigned, sig });
}

/**
 * 署名付きイベントを台帳 Issue コメント本文（1 行目に機械可読マーカー、以降に監査表示）へ整形する。
 * @param {SignedLedgerEvent} signedEvent
 * @returns {string}
 */
export function renderEventComment(signedEvent) {
  const lines = [
    `${EVENT_MARKER_PREFIX}${encodeCommentJson(signedEvent)} -->`,
    `### ${signedEvent.type} (\`${signedEvent.requestId}\`)`,
    '',
    `- 実行者: \`${signedEvent.actor}\``,
    `- 時刻: ${signedEvent.timestamp}`,
    `- 理由: ${signedEvent.reason}`,
  ];
  if (signedEvent.expectedGeneration !== null) {
    lines.push(`- 期待世代: ${signedEvent.expectedGeneration}`);
  }
  if ('prNumber' in signedEvent && signedEvent.prNumber !== undefined) {
    lines.push(`- 対象 PR: #${signedEvent.prNumber}`);
  }
  if ('baseSha' in signedEvent && signedEvent.baseSha) {
    lines.push(
      `- 対象 SHA: base=\`${signedEvent.baseSha.slice(0, 7)}\` head=\`${signedEvent.headSha.slice(0, 7)}\` cand=\`${signedEvent.mergeCandidateSha.slice(0, 7)}\``,
    );
  }
  if ('handoffRef' in signedEvent && signedEvent.handoffRef) {
    lines.push(`- 引き継ぎ参照: ${signedEvent.handoffRef}`);
  }
  return lines.join('\n');
}

/**
 * 署名付きチェックポイントを生成する。
 * @param {{
 *   state: GateState | null,
 *   eventCount: number,
 *   maxCommentId: number,
 *   signPayload: SignPayloadFn,
 *   hashText: HashTextFn,
 * }} input
 * @returns {SignedLedgerCheckpoint}
 */
export function createSignedCheckpoint({
  state,
  eventCount,
  maxCommentId,
  signPayload,
  hashText,
}) {
  const unsigned = {
    version: LEDGER_VERSION,
    eventCount,
    maxCommentId,
    generation: state ? state.generation : 0,
    stateDigest: state ? hashText(canonicalizeJson(state)) : null,
  };
  const sig = signPayload(canonicalizeJson(unsigned));
  return /** @type {SignedLedgerCheckpoint} */ ({ ...unsigned, sig });
}

/**
 * 署名付きチェックポイントと人間・配信後通知向けの要約 JSON を含む台帳 Issue 本文を整形する。
 * @param {GateState | null} state
 * @param {SignedLedgerCheckpoint} checkpoint
 * @returns {string}
 */
export function renderLedgerBody(state, checkpoint) {
  const checkpointLine = `${CHECKPOINT_MARKER_PREFIX}${encodeCommentJson(checkpoint)} -->`;
  if (!state) {
    return [
      LEDGER_MARKER,
      checkpointLine,
      '# Release Gate Ledger',
      '',
      '- 状態: 初期化中（署名付き init イベントの追記待ち）',
    ].join('\n');
  }
  const activeCount = Object.values(state.approvals).filter(
    (entry) => entry.status === 'active',
  ).length;
  const holdText = state.globalHold.active ? '保留中' : '解除済み';
  return [
    LEDGER_MARKER,
    checkpointLine,
    '# Release Gate Ledger',
    '',
    `- 状態: ${holdText}（holdGeneration: ${state.globalHold.generation}）`,
    `- 世代: ${state.generation}`,
    `- 有効な承認数: ${activeCount}`,
    `- 最終更新: ${state.globalHold.updatedAt} (${state.globalHold.updatedBy})`,
    '',
    '> 注記: 正本は署名付きイベントコメント列です。本文の JSON は閲覧および配信後通知用の要約であり、ゲート判定では署名付きイベント列を再再生して検証します。',
    '',
    '```json',
    JSON.stringify(state, null, 2),
    '```',
  ].join('\n');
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
 * @returns {{ ok: true, issue: T } | { ok: false, code: string, message: string, issueNumbers?: number[] }}
 */
export function selectLedgerIssue(issues, allowedAuthors) {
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
  return { ok: true, issue: candidates[0] };
}

/**
 * 台帳 Issue 本文の署名付きチェックポイントと要約 JSON 整合性を検証する。
 * @param {{
 *   body: string | null | undefined,
 *   verifySignature: VerifySignatureFn,
 *   hashText: HashTextFn,
 * }} input
 * @returns {{ ok: true, checkpoint: SignedLedgerCheckpoint }
 *   | { ok: false, code: 'LEDGER_CHECKPOINT_INVALID', message: string }}
 */
function verifyLedgerCheckpoint({ body, verifySignature, hashText }) {
  if (typeof body !== 'string' || firstLine(body) !== LEDGER_MARKER) {
    return {
      ok: false,
      code: 'LEDGER_CHECKPOINT_INVALID',
      message: '台帳 Issue の 1 行目が管理マーカーと一致しません',
    };
  }

  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const checkpointLines = lines.filter((line) =>
    line.trimStart().startsWith(CHECKPOINT_MARKER_PREFIX),
  );
  if (checkpointLines.length !== 1) {
    return {
      ok: false,
      code: 'LEDGER_CHECKPOINT_INVALID',
      message: `台帳本文の署名付きチェックポイントが 1 件ではありません（${checkpointLines.length} 件）`,
    };
  }

  const match = CHECKPOINT_LINE_PATTERN.exec(checkpointLines[0].trim());
  if (!match) {
    return {
      ok: false,
      code: 'LEDGER_CHECKPOINT_INVALID',
      message: '台帳チェックポイント行の形式が不正です',
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(match[1]);
  } catch {
    return {
      ok: false,
      code: 'LEDGER_CHECKPOINT_INVALID',
      message: '台帳チェックポイントの JSON を解釈できません',
    };
  }

  if (
    !isPlainObject(parsed) ||
    parsed.version !== LEDGER_VERSION ||
    !isNonNegativeInteger(parsed.eventCount) ||
    !isNonNegativeInteger(parsed.maxCommentId) ||
    !isNonNegativeInteger(parsed.generation) ||
    (parsed.stateDigest !== null && !isNonEmptyString(parsed.stateDigest)) ||
    !isNonEmptyString(parsed.sig)
  ) {
    return {
      ok: false,
      code: 'LEDGER_CHECKPOINT_INVALID',
      message: '台帳チェックポイントのスキーマが不正です',
    };
  }

  const { sig, ...unsigned } = parsed;
  if (
    !verifySignature(canonicalizeJson(unsigned), /** @type {string} */ (sig))
  ) {
    return {
      ok: false,
      code: 'LEDGER_CHECKPOINT_INVALID',
      message: '台帳チェックポイントの暗号署名が不正です',
    };
  }

  if (parsed.stateDigest !== null) {
    const jsonMatches = [...body.matchAll(JSON_FENCE_PATTERN)];
    if (jsonMatches.length !== 1) {
      return {
        ok: false,
        code: 'LEDGER_CHECKPOINT_INVALID',
        message: '台帳本文の要約 JSON ブロックが改ざんまたは欠落しています',
      };
    }
    let summaryJson;
    try {
      summaryJson = JSON.parse(jsonMatches[0][1]);
    } catch {
      return {
        ok: false,
        code: 'LEDGER_CHECKPOINT_INVALID',
        message: '台帳本文の要約 JSON を解釈できません',
      };
    }
    const actualDigest = hashText(canonicalizeJson(summaryJson));
    if (actualDigest !== parsed.stateDigest) {
      return {
        ok: false,
        code: 'LEDGER_CHECKPOINT_INVALID',
        message:
          '台帳本文の要約 JSON が署名付きチェックポイントと一致しません（直接編集された可能性があります）',
      };
    }
  }

  return {
    ok: true,
    checkpoint: /** @type {SignedLedgerCheckpoint} */ (parsed),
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

/**
 * @param {Record<string, ApprovalRecord>} approvals
 * @param {number} nextGeneration
 * @param {string} timestamp
 * @param {string} actor
 * @param {string} revocationReason
 * @returns {Record<string, ApprovalRecord>}
 */
function invalidateActiveApprovals(
  approvals,
  nextGeneration,
  timestamp,
  actor,
  revocationReason,
) {
  /** @type {Record<string, ApprovalRecord>} */
  const nextApprovals = {};
  for (const [key, record] of Object.entries(approvals)) {
    nextApprovals[key] =
      record.status === 'active'
        ? {
            ...record,
            evidenceRefs: cloneEvidenceRefs(record.evidenceRefs),
            status: 'invalidated',
            generation: nextGeneration,
            revokedAt: timestamp,
            revokedBy: actor,
            revocationReason,
          }
        : {
            ...record,
            evidenceRefs: cloneEvidenceRefs(record.evidenceRefs),
          };
  }
  return nextApprovals;
}

/**
 * 署名検証済みのイベントを状態機械へ適用する。
 * @param {GateState} state
 * @param {Record<string, unknown>} event
 * @returns {{ ok: true, nextState: GateState } | { ok: false, code: string, message: string }}
 */
function applyVerifiedEvent(state, event) {
  if (event.version !== LEDGER_VERSION) {
    return {
      ok: false,
      code: 'INVALID_EVENT_VERSION',
      message: 'イベントの version が未対応です',
    };
  }
  if (event.type === 'init') {
    return {
      ok: false,
      code: 'DUPLICATE_INIT',
      message: 'init イベントが重複しています',
    };
  }

  const validated = validateCommandPayload(state, event, undefined);
  if (!validated.ok) return validated;
  const payload = validated.payload;

  const nextGeneration = state.generation + 1;
  const { actor, timestamp } = payload;

  if (payload.type === 'hold-start') {
    return {
      ok: true,
      nextState: {
        version: LEDGER_VERSION,
        generation: nextGeneration,
        releaseOwners: [...state.releaseOwners],
        globalHold: {
          active: true,
          generation: state.globalHold.generation + 1,
          reason: payload.reason,
          updatedAt: timestamp,
          updatedBy: actor,
          handoffRef: payload.handoffRef,
        },
        approvals: invalidateActiveApprovals(
          state.approvals,
          nextGeneration,
          timestamp,
          actor,
          'global-hold-started',
        ),
      },
    };
  }

  if (payload.type === 'hold-release') {
    return {
      ok: true,
      nextState: {
        version: LEDGER_VERSION,
        generation: nextGeneration,
        releaseOwners: [...state.releaseOwners],
        globalHold: {
          active: false,
          generation: state.globalHold.generation + 1,
          reason: payload.reason,
          updatedAt: timestamp,
          updatedBy: actor,
          handoffRef: payload.handoffRef ?? state.globalHold.handoffRef,
        },
        approvals: invalidateActiveApprovals(
          state.approvals,
          nextGeneration,
          timestamp,
          actor,
          'global-hold-released',
        ),
      },
    };
  }

  if (
    payload.type === 'approve-release' ||
    payload.type === 'approve-early-merge'
  ) {
    /** @type {ApprovalRecord} */
    const approval = {
      prNumber: payload.prNumber,
      mode: payload.type === 'approve-early-merge' ? 'early-merge' : 'release',
      status: 'active',
      generation: nextGeneration,
      holdGeneration: state.globalHold.generation,
      baseSha: payload.baseSha,
      headSha: payload.headSha,
      mergeCandidateSha: payload.mergeCandidateSha,
      approvedBy: actor,
      approvedAt: timestamp,
      reason: payload.reason,
      handoffRef: payload.handoffRef ?? '',
      acknowledgesDeployment: payload.acknowledgesDeployment === true,
      decisionRecordUrl: payload.decisionRecordUrl,
      evidenceRefs: payload.evidenceRefs,
      revokedAt: null,
      revokedBy: null,
      revocationReason: null,
    };

    return {
      ok: true,
      nextState: {
        version: LEDGER_VERSION,
        generation: nextGeneration,
        releaseOwners: [...state.releaseOwners],
        globalHold: { ...state.globalHold },
        approvals: {
          ...cloneApprovals(state.approvals),
          [String(payload.prNumber)]: approval,
        },
      },
    };
  }

  const key = String(payload.prNumber);
  const existing = state.approvals[key];
  /** @type {ApprovalRecord} */
  const revokedRecord = existing
    ? {
        ...existing,
        evidenceRefs: cloneEvidenceRefs(existing.evidenceRefs),
        status: 'revoked',
        generation: nextGeneration,
        revokedAt: timestamp,
        revokedBy: actor,
        revocationReason: payload.reason,
      }
    : {
        prNumber: payload.prNumber,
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
        revocationReason: payload.reason,
      };
  return {
    ok: true,
    nextState: {
      version: LEDGER_VERSION,
      generation: nextGeneration,
      releaseOwners: [...state.releaseOwners],
      globalHold: { ...state.globalHold },
      approvals: {
        ...cloneApprovals(state.approvals),
        [key]: revokedRecord,
      },
    },
  };
}

/**
 * 台帳 Issue の署名付きチェックポイントと署名付きイベントコメント列を検証・決定論的リプレイして
 * 正本状態（GateState）を導出する。台帳本文の JSON は一切信頼しない。
 * @template {LedgerIssue} T
 * @param {{
 *   ledgerIssue: T,
 *   ledgerComments: IssueComment[],
 *   allowedLedgerAuthors: string[],
 *   verifySignature: VerifySignatureFn,
 *   hashText: HashTextFn,
 * }} input
 * @returns {{
 *   ok: true,
 *   issue: T,
 *   state: GateState,
 *   checkpoint: SignedLedgerCheckpoint,
 *   eventCount: number,
 *   maxCommentId: number,
 *   processedRequestIds: Set<string>,
 *   appliedRequestIds: string[],
 *   rejectedEvents: RejectedReplayEvent[],
 * } | { ok: false, code: string, message: string }}
 */
export function replayLedgerEvents({
  ledgerIssue,
  ledgerComments,
  allowedLedgerAuthors,
  verifySignature,
  hashText,
}) {
  const allowedSet = new Set(allowedLedgerAuthors.filter(isNonEmptyString));
  if (
    !ledgerIssue ||
    ledgerIssue.pull_request ||
    ledgerIssue.state !== 'open' ||
    !hasLedgerLabel(ledgerIssue.labels) ||
    !ledgerIssue.user ||
    !allowedSet.has(ledgerIssue.user.login)
  ) {
    return {
      ok: false,
      code: 'UNAUTHORIZED_LEDGER_AUTHOR',
      message: '台帳 Issue の属性または作成者が許可条件を満たしていません',
    };
  }

  const checkpointResult = verifyLedgerCheckpoint({
    body: ledgerIssue.body,
    verifySignature,
    hashText,
  });
  if (!checkpointResult.ok) return checkpointResult;
  const { checkpoint } = checkpointResult;

  const sortedComments = [...ledgerComments].sort((a, b) => a.id - b.id);
  /** @type {Array<{ commentId: number, event: Record<string, unknown> }>} */
  const verifiedEvents = [];

  for (const comment of sortedComments) {
    const line1 = firstLine(comment.body);
    if (
      typeof line1 !== 'string' ||
      !line1.trimStart().startsWith(EVENT_MARKER_PREFIX)
    ) {
      continue;
    }
    if (!isPositiveInteger(comment.id)) {
      return {
        ok: false,
        code: 'EVENT_SIGNATURE_INVALID',
        message: '署名付きイベントコメントの ID が不正です',
      };
    }
    const match = EVENT_LINE_PATTERN.exec(line1.trim());
    if (!match) {
      return {
        ok: false,
        code: 'EVENT_SIGNATURE_INVALID',
        message: `イベントコメント #${comment.id} のマーカー形式が不正です`,
      };
    }
    let parsed;
    try {
      parsed = JSON.parse(match[1]);
    } catch {
      return {
        ok: false,
        code: 'EVENT_SIGNATURE_INVALID',
        message: `イベントコメント #${comment.id} の JSON を解釈できません`,
      };
    }
    if (
      !isPlainObject(parsed) ||
      !isNonEmptyString(parsed.sig) ||
      !isNonEmptyString(parsed.requestId)
    ) {
      return {
        ok: false,
        code: 'EVENT_SIGNATURE_INVALID',
        message: `イベントコメント #${comment.id} の署名または requestId が欠落しています`,
      };
    }
    const { sig, ...unsigned } = parsed;
    if (
      !verifySignature(canonicalizeJson(unsigned), /** @type {string} */ (sig))
    ) {
      return {
        ok: false,
        code: 'EVENT_SIGNATURE_INVALID',
        message: `イベントコメント #${comment.id} の暗号署名が不正です`,
      };
    }
    verifiedEvents.push({ commentId: comment.id, event: unsigned });
  }

  const maxVerifiedCommentId =
    verifiedEvents.length > 0
      ? verifiedEvents[verifiedEvents.length - 1].commentId
      : 0;
  if (
    verifiedEvents.length < checkpoint.eventCount ||
    (checkpoint.maxCommentId > 0 &&
      maxVerifiedCommentId < checkpoint.maxCommentId)
  ) {
    return {
      ok: false,
      code: 'LEDGER_HISTORY_TRUNCATED',
      message: `署名付きイベント履歴がチェックポイントより減少しています（verified=${verifiedEvents.length}/${checkpoint.eventCount}, maxId=${maxVerifiedCommentId}/${checkpoint.maxCommentId}）`,
    };
  }

  if (verifiedEvents.length === 0) {
    return {
      ok: false,
      code: 'LEDGER_MISSING_INIT',
      message: '署名付き init イベントが存在しません',
    };
  }

  const firstEvent = verifiedEvents[0].event;
  if (firstEvent.type !== 'init') {
    return {
      ok: false,
      code: 'LEDGER_MISSING_INIT',
      message: '最初の署名付きイベントが init ではありません',
    };
  }
  const initValidated = buildInitEvent({
    requestId: /** @type {string} */ (firstEvent.requestId),
    actor: /** @type {string} */ (firstEvent.actor),
    timestamp: /** @type {string} */ (firstEvent.timestamp),
    releaseOwners: /** @type {string[]} */ (firstEvent.releaseOwners),
    reason: /** @type {string} */ (firstEvent.reason),
    handoffRef: /** @type {string} */ (firstEvent.handoffRef),
  });
  if (!initValidated.ok) {
    return {
      ok: false,
      code: 'LEDGER_MISSING_INIT',
      message: `init イベントが不正です: ${initValidated.message}`,
    };
  }

  const initPayload = initValidated.payload;
  const stateAuthors = allowedStateAuthors(initPayload.releaseOwners);
  if (!stateAuthors.includes(ledgerIssue.user.login)) {
    return {
      ok: false,
      code: 'UNAUTHORIZED_LEDGER_AUTHOR',
      message:
        '台帳 Issue の作成者が releaseOwners の許可リストに含まれていません',
    };
  }

  /** @type {GateState} */
  let state = {
    version: LEDGER_VERSION,
    generation: 1,
    releaseOwners: [...initPayload.releaseOwners],
    globalHold: {
      active: true,
      generation: 1,
      reason: initPayload.reason,
      updatedAt: initPayload.timestamp,
      updatedBy: initPayload.actor,
      handoffRef: initPayload.handoffRef,
    },
    approvals: {},
  };

  /** @type {Set<string>} */
  const processedRequestIds = new Set([initPayload.requestId]);
  /** @type {string[]} */
  const appliedRequestIds = [initPayload.requestId];
  /** @type {RejectedReplayEvent[]} */
  const rejectedEvents = [];

  for (let i = 1; i < verifiedEvents.length; i += 1) {
    const { commentId, event } = verifiedEvents[i];
    const requestId = /** @type {string} */ (event.requestId).trim();
    const type = String(event.type ?? 'unknown');

    if (processedRequestIds.has(requestId)) {
      rejectedEvents.push({
        commentId,
        requestId,
        type,
        code: 'DUPLICATE_REQUEST_ID',
        message: `重複 requestId "${requestId}" を無視しました`,
      });
      continue;
    }

    const applied = applyVerifiedEvent(state, event);
    processedRequestIds.add(requestId);
    if (!applied.ok) {
      rejectedEvents.push({
        commentId,
        requestId,
        type,
        code: applied.code,
        message: applied.message,
      });
      continue;
    }

    state = applied.nextState;
    appliedRequestIds.push(requestId);
  }

  if (state.generation < checkpoint.generation) {
    return {
      ok: false,
      code: 'LEDGER_HISTORY_TRUNCATED',
      message: `リプレイ後の世代（${state.generation}）がチェックポイント世代（${checkpoint.generation}）を下回っています`,
    };
  }

  return {
    ok: true,
    issue: ledgerIssue,
    state,
    checkpoint,
    eventCount: verifiedEvents.length,
    maxCommentId: maxVerifiedCommentId,
    processedRequestIds,
    appliedRequestIds,
    rejectedEvents,
  };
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
 *   prBody?: string | null,
 *   prAuthor?: GitHubUser | null,
 *   comments: IssueComment[],
 *   allowedEvidenceAuthors: string[],
 *   expectedGeneration?: number,
 *   nowIso?: string,
 *   hashText: HashTextFn,
 * }} input
 * @returns {GateEvaluation}
 */
export function evaluatePrGate({
  state,
  pr,
  prBody,
  prAuthor,
  comments,
  allowedEvidenceAuthors,
  expectedGeneration,
  nowIso,
  hashText,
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

  const evidenceResult = verifyEvidenceRefs({
    evidenceRefs: approval.evidenceRefs,
    prBody: prBody !== undefined ? prBody : (pr.body ?? ''),
    prAuthor: prAuthor !== undefined ? prAuthor : (pr.author ?? null),
    prComments: comments,
    allowedEvidenceAuthors,
    nowIso,
    hashText,
  });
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
