/**
 * @typedef {'pr-body' | 'comment'} RecordSourceKind
 *
 * @typedef {{
 *   kind: RecordSourceKind,
 *   id: number,
 *   authorLogin: string | null | undefined,
 *   authorType?: string | null,
 *   authorAssociation?: string | null,
 *   body: string | null | undefined,
 *   createdAt?: string | null,
 *   updatedAt?: string | null,
 * }} RecordSource
 *
 * @typedef {{
 *   baseSha: string,
 *   headSha: string,
 *   mergeCandidateSha?: string | null,
 *   entryIndex: number,
 *   fromUpdateLog: boolean,
 *   date?: string,
 *   stage?: string,
 *   description?: string,
 * }} CoverageEntry
 *
 * @typedef {{
 *   format: 'matrix' | 'pr-template',
 *   sourceKind: RecordSourceKind,
 *   sourceId: number,
 *   authorLogin: string,
 *   baseSha: string,
 *   headSha: string,
 *   mergeCandidateSha: string | null,
 *   impactEntries: string[],
 *   verifiedResultCount: number,
 *   hasConcreteEvidence: boolean,
 *   hasUnverifiedItems: boolean,
 *   unverifiedItems: string[],
 *   coverageEntries: CoverageEntry[],
 * }} ParsedVerificationRecord
 *
 * @typedef {{
 *   state: 'match' | 'mismatch' | 'ambiguous' | 'invalid',
 *   resolvedSha: string | null,
 *   candidates: string[],
 *   usedShortSha: boolean,
 * }} ShaMatchResult
 *
 * @typedef {{
 *   number: number,
 *   baseSha: string,
 *   headSha: string,
 *   mergeCandidateSha?: string | null,
 *   user: { login: string, type?: string | null },
 *   authorAssociation?: string | null,
 *   body: string | null | undefined,
 * }} PullRequestMeta
 *
 * @typedef {{
 *   id: number,
 *   body: string | null | undefined,
 *   user: { login: string, type?: string | null } | null | undefined,
 *   authorAssociation?: string | null,
 *   author_association?: string | null,
 *   createdAt?: string | null,
 *   created_at?: string | null,
 *   updatedAt?: string | null,
 *   updated_at?: string | null,
 * }} PullRequestComment
 *
 * @typedef {'current' | 'stale-base' | 'stale-head' | 'ambiguous-sha' | 'missing'} RecordEvaluationStatus
 *
 * @typedef {{
 *   sourceKind: RecordSourceKind,
 *   sourceId: number,
 *   authorLogin: string,
 *   format: 'matrix' | 'pr-template',
 *   recordedBaseSha: string,
 *   recordedHeadSha: string,
 *   resolvedBaseSha: string | null,
 *   resolvedHeadSha: string | null,
 *   fromUpdateLog: boolean,
 *   hasUnverifiedItems: boolean,
 *   unverifiedItems: string[],
 *   usedShortSha: boolean,
 * }} RecordSummary
 *
 * @typedef {{
 *   status: RecordEvaluationStatus,
 *   recordValid: boolean,
 *   releaseApproved: false,
 *   ambiguousSha: boolean,
 *   usedShortSha: boolean,
 *   hasUnverifiedItems: boolean,
 *   matchedRecord: RecordSummary | null,
 *   latestRecord: RecordSummary | null,
 *   lastRecordedHeadSha: string | null,
 *   lastRecordedBaseSha: string | null,
 *   validRecords: ParsedVerificationRecord[],
 *   rejectedSources: Array<{ sourceKind: RecordSourceKind, sourceId: number, reason: string }>,
 * }} RecordEvaluation
 *
 * @typedef {{
 *   status: string,
 *   path: string,
 *   previousPath?: string | null,
 * }} DiffEntry
 *
 * @typedef {{
 *   slug: string,
 *   label: string,
 * }} ChapterOrderEntry
 *
 * @typedef {{
 *   prFiles: readonly DiffEntry[],
 *   sinceLastReviewFiles?: readonly DiffEntry[],
 *   diffStatus: 'ok' | 'truncated' | 'error',
 *   diffErrorMessage?: string | null,
 *   chapterOrder: readonly ChapterOrderEntry[],
 *   imageToChapters?: Readonly<Record<string, readonly string[]>>,
 * }} ImpactInput
 *
 * @typedef {{
 *   status: 'required' | 'not-applicable' | 'needs-confirmation',
 *   reason: string,
 *   paths: string[],
 * }} X04Assessment
 *
 * @typedef {{
 *   id: string,
 *   category: string,
 *   target: string,
 *   checks: string[],
 *   reason: string,
 *   paths: string[],
 *   needsConfirmation: boolean,
 * }} ImpactItem
 *
 * @typedef {{
 *   slug: string,
 *   label: string,
 *   prev: ChapterOrderEntry | null,
 *   next: ChapterOrderEntry | null,
 *   sources: string[],
 * }} ChapterImpact
 *
 * @typedef {{
 *   diffStatus: 'ok' | 'truncated' | 'error',
 *   diffIndeterminate: boolean,
 *   diffErrorMessage: string | null,
 *   touchedPaths: string[],
 *   sinceLastReviewPaths: string[],
 *   baselineChecks: string[],
 *   x04: X04Assessment,
 *   chapters: ChapterImpact[],
 *   requiresUiVerification: boolean,
 *   items: ImpactItem[],
 *   unclassifiedPaths: string[],
 * }} ImpactAnalysis
 *
 * @typedef {{
 *   kind: 'create',
 *   body: string,
 * } | {
 *   kind: 'edit',
 *   commentId: number,
 *   body: string,
 * } | {
 *   kind: 'noop',
 *   reason: 'stale-run' | 'unchanged',
 *   commentId?: number,
 * }} GuidePlan
 */

export const GUIDE_MARKER_PREFIX = '<!-- pr-verification:guide';
export const DEFAULT_BOT_LOGIN = 'github-actions[bot]';
export const COMMENT_BODY_LIMIT = 65536;

const BOT_COMMENT_PREFIXES = [
  GUIDE_MARKER_PREFIX,
  '<!-- release-gate:',
  '<!-- post-deploy-check:',
];

const AUTHORIZED_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

const FULL_SHA_PATTERN = /^[0-9a-f]{40}$/i;
const VALID_SHA_PATTERN = /^[0-9a-f]{7,40}$/i;
const MARKDOWN_COMMIT_LINK_PATTERN =
  /\[[^\]]+\]\([^)]*\/commit\/([0-9a-f]{7,40})(?![0-9a-z_-])[^)]*\)/gi;
const COMMIT_URL_PATTERN =
  /https?:\/\/[^\s)]*\/commit\/([0-9a-f]{7,40})(?![0-9a-z_-])[^\s)]*/gi;
const STANDALONE_SHA_PATTERN = /(?<![0-9a-z_-])([0-9a-f]{7,40})(?![0-9a-z_-])/i;
const RANGE_SHA_PATTERN =
  /(?<![0-9a-z_-])([0-9a-f]{7,40})\s*\.{2,3}\s*([0-9a-f]{7,40})(?![0-9a-z_-])/i;
const LABELED_SHA_PATTERN =
  /(?<![0-9a-z_])(比較元|base|対象|head|統合候補|merge)(?:\s*SHA)?\s*[:：=]?\s*([0-9a-f]{7,40})(?![0-9a-z_-])/gi;

const HTML_COMMENT_PATTERN = /<!--[\s\S]*?-->/g;
const BR_TAG_PATTERN = /<br\s*\/?>/gi;
const TEMPLATE_PLACEHOLDER_PATTERN = /<(?!https?:\/\/)[^<>\n]{1,120}>/;
const FENCE_START_PATTERN = /^ {0,3}(`{3,}|~{3,})/;
const TABLE_SEPARATOR_CELL_PATTERN = /^:?-{3,}:?$/;
const MATRIX_TITLE_PATTERN = /^PR\s*差分検証記録(?=$|\s|[（(])/;
const PR_TEMPLATE_TITLE_PATTERN = /^差分検証メモ(?=$|\s|[（(])/;
const NONE_VALUE_PATTERN = /^(?:なし|該当なし|特になし|未記入|n\/a|none|-+)$/i;
const BOILERPLATE_POST_DEPLOY_REASON =
  '公開前必須はすべて充足し、デプロイ後の確認待ちのみ';

const FRONTMATTER_BLOCK_PATTERN = /^---\n([\s\S]*?)\n---(?=\n|$)/;
const ASSET_CHAPTER_REF_PATTERN =
  /(?:src\/|\.\.?\/)assets\/chapters\/([A-Za-z0-9._/-]+)/g;

const COMMON_CONFIG_PATHS = new Set([
  '.node-version',
  'astro.config.mjs',
  'ec.config.mjs',
  'wrangler.jsonc',
  'src/content.config.ts',
  'biome.json',
  'vitest.config.ts',
  'mutator.config.ts',
  'mutator.accepted.json',
]);

const DOC_ROOT_PATHS = new Set([
  'AGENTS.md',
  'CONTRIBUTING.md',
  'README.md',
  'GLOSSARY.md',
  'SECURITY.md',
  'CODE_OF_CONDUCT.md',
  '.github/PULL_REQUEST_TEMPLATE.md',
]);

/** @type {Readonly<Record<string, { id: string, target: string, checks: string[], reason: string, requiresUi: boolean }>>} */
const LIB_CONSUMER_RIPPLES = {
  'src/lib/progress-store.ts': {
    id: 'lib-progress-store',
    target:
      '進捗保存・再開（`index.astro`・`curriculum.astro`・`ChapterLayout.astro`・`ChapterProgressToggle.astro`）',
    checks: [
      '観点 13（データ保全）',
      '進捗の保存・再開確認',
      'X-05（ローカル画面操作）',
    ],
    reason: '`src/lib/progress-store.ts` の変更に伴う利用側への波及',
    requiresUi: true,
  },
  'src/lib/errors.ts': {
    id: 'lib-errors',
    target: 'エラーコード逆引き（`/errors/`）',
    checks: ['観点 05', 'X-05（ローカル画面操作）'],
    reason: '`src/lib/errors.ts` の変更に伴う `/errors/` ページへの波及',
    requiresUi: true,
  },
  'src/lib/search-controller.ts': {
    id: 'lib-search-controller',
    target: 'サイト内検索（`SearchModal.astro`）',
    checks: ['サイト内検索の動作確認', 'X-05（ローカル画面操作）'],
    reason: '`src/lib/search-controller.ts` の変更に伴う検索モーダルへの波及',
    requiresUi: true,
  },
  'src/lib/chapter-utils.ts': {
    id: 'lib-chapter-utils',
    target: 'カリキュラム一覧・学習経路',
    checks: ['観点 09（学習経路）', 'X-05（ローカル画面操作）'],
    reason: '`src/lib/chapter-utils.ts` の変更に伴う一覧・遷移への波及',
    requiresUi: true,
  },
  'src/lib/chapters.ts': {
    id: 'lib-chapters',
    target: 'カリキュラム一覧・学習経路',
    checks: ['観点 09（学習経路）', 'X-05（ローカル画面操作）'],
    reason: '`src/lib/chapters.ts` の変更に伴う一覧・遷移への波及',
    requiresUi: true,
  },
  'src/lib/release-lock.ts': {
    id: 'lib-release-lock',
    target: 'トップ・フッター版表示および基準リリース整合',
    checks: ['トップ・フッター版表示の確認', 'X-07・X-08（公式仕様準拠）'],
    reason: '`src/lib/release-lock.ts` の変更に伴う版表示とロック参照への波及',
    requiresUi: false,
  },
  'src/lib/solutions.ts': {
    id: 'lib-solutions',
    target: '解答例表示',
    checks: ['観点 10（解答例表示・参照整合）'],
    reason: '`src/lib/solutions.ts` の変更に伴う解答例読み込みへの波及',
    requiresUi: false,
  },
};

/** @type {ReadonlyArray<{ id: string, category: string, match: (path: string) => boolean, target: string, checks: (paths: string[]) => string[], reason: string, requiresUi?: boolean }>} */
const STATIC_IMPACT_RULES = [
  {
    id: 'ui-verification',
    category: 'ui',
    match: (path) =>
      /^(?:src\/(?:pages|components|layouts|styles)|public)\//.test(path),
    target: 'サイト UI・ページ・共通部品',
    checks: () => [
      'X-05・X-06（`verify-e2e-zero-to-hero` ローカル画面操作・キーボード操作・アクセシビリティ）',
    ],
    reason:
      'ページ・コンポーネント・レイアウト・スタイル・公開静的ファイルの変更・移動',
    requiresUi: true,
  },
  {
    id: 'tracking-deps',
    category: 'tracking',
    match: (path) =>
      path.startsWith('tracking/') ||
      path === 'package.json' ||
      path === 'pnpm-lock.yaml',
    target: '基準リリース・依存関係',
    checks: () => [
      '`pnpm release:diff` 採否判断',
      'X-07・X-08（公式仕様準拠確認）',
      '影響章の再検証',
    ],
    reason: '`tracking/`・`package.json`・`pnpm-lock.yaml` の変更',
  },
  {
    id: 'common-config',
    category: 'config',
    match: (path) =>
      COMMON_CONFIG_PATHS.has(path) ||
      /^tsconfig(?:\.[^/]+)?\.json$/.test(path),
    target: '共通設定・ビルド・検証設定',
    checks: (paths) => [
      '共通設定の波及確認',
      '過去の「対象外」の見直し',
      ...(paths.includes('.node-version')
        ? ['第 00 章を含む Node.js 要件前提の再評価']
        : []),
    ],
    reason: '共通設定ファイルの変更に伴う全体波及確認',
  },
  {
    id: 'skills-hooks',
    category: 'skills',
    match: (path) =>
      path.startsWith('.agents/skills/') ||
      path.startsWith('.agents/hooks/') ||
      path === '.agents/hooks.json' ||
      path.startsWith('.claude/') ||
      path.startsWith('.codex/') ||
      path === '.github/scripts/sync-skills.sh',
    target: 'スキル・hook 定義',
    checks: () => [
      '`bash .github/scripts/sync-skills.sh --check`',
      '`bash .agents/hooks/self-test.sh`',
      '相対リンク・`.claude/skills/` シンボリックリンク実在確認',
    ],
    reason: 'スキル・hook 関連ファイルの変更',
  },
  {
    id: 'docs',
    category: 'docs',
    match: (path) =>
      path.startsWith('docs/') ||
      DOC_ROOT_PATHS.has(path) ||
      path.startsWith('.github/ISSUE_TEMPLATE/'),
    target: '運用文書・ドキュメント',
    checks: () => [
      '相対リンク実在確認',
      '禁止表記の確認',
      '`docs/release-checklist.md` との整合確認',
    ],
    reason: 'ドキュメント・テンプレートの変更',
  },
  {
    id: 'workflows-scripts',
    category: 'workflows',
    match: (path) =>
      path.startsWith('.github/workflows/') ||
      path.startsWith('.github/scripts/') ||
      path === '.github/dependabot.yml' ||
      /^scripts\/[^/]+\.mjs$/.test(path),
    target: 'ワークフロー・運用スクリプト',
    checks: () => [
      '権限最小化の確認',
      '起動条件の確認',
      '運用手順との整合確認',
    ],
    reason: 'GitHub Actions ワークフロー・運用スクリプトの変更',
  },
];

/** @type {Readonly<Record<RecordEvaluationStatus, string>>} */
const STATUS_LABELS = {
  current: '有効な記録を確認済み',
  missing: '記録なし',
  'stale-head': '追加 push 後の旧記録',
  'stale-base': 'base 更新に伴う最新候補の再確認待ち',
  'ambiguous-sha': '短縮 SHA 要確認',
};

/** @param {string} text */
function normalizeNewlines(text) {
  return text.replace(/\r\n?/g, '\n');
}

/** @param {string} text */
function firstLine(text) {
  return normalizeNewlines(text).split('\n', 1)[0];
}

/** @param {string} rawPath */
function normalizeRepoPath(rawPath) {
  return rawPath.replace(/\\/g, '/').replace(/^\.\//, '');
}

/** @param {string} value */
function stripCommentsAndBreaks(value) {
  return normalizeNewlines(value)
    .replace(HTML_COMMENT_PATTERN, '')
    .replace(BR_TAG_PATTERN, '\n')
    .trim();
}

/** @param {string} value */
function unwrapInlineMarkdown(value) {
  return value
    .replace(/`+/g, '')
    .replace(/\*\*|__/g, '')
    .trim();
}

/** @param {string} rawValue */
function hasConcreteText(rawValue) {
  const cleaned = stripCommentsAndBreaks(rawValue);
  if (TEMPLATE_PLACEHOLDER_PATTERN.test(cleaned)) return false;
  return unwrapInlineMarkdown(cleaned).replace(/[|:\-\s]/g, '').length > 0;
}

/** @param {string} rawValue */
function isNoneValue(rawValue) {
  const plain = unwrapInlineMarkdown(stripCommentsAndBreaks(rawValue));
  return plain.length === 0 || NONE_VALUE_PATTERN.test(plain);
}

/** @param {string} text */
function hasBotPrefix(text) {
  const trimmed = text.trimStart();
  return BOT_COMMENT_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

/**
 * @param {Pick<RecordSource, 'authorLogin' | 'authorType' | 'body'>} source
 * @returns {boolean}
 */
export function isBotSource(source) {
  if (source.authorType === 'Bot') return true;
  const login = (source.authorLogin ?? '').trim().toLowerCase();
  if (login.endsWith('[bot]')) return true;
  return hasBotPrefix(source.body ?? '');
}

/**
 * @param {RecordSource} source
 * @param {{ prAuthorLogin: string, verifierLogins?: readonly string[] }} options
 * @returns {boolean}
 */
export function isAuthorizedSource(source, options) {
  if (isBotSource(source)) return false;
  if (source.kind === 'pr-body') return true;

  const login = (source.authorLogin ?? '').trim().toLowerCase();
  const prAuthor = options.prAuthorLogin.trim().toLowerCase();
  if (login && prAuthor && login === prAuthor) return true;

  if (
    source.authorAssociation &&
    AUTHORIZED_ASSOCIATIONS.has(source.authorAssociation)
  ) {
    return true;
  }

  if (options.verifierLogins?.length && login) {
    return options.verifierLogins.some(
      (allowed) => allowed.trim().toLowerCase() === login,
    );
  }

  return false;
}

/** @param {string} trimmed */
function splitTableCells(trimmed) {
  return trimmed
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.replace(/\\\|/g, '|').trim());
}

/**
 * @param {string[]} lines
 * @returns {string[][]}
 */
function extractTableDataRows(lines) {
  /** @type {string[][]} */
  const rows = [];
  let inTable = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.includes('|')) {
      inTable = false;
      continue;
    }
    const cells = splitTableCells(trimmed);
    if (cells.length < 2) {
      inTable = false;
      continue;
    }
    if (cells.every((cell) => TABLE_SEPARATOR_CELL_PATTERN.test(cell))) {
      inTable = true;
      continue;
    }
    if (inTable) rows.push(cells);
  }
  return rows;
}

/**
 * @param {string} cleaned
 * @returns {string}
 */
function normalizeShaText(cleaned) {
  return unwrapInlineMarkdown(
    cleaned
      .replace(MARKDOWN_COMMIT_LINK_PATTERN, '$1')
      .replace(COMMIT_URL_PATTERN, '$1'),
  );
}

/**
 * @param {string} rawValue
 * @returns {string | null}
 */
function extractSingleSha(rawValue) {
  const cleaned = stripCommentsAndBreaks(rawValue);
  if (TEMPLATE_PLACEHOLDER_PATTERN.test(cleaned)) return null;
  const match = STANDALONE_SHA_PATTERN.exec(normalizeShaText(cleaned));
  return match ? match[1].toLowerCase() : null;
}

/**
 * @param {string} rawValue
 * @returns {{ baseSha: string | null, headSha: string | null, mergeCandidateSha: string | null }}
 */
function extractLabeledShas(rawValue) {
  const cleaned = stripCommentsAndBreaks(rawValue);
  if (TEMPLATE_PLACEHOLDER_PATTERN.test(cleaned)) {
    return { baseSha: null, headSha: null, mergeCandidateSha: null };
  }

  const normalized = normalizeShaText(cleaned);
  /** @type {string | null} */
  let baseSha = null;
  /** @type {string | null} */
  let headSha = null;
  /** @type {string | null} */
  let mergeCandidateSha = null;

  for (const match of normalized.matchAll(LABELED_SHA_PATTERN)) {
    const label = match[1].toLowerCase();
    const sha = match[2].toLowerCase();
    if (label === '比較元' || label === 'base') {
      baseSha ??= sha;
    } else if (label === '対象' || label === 'head') {
      headSha ??= sha;
    } else {
      mergeCandidateSha ??= sha;
    }
  }

  const rangeMatch = RANGE_SHA_PATTERN.exec(normalized);
  if (rangeMatch) {
    baseSha ??= rangeMatch[1].toLowerCase();
    headSha ??= rangeMatch[2].toLowerCase();
  }

  if (!baseSha && !headSha) {
    const parts = normalized
      .split(/[・/\n]+/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (
      parts.length === 3 &&
      VALID_SHA_PATTERN.test(parts[1]) &&
      VALID_SHA_PATTERN.test(parts[2])
    ) {
      baseSha = parts[1].toLowerCase();
      headSha = parts[2].toLowerCase();
    }
  }

  return { baseSha, headSha, mergeCandidateSha };
}

/**
 * @param {string} key
 * @param {string} rawValue
 * @param {{ baseSha: string | null, headSha: string | null, mergeCandidateSha: string | null }} shas
 */
function applyMetaShaRow(key, rawValue, shas) {
  const lower = key.toLowerCase();
  if (!lower.includes('sha')) return;
  if (
    (lower.includes('基準') || lower.includes('比較元')) &&
    lower.includes('対象')
  ) {
    const extracted = extractLabeledShas(rawValue);
    shas.baseSha ??= extracted.baseSha;
    shas.headSha ??= extracted.headSha;
    shas.mergeCandidateSha ??= extracted.mergeCandidateSha;
    return;
  }
  if (lower.includes('比較元') || lower.includes('base')) {
    shas.baseSha ??= extractSingleSha(rawValue);
    return;
  }
  if (lower.includes('対象') || lower.includes('head')) {
    shas.headSha ??= extractSingleSha(rawValue);
    return;
  }
  if (lower.includes('統合候補')) {
    shas.mergeCandidateSha ??= extractSingleSha(rawValue);
  }
}

/**
 * @param {string} line
 * @param {{ char: string | null, length: number }} fence
 * @returns {boolean}
 */
function updateFenceState(line, fence) {
  const fenceMatch = FENCE_START_PATTERN.exec(line);
  if (!fenceMatch) return false;
  const marker = fenceMatch[1];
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
 * @param {string} text
 * @returns {Array<{ format: 'matrix' | 'pr-template', headingLevel: number, lines: string[] }>}
 */
function splitRecordBlocks(text) {
  const lines = normalizeNewlines(text).split('\n');
  /** @type {Array<{ format: 'matrix' | 'pr-template', headingLevel: number, lines: string[] }>} */
  const blocks = [];
  /** @type {{ format: 'matrix' | 'pr-template', headingLevel: number, lines: string[] } | null} */
  let current = null;
  /** @type {{ char: string | null, length: number }} */
  const fence = { char: null, length: 0 };

  for (const line of lines) {
    if (!updateFenceState(line, fence) && !fence.char) {
      const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const title = headingMatch[2].trim();
        const format =
          level >= 2 && level <= 4
            ? MATRIX_TITLE_PATTERN.test(title)
              ? 'matrix'
              : PR_TEMPLATE_TITLE_PATTERN.test(title)
                ? 'pr-template'
                : null
            : null;
        if (format) {
          if (current) blocks.push(current);
          current = { format, headingLevel: level, lines: [line] };
          continue;
        }
        if (current && level <= current.headingLevel) {
          blocks.push(current);
          current = null;
          continue;
        }
      }
    }

    if (current) {
      current.lines.push(line);
    }
  }

  if (current) blocks.push(current);
  return blocks;
}

/**
 * @param {string[]} lines
 * @param {number} blockHeadingLevel
 * @returns {{ intro: string[], sections: Array<{ title: string, lines: string[] }> }}
 */
function splitSubsections(lines, blockHeadingLevel) {
  /** @type {string[]} */
  const intro = [];
  /** @type {Array<{ title: string, lines: string[] }>} */
  const sections = [];
  /** @type {{ title: string, lines: string[] } | null} */
  let current = null;
  /** @type {{ char: string | null, length: number }} */
  const fence = { char: null, length: 0 };

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!updateFenceState(line, fence) && !fence.char) {
      const subHeading = /^(#{2,6})\s+(.*)$/.exec(line);
      if (subHeading && subHeading[1].length > blockHeadingLevel) {
        current = { title: subHeading[2].trim(), lines: [] };
        sections.push(current);
        continue;
      }
    }

    (current ? current.lines : intro).push(line);
  }

  return { intro, sections };
}

/** @param {string[]} lines */
function extractTextItems(lines) {
  /** @type {string[]} */
  const items = [];
  for (const line of lines) {
    const cleaned = stripCommentsAndBreaks(line).replace(/^[-*]\s+/, '');
    if (hasConcreteText(cleaned) && !isNoneValue(cleaned)) {
      items.push(unwrapInlineMarkdown(cleaned));
    }
  }
  return items;
}

/**
 * @param {string[]} sectionLines
 * @param {{ baseSha: string, headSha: string }} initial
 * @returns {CoverageEntry[]}
 */
function parseUpdateLogEntries(sectionLines, initial) {
  const rows = extractTableDataRows(sectionLines);
  /** @type {CoverageEntry[]} */
  const entries = [];
  let currentBase = initial.baseSha;
  let currentHead = initial.headSha;

  for (const row of rows) {
    if (row.length < 4) continue;
    const [dateCell, stageCell, shaCell, descCell] = row;
    if (
      !hasConcreteText(dateCell) ||
      !/\d/.test(stripCommentsAndBreaks(dateCell)) ||
      !hasConcreteText(shaCell) ||
      !hasConcreteText(descCell)
    ) {
      continue;
    }

    const fromShaCell = extractLabeledShas(shaCell);
    const fromDescCell = extractLabeledShas(descCell);
    const singleFromShaCell =
      !fromShaCell.baseSha && !fromShaCell.headSha
        ? extractSingleSha(shaCell)
        : null;

    const explicitBase = fromShaCell.baseSha ?? fromDescCell.baseSha;
    const explicitHead =
      fromShaCell.headSha ?? fromDescCell.headSha ?? singleFromShaCell;
    const mergeCandidateSha =
      fromShaCell.mergeCandidateSha ?? fromDescCell.mergeCandidateSha;

    if (!explicitBase && !explicitHead) continue;

    currentBase = explicitBase ?? currentBase;
    currentHead = explicitHead ?? currentHead;

    entries.push({
      baseSha: currentBase,
      headSha: currentHead,
      mergeCandidateSha,
      entryIndex: entries.length + 1,
      fromUpdateLog: true,
      date: unwrapInlineMarkdown(stripCommentsAndBreaks(dateCell)),
      stage: unwrapInlineMarkdown(stripCommentsAndBreaks(stageCell)),
      description: unwrapInlineMarkdown(stripCommentsAndBreaks(descCell)),
    });
  }

  return entries;
}

/**
 * @param {{ baseSha: string, headSha: string, mergeCandidateSha: string | null }} shas
 * @param {Array<{ title: string, lines: string[] }>} sections
 * @returns {CoverageEntry[]}
 */
function buildCoverageEntries(shas, sections) {
  const updateLogSection = sections.find((sec) =>
    sec.title.includes('更新ログ'),
  );
  return [
    {
      baseSha: shas.baseSha,
      headSha: shas.headSha,
      mergeCandidateSha: shas.mergeCandidateSha,
      entryIndex: 0,
      fromUpdateLog: false,
    },
    ...(updateLogSection
      ? parseUpdateLogEntries(updateLogSection.lines, shas)
      : []),
  ];
}

/**
 * @param {{ lines: string[], headingLevel: number }} block
 * @param {RecordSource} source
 * @param {string} authorLogin
 * @returns {ParsedVerificationRecord | null}
 */
function parseMatrixBlock(block, source, authorLogin) {
  const { intro, sections } = splitSubsections(block.lines, block.headingLevel);
  const metaRows = extractTableDataRows(intro);

  /** @type {{ baseSha: string | null, headSha: string | null, mergeCandidateSha: string | null }} */
  const shas = { baseSha: null, headSha: null, mergeCandidateSha: null };
  for (const [rawKey, rawValue] of metaRows) {
    const key = unwrapInlineMarkdown(stripCommentsAndBreaks(rawKey));
    applyMetaShaRow(key, rawValue, shas);
  }
  if (!shas.baseSha || !shas.headSha) return null;

  const impactSection = sections.find(
    (sec) => sec.title.includes('影響先') || sec.title.includes('影響範囲'),
  );
  const resultSection = sections.find(
    (sec) => sec.title.includes('再検証対象') || sec.title.includes('実施結果'),
  );
  const evidenceSection = sections.find((sec) => sec.title.includes('証跡'));
  const unverifiedSection = sections.find((sec) =>
    sec.title.includes('未検証'),
  );

  /** @type {string[]} */
  const impactEntries = [];
  if (impactSection) {
    const rows = extractTableDataRows(impactSection.lines);
    if (rows.length > 0) {
      for (const [target, reason] of rows) {
        if (
          hasConcreteText(target) &&
          hasConcreteText(reason) &&
          !isNoneValue(target) &&
          !isNoneValue(reason)
        ) {
          impactEntries.push(
            `${unwrapInlineMarkdown(stripCommentsAndBreaks(target))}: ${unwrapInlineMarkdown(stripCommentsAndBreaks(reason))}`,
          );
        }
      }
    } else {
      impactEntries.push(...extractTextItems(impactSection.lines));
    }
  }
  if (impactEntries.length === 0) return null;

  let hasEvidenceSectionContent = false;
  if (evidenceSection) {
    const rows = extractTableDataRows(evidenceSection.lines);
    if (rows.length > 0) {
      hasEvidenceSectionContent = rows.some(
        ([evidenceId, summary]) =>
          hasConcreteText(evidenceId) &&
          hasConcreteText(summary) &&
          !isNoneValue(evidenceId),
      );
    } else {
      hasEvidenceSectionContent = evidenceSection.lines
        .map((line) => stripCommentsAndBreaks(line))
        .some(
          (line) =>
            hasConcreteText(line) &&
            !isNoneValue(line) &&
            !line.includes('独立した証跡台帳で管理している場合は'),
        );
    }
  }

  let verifiedResultCount = 0;
  if (resultSection) {
    for (const row of extractTableDataRows(resultSection.lines)) {
      if (row.length < 5) continue;
      const len = row.length;
      const target = row[0];
      const summary = row[len - 3];
      const judgment = unwrapInlineMarkdown(
        stripCommentsAndBreaks(row[len - 2]),
      );
      const evidenceCell = row[len - 1];

      if (
        !hasConcreteText(target) ||
        !hasConcreteText(summary) ||
        !hasConcreteText(judgment) ||
        judgment === '未検証' ||
        judgment === '対象外' ||
        TEMPLATE_PLACEHOLDER_PATTERN.test(stripCommentsAndBreaks(evidenceCell))
      ) {
        continue;
      }

      const cellHasEvidence =
        hasConcreteText(evidenceCell) && !isNoneValue(evidenceCell);
      if (cellHasEvidence || hasEvidenceSectionContent) {
        verifiedResultCount += 1;
      }
    }
  }

  const hasConcreteEvidence = verifiedResultCount > 0;

  /** @type {string[]} */
  const unverifiedItems = [];
  /** @type {string[]} */
  const nonBoilerplateUnverified = [];
  if (unverifiedSection) {
    const rows = extractTableDataRows(unverifiedSection.lines);
    if (rows.length > 0) {
      for (const row of rows) {
        const target = row[0];
        const reason = row[2] ?? row[1];
        if (
          !hasConcreteText(target) ||
          !hasConcreteText(reason) ||
          isNoneValue(target) ||
          isNoneValue(reason)
        ) {
          continue;
        }
        const targetText = unwrapInlineMarkdown(stripCommentsAndBreaks(target));
        const reasonText = unwrapInlineMarkdown(stripCommentsAndBreaks(reason));
        const item = `${targetText}（${reasonText}）`;
        unverifiedItems.push(item);
        if (reasonText !== BOILERPLATE_POST_DEPLOY_REASON) {
          nonBoilerplateUnverified.push(item);
        }
      }
    } else {
      for (const item of extractTextItems(unverifiedSection.lines)) {
        unverifiedItems.push(item);
        nonBoilerplateUnverified.push(item);
      }
    }
  }

  if (!hasConcreteEvidence && nonBoilerplateUnverified.length === 0) {
    return null;
  }

  const resolvedShas = {
    baseSha: shas.baseSha,
    headSha: shas.headSha,
    mergeCandidateSha: shas.mergeCandidateSha,
  };

  return {
    format: 'matrix',
    sourceKind: source.kind,
    sourceId: source.id,
    authorLogin,
    ...resolvedShas,
    impactEntries,
    verifiedResultCount,
    hasConcreteEvidence,
    hasUnverifiedItems: unverifiedItems.length > 0,
    unverifiedItems,
    coverageEntries: buildCoverageEntries(resolvedShas, sections),
  };
}

/**
 * @param {{ lines: string[], headingLevel: number }} block
 * @param {RecordSource} source
 * @param {string} authorLogin
 * @returns {ParsedVerificationRecord | null}
 */
function parsePrTemplateBlock(block, source, authorLogin) {
  const { intro, sections } = splitSubsections(block.lines, block.headingLevel);
  const rows = extractTableDataRows(intro);

  /** @type {{ baseSha: string | null, headSha: string | null, mergeCandidateSha: string | null }} */
  const shas = { baseSha: null, headSha: null, mergeCandidateSha: null };
  /** @type {string[]} */
  const impactEntries = [];
  let hasConcreteResult = false;
  /** @type {string[]} */
  const unverifiedItems = [];

  for (const [rawKey, rawValue] of rows) {
    const key = unwrapInlineMarkdown(stripCommentsAndBreaks(rawKey));
    applyMetaShaRow(key, rawValue, shas);

    if (key.includes('影響範囲') || key.includes('影響先')) {
      if (hasConcreteText(rawValue) && !isNoneValue(rawValue)) {
        impactEntries.push(
          unwrapInlineMarkdown(stripCommentsAndBreaks(rawValue)),
        );
      }
    } else if (key.includes('確認結果') || key.includes('証跡')) {
      if (
        hasConcreteText(rawValue) &&
        !isNoneValue(rawValue) &&
        unwrapInlineMarkdown(stripCommentsAndBreaks(rawValue)) !== '未検証'
      ) {
        hasConcreteResult = true;
      }
    } else if (key.includes('未検証')) {
      if (hasConcreteText(rawValue) && !isNoneValue(rawValue)) {
        unverifiedItems.push(
          unwrapInlineMarkdown(stripCommentsAndBreaks(rawValue)),
        );
      }
    }
  }

  if (!shas.baseSha || !shas.headSha) return null;
  if (impactEntries.length === 0) return null;
  if (!hasConcreteResult && unverifiedItems.length === 0) return null;

  const resolvedShas = {
    baseSha: shas.baseSha,
    headSha: shas.headSha,
    mergeCandidateSha: shas.mergeCandidateSha,
  };

  return {
    format: 'pr-template',
    sourceKind: source.kind,
    sourceId: source.id,
    authorLogin,
    ...resolvedShas,
    impactEntries,
    verifiedResultCount: hasConcreteResult ? 1 : 0,
    hasConcreteEvidence: hasConcreteResult,
    hasUnverifiedItems: unverifiedItems.length > 0,
    unverifiedItems,
    coverageEntries: buildCoverageEntries(resolvedShas, sections),
  };
}

/**
 * @param {RecordSource} source
 * @returns {ParsedVerificationRecord[]}
 */
export function parseVerificationRecord(source) {
  const body = source.body ?? '';
  if (!body.trim() || isBotSource(source)) return [];

  const authorLogin = source.authorLogin ?? '';
  const blocks = splitRecordBlocks(body);
  /** @type {ParsedVerificationRecord[]} */
  const records = [];

  for (const block of blocks) {
    const parsed =
      block.format === 'matrix'
        ? parseMatrixBlock(block, source, authorLogin)
        : parsePrTemplateBlock(block, source, authorLogin);
    if (parsed) records.push(parsed);
  }

  return records;
}

/**
 * @param {string} recordedSha
 * @param {string} targetSha
 * @param {readonly (string | null | undefined)[]} [knownShas]
 * @returns {ShaMatchResult}
 */
export function matchSha(recordedSha, targetSha, knownShas = []) {
  const recorded = recordedSha.trim().toLowerCase();
  const target = targetSha.trim().toLowerCase();

  if (!VALID_SHA_PATTERN.test(recorded) || !FULL_SHA_PATTERN.test(target)) {
    return {
      state: 'invalid',
      resolvedSha: null,
      candidates: [],
      usedShortSha: false,
    };
  }

  if (recorded.length === 40) {
    return recorded === target
      ? {
          state: 'match',
          resolvedSha: target,
          candidates: [target],
          usedShortSha: false,
        }
      : {
          state: 'mismatch',
          resolvedSha: recorded,
          candidates: [],
          usedShortSha: false,
        };
  }

  const uniqueKnown = new Set([target]);
  for (const sha of knownShas) {
    if (typeof sha !== 'string') continue;
    const normalized = sha.trim().toLowerCase();
    if (FULL_SHA_PATTERN.test(normalized)) {
      uniqueKnown.add(normalized);
    }
  }

  const candidates = [...uniqueKnown].filter((sha) => sha.startsWith(recorded));
  if (!target.startsWith(recorded)) {
    return {
      state: 'mismatch',
      resolvedSha: candidates.length === 1 ? candidates[0] : null,
      candidates,
      usedShortSha: true,
    };
  }

  if (candidates.length > 1) {
    return {
      state: 'ambiguous',
      resolvedSha: null,
      candidates,
      usedShortSha: true,
    };
  }

  return {
    state: 'match',
    resolvedSha: target,
    candidates,
    usedShortSha: true,
  };
}

/**
 * @param {ParsedVerificationRecord} record
 * @param {CoverageEntry} entry
 * @param {{ resolvedBaseSha: string | null, resolvedHeadSha: string | null, usedShortSha: boolean }} resolution
 * @returns {RecordSummary}
 */
function toRecordSummary(record, entry, resolution) {
  return {
    sourceKind: record.sourceKind,
    sourceId: record.sourceId,
    authorLogin: record.authorLogin,
    format: record.format,
    recordedBaseSha: entry.baseSha,
    recordedHeadSha: entry.headSha,
    resolvedBaseSha: resolution.resolvedBaseSha,
    resolvedHeadSha: resolution.resolvedHeadSha,
    fromUpdateLog: entry.fromUpdateLog,
    hasUnverifiedItems: record.hasUnverifiedItems,
    unverifiedItems: [...record.unverifiedItems],
    usedShortSha: resolution.usedShortSha,
  };
}

/**
 * @param {{
 *   pr: PullRequestMeta,
 *   comments: readonly PullRequestComment[],
 *   prCommitShas?: readonly string[],
 *   extraKnownShas?: readonly string[],
 *   verifierLogins?: readonly string[],
 * }} input
 * @returns {RecordEvaluation}
 */
export function evaluateVerificationRecords({
  pr,
  comments,
  prCommitShas = [],
  extraKnownShas = [],
  verifierLogins = [],
}) {
  const prAuthorLogin = pr.user.login;

  /** @type {Array<RecordSource & { body: string }>} */
  const sources = [
    {
      kind: 'pr-body',
      id: 0,
      authorLogin: prAuthorLogin,
      authorType: pr.user.type,
      body: pr.body ?? '',
    },
    ...comments.map((comment) => ({
      kind: /** @type {const} */ ('comment'),
      id: comment.id,
      authorLogin: comment.user?.login ?? '',
      authorType: comment.user?.type,
      authorAssociation:
        comment.authorAssociation ?? comment.author_association,
      body: comment.body ?? '',
    })),
  ];

  /** @type {ParsedVerificationRecord[]} */
  const validRecords = [];
  /** @type {Array<{ sourceKind: RecordSourceKind, sourceId: number, reason: string }>} */
  const rejectedSources = [];

  for (const source of sources) {
    if (isBotSource(source)) {
      rejectedSources.push({
        sourceKind: source.kind,
        sourceId: source.id,
        reason: 'bot-source',
      });
      continue;
    }
    if (!isAuthorizedSource(source, { prAuthorLogin, verifierLogins })) {
      rejectedSources.push({
        sourceKind: source.kind,
        sourceId: source.id,
        reason: 'unauthorized-author',
      });
      continue;
    }
    const parsed = parseVerificationRecord(source);
    if (parsed.length === 0) {
      if (source.body.trim().length > 0) {
        rejectedSources.push({
          sourceKind: source.kind,
          sourceId: source.id,
          reason: 'invalid-or-incomplete-record',
        });
      }
      continue;
    }
    validRecords.push(...parsed);
  }

  const uniqueKnownShas = [
    ...new Set(
      [
        pr.baseSha,
        pr.headSha,
        pr.mergeCandidateSha,
        ...prCommitShas,
        ...extraKnownShas,
      ]
        .filter((sha) => typeof sha === 'string')
        .map((sha) => sha.trim().toLowerCase())
        .filter((sha) => FULL_SHA_PATTERN.test(sha)),
    ),
  ];
  const commitOrderIndex = new Map(
    prCommitShas.map((sha, index) => [sha.toLowerCase(), index]),
  );

  /** @type {Array<{ record: ParsedVerificationRecord, entry: CoverageEntry, order: number, baseMatch: ShaMatchResult, headMatch: ShaMatchResult, summary: RecordSummary }>} */
  const evaluated = [];
  let seq = 0;

  for (const record of validRecords) {
    for (const entry of record.coverageEntries) {
      const baseMatch = matchSha(entry.baseSha, pr.baseSha, uniqueKnownShas);
      const headMatch = matchSha(entry.headSha, pr.headSha, uniqueKnownShas);
      const summary = toRecordSummary(record, entry, {
        resolvedBaseSha: baseMatch.resolvedSha,
        resolvedHeadSha: headMatch.resolvedSha,
        usedShortSha: baseMatch.usedShortSha || headMatch.usedShortSha,
      });
      evaluated.push({
        record,
        entry,
        order: seq,
        baseMatch,
        headMatch,
        summary,
      });
      seq += 1;
    }
  }

  /** @param {string | null} sha */
  const commitIdxOf = (sha) => (sha ? (commitOrderIndex.get(sha) ?? -1) : -1);

  /** @param {typeof evaluated} items */
  const pickLatest = (items) => {
    if (items.length === 0) return null;
    return items.reduce((best, current) => {
      const bestCommitIdx = commitIdxOf(best.summary.resolvedHeadSha);
      const currentCommitIdx = commitIdxOf(current.summary.resolvedHeadSha);
      if (currentCommitIdx !== bestCommitIdx) {
        return currentCommitIdx > bestCommitIdx ? current : best;
      }
      return current.order > best.order ? current : best;
    });
  };

  /**
   * @param {Exclude<RecordEvaluationStatus, 'missing'>} status
   * @param {typeof evaluated[number]} selected
   * @returns {RecordEvaluation}
   */
  const buildEvaluation = (status, selected) => ({
    status,
    recordValid: status === 'current',
    releaseApproved: false,
    ambiguousSha: status === 'ambiguous-sha',
    usedShortSha: selected.summary.usedShortSha,
    hasUnverifiedItems: selected.summary.hasUnverifiedItems,
    matchedRecord: status === 'current' ? selected.summary : null,
    latestRecord: selected.summary,
    lastRecordedHeadSha:
      selected.summary.resolvedHeadSha ?? selected.summary.recordedHeadSha,
    lastRecordedBaseSha:
      selected.summary.resolvedBaseSha ?? selected.summary.recordedBaseSha,
    validRecords,
    rejectedSources,
  });

  const latestCurrent = pickLatest(
    evaluated.filter(
      (item) =>
        item.baseMatch.state === 'match' && item.headMatch.state === 'match',
    ),
  );
  if (latestCurrent) return buildEvaluation('current', latestCurrent);

  const latestAmbiguous = pickLatest(
    evaluated.filter(
      (item) =>
        item.headMatch.state === 'ambiguous' ||
        (item.baseMatch.state === 'ambiguous' &&
          item.headMatch.state === 'match'),
    ),
  );
  if (latestAmbiguous) return buildEvaluation('ambiguous-sha', latestAmbiguous);

  const latestStaleBase = pickLatest(
    evaluated.filter(
      (item) =>
        item.headMatch.state === 'match' && item.baseMatch.state === 'mismatch',
    ),
  );
  if (latestStaleBase) return buildEvaluation('stale-base', latestStaleBase);

  const latestValid = pickLatest(evaluated);
  if (latestValid) return buildEvaluation('stale-head', latestValid);

  return {
    status: 'missing',
    recordValid: false,
    releaseApproved: false,
    ambiguousSha: false,
    usedShortSha: false,
    hasUnverifiedItems: false,
    matchedRecord: null,
    latestRecord: null,
    lastRecordedHeadSha: null,
    lastRecordedBaseSha: null,
    validRecords: [],
    rejectedSources,
  };
}

/** @param {string} frontmatter */
function parseFrontmatterFields(frontmatter) {
  /** @type {Record<string, string>} */
  const fields = {};
  for (const line of frontmatter.split('\n')) {
    const match = /^([A-Za-z]+):\s*(.*)$/.exec(line);
    if (!match) continue;
    fields[match[1]] = match[2].trim().replace(/^["']|["']$/g, '');
  }
  return fields;
}

/**
 * @param {readonly { slug: string, content: string }[]} chapterFiles
 * @returns {{ chapterOrder: ChapterOrderEntry[], imageToChapters: Record<string, string[]> }}
 */
export function extractChapterMetadata(chapterFiles) {
  /** @type {Array<{ slug: string, label: string, order: number }>} */
  const parsedChapters = [];
  /** @type {Map<string, Set<string>>} */
  const assetRefs = new Map();

  for (const file of chapterFiles) {
    const frontmatterMatch = FRONTMATTER_BLOCK_PATTERN.exec(
      normalizeNewlines(file.content),
    );
    const fields = frontmatterMatch
      ? parseFrontmatterFields(frontmatterMatch[1])
      : {};

    const order =
      fields.order && /^-?\d+$/.test(fields.order)
        ? Number(fields.order)
        : Number.MAX_SAFE_INTEGER;
    const part = fields.part ?? '';
    const chapterNumber = fields.chapterNumber ?? '';

    let label = file.slug;
    if (part === 'setup') {
      label = '環境セットアップ';
    } else if (part === 'appendix' && chapterNumber) {
      label = `付録 ${chapterNumber}`;
    } else if (part === 'part-1' && chapterNumber) {
      label = `第 ${chapterNumber} 章`;
    }

    parsedChapters.push({ slug: file.slug, label, order });

    for (const match of file.content.matchAll(ASSET_CHAPTER_REF_PATTERN)) {
      const assetPath = `src/assets/chapters/${match[1]}`;
      let chapters = assetRefs.get(assetPath);
      if (!chapters) {
        chapters = new Set();
        assetRefs.set(assetPath, chapters);
      }
      chapters.add(file.slug);
    }
  }

  parsedChapters.sort((a, b) =>
    a.order !== b.order ? a.order - b.order : a.slug.localeCompare(b.slug),
  );

  /** @type {Record<string, string[]>} */
  const imageToChapters = {};
  for (const [assetPath, slugs] of [...assetRefs.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    imageToChapters[assetPath] = [...slugs].sort();
  }

  return {
    chapterOrder: parsedChapters.map(({ slug, label }) => ({ slug, label })),
    imageToChapters,
  };
}

/**
 * @param {readonly DiffEntry[]} entries
 * @returns {string[]}
 */
function collectTouchedPaths(entries) {
  /** @type {Set<string>} */
  const paths = new Set();
  for (const entry of entries) {
    if (entry.previousPath) {
      paths.add(normalizeRepoPath(entry.previousPath));
    }
    paths.add(normalizeRepoPath(entry.path));
  }
  return [...paths].sort();
}

/**
 * @param {ImpactInput} input
 * @returns {ImpactAnalysis}
 */
export function analyzeImpact({
  prFiles,
  sinceLastReviewFiles = [],
  diffStatus,
  diffErrorMessage = null,
  chapterOrder,
  imageToChapters = {},
}) {
  const diffIndeterminate = diffStatus !== 'ok';
  const sinceLastReviewPaths = collectTouchedPaths(sinceLastReviewFiles);
  const touchedPaths = collectTouchedPaths([
    ...prFiles,
    ...sinceLastReviewFiles,
  ]);

  const chapterIndexBySlug = new Map(
    chapterOrder.map((chapter, index) => [chapter.slug, index]),
  );

  /** @type {Map<string, Set<string>>} */
  const chapterSourcesBySlug = new Map();
  /** @param {string} slug @param {string} path */
  const addChapterSource = (slug, path) => {
    let sources = chapterSourcesBySlug.get(slug);
    if (!sources) {
      sources = new Set();
      chapterSourcesBySlug.set(slug, sources);
    }
    sources.add(path);
  };

  /** @type {string[]} */
  const chapterAssetPaths = [];
  /** @type {string[]} */
  const libPaths = [];
  const ruleBuckets = STATIC_IMPACT_RULES.map((rule) => ({
    rule,
    /** @type {string[]} */
    paths: [],
  }));
  /** @type {string[]} */
  const unclassifiedPaths = [];

  for (const path of touchedPaths) {
    let matchedAny = false;

    const chapterMatch = /^src\/content\/chapters\/([^/]+)\.mdx$/.exec(path);
    if (chapterMatch) {
      matchedAny = true;
      addChapterSource(chapterMatch[1], path);
    }

    const solutionMatch = /^solutions\/([^/]+)\//.exec(path);
    if (solutionMatch) {
      matchedAny = true;
      addChapterSource(solutionMatch[1], path);
    }

    if (path.startsWith('src/assets/chapters/')) {
      matchedAny = true;
      chapterAssetPaths.push(path);
    }

    if (path.startsWith('src/lib/') || path.startsWith('scripts/lib/')) {
      matchedAny = true;
      libPaths.push(path);
    }

    for (const bucket of ruleBuckets) {
      if (bucket.rule.match(path)) {
        matchedAny = true;
        bucket.paths.push(path);
      }
    }

    if (!matchedAny) {
      unclassifiedPaths.push(path);
    }
  }

  /** @type {X04Assessment} */
  const x04 = diffIndeterminate
    ? {
        status: 'needs-confirmation',
        reason:
          diffStatus === 'truncated'
            ? '差分一覧が途中で打ち切られたため確認不能（要確認）。`src/lib/`・`scripts/lib/` の変更有無を手元の `git diff --name-status -M` で確認してください'
            : '差分一覧を取得できなかったため確認不能（要確認）。`src/lib/`・`scripts/lib/` の変更有無を手元の `git diff --name-status -M` で確認してください',
        paths: libPaths,
      }
    : libPaths.length > 0
      ? {
          status: 'required',
          reason:
            '`src/lib/` または `scripts/lib/` に変更・移動があるため `pnpm mutate`（X-04）を実行する',
          paths: libPaths,
        }
      : {
          status: 'not-applicable',
          reason:
            '`src/lib/`・`scripts/lib/` の変更・移動なし（理由付き対象外）',
          paths: [],
        };

  const baselineChecks = [
    'X-01（`pnpm check`）',
    'X-02（`pnpm test`）',
    'X-03（`pnpm build`）',
  ];

  /** @type {ImpactItem[]} */
  const items = [
    {
      id: 'baseline',
      category: 'baseline',
      target: 'リポジトリ全体（必須自動検査）',
      checks: baselineChecks,
      reason: 'すべての PR で必須',
      paths: [],
      needsConfirmation: false,
    },
    {
      id: 'x04',
      category: 'mutation',
      target: '変異テスト（X-04: `pnpm mutate`）',
      checks:
        x04.status === 'required'
          ? ['X-04（`pnpm mutate`）を実行']
          : x04.status === 'needs-confirmation'
            ? ['確認不能（要確認）']
            : ['対象外（理由を検証記録へ明記）'],
      reason: x04.reason,
      paths: x04.paths,
      needsConfirmation: x04.status === 'needs-confirmation',
    },
  ];

  /** @type {ChapterImpact[]} */
  const chapters = [];
  for (const [slug, sourceSet] of chapterSourcesBySlug) {
    const idx = chapterIndexBySlug.get(slug);
    const label = idx !== undefined ? chapterOrder[idx].label : slug;
    const prev = idx !== undefined && idx > 0 ? chapterOrder[idx - 1] : null;
    const next =
      idx !== undefined && idx < chapterOrder.length - 1
        ? chapterOrder[idx + 1]
        : null;
    const sources = [...sourceSet].sort();
    chapters.push({ slug, label, prev, next, sources });
  }
  chapters.sort((a, b) => {
    const idxA = chapterIndexBySlug.get(a.slug) ?? Number.MAX_SAFE_INTEGER;
    const idxB = chapterIndexBySlug.get(b.slug) ?? Number.MAX_SAFE_INTEGER;
    return idxA !== idxB ? idxA - idxB : a.slug.localeCompare(b.slug);
  });

  for (const chapter of chapters) {
    const adjacentLabels = [
      chapter.prev ? `前: ${chapter.prev.label}` : null,
      chapter.next ? `次: ${chapter.next.label}` : null,
    ].filter(Boolean);
    const checks = [
      `${chapter.label}（\`${chapter.slug}\`）の確認`,
      adjacentLabels.length > 0
        ? `前後章との接続（${adjacentLabels.join(' / ')}）`
        : '前後章との接続',
      '学習経路（観点 08・09）',
    ];
    if (chapter.sources.some((p) => p.startsWith('solutions/'))) {
      checks.push('解答例（観点 10）');
    }
    if (chapter.slug === 'setup') {
      checks.push('第 00 章（Node.js 要件前提）および過去の「対象外」の見直し');
    }
    items.push({
      id: `chapter:${chapter.slug}`,
      category: 'chapter',
      target: `${chapter.label}（\`${chapter.slug}\`）`,
      checks,
      reason: '章本文または解答例の変更・移動',
      paths: chapter.sources,
      needsConfirmation: false,
    });
  }

  let requiresUiVerification = false;

  if (chapterAssetPaths.length > 0) {
    requiresUiVerification = true;
    /** @type {Set<string>} */
    const matchedAssetChapters = new Set();
    /** @type {string[]} */
    const resolvedAssetPaths = [];
    /** @type {string[]} */
    const unresolvedAssetPaths = [];

    for (const assetPath of chapterAssetPaths) {
      const explicit = imageToChapters[assetPath];
      if (explicit && explicit.length > 0) {
        for (const slug of explicit) matchedAssetChapters.add(slug);
        resolvedAssetPaths.push(assetPath);
        continue;
      }
      const prefixMatch = /^src\/assets\/chapters\/([^/]+)\//.exec(assetPath);
      const fallbackSlugs = prefixMatch
        ? chapterOrder
            .filter(
              (chapter) =>
                chapter.slug === prefixMatch[1] ||
                chapter.slug.startsWith(`${prefixMatch[1]}-`),
            )
            .map((chapter) => chapter.slug)
        : [];
      if (fallbackSlugs.length > 0) {
        for (const slug of fallbackSlugs) matchedAssetChapters.add(slug);
        resolvedAssetPaths.push(assetPath);
      } else {
        unresolvedAssetPaths.push(assetPath);
      }
    }

    if (matchedAssetChapters.size > 0) {
      const chapterLabels = [...matchedAssetChapters].sort().map((slug) => {
        const idx = chapterIndexBySlug.get(slug);
        return idx !== undefined
          ? `${chapterOrder[idx].label}（\`${slug}\`）`
          : `\`${slug}\``;
      });
      items.push({
        id: 'chapter-assets',
        category: 'chapter-assets',
        target: `章画像参照元（${chapterLabels.join('・')}）`,
        checks: ['画像表示確認', 'X-05（ローカル画面操作）'],
        reason: '`src/assets/chapters/` の画像変更・移動',
        paths: resolvedAssetPaths,
        needsConfirmation: false,
      });
    }

    if (unresolvedAssetPaths.length > 0) {
      items.push({
        id: 'chapter-assets-unresolved',
        category: 'chapter-assets',
        target: '参照元の章が未特定の画像（要確認）',
        checks: [
          '参照元の章を特定して画像表示確認',
          'X-05（ローカル画面操作）',
        ],
        reason: '画像パスから参照元の章を自動特定できないため要確認',
        paths: unresolvedAssetPaths,
        needsConfirmation: true,
      });
    }
  }

  for (const path of libPaths) {
    const ripple = LIB_CONSUMER_RIPPLES[path];
    if (!ripple) continue;
    if (ripple.requiresUi) requiresUiVerification = true;
    items.push({
      id: ripple.id,
      category: 'lib-ripple',
      target: ripple.target,
      checks: [...ripple.checks],
      reason: ripple.reason,
      paths: [path],
      needsConfirmation: false,
    });
  }

  for (const { rule, paths } of ruleBuckets) {
    if (paths.length === 0) continue;
    if (rule.requiresUi) requiresUiVerification = true;
    items.push({
      id: rule.id,
      category: rule.category,
      target: rule.target,
      checks: rule.checks(paths),
      reason: rule.reason,
      paths,
      needsConfirmation: false,
    });
  }

  if (unclassifiedPaths.length > 0) {
    items.push({
      id: 'unclassified',
      category: 'unclassified',
      target: '未分類パス（要確認）',
      checks: ['影響範囲と再検証対象を手動で特定（無断で対象外にしない）'],
      reason: '影響範囲表の既定カテゴリに該当しないパスが含まれるため要確認',
      paths: unclassifiedPaths,
      needsConfirmation: true,
    });
  }

  return {
    diffStatus,
    diffIndeterminate,
    diffErrorMessage,
    touchedPaths,
    sinceLastReviewPaths,
    baselineChecks,
    x04,
    chapters,
    requiresUiVerification,
    items,
    unclassifiedPaths,
  };
}

/**
 * @param {readonly PullRequestComment[]} comments
 * @param {string} [botLogin]
 * @returns {PullRequestComment[]}
 */
export function findBotGuideComments(comments, botLogin = DEFAULT_BOT_LOGIN) {
  const expected = botLogin.toLowerCase();
  return comments.filter(
    (comment) =>
      typeof comment.body === 'string' &&
      (comment.user?.login ?? '').toLowerCase() === expected &&
      firstLine(comment.body).startsWith(GUIDE_MARKER_PREFIX),
  );
}

/** @param {string} text */
function escapeTableCell(text) {
  return text.replace(/\|/g, '\\|').replace(/\n/g, '<br>');
}

/**
 * @param {readonly string[]} paths
 * @param {number} [maxPaths]
 */
function formatPathList(paths, maxPaths = 5) {
  if (paths.length === 0) return '';
  const shown = paths.slice(0, maxPaths).map((path) => `\`${path}\``);
  const rest = paths.length - shown.length;
  return rest > 0 ? `${shown.join('、')} 他 ${rest} 件` : shown.join('、');
}

/** @param {RecordSummary} summary */
function formatRecordLocation(summary) {
  const where =
    summary.sourceKind === 'pr-body'
      ? 'PR 本文'
      : `コメント #${summary.sourceId}`;
  return summary.authorLogin ? `${where}（${summary.authorLogin}）` : where;
}

/**
 * @param {{
 *   pr: Pick<PullRequestMeta, 'number' | 'baseSha' | 'headSha' | 'mergeCandidateSha'>,
 *   evaluation: RecordEvaluation,
 *   impact: ImpactAnalysis,
 * }} input
 * @returns {string}
 */
export function renderVerificationGuide({ pr, evaluation, impact }) {
  const markerPayload = JSON.stringify({
    version: 1,
    pr: pr.number,
    baseSha: pr.baseSha.toLowerCase(),
    headSha: pr.headSha.toLowerCase(),
    status: evaluation.status,
  });
  const marker = `${GUIDE_MARKER_PREFIX} ${markerPayload} -->`;
  const statusLabel = STATUS_LABELS[evaluation.status];

  const statusRows = [
    '| 項目 | 状態 |',
    '| --- | --- |',
    `| 記録状態 | ${statusLabel} |`,
    `| 比較元 SHA（base） | \`${pr.baseSha}\` |`,
    `| 対象 SHA（head） | \`${pr.headSha}\` |`,
    `| 統合候補 SHA | ${pr.mergeCandidateSha ? `\`${pr.mergeCandidateSha}\`` : '未生成（GitHub 側の統合候補確認待ち）'} |`,
  ];

  if (evaluation.matchedRecord) {
    statusRows.push(
      `| 確認した記録 | ${formatRecordLocation(evaluation.matchedRecord)} |`,
      `| 未検証の必須項目 | ${evaluation.hasUnverifiedItems ? 'あり（理由の記載を確認済み）' : 'なし'} |`,
    );
  } else if (evaluation.latestRecord) {
    const prev = evaluation.latestRecord;
    statusRows.push(
      `| 前回の有効な記録 | ${formatRecordLocation(prev)}（base: \`${prev.recordedBaseSha}\` / head: \`${prev.recordedHeadSha}\`） |`,
    );
  }

  /** @type {string[]} */
  const blocks = [
    `${marker}\n### PR 差分検証ガイド（${statusLabel}）`,
    statusRows.join('\n'),
  ];

  if (impact.diffIndeterminate) {
    const detail = impact.diffErrorMessage
      ? `（${impact.diffErrorMessage}）`
      : '';
    blocks.push(
      `> **確認不能（要確認）**: 差分ファイル一覧を完全に取得できなかったため、影響範囲と X-04 を自動確定できません${detail}。手元で \`git diff --name-status -M ${pr.baseSha}...${pr.headSha}\` を確認してください。`,
    );
  }

  if (evaluation.status === 'ambiguous-sha') {
    blocks.push(
      '> **要確認**: 短縮 SHA が一意に特定できません。記録の比較元 SHA（base）と対象 SHA（head）には 40 文字の完全な SHA を記入してください。',
    );
  }

  if (evaluation.status === 'current' && evaluation.usedShortSha) {
    blocks.push(
      '> 補足: 現在の記録は短縮 SHA で一致しています。衝突を防ぐため、今後の記録では 40 文字の完全な SHA を記入してください。',
    );
  }

  const impactTableRows = [
    '| 対象・区分 | 確認内容 | 理由・該当パス |',
    '| --- | --- | --- |',
    ...impact.items.map((item) => {
      const pathText = formatPathList(item.paths);
      const reasonWithPaths = pathText
        ? `${item.reason}（${pathText}）`
        : item.reason;
      return `| ${escapeTableCell(item.target)} | ${escapeTableCell(item.checks.join(' / '))} | ${escapeTableCell(reasonWithPaths)} |`;
    }),
  ];
  blocks.push('#### 変更差分から抽出した確認候補', impactTableRows.join('\n'));

  if (
    impact.sinceLastReviewPaths.length > 0 &&
    evaluation.lastRecordedHeadSha
  ) {
    blocks.push(
      `前回記録（\`${evaluation.lastRecordedHeadSha}\`）以降の追加変更: ${formatPathList(impact.sinceLastReviewPaths, 10)}`,
    );
  }

  let nextAction;
  if (evaluation.status === 'current') {
    nextAction = evaluation.hasUnverifiedItems
      ? '現在の `base`・`head` に対する差分検証記録を確認済みです。未検証の必須項目が残っているため、公開前判定では引き継ぎ内容を確認してください。'
      : '現在の `base`・`head` に対する差分検証記録を確認済みです。';
  } else if (evaluation.status === 'missing') {
    nextAction =
      'PR 本文の `### 差分検証メモ` を記入するか、PR コメントへ `### PR 差分検証記録` を投稿するとこの案内が更新されます（両方へ重複記入する必要はありません）。新しい記録には 40 文字の完全な SHA（比較元 `base` と対象 `head`）を記入してください。';
  } else if (evaluation.status === 'stale-head') {
    nextAction = `前回の有効な記録（\`${evaluation.lastRecordedHeadSha}\`）の後に追加コミットが入っています。前回記録からの差分と PR 全体差分を確認したうえで、PR 本文の \`### 差分検証メモ\` を更新するか、既存記録コメントの \`#### レビュー・追加コミット・統合候補の更新ログ\` へ最新 \`head\`（\`${pr.headSha}\`）を追記してください（重複投稿は不要です）。`;
  } else if (evaluation.status === 'stale-base') {
    nextAction = `\`head\`（\`${pr.headSha}\`）は同じですが、比較元 \`base\` が \`${evaluation.lastRecordedBaseSha}\` から \`${pr.baseSha}\` へ進んでいます（最新候補の再確認待ち）。最新の統合候補で影響先を確認し、PR 本文の \`### 差分検証メモ\` を更新するか、更新ログ・コメントへ新しい \`base\`（\`${pr.baseSha}\`）と \`head\`（\`${pr.headSha}\`）を追記してください（重複投稿は不要です）。`;
  } else {
    nextAction = `PR 本文の \`### 差分検証メモ\` または差分検証記録コメントの短縮 SHA を、40 文字の完全な SHA（base: \`${pr.baseSha}\`、head: \`${pr.headSha}\`）へ書き換えてください。`;
  }

  blocks.push(
    '#### 次のアクション',
    nextAction,
    '> 注意: 差分検証記録の確認は記録の有無と対象 SHA の整合を示すものであり、公開可否の承認とは別管理です。公開判定は `docs/release-checklist.md` に従って行います。',
  );

  const rendered = blocks.join('\n\n');
  if (rendered.length <= COMMENT_BODY_LIMIT) return rendered;

  const suffix = '\n\n（文字数上限のため一部を省略しました）';
  return `${rendered.slice(0, COMMENT_BODY_LIMIT - suffix.length)}${suffix}`;
}

/**
 * @param {{
 *   pr: Pick<PullRequestMeta, 'number' | 'baseSha' | 'headSha' | 'mergeCandidateSha'>,
 *   livePr?: { baseSha: string, headSha: string } | null,
 *   comments: readonly PullRequestComment[],
 *   evaluation: RecordEvaluation,
 *   impact: ImpactAnalysis,
 *   botLogin?: string,
 * }} input
 * @returns {GuidePlan}
 */
export function planVerificationGuide({
  pr,
  livePr = null,
  comments,
  evaluation,
  impact,
  botLogin = DEFAULT_BOT_LOGIN,
}) {
  if (
    livePr &&
    (livePr.baseSha.toLowerCase() !== pr.baseSha.toLowerCase() ||
      livePr.headSha.toLowerCase() !== pr.headSha.toLowerCase())
  ) {
    return { kind: 'noop', reason: 'stale-run' };
  }

  const body = renderVerificationGuide({ pr, evaluation, impact });
  const existingComments = findBotGuideComments(comments, botLogin);
  const target = existingComments[0];

  if (!target) {
    return { kind: 'create', body };
  }

  if (normalizeNewlines(/** @type {string} */ (target.body)) === body) {
    return { kind: 'noop', reason: 'unchanged', commentId: target.id };
  }

  return { kind: 'edit', commentId: target.id, body };
}
