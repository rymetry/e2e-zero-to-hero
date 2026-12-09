/**
 * @typedef {import('./report.mjs').Report} Report
 * @typedef {{ login: string }} User
 * @typedef {{ number: number, title: string, body: string | null, user: User, pull_request?: object }} Issue
 * @typedef {{ body: string, user: User | null }} IssueComment
 * @typedef {{ kind: 'create', title: string, body: string }
 *   | { kind: 'edit', issue: number, title: string, body: string }
 *   | { kind: 'comment', issue: number, body: string }
 *   | { kind: 'fail', message: string }} Action
 */

export const ISSUE_BODY_LIMIT = 65536;
const REPORT_MARKER = '<!-- release-watch:report';
const REPORT_LINE = /^<!-- release-watch:report (.*) -->$/;
const NOTIFY_LINE = /^<!-- release-watch:notify (.*) -->$/;

/**
 * @template {Issue} T
 * @param {T[]} issues
 * @returns {T[]}
 */
export function findCandidates(issues) {
  return issues.filter(
    (issue) => !issue.pull_request && issue.body?.startsWith(REPORT_MARKER),
  );
}

/**
 * @param {RegExp} pattern
 * @param {string} text
 */
function readMarker(pattern, text) {
  try {
    return JSON.parse(pattern.exec(text.split(/\r?\n/, 1)[0])[1]);
  } catch {
    return undefined;
  }
}

/**
 * @param {string[]} baseline
 * @param {Report} report
 */
function renderBody(baseline, report) {
  const marker = JSON.stringify({ baseline, tags: report.tags });
  return `${REPORT_MARKER} ${marker} -->\n${report.markdown}`;
}

/** @param {string[]} tags */
function renderNotification(tags) {
  return [
    `<!-- release-watch:notify ${JSON.stringify({ tags })} -->`,
    `新しいリリースを本文に追加しました: ${tags.map((tag) => `\`${tag}\``).join(', ')}`,
  ].join('\n');
}

/**
 * @param {{ candidates: Issue[], comments: IssueComment[], report: Report }} input
 * @returns {Action[]}
 */
export function planIssueSync({ candidates, comments, report }) {
  if (candidates.length > 1) {
    const numbers = candidates.map((issue) => `#${issue.number}`).join(', ');
    return [
      {
        kind: 'fail',
        message: `管理マーカー付きの open な docs-sync Issue が複数あります（${numbers}）。1 件だけ残して再実行してください`,
      },
    ];
  }
  if (report.tags.length === 0) return [];
  const [issue] = candidates;
  const baseline = issue
    ? readMarker(REPORT_LINE, String(issue.body))?.baseline
    : report.tags;
  if (!Array.isArray(baseline)) {
    return [
      {
        kind: 'fail',
        message: `#${issue.number} の 1 行目にある管理マーカーを読めません。マーカーを直すか、docs-sync ラベルを外してから再実行してください`,
      },
    ];
  }
  const body = renderBody(baseline, report);
  if (body.length > ISSUE_BODY_LIMIT) {
    return [
      {
        kind: 'fail',
        message: `Issue の本文が ${body.length} 文字になり、上限の ${ISSUE_BODY_LIMIT} 文字を超えます。release-diff の --max-chars を下げてください`,
      },
    ];
  }
  if (!issue) return [{ kind: 'create', title: report.title, body }];

  const notified = new Set(baseline);
  for (const comment of comments) {
    if (comment.user?.login !== issue.user.login) continue;
    const tags = readMarker(NOTIFY_LINE, comment.body)?.tags;
    if (Array.isArray(tags)) for (const tag of tags) notified.add(tag);
  }
  const pending = report.tags.filter((tag) => !notified.has(tag));
  /** @type {Action[]} */
  const actions = [];
  if (issue.title !== report.title || issue.body !== body) {
    actions.push({
      kind: 'edit',
      issue: issue.number,
      title: report.title,
      body,
    });
  }
  if (pending.length > 0) {
    actions.push({
      kind: 'comment',
      issue: issue.number,
      body: renderNotification(pending),
    });
  }
  return actions;
}
