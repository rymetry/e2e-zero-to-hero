// 公開判定・配信履歴の共通ドメイン定義（deploy-gate / pr-verification / post-deploy-reminder の単一正本）。
// 外部 I/O を持たず、PR 案内・本番配信ゲート・配信後リマインドで同一の解釈を保証する。

export const DEPLOY_RECORD_ENVIRONMENT = 'production-release';
export const DEPLOY_RECORD_SCHEMA = 'deploy-record-v2';

const SHA40_PATTERN = /^[0-9a-f]{40}$/;
const ISO_UTC_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const MEMO_HEADING_PATTERN = /^###\s+差分検証メモ\s*$/gm;
const NEXT_HEADING_PATTERN = /^#{1,3}\s+/;

const UNVERIFIED_ALLOWED_NONE_PATTERN =
  /^(?:なし|該当なし|未検証なし|未検証項目なし|none|n\/a|-)$/i;
const VIEWPOINT18_SUBJECT_PATTERN = /(?:観点\s*18|X-14|公開時必須)/i;
const NON_POST_DEPLOY_REQUIRED_PATTERN =
  /(?:\bX-(?:0[1-9]|1[0-3])\b|観点\s*(?:0?[1-9]|1[0-7]|19|2[0-3])(?!\d)|変異テスト|pnpm\s+(?:check|test|build|mutate)|型検査|リンク検査|画面確認|キーボード|アクセシビリティ|スキル同期|ローカル動作|公式仕様|初回全件|不合格|失敗|失効|期限切れ|TODO|WIP|TBD|確認中)/i;
const HARD_FAILURE_OR_INVALID_PATTERN =
  /(?:不合格|TODO|WIP|失効|期限切れ|確認中)/i;
const EVIDENCE_FAILURE_OR_INVALID_PATTERN =
  /(?:不合格|未検証|TODO|WIP|失効|期限切れ|確認中)/i;
const PLACEHOLDER_PATTERN = /(?:<!--|<40桁|例:|\(未記入\)|TBD)/i;

const GITHUB_COMMENT_URL_PATTERN =
  /(?:https?:\/\/|(?<![A-Za-z0-9_.:/-])\/\/)(?:www\.)?github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(?:issues|pull)\/(\d+)\/?(?:\?(?:[^#\s()\u0080-\uffff]|\([^#\s()\u0080-\uffff]*\))*)?#issuecomment-(\d+)\b/gi;
const SHORT_COMMENT_REF_PATTERN = /(?<![A-Za-z0-9_/-])#issuecomment-(\d+)\b/g;
const GITHUB_RUN_URL_PATTERN =
  /(?:https?:\/\/|(?<![A-Za-z0-9_.:/-])\/\/)(?:www\.)?github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/actions\/runs\/(\d+)\b/gi;
const ANY_HTTP_URL_PATTERN =
  /(?:https?:\/\/|(?<![A-Za-z0-9_.:/-])\/\/)(?:[^\s<>()"'[\]\u0080-\uffff]|\([^\s<>()"'[\]\u0080-\uffff]*\))+/gi;

const BACKTICK_FENCE_OPEN_PATTERN = /^ {0,3}(`{3,})[^`]*$/;
const TILDE_FENCE_OPEN_PATTERN = /^ {0,3}(~{3,}).*$/;
const BACKTICK_FENCE_CLOSE_PATTERN = /^ {0,3}(`{3,})[ \t]*$/;
const TILDE_FENCE_CLOSE_PATTERN = /^ {0,3}(~{3,})[ \t]*$/;
const ATX_HEADING_PATTERN = /^ {0,3}#{1,6}(?:\s|$)/;
const HTML_COMMENT_LINE_START_PATTERN = /^ {0,3}<!--/;
const TABLE_ROW_LINE_PATTERN = /^ {0,3}\|/;
const BLOCKQUOTE_LINE_PATTERN = /^ {0,3}>/;
const LIST_ITEM_LINE_PATTERN = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]+|$)/;
const THEMATIC_BREAK_LINE_PATTERN =
  /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const TABLE_SEPARATOR_CELL_PATTERN = /^:?-{2,}:?$/;
const THREE_DIGIT_STATUS_PATTERN = /^\d{3}$/;
const TRAILING_GH_HTTP_STATUS_PATTERN = /\(HTTP\s+(\d{3})\)\s*$/i;

/**
 * @param {unknown} value
 * @returns {number | null}
 */
export function parseStrictIsoMs(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!ISO_UTC_PATTERN.test(trimmed)) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function isSha40(value) {
  return typeof value === 'string' && SHA40_PATTERN.test(value);
}

/**
 * 指定のアクターが許可オーナー一覧に大文字・小文字を区別せず（前後空白除去後）一致するか判定する。
 * @param {unknown} actor
 * @param {unknown} owners
 * @returns {boolean}
 */
export function isTrustedOwner(actor, owners) {
  if (typeof actor !== 'string' || !Array.isArray(owners)) return false;
  const normalizedActor = actor.trim().toLowerCase();
  if (normalizedActor.length === 0) return false;
  for (const owner of owners) {
    if (typeof owner !== 'string') continue;
    const normalizedOwner = owner.trim().toLowerCase();
    if (normalizedOwner.length > 0 && normalizedOwner === normalizedActor) {
      return true;
    }
  }
  return false;
}

/**
 * GitHub GraphQL の Deployment.payload（二重 JSON エンコード文字列を含む）を安全に展開する。
 * @param {unknown} rawPayload
 * @returns {Record<string, any> | null}
 */
export function parseDeploymentPayload(rawPayload) {
  let current = rawPayload;
  for (let pass = 0; pass < 2 && typeof current === 'string'; pass += 1) {
    const trimmed = current.trim();
    if (trimmed.length === 0) return null;
    try {
      current = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (
    typeof current === 'object' &&
    current !== null &&
    !Array.isArray(current)
  ) {
    return /** @type {Record<string, any>} */ (current);
  }
  return null;
}

/**
 * `key=value` の空白区切り構造化メッセージを解析する。重複キーや不正トークンは拒否する。
 * @param {unknown} message
 * @returns {{ ok: true, fields: Record<string, string> } | { ok: false, reason: string }}
 */
export function parseStructuredKeyValues(message) {
  if (typeof message !== 'string') {
    return { ok: false, reason: 'MESSAGE_NOT_STRING' };
  }
  const trimmed = message.trim();
  if (trimmed.length === 0) {
    return { ok: false, reason: 'MESSAGE_EMPTY' };
  }
  /** @type {Record<string, string>} */
  const fields = {};
  const tokens = trimmed.split(/\s+/);
  for (const token of tokens) {
    if (token === 'v1') continue;
    const eq = token.indexOf('=');
    if (eq <= 0 || eq === token.length - 1) {
      return { ok: false, reason: 'MALFORMED_TOKEN' };
    }
    const key = token.slice(0, eq);
    const val = token.slice(eq + 1);
    if (!/^[A-Za-z0-9_.-]+$/.test(key)) {
      return { ok: false, reason: 'INVALID_KEY' };
    }
    if (Object.hasOwn(fields, key)) {
      return { ok: false, reason: 'DUPLICATE_KEY' };
    }
    fields[key] = val;
  }
  return { ok: true, fields };
}

/** @param {string | undefined} raw */
function cleanMetaToken(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-' || trimmed.toLowerCase() === 'none') {
    return null;
  }
  return trimmed;
}

/**
 * 固定の保留管理 Issue（vars.RELEASE_HOLD_ISSUE_NUMBER）から公開状態を判定する。
 * ClosedEvent.id は同一性照合（===）のみに使用し、大小比較には使わない。
 * @param {{
 *   fetchError?: boolean,
 *   isPullRequest?: boolean,
 *   repo?: string | null,
 *   number?: number | null,
 *   author?: string | null,
 *   state?: string | null,
 *   stateReason?: string | null,
 *   latestClosedEvent?: {
 *     id?: string | null,
 *     createdAt?: string | null,
 *     actor?: string | null,
 *     closer?: unknown,
 *   } | null,
 * } | null | undefined} holdIssue
 * @param {{
 *   expectedRepo: string,
 *   expectedIssueNumber: number,
 *   owners: readonly string[],
 * }} options
 * @returns {{
 *   kind: 'INVALID_OR_UNAVAILABLE' | 'OPEN' | 'RELEASED' | 'CLOSED_UNTRUSTED',
 *   blocksDeploy: boolean,
 *   reason:
 *     | 'HOLD_ISSUE_UNAVAILABLE'
 *     | 'HOLD_ISSUE_INVALID'
 *     | 'HOLD_OPEN'
 *     | 'HOLD_RELEASED'
 *     | 'HOLD_CLOSED_UNTRUSTED',
 *   holdEventId: string | null,
 *   holdReleasedAt: string | null,
 *   holdReleasedMs: number | null,
 * }}
 */
export function evaluateHoldIssue(
  holdIssue,
  { expectedRepo, expectedIssueNumber, owners },
) {
  if (!holdIssue || holdIssue.fetchError === true) {
    return {
      kind: 'INVALID_OR_UNAVAILABLE',
      blocksDeploy: true,
      reason: 'HOLD_ISSUE_UNAVAILABLE',
      holdEventId: null,
      holdReleasedAt: null,
      holdReleasedMs: null,
    };
  }

  const normalizedExpectedRepo =
    typeof expectedRepo === 'string' ? expectedRepo.trim().toLowerCase() : '';
  const normalizedIssueRepo =
    typeof holdIssue.repo === 'string'
      ? holdIssue.repo.trim().toLowerCase()
      : '';

  if (
    normalizedExpectedRepo.length === 0 ||
    !Number.isInteger(expectedIssueNumber) ||
    expectedIssueNumber <= 0 ||
    holdIssue.isPullRequest === true ||
    normalizedIssueRepo !== normalizedExpectedRepo ||
    holdIssue.number !== expectedIssueNumber ||
    !isTrustedOwner(holdIssue.author, owners)
  ) {
    return {
      kind: 'INVALID_OR_UNAVAILABLE',
      blocksDeploy: true,
      reason: 'HOLD_ISSUE_INVALID',
      holdEventId: null,
      holdReleasedAt: null,
      holdReleasedMs: null,
    };
  }

  const normalizedState = String(holdIssue.state ?? '')
    .trim()
    .toUpperCase();
  if (normalizedState === 'OPEN') {
    return {
      kind: 'OPEN',
      blocksDeploy: true,
      reason: 'HOLD_OPEN',
      holdEventId: null,
      holdReleasedAt: null,
      holdReleasedMs: null,
    };
  }

  const ev = holdIssue.latestClosedEvent;
  const releasedMs = parseStrictIsoMs(ev?.createdAt);
  if (
    normalizedState === 'CLOSED' &&
    String(holdIssue.stateReason ?? '')
      .trim()
      .toUpperCase() === 'COMPLETED' &&
    ev &&
    typeof ev.id === 'string' &&
    ev.id.trim().length > 0 &&
    isTrustedOwner(ev.actor, owners) &&
    ev.closer === null &&
    releasedMs !== null &&
    typeof ev.createdAt === 'string'
  ) {
    return {
      kind: 'RELEASED',
      blocksDeploy: false,
      reason: 'HOLD_RELEASED',
      holdEventId: ev.id.trim(),
      holdReleasedAt: ev.createdAt.trim(),
      holdReleasedMs: releasedMs,
    };
  }

  return {
    kind: 'CLOSED_UNTRUSTED',
    blocksDeploy: true,
    reason: 'HOLD_CLOSED_UNTRUSTED',
    holdEventId: null,
    holdReleasedAt: null,
    holdReleasedMs: null,
  };
}

/**
 * `production-release` Deployment から Cloudflare 実配信時刻（`cfDeployedAt`）と識別子だけを抽出する。
 * GitHub 側の登録時刻（`createdAt` / `latestStatusCreatedAt`）へは一切代替しない。
 * `baseline` の `payload.cfDeployedAt` フォールバックは `latestDescription` が空または欠損のときだけ許可し、
 * 非空の `latestDescription` が不正な場合はフェイルクローズ（全項目 `null`）とする。
 * @param {{
 *   deployMode?: string | null,
 *   latestDescription?: string | null,
 *   payload?: Record<string, any> | null,
 * }} input
 * @returns {{
 *   cfDeployedAt: string | null,
 *   cfDeployedMs: number | null,
 *   cfVersionId: string | null,
 *   cfDeploymentId: string | null,
 * }}
 */
export function extractRealCfDeploymentMeta({
  deployMode,
  latestDescription,
  payload,
}) {
  const rawDesc =
    typeof latestDescription === 'string'
      ? latestDescription
      : latestDescription == null
        ? ''
        : String(latestDescription);
  const hasNonEmptyDesc = rawDesc.trim().length > 0;
  const parsedDesc = parseStructuredKeyValues(rawDesc);

  if (hasNonEmptyDesc && !parsedDesc.ok) {
    return {
      cfDeployedAt: null,
      cfDeployedMs: null,
      cfVersionId: null,
      cfDeploymentId: null,
    };
  }

  const descHasAt = parsedDesc.ok && Object.hasOwn(parsedDesc.fields, 'at');
  let cfDeployedAt = null;
  if (descHasAt) {
    const rawAt = parsedDesc.fields.at;
    cfDeployedAt = parseStrictIsoMs(rawAt) !== null ? rawAt.trim() : null;
  } else if (
    !hasNonEmptyDesc &&
    deployMode === 'baseline' &&
    typeof payload?.cfDeployedAt === 'string'
  ) {
    cfDeployedAt =
      parseStrictIsoMs(payload.cfDeployedAt) !== null
        ? payload.cfDeployedAt.trim()
        : null;
  }

  const cfDeployedMs =
    cfDeployedAt !== null ? parseStrictIsoMs(cfDeployedAt) : null;
  const cfVersionId =
    (parsedDesc.ok ? cleanMetaToken(parsedDesc.fields.ver) : null) ??
    (!hasNonEmptyDesc && deployMode === 'baseline'
      ? cleanMetaToken(payload?.cfVersionId)
      : null);
  const cfDeploymentId =
    (parsedDesc.ok ? cleanMetaToken(parsedDesc.fields.dep) : null) ??
    (!hasNonEmptyDesc && deployMode === 'baseline'
      ? cleanMetaToken(payload?.cfDeploymentId)
      : null);

  return {
    cfDeployedAt,
    cfDeployedMs,
    cfVersionId,
    cfDeploymentId,
  };
}

/**
 * 現在位置から同一ブロック内でちょうど `tickCount` 個連続するバッククォート列の開始位置を探す。
 * 空行・テーブル行・引用・リスト・水平線・コードフェンス開始行・ATX 見出し行・行頭 HTML コメントを越えては探索しない。
 * @param {string} text
 * @param {number} fromIndex
 * @param {number} tickCount
 * @returns {number}
 */
function findClosingBacktickRun(text, fromIndex, tickCount) {
  const len = text.length;
  const prevNl = fromIndex > 0 ? text.lastIndexOf('\n', fromIndex - 1) : -1;
  let currentLineStart = prevNl === -1 ? 0 : prevNl + 1;
  let j = fromIndex;
  while (j < len) {
    if (text[j] === '\n') {
      const currentLine = text.slice(currentLineStart, j);
      if (TABLE_ROW_LINE_PATTERN.test(currentLine)) {
        return -1;
      }
      const nextLineStart = j + 1;
      if (nextLineStart >= len) return -1;
      const nextNl = text.indexOf('\n', nextLineStart);
      const nextLineEnd = nextNl === -1 ? len : nextNl;
      const nextLine = text.slice(nextLineStart, nextLineEnd);
      if (
        /^[ \t]*$/.test(nextLine) ||
        BACKTICK_FENCE_OPEN_PATTERN.test(nextLine) ||
        TILDE_FENCE_OPEN_PATTERN.test(nextLine) ||
        ATX_HEADING_PATTERN.test(nextLine) ||
        HTML_COMMENT_LINE_START_PATTERN.test(nextLine) ||
        TABLE_ROW_LINE_PATTERN.test(nextLine) ||
        BLOCKQUOTE_LINE_PATTERN.test(nextLine) ||
        LIST_ITEM_LINE_PATTERN.test(nextLine) ||
        THEMATIC_BREAK_LINE_PATTERN.test(nextLine)
      ) {
        return -1;
      }
      currentLineStart = nextLineStart;
      j += 1;
      continue;
    }
    if (text[j] === '`') {
      let runEnd = j;
      while (runEnd < len && text[runEnd] === '`') {
        runEnd += 1;
      }
      if (runEnd - j === tickCount) {
        return j;
      }
      j = runEnd;
      continue;
    }
    j += 1;
  }
  return -1;
}

/**
 * Markdown 本文からコードフェンス（``` / ~~~）と HTML コメント（<!-- ... -->、未閉鎖含む）を
 * 単一パスで除いた可視本文を返す。
 * HTML コメント内のフェンスを誤開始せず、CommonMark のバッククォート info 文字列規則と
 * インラインコードスパン（`<!--` など）を尊重する。
 * @param {string} markdown
 * @returns {string}
 */
export function stripVisibleMarkdownIgnoredRegions(markdown) {
  const text = markdown.replace(/\r\n/g, '\n');
  const len = text.length;
  /** @type {string[]} */
  const out = [];
  /** @type {'normal' | 'fence' | 'comment'} */
  let state = 'normal';
  let fenceChar = '';
  let fenceLen = 0;
  let i = 0;

  while (i < len) {
    if (state === 'fence') {
      const nl = text.indexOf('\n', i);
      const lineEnd = nl === -1 ? len : nl;
      const line = text.slice(i, lineEnd);
      const closeMatch =
        fenceChar === '`'
          ? BACKTICK_FENCE_CLOSE_PATTERN.exec(line)
          : TILDE_FENCE_CLOSE_PATTERN.exec(line);
      if (closeMatch && closeMatch[1].length >= fenceLen) {
        state = 'normal';
        fenceChar = '';
        fenceLen = 0;
      }
      if (nl !== -1) out.push('\n');
      i = nl === -1 ? len : nl + 1;
      continue;
    }

    if (state === 'comment') {
      const closeIdx = text.indexOf('-->', i);
      if (closeIdx === -1) {
        break;
      }
      state = 'normal';
      i = closeIdx + 3;
      continue;
    }

    if (i === 0 || text[i - 1] === '\n') {
      const nl = text.indexOf('\n', i);
      const lineEnd = nl === -1 ? len : nl;
      const line = text.slice(i, lineEnd);
      const fenceOpen =
        BACKTICK_FENCE_OPEN_PATTERN.exec(line) ??
        TILDE_FENCE_OPEN_PATTERN.exec(line);
      if (fenceOpen) {
        state = 'fence';
        fenceChar = fenceOpen[1][0];
        fenceLen = fenceOpen[1].length;
        if (nl !== -1) out.push('\n');
        i = nl === -1 ? len : nl + 1;
        continue;
      }
    }

    if (
      text[i] === '\\' &&
      i + 1 < len &&
      (text[i + 1] === '\\' || text[i + 1] === '`' || text[i + 1] === '<')
    ) {
      out.push(text[i], text[i + 1]);
      i += 2;
      continue;
    }

    if (text.startsWith('<!--', i)) {
      if (text.startsWith('<!-->', i)) {
        i += 5;
        continue;
      }
      if (text.startsWith('<!--->', i)) {
        i += 6;
        continue;
      }
      state = 'comment';
      i += 4;
      continue;
    }

    if (text[i] === '`') {
      let runEnd = i;
      while (runEnd < len && text[runEnd] === '`') {
        runEnd += 1;
      }
      const tickCount = runEnd - i;
      const closeIdx = findClosingBacktickRun(text, runEnd, tickCount);
      if (closeIdx !== -1) {
        out.push(text.slice(i, closeIdx + tickCount));
        i = closeIdx + tickCount;
      } else {
        out.push(text.slice(i, runEnd));
        i = runEnd;
      }
      continue;
    }

    out.push(text[i]);
    i += 1;
  }

  return out.join('');
}

/**
 * 文字列 `str` の位置 `index` の文字が直前の連続バックスラッシュによりエスケープされているか返す。
 * @param {string} str
 * @param {number} index
 * @returns {boolean}
 */
function isEscapedAt(str, index) {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && str[i] === '\\'; i -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

/**
 * GFM テーブル行を非エスケープの `|` でセル分割し、セル内の `\|` を `|` に戻す。
 * 直前の連続 `\` が奇数個なら `|` はエスケープ扱い、偶数個ならセル区切り扱いとする。
 * @param {string} row
 * @returns {string[]}
 */
function splitMarkdownTableCells(row) {
  const trimmed = row.trim();
  const hasLeadingPipe = trimmed.startsWith('|');
  const hasTrailingPipe =
    trimmed.length > 1 &&
    trimmed.endsWith('|') &&
    !isEscapedAt(trimmed, trimmed.length - 1);
  const inner = trimmed.slice(
    hasLeadingPipe ? 1 : 0,
    hasTrailingPipe ? trimmed.length - 1 : trimmed.length,
  );

  /** @type {string[]} */
  const cells = [];
  let current = '';
  for (let i = 0; i < inner.length; i += 1) {
    if (inner[i] === '|') {
      if (isEscapedAt(inner, i)) {
        current = `${current.slice(0, -1)}|`;
      } else {
        cells.push(current.trim());
        current = '';
      }
      continue;
    }
    current += inner[i];
  }
  cells.push(current.trim());
  return cells;
}

/**
 * 括弧（() / （））の外側の句読点・改行で節に分割する。
 * @param {string} text
 * @returns {string[]}
 */
function splitOutsideParentheses(text) {
  /** @type {string[]} */
  const clauses = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(' || ch === '（') {
      depth += 1;
      current += ch;
      continue;
    }
    if (ch === ')' || ch === '）') {
      depth = Math.max(0, depth - 1);
      current += ch;
      continue;
    }
    if (
      depth === 0 &&
      (ch === '、' ||
        ch === '。' ||
        ch === ',' ||
        ch === '，' ||
        ch === ';' ||
        ch === '；' ||
        ch === '\n' ||
        ch === '\r')
    ) {
      const trimmed = current.trim();
      if (trimmed.length > 0) clauses.push(trimmed);
      current = '';
      continue;
    }
    current += ch;
  }
  const tail = current.trim();
  if (tail.length > 0) clauses.push(tail);
  return clauses;
}

/** @param {string} text */
function stripInlineFormatting(text) {
  return text
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/^\s*[-*•]\s+/, '')
    .trim();
}

/**
 * `未検証の必須項目と理由` 欄（または証跡コメント内の未検証項目行）を分類する。
 * 観点 18（X-14・公開時必須）のデプロイ後確認待ちのみが残る場合に限り自動配信を許可し、
 * 公開前必須項目（X-01〜X-13・観点 1〜17・変異テスト等）が 1 件でも混在していれば拒否する。
 * @param {unknown} rawCell
 * @returns {{
 *   ok: boolean,
 *   reason: 'OK' | 'UNVERIFIED_FIELD_MISSING' | 'REQUIRED_ITEMS_UNVERIFIED',
 *   hasPreReleaseUnverified: boolean,
 *   hasPostDeployWaitingOnly: boolean,
 * }}
 */
export function classifyUnverifiedItems(rawCell) {
  if (typeof rawCell !== 'string') {
    return {
      ok: false,
      reason: 'UNVERIFIED_FIELD_MISSING',
      hasPreReleaseUnverified: true,
      hasPostDeployWaitingOnly: false,
    };
  }
  const normalized = stripInlineFormatting(rawCell);
  if (normalized.length === 0 || PLACEHOLDER_PATTERN.test(normalized)) {
    return {
      ok: false,
      reason: 'UNVERIFIED_FIELD_MISSING',
      hasPreReleaseUnverified: true,
      hasPostDeployWaitingOnly: false,
    };
  }
  if (UNVERIFIED_ALLOWED_NONE_PATTERN.test(normalized)) {
    return {
      ok: true,
      reason: 'OK',
      hasPreReleaseUnverified: false,
      hasPostDeployWaitingOnly: false,
    };
  }

  const clauses = splitOutsideParentheses(normalized)
    .map((c) => stripInlineFormatting(c))
    .filter(Boolean);
  if (clauses.length === 0) {
    return {
      ok: false,
      reason: 'UNVERIFIED_FIELD_MISSING',
      hasPreReleaseUnverified: true,
      hasPostDeployWaitingOnly: false,
    };
  }

  let hasPostDeployWaitingOnly = false;
  for (const clause of clauses) {
    if (UNVERIFIED_ALLOWED_NONE_PATTERN.test(clause)) {
      continue;
    }
    if (NON_POST_DEPLOY_REQUIRED_PATTERN.test(clause)) {
      return {
        ok: false,
        reason: 'REQUIRED_ITEMS_UNVERIFIED',
        hasPreReleaseUnverified: true,
        hasPostDeployWaitingOnly: false,
      };
    }
    if (!VIEWPOINT18_SUBJECT_PATTERN.test(clause)) {
      return {
        ok: false,
        reason: 'REQUIRED_ITEMS_UNVERIFIED',
        hasPreReleaseUnverified: true,
        hasPostDeployWaitingOnly: false,
      };
    }
    hasPostDeployWaitingOnly = true;
  }

  return {
    ok: true,
    reason: 'OK',
    hasPreReleaseUnverified: false,
    hasPostDeployWaitingOnly,
  };
}

/**
 * PR 本文の単一可視セクション `### 差分検証メモ` を厳格に解析する。
 * HTML コメントやコードブロック内の例示は除外し、同一リポジトリ以外の GitHub run / comment URL は
 * `externalEvidenceUrls` として分離して外部コメント片の誤認識を防ぐ。
 * @param {unknown} body
 * @param {string} repoFullName
 * @returns {
 *   | {
 *       ok: false,
 *       reason:
 *         | 'EMPTY_PR_BODY'
 *         | 'MISSING_MEMO_SECTION'
 *         | 'MULTIPLE_MEMO_SECTIONS'
 *         | 'DUPLICATE_MEMO_ROW',
 *     }
 *   | {
 *       ok: true,
 *       memo: {
 *         lastDeployedSha: string,
 *         baseSha: string,
 *         headSha: string,
 *         holdEventId: string,
 *         impactSummary: string,
 *         evidenceCell: string,
 *         unverifiedCell: string,
 *         decision: string,
 *         evidenceRefs: Array<
 *           | { kind: 'comment', commentId: number, repo: string }
 *           | { kind: 'run', runId: number, repo: string }
 *         >,
 *         externalEvidenceUrls: string[],
 *       },
 *     }
 * }
 */
export function parseCanonicalPrMemo(body, repoFullName) {
  if (typeof body !== 'string' || body.trim().length === 0) {
    return { ok: false, reason: 'EMPTY_PR_BODY' };
  }
  const visibleBody = stripVisibleMarkdownIgnoredRegions(body);
  const headingMatches = [...visibleBody.matchAll(MEMO_HEADING_PATTERN)];
  if (headingMatches.length === 0) {
    return { ok: false, reason: 'MISSING_MEMO_SECTION' };
  }
  if (headingMatches.length > 1) {
    return { ok: false, reason: 'MULTIPLE_MEMO_SECTIONS' };
  }

  const startOffset =
    (headingMatches[0].index ?? 0) + headingMatches[0][0].length;
  const remaining = visibleBody.slice(startOffset).split(/\r?\n/);
  /** @type {string[]} */
  const sectionLines = [];
  for (const line of remaining) {
    if (NEXT_HEADING_PATTERN.test(line)) break;
    sectionLines.push(line);
  }

  /** @type {Map<string, string>} */
  const rows = new Map();
  for (const rawLine of sectionLines) {
    const trimmed = rawLine.trim();
    if (
      !trimmed.startsWith('|') ||
      !trimmed.endsWith('|') ||
      isEscapedAt(trimmed, trimmed.length - 1)
    ) {
      continue;
    }
    const cells = splitMarkdownTableCells(trimmed);
    if (cells.length < 2) continue;
    if (
      cells.every((c) =>
        TABLE_SEPARATOR_CELL_PATTERN.test(c.replace(/\s+/g, '')),
      )
    ) {
      continue;
    }
    const key = cells[0];
    if (key === '項目') continue;
    if (rows.has(key)) {
      return { ok: false, reason: 'DUPLICATE_MEMO_ROW' };
    }
    const value = cells.slice(1).join(' | ').trim();
    rows.set(key, value.replace(/^`([^`]+)`$/, '$1').trim());
  }

  const lastDeployedSha = rows.get('前回配信 SHA') ?? '';
  const baseSha = rows.get('base SHA') ?? '';
  const headSha = rows.get('head SHA') ?? '';
  const holdEventId = rows.get('保留解除基準') ?? '';
  const impactSummary = rows.get('影響範囲と選定理由') ?? '';
  const evidenceCell = rows.get('確認結果・証跡リンク') ?? '';
  const unverifiedCell = rows.get('未検証の必須項目と理由') ?? '';
  const decision = rows.get('公開前判定') ?? '';

  const expectedRepoLower = repoFullName.trim().toLowerCase();

  /** @type {Array<{ kind: 'comment', commentId: number, repo: string } | { kind: 'run', runId: number, repo: string }>} */
  const evidenceRefs = [];
  /** @type {string[]} */
  const externalEvidenceUrls = [];
  const seenCommentIds = new Set();
  const seenRunIds = new Set();
  const seenExternalUrls = new Set();

  for (const m of evidenceCell.matchAll(GITHUB_COMMENT_URL_PATTERN)) {
    const fullUrl = m[0];
    const refRepo = m[1];
    const commentId = Number(m[3]);
    if (refRepo.toLowerCase() !== expectedRepoLower) {
      if (!seenExternalUrls.has(fullUrl)) {
        seenExternalUrls.add(fullUrl);
        externalEvidenceUrls.push(fullUrl);
      }
      continue;
    }
    if (Number.isInteger(commentId) && !seenCommentIds.has(commentId)) {
      seenCommentIds.add(commentId);
      evidenceRefs.push({ kind: 'comment', commentId, repo: repoFullName });
    }
  }

  // 外部 URL・非 GitHub URL を含むすべての HTTP(S) URL をマスクした後にのみ短縮参照 `#issuecomment-<id>` を抽出する。
  const maskedEvidenceCell = evidenceCell.replace(ANY_HTTP_URL_PATTERN, ' ');
  for (const m of maskedEvidenceCell.matchAll(SHORT_COMMENT_REF_PATTERN)) {
    const commentId = Number(m[1]);
    if (Number.isInteger(commentId) && !seenCommentIds.has(commentId)) {
      seenCommentIds.add(commentId);
      evidenceRefs.push({ kind: 'comment', commentId, repo: repoFullName });
    }
  }

  for (const m of evidenceCell.matchAll(GITHUB_RUN_URL_PATTERN)) {
    const fullUrl = m[0];
    const refRepo = m[1];
    const runId = Number(m[2]);
    if (refRepo.toLowerCase() !== expectedRepoLower) {
      if (!seenExternalUrls.has(fullUrl)) {
        seenExternalUrls.add(fullUrl);
        externalEvidenceUrls.push(fullUrl);
      }
      continue;
    }
    if (Number.isInteger(runId) && !seenRunIds.has(runId)) {
      seenRunIds.add(runId);
      evidenceRefs.push({ kind: 'run', runId, repo: repoFullName });
    }
  }

  return {
    ok: true,
    memo: {
      lastDeployedSha,
      baseSha,
      headSha,
      holdEventId,
      impactSummary,
      evidenceCell,
      unverifiedCell,
      decision,
      evidenceRefs,
      externalEvidenceUrls,
    },
  };
}

/**
 * PR 本文の正本メモ内容（影響範囲・証跡・外部 URL 不在・未検証分類）を検証する。
 * @param {ReturnType<typeof parseCanonicalPrMemo> & { ok: true }} parsed
 */
export function validateCanonicalMemoContent(parsed) {
  const { impactSummary, evidenceCell, unverifiedCell, externalEvidenceUrls } =
    parsed.memo;
  if (impactSummary.length === 0 || PLACEHOLDER_PATTERN.test(impactSummary)) {
    return { ok: false, reason: 'IMPACT_SUMMARY_MISSING' };
  }
  if (externalEvidenceUrls.length > 0) {
    return { ok: false, reason: 'EXTERNAL_EVIDENCE_URL_NOT_VERIFIABLE' };
  }
  if (
    evidenceCell.length === 0 ||
    PLACEHOLDER_PATTERN.test(evidenceCell) ||
    EVIDENCE_FAILURE_OR_INVALID_PATTERN.test(evidenceCell)
  ) {
    return { ok: false, reason: 'EVIDENCE_INVALID_OR_FAILED' };
  }
  const unverifiedCheck = classifyUnverifiedItems(unverifiedCell);
  if (!unverifiedCheck.ok) {
    return { ok: false, reason: unverifiedCheck.reason };
  }
  return { ok: true, reason: 'OK' };
}

/**
 * 参照証跡コメント本文の妥当性を構造的に検証する。
 * 標準見出し（`### 未検証の必須項目と理由`）や「なし」、および観点 18（X-14・公開時必須）のみの未検証行は許容しつつ、
 * 不合格・失効・TODO/WIP および公開前必須項目の未検証を確実に拒否する。
 * @param {string} commentBody
 * @returns {{ ok: boolean, reason: string }}
 */
export function verifyEvidenceCommentBody(commentBody) {
  const visible = stripVisibleMarkdownIgnoredRegions(commentBody);
  const lines = visible.split(/\r?\n/);
  let inUnverifiedSection = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) continue;

    const headingMatch = /^#{1,6}\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const title = headingMatch[1].trim();
      inUnverifiedSection = /未検証/.test(title);
      if (HARD_FAILURE_OR_INVALID_PATTERN.test(title)) {
        return { ok: false, reason: 'EVIDENCE_COMMENT_FAILED_OR_INVALIDATED' };
      }
      continue;
    }

    if (
      trimmed.startsWith('|') &&
      trimmed.endsWith('|') &&
      !isEscapedAt(trimmed, trimmed.length - 1)
    ) {
      const cells = splitMarkdownTableCells(trimmed);
      if (
        cells.length === 0 ||
        cells.every((c) =>
          TABLE_SEPARATOR_CELL_PATTERN.test(c.replace(/\s+/g, '')),
        )
      ) {
        continue;
      }
      const firstCell = stripInlineFormatting(cells[0]);
      if (
        firstCell === '項目' ||
        firstCell === '観点' ||
        firstCell === '項目 ID'
      ) {
        continue;
      }
      if (/^未検証/.test(firstCell) && cells.length >= 2) {
        const valCheck = classifyUnverifiedItems(cells.slice(1).join(' '));
        if (!valCheck.ok) {
          return {
            ok: false,
            reason: 'EVIDENCE_COMMENT_FAILED_OR_INVALIDATED',
          };
        }
        continue;
      }

      const rowJoined = cells.join(' ');
      if (HARD_FAILURE_OR_INVALID_PATTERN.test(rowJoined)) {
        return { ok: false, reason: 'EVIDENCE_COMMENT_FAILED_OR_INVALIDATED' };
      }
      if (inUnverifiedSection || /未検証/.test(rowJoined)) {
        const allNone = cells.every((c) => {
          const cleanCell = stripInlineFormatting(c);
          return (
            cleanCell.length === 0 ||
            UNVERIFIED_ALLOWED_NONE_PATTERN.test(cleanCell)
          );
        });
        if (!allNone) {
          const rowCheck = classifyUnverifiedItems(rowJoined);
          if (!rowCheck.ok) {
            return {
              ok: false,
              reason: 'EVIDENCE_COMMENT_FAILED_OR_INVALIDATED',
            };
          }
        }
      }
      continue;
    }

    if (inUnverifiedSection) {
      const secCheck = classifyUnverifiedItems(trimmed);
      if (!secCheck.ok) {
        return { ok: false, reason: 'EVIDENCE_COMMENT_FAILED_OR_INVALIDATED' };
      }
      continue;
    }

    if (HARD_FAILURE_OR_INVALID_PATTERN.test(trimmed)) {
      return { ok: false, reason: 'EVIDENCE_COMMENT_FAILED_OR_INVALIDATED' };
    }
    if (/未検証/.test(trimmed)) {
      const lineCheck = classifyUnverifiedItems(trimmed);
      if (!lineCheck.ok) {
        return { ok: false, reason: 'EVIDENCE_COMMENT_FAILED_OR_INVALIDATED' };
      }
    }
  }

  return { ok: true, reason: 'OK' };
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function toUtf8Text(value) {
  return Buffer.isBuffer(value)
    ? value.toString('utf8')
    : typeof value === 'string'
      ? value
      : '';
}

/**
 * @param {string} candidate
 * @returns {number | null}
 */
function extractJsonStatusFromCandidate(candidate) {
  const trimmed = candidate.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    if (
      typeof parsed.status === 'number' &&
      Number.isInteger(parsed.status) &&
      parsed.status >= 100 &&
      parsed.status <= 999
    ) {
      return parsed.status;
    }
    if (
      typeof parsed.status === 'string' &&
      THREE_DIGIT_STATUS_PATTERN.test(parsed.status.trim())
    ) {
      return Number(parsed.status.trim());
    }
  } catch {
    // JSON オブジェクトでない行・出力は無視して後続の判定へ進む。
  }
  return null;
}

/**
 * @param {string} text
 * @returns {number | null}
 */
function extractJsonStatusFromText(text) {
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  const whole = extractJsonStatusFromCandidate(trimmed);
  if (whole !== null) return whole;
  for (const line of text.split(/\r?\n/)) {
    const lineStatus = extractJsonStatusFromCandidate(line);
    if (lineStatus !== null) return lineStatus;
  }
  return null;
}

/**
 * @param {string} text
 * @returns {number | null}
 */
function extractTrailingHttpStatusFromText(text) {
  if (text.length === 0) return null;
  for (const line of text.split(/\r?\n/)) {
    const match = TRAILING_GH_HTTP_STATUS_PATTERN.exec(line);
    if (match) {
      return Number(match[1]);
    }
  }
  return null;
}

/**
 * `gh` CLI の失敗エラーから明示的な HTTP ステータスコードを抽出する。
 * JSON の `status`（`stdout` → `stderr`）を最優先し、次に各行末尾の `(HTTP <3桁>)`（`stderr` → `message`）を検査する。
 * @param {unknown} error
 * @returns {number | null}
 */
export function extractGhHttpStatus(error) {
  const err =
    /** @type {{ stdout?: unknown, stderr?: unknown, message?: unknown } | null} */ (
      error && typeof error === 'object' ? error : null
    );
  const stdoutText = toUtf8Text(err?.stdout);
  const stderrText = toUtf8Text(err?.stderr);
  const messageText = toUtf8Text(err?.message);

  const stdoutJsonStatus = extractJsonStatusFromText(stdoutText);
  if (stdoutJsonStatus !== null) return stdoutJsonStatus;

  const stderrJsonStatus = extractJsonStatusFromText(stderrText);
  if (stderrJsonStatus !== null) return stderrJsonStatus;

  const stderrHttpStatus = extractTrailingHttpStatusFromText(stderrText);
  if (stderrHttpStatus !== null) return stderrHttpStatus;

  const messageHttpStatus = extractTrailingHttpStatusFromText(messageText);
  if (messageHttpStatus !== null) return messageHttpStatus;

  return null;
}

/**
 * `gh` CLI の失敗エラーが指定の HTTP ステータスコードかを判定する。
 * 明示的なステータスコードが抽出できた場合は部分文字列フォールバックを行わず完全一致のみで判定する。
 * @param {unknown} error
 * @param {number} statusCode
 * @returns {boolean}
 */
export function isGhHttpStatus(error, statusCode) {
  if (!Number.isInteger(statusCode)) return false;

  const explicit = extractGhHttpStatus(error);
  if (explicit !== null) {
    return explicit === statusCode;
  }

  const err =
    /** @type {{ stdout?: unknown, stderr?: unknown, message?: unknown } | null} */ (
      error && typeof error === 'object' ? error : null
    );
  const combined = `${toUtf8Text(err?.stderr)}\n${toUtf8Text(err?.stdout)}\n${toUtf8Text(err?.message)}`;
  if (new RegExp(`\\bHTTP\\s+${statusCode}\\b`, 'i').test(combined)) {
    return true;
  }
  if (statusCode === 404 && /\b404\s+Not\s+Found\b/i.test(combined)) {
    return true;
  }
  if (
    statusCode === 403 &&
    (/\b403\s+Forbidden\b/i.test(combined) ||
      /Resource not accessible by integration/i.test(combined))
  ) {
    return true;
  }
  return false;
}
