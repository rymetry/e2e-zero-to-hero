/**
 * @typedef {{
 *   kind: 'file',
 *   path: string,
 *   mode: string,
 *   contentBase64: string,
 * }} RawSkillFileEntry
 *
 * @typedef {{
 *   kind: 'symlink',
 *   path: string,
 *   target: string,
 * }} RawSkillSymlinkEntry
 *
 * @typedef {RawSkillFileEntry | RawSkillSymlinkEntry} RawSkillBundleEntry
 *
 * @typedef {{
 *   kind: 'file',
 *   path: string,
 *   mode: '100644',
 *   contentBase64: string,
 *   byteLength: number,
 * }} NormalizedSkillFileEntry
 *
 * @typedef {{
 *   kind: 'symlink',
 *   path: string,
 *   target: string,
 * }} NormalizedSkillSymlinkEntry
 *
 * @typedef {NormalizedSkillFileEntry | NormalizedSkillSymlinkEntry} NormalizedSkillEntry
 *
 * @typedef {{
 *   version: number,
 *   prNumber: number,
 *   headRef: string,
 *   expectedHeadSha: string,
 *   files: RawSkillBundleEntry[],
 *   deletedPaths: string[],
 * }} SkillSyncBundle
 *
 * @typedef {{
 *   number: number,
 *   state: string,
 *   user: { login: string } | null,
 *   headRef: string,
 *   headSha: string,
 *   headRepoFullName: string,
 * }} LiveDependabotPr
 *
 * @typedef {{
 *   ok: true,
 *   normalizedFiles: NormalizedSkillEntry[],
 *   normalizedDeletes: string[],
 *   totalBytes: number,
 * } | {
 *   ok: false,
 *   code: string,
 *   message: string,
 * }} BundleValidationResult
 *
 * @typedef {{
 *   id: number,
 *   name: string,
 *   head_sha: string,
 *   status: string,
 *   conclusion: string | null,
 *   run_attempt?: number | null,
 *   details_url?: string | null,
 *   html_url?: string | null,
 *   app?: { id?: number } | null,
 * }} GitHubCheckRun
 *
 * @typedef {{
 *   state: 'passed' | 'action_required' | 'pending' | 'failed' | 'missing',
 *   runId: number | null,
 *   runAttempt: number | null,
 *   detailsUrl: string | null,
 *   manualSteps: string[],
 * }} PostSyncCheckResult
 */

export const BUNDLE_VERSION = 1;
export const DEPENDABOT_LOGIN = 'dependabot[bot]';
export const ALLOWED_SKILLS = Object.freeze(['mutator', 'mutation-test-loop']);
export const ALLOWED_SYMLINKS = Object.freeze({
  '.claude/skills/mutator': '../../.agents/skills/mutator',
  '.claude/skills/mutation-test-loop':
    '../../.agents/skills/mutation-test-loop',
});
export const ALLOWED_FILE_MODE = '100644';
export const MAX_FILE_BYTES = 256 * 1024;
export const MAX_TOTAL_BYTES = 2 * 1024 * 1024;
export const DEFAULT_REQUIRED_CHECK_NAME = 'check';
export const GITHUB_ACTIONS_APP_ID = 15368;

const FULL_SHA_PATTERN = /^[0-9a-f]{40}$/;
const STRICT_BASE64_PATTERN =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=|[A-Za-z0-9+/]{4})$/;

/** @param {unknown} value */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @param {unknown} value */
function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/** @param {unknown} value */
function isPositiveInteger(value) {
  return Number.isInteger(value) && /** @type {number} */ (value) >= 1;
}

/** @param {unknown} value */
function isValidFullSha(value) {
  return typeof value === 'string' && FULL_SHA_PATTERN.test(value);
}

/**
 * @param {string} a
 * @param {string} b
 */
function compareCodePoint(a, b) {
  return a < b ? -1 : 1;
}

/** @param {unknown} path */
export function isSafeRelativePosixPath(path) {
  if (typeof path !== 'string') return false;
  if (path.includes('\0') || path.includes('\\')) return false;
  const segments = path.split('/');
  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment === '.' ||
      segment === '..' ||
      segment === '.git'
    ) {
      return false;
    }
  }
  return true;
}

/** @param {string} path */
export function isAllowedSkillFilePath(path) {
  if (!isSafeRelativePosixPath(path)) return false;
  const segments = path.split('/');
  return (
    segments.length >= 4 &&
    segments[0] === '.agents' &&
    segments[1] === 'skills' &&
    ALLOWED_SKILLS.includes(segments[2])
  );
}

/**
 * @param {unknown} contentBase64
 * @returns {number | null}
 */
export function strictBase64ByteLength(contentBase64) {
  if (typeof contentBase64 !== 'string') return null;
  if (contentBase64.length === 0) return 0;
  if (!STRICT_BASE64_PATTERN.test(contentBase64)) return null;
  const padding = contentBase64.endsWith('==')
    ? 2
    : contentBase64.endsWith('=')
      ? 1
      : 0;
  return (contentBase64.length / 4) * 3 - padding;
}

/**
 * @param {{
 *   bundle: SkillSyncBundle | unknown,
 *   livePr: LiveDependabotPr | unknown,
 *   repoFullName: string,
 * }} input
 * @returns {BundleValidationResult}
 */
export function validateSkillSyncBundle({ bundle, livePr, repoFullName }) {
  if (!isPlainObject(bundle) || bundle.version !== BUNDLE_VERSION) {
    return {
      ok: false,
      code: 'INVALID_BUNDLE_VERSION',
      message: `未対応のバンドル形式です（version=${BUNDLE_VERSION} が必要です）`,
    };
  }
  if (!isPlainObject(livePr) || !isNonEmptyString(repoFullName)) {
    return {
      ok: false,
      code: 'INVALID_PR_CONTEXT',
      message: '対象 PR またはリポジトリ情報が不足しています',
    };
  }
  if (livePr.state !== 'open') {
    return {
      ok: false,
      code: 'PR_NOT_OPEN',
      message: '対象 PR が open ではありません',
    };
  }
  const prUser = /** @type {{ login?: unknown } | null | undefined} */ (
    livePr.user
  );
  if (prUser?.login !== DEPENDABOT_LOGIN) {
    return {
      ok: false,
      code: 'UNAUTHORIZED_PR_AUTHOR',
      message: `対象 PR の作成者が ${DEPENDABOT_LOGIN} ではありません`,
    };
  }
  if (livePr.headRepoFullName !== repoFullName) {
    return {
      ok: false,
      code: 'FORK_PR_DISALLOWED',
      message: 'フォーク元からの PR にはスキル同期を適用できません',
    };
  }
  if (
    !isPositiveInteger(bundle.prNumber) ||
    bundle.prNumber !== livePr.number
  ) {
    return {
      ok: false,
      code: 'PR_NUMBER_MISMATCH',
      message: 'バンドルの PR 番号が対象 PR と一致しません',
    };
  }
  if (!isNonEmptyString(bundle.headRef) || bundle.headRef !== livePr.headRef) {
    return {
      ok: false,
      code: 'HEAD_REF_MISMATCH',
      message: 'バンドルの headRef が対象 PR と一致しません',
    };
  }
  if (
    !isValidFullSha(bundle.expectedHeadSha) ||
    !isValidFullSha(livePr.headSha)
  ) {
    return {
      ok: false,
      code: 'INVALID_HEAD_SHA',
      message: 'head SHA は 40 桁の小文字 16 進で指定してください',
    };
  }
  if (bundle.expectedHeadSha !== livePr.headSha) {
    return {
      ok: false,
      code: 'HEAD_SHA_MISMATCH',
      message: 'バンドル生成後に PR の head SHA が更新されています',
    };
  }
  return validateSkillSyncBundleContent(bundle);
}

/**
 * @param {SkillSyncBundle | unknown} bundle
 * @returns {BundleValidationResult}
 */
export function validateSkillSyncBundleContent(bundle) {
  if (!isPlainObject(bundle) || bundle.version !== BUNDLE_VERSION) {
    return {
      ok: false,
      code: 'INVALID_BUNDLE_VERSION',
      message: `未対応のバンドル形式です（version=${BUNDLE_VERSION} が必要です）`,
    };
  }
  if (!Array.isArray(bundle.files) || !Array.isArray(bundle.deletedPaths)) {
    return {
      ok: false,
      code: 'INVALID_BUNDLE_SCHEMA',
      message: 'files と deletedPaths は配列で指定してください',
    };
  }
  if (bundle.files.length === 0 && bundle.deletedPaths.length === 0) {
    return {
      ok: false,
      code: 'EMPTY_BUNDLE',
      message: '反映対象のファイルおよび削除パスが空です',
    };
  }

  /** @type {Set<string>} */
  const seenFilePaths = new Set();
  /** @type {NormalizedSkillEntry[]} */
  const normalizedFiles = [];
  let totalBytes = 0;

  for (const entry of bundle.files) {
    if (!isPlainObject(entry)) {
      return {
        ok: false,
        code: 'INVALID_BUNDLE_SCHEMA',
        message: 'files の要素がオブジェクトではありません',
      };
    }
    if (!isSafeRelativePosixPath(entry.path)) {
      return {
        ok: false,
        code: 'INVALID_PATH',
        message: `不正な相対パスが含まれています: ${String(entry.path)}`,
      };
    }
    if (seenFilePaths.has(entry.path)) {
      return {
        ok: false,
        code: 'DUPLICATE_PATH',
        message: `重複したパスが含まれています: ${entry.path}`,
      };
    }
    seenFilePaths.add(entry.path);

    if (entry.kind === 'file') {
      if (!isAllowedSkillFilePath(entry.path)) {
        return {
          ok: false,
          code: 'DISALLOWED_FILE_PATH',
          message: `許可対象外のファイルパスです: ${entry.path}`,
        };
      }
      if (entry.mode !== ALLOWED_FILE_MODE) {
        return {
          ok: false,
          code: 'DISALLOWED_FILE_MODE',
          message: `許可されていないファイルモードです: ${String(entry.mode)} (${entry.path})`,
        };
      }
      const byteLength = strictBase64ByteLength(entry.contentBase64);
      if (byteLength === null) {
        return {
          ok: false,
          code: 'INVALID_BASE64',
          message: `contentBase64 の形式が不正です: ${entry.path}`,
        };
      }
      if (byteLength > MAX_FILE_BYTES) {
        return {
          ok: false,
          code: 'FILE_TOO_LARGE',
          message: `ファイルサイズが上限（${MAX_FILE_BYTES} バイト）を超えています: ${entry.path}`,
        };
      }
      totalBytes += byteLength;
      if (totalBytes > MAX_TOTAL_BYTES) {
        return {
          ok: false,
          code: 'BUNDLE_TOO_LARGE',
          message: `バンドル合計サイズが上限（${MAX_TOTAL_BYTES} バイト）を超えています`,
        };
      }
      normalizedFiles.push({
        kind: 'file',
        path: entry.path,
        mode: ALLOWED_FILE_MODE,
        contentBase64: /** @type {string} */ (entry.contentBase64),
        byteLength,
      });
      continue;
    }

    if (entry.kind === 'symlink') {
      if (!Object.hasOwn(ALLOWED_SYMLINKS, entry.path)) {
        return {
          ok: false,
          code: 'DISALLOWED_SYMLINK_PATH',
          message: `許可対象外のシンボリックリンクパスです: ${entry.path}`,
        };
      }
      const expectedTarget =
        ALLOWED_SYMLINKS[
          /** @type {keyof typeof ALLOWED_SYMLINKS} */ (entry.path)
        ];
      if (entry.target !== expectedTarget) {
        return {
          ok: false,
          code: 'DISALLOWED_SYMLINK_TARGET',
          message: `シンボリックリンク先が許可値と一致しません: ${entry.path} -> ${String(entry.target)}`,
        };
      }
      normalizedFiles.push({
        kind: 'symlink',
        path: entry.path,
        target: expectedTarget,
      });
      continue;
    }

    return {
      ok: false,
      code: 'DISALLOWED_FILE_KIND',
      message: `未対応のエントリ種別です: ${String(entry.kind)}`,
    };
  }

  /** @type {Set<string>} */
  const seenDeletePaths = new Set();
  /** @type {string[]} */
  const normalizedDeletes = [];

  for (const path of bundle.deletedPaths) {
    if (!isSafeRelativePosixPath(path)) {
      return {
        ok: false,
        code: 'INVALID_PATH',
        message: `不正な削除パスが含まれています: ${String(path)}`,
      };
    }
    if (!isAllowedSkillFilePath(path)) {
      return {
        ok: false,
        code: 'DISALLOWED_DELETE_PATH',
        message: `許可対象外の削除パスです: ${path}`,
      };
    }
    if (seenDeletePaths.has(path)) {
      return {
        ok: false,
        code: 'DUPLICATE_PATH',
        message: `削除パスが重複しています: ${path}`,
      };
    }
    if (seenFilePaths.has(path)) {
      return {
        ok: false,
        code: 'OVERLAPPING_PATH',
        message: `files と deletedPaths に同一パスが含まれています: ${path}`,
      };
    }
    seenDeletePaths.add(path);
    normalizedDeletes.push(path);
  }

  normalizedFiles.sort((a, b) => compareCodePoint(a.path, b.path));
  normalizedDeletes.sort(compareCodePoint);

  return {
    ok: true,
    normalizedFiles,
    normalizedDeletes,
    totalBytes,
  };
}

/**
 * @param {{
 *   newHeadSha: string,
 *   checkRuns: GitHubCheckRun[],
 *   requiredCheckName?: string,
 *   expectedAppId?: number,
 * }} input
 * @returns {PostSyncCheckResult}
 */
export function evaluatePostSyncCheck({
  newHeadSha,
  checkRuns,
  requiredCheckName = DEFAULT_REQUIRED_CHECK_NAME,
  expectedAppId = GITHUB_ACTIONS_APP_ID,
}) {
  const shortSha = isValidFullSha(newHeadSha)
    ? newHeadSha.slice(0, 7)
    : 'invalid';
  const matching =
    isValidFullSha(newHeadSha) && Array.isArray(checkRuns)
      ? checkRuns.filter(
          (run) =>
            run.head_sha === newHeadSha &&
            run.name === requiredCheckName &&
            run.app?.id === expectedAppId,
        )
      : [];

  if (matching.length === 0) {
    return {
      state: 'missing',
      runId: null,
      runAttempt: null,
      detailsUrl: null,
      manualSteps: [
        `新 head コミット ${shortSha} に対する必須チェック "${requiredCheckName}"（App ID: ${expectedAppId}）が未起動です。`,
        'GITHUB_TOKEN による push は pull_request ワークフローを自動起動しないため、PR のクローズ／再オープン、または手動の再実行で新 head 上の CI を起動してください。',
      ],
    };
  }

  const latest = [...matching].sort((a, b) => b.id - a.id)[0];
  const runId = typeof latest.id === 'number' ? latest.id : null;
  const runAttempt =
    typeof latest.run_attempt === 'number' ? latest.run_attempt : null;
  const detailsUrl = latest.details_url ?? latest.html_url ?? null;

  if (latest.status !== 'completed') {
    return {
      state: 'pending',
      runId,
      runAttempt,
      detailsUrl,
      manualSteps: [],
    };
  }

  if (latest.conclusion === 'success') {
    return {
      state: 'passed',
      runId,
      runAttempt,
      detailsUrl,
      manualSteps: [],
    };
  }

  if (latest.conclusion === 'action_required') {
    return {
      state: 'action_required',
      runId,
      runAttempt,
      detailsUrl,
      manualSteps: [
        `新 head コミット ${shortSha} のチェック "${requiredCheckName}" が action_required で停止しています。`,
        detailsUrl
          ? `GitHub Actions の実行画面（${detailsUrl}）で承認または再実行を行ってください。`
          : 'GitHub Actions の実行画面で該当ランを承認または再実行してください。',
      ],
    };
  }

  return {
    state: 'failed',
    runId,
    runAttempt,
    detailsUrl,
    manualSteps: [
      `新 head コミット ${shortSha} のチェック "${requiredCheckName}" が ${latest.conclusion ?? 'unknown'} で終了しました。`,
      detailsUrl
        ? `実行ログ（${detailsUrl}）を確認し、原因を解消して再実行してください。`
        : '実行ログを確認し、原因を解消して再実行してください。',
    ],
  };
}
