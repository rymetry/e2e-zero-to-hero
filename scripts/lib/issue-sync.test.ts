import { describe, expect, it } from 'vitest';
import {
  type Action,
  findCandidates,
  ISSUE_BODY_LIMIT,
  type Issue,
  type IssueComment,
  planIssueSync,
} from './issue-sync.mjs';
import type { Report } from './report.mjs';

type FakeIssue = Issue & { comments: IssueComment[] };

const WORKFLOW = { login: 'github-actions[bot]' };
const MAINTAINER = { login: 'maintainer' };

function fromWorkflow(body: string): IssueComment {
  return { body, user: WORKFLOW };
}

const PARENT_ISSUE: FakeIssue = {
  number: 13,
  title: 'e2e リリース追従: e2e@0.26.1 / @e2e-dev/web@0.17.2',
  body: '## 対象と現在地\n\n手で書いた親チケット',
  user: MAINTAINER,
  comments: [],
};
const BODYLESS_ISSUE: FakeIssue = {
  number: 14,
  title: '本文のない docs-sync Issue',
  body: null,
  user: MAINTAINER,
  comments: [],
};

function report(tags: string[]): Report {
  return {
    tags,
    title: `e2e リリース追従: ${tags.at(-1)}`,
    markdown: `# 新しいリリース\n\n${tags.map((tag) => `## ${tag}`).join('\n\n')}`,
  };
}

function reportMarker(baseline: string[], tags: string[]) {
  return `<!-- release-watch:report ${JSON.stringify({ baseline, tags })} -->`;
}

function issueBody(baseline: string[], current: Report) {
  return `${reportMarker(baseline, current.tags)}\n${current.markdown}`;
}

function notification(tags: string[]) {
  return `<!-- release-watch:notify ${JSON.stringify({ tags })} -->\n新しいリリースを本文に追加しました: ${tags.map((tag) => `\`${tag}\``).join(', ')}`;
}

function plan(issues: FakeIssue[], current: Report) {
  const candidates = findCandidates(issues);
  return planIssueSync({
    candidates,
    comments: candidates.length === 1 ? candidates[0].comments : [],
    report: current,
  });
}

function apply(
  issues: FakeIssue[],
  actions: Action[],
  failAtKind?: Action['kind'],
): FakeIssue[] {
  const next = issues.map((issue) => ({
    ...issue,
    comments: [...issue.comments],
  }));
  for (const action of actions) {
    if (action.kind === failAtKind) break;
    if (action.kind === 'create') {
      const number = Math.max(...next.map((issue) => issue.number)) + 1;
      next.push({
        number,
        title: action.title,
        body: action.body,
        user: WORKFLOW,
        comments: [],
      });
    } else if (action.kind === 'edit') {
      const issue = next.find((entry) => entry.number === action.issue);
      if (!issue) throw new Error(`no issue #${action.issue}`);
      issue.title = action.title;
      issue.body = action.body;
    } else if (action.kind === 'comment') {
      next
        .find((entry) => entry.number === action.issue)
        ?.comments.push(fromWorkflow(action.body));
    } else {
      throw new Error(action.message);
    }
  }
  return next;
}

const FIRST = report(['e2e@0.26.0', '@e2e-dev/web@0.17.1']);
const SECOND = report(['e2e@0.26.0', 'e2e@0.26.1', '@e2e-dev/web@0.17.1']);
const TRACKING_ISSUE: FakeIssue = {
  number: 30,
  title: FIRST.title,
  body: issueBody(FIRST.tags, FIRST),
  user: WORKFLOW,
  comments: [],
};

function notificationsFor(issue: FakeIssue | undefined, tag: string) {
  return (issue?.comments ?? [])
    .map((comment) => comment.body)
    .filter(
      (body) =>
        body.startsWith('<!-- release-watch:notify') && body.includes(tag),
    );
}

describe('findCandidates', () => {
  it('keeps only issues whose body starts with the report marker', () => {
    expect(
      findCandidates([PARENT_ISSUE, BODYLESS_ISSUE, TRACKING_ISSUE]),
    ).toEqual([TRACKING_ISSUE]);
  });

  it('skips a pull request that carries the label and the marker', () => {
    const pullRequest = {
      ...TRACKING_ISSUE,
      number: 31,
      pull_request: {
        url: 'https://api.github.com/repos/owner/repo/pulls/31',
      },
    };

    expect(findCandidates([pullRequest, TRACKING_ISSUE])).toEqual([
      TRACKING_ISSUE,
    ]);
  });
});

describe('planIssueSync', () => {
  it('does nothing when the report has no tags', () => {
    expect(plan([PARENT_ISSUE, TRACKING_ISSUE], report([]))).toEqual([]);
  });

  it('creates a marked issue with the tags as baseline when no candidate exists, leaving a label-only issue alone', () => {
    const issues = [PARENT_ISSUE, BODYLESS_ISSUE];

    expect(plan(issues, FIRST)).toEqual([
      {
        kind: 'create',
        title: FIRST.title,
        body: issueBody(FIRST.tags, FIRST),
      },
    ]);

    const after = apply(issues, plan(issues, FIRST));
    expect(after.slice(0, 2)).toEqual(issues);
    expect(plan(after, FIRST)).toEqual([]);
  });

  it.each([
    ['new tags', SECOND],
    ['no new release', report([])],
  ])(
    'fails without editing when several candidates exist, with %s',
    (_, current) => {
      const duplicate = { ...TRACKING_ISSUE, number: 31 };

      expect(plan([TRACKING_ISSUE, PARENT_ISSUE, duplicate], current)).toEqual([
        {
          kind: 'fail',
          message:
            '管理マーカー付きの open な docs-sync Issue が複数あります（#30, #31）。1 件だけ残して再実行してください',
        },
      ]);
    },
  );

  it('plans nothing when the same tags run again', () => {
    expect(plan([PARENT_ISSUE, TRACKING_ISSUE], FIRST)).toEqual([]);
  });

  it('updates the body before notifying only the added tags, keeping the baseline', () => {
    expect(plan([TRACKING_ISSUE], SECOND)).toEqual([
      {
        kind: 'edit',
        issue: 30,
        title: SECOND.title,
        body: issueBody(FIRST.tags, SECOND),
      },
      { kind: 'comment', issue: 30, body: notification(['e2e@0.26.1']) },
    ]);
  });

  it('edits only the title or only the body when just that part is stale', () => {
    const renamed = { ...TRACKING_ISSUE, title: '手で変えたタイトル' };
    const rewritten = {
      ...TRACKING_ISSUE,
      body: `${TRACKING_ISSUE.body}\n追記`,
    };
    const edit = {
      kind: 'edit',
      issue: 30,
      title: FIRST.title,
      body: issueBody(FIRST.tags, FIRST),
    };

    expect(plan([renamed], FIRST)).toEqual([edit]);
    expect(plan([rewritten], FIRST)).toEqual([edit]);
  });

  it('recovers when the body was updated but the notification failed', () => {
    const halfDone = apply(
      [TRACKING_ISSUE],
      plan([TRACKING_ISSUE], SECOND),
      'comment',
    );
    expect(halfDone[0].body).toBe(issueBody(FIRST.tags, SECOND));
    expect(notificationsFor(halfDone[0], 'e2e@0.26.1')).toEqual([]);

    expect(plan(halfDone, SECOND)).toEqual([
      { kind: 'comment', issue: 30, body: notification(['e2e@0.26.1']) },
    ]);
    const recovered = apply(halfDone, plan(halfDone, SECOND));

    expect(recovered[0].body).toBe(issueBody(FIRST.tags, SECOND));
    expect(notificationsFor(recovered[0], 'e2e@0.26.1')).toHaveLength(1);
    expect(plan(recovered, SECOND)).toEqual([]);
  });

  it('recovers when the notification was posted but the body is still old', () => {
    const halfDone = [
      {
        ...TRACKING_ISSUE,
        comments: [fromWorkflow(notification(['e2e@0.26.1']))],
      },
    ];

    expect(plan(halfDone, SECOND)).toEqual([
      {
        kind: 'edit',
        issue: 30,
        title: SECOND.title,
        body: issueBody(FIRST.tags, SECOND),
      },
    ]);
    const recovered = apply(halfDone, plan(halfDone, SECOND));

    expect(recovered[0].body).toBe(issueBody(FIRST.tags, SECOND));
    expect(notificationsFor(recovered[0], 'e2e@0.26.1')).toHaveLength(1);
    expect(plan(recovered, SECOND)).toEqual([]);
  });

  it('notifies again when only other accounts posted the notification marker', () => {
    const halfDone = apply(
      [TRACKING_ISSUE],
      plan([TRACKING_ISSUE], SECOND),
      'comment',
    );
    const spoofed = {
      ...halfDone[0],
      comments: [
        { body: notification(['e2e@0.26.1']), user: MAINTAINER },
        { body: notification(['e2e@0.26.1']), user: null },
      ],
    };

    expect(plan([spoofed], SECOND)).toEqual([
      { kind: 'comment', issue: 30, body: notification(['e2e@0.26.1']) },
    ]);
  });

  it("counts only the notification markers posted by the issue's author", () => {
    const byMaintainer = {
      ...TRACKING_ISSUE,
      title: SECOND.title,
      body: issueBody(FIRST.tags, SECOND),
      user: MAINTAINER,
    };
    const marker = notification(['e2e@0.26.1']);

    expect(
      plan(
        [{ ...byMaintainer, comments: [{ body: marker, user: MAINTAINER }] }],
        SECOND,
      ),
    ).toEqual([]);
    expect(
      plan([{ ...byMaintainer, comments: [fromWorkflow(marker)] }], SECOND),
    ).toEqual([{ kind: 'comment', issue: 30, body: marker }]);
  });

  it('notifies a tag that only a non-marker or malformed comment mentions', () => {
    const issue = {
      ...TRACKING_ISSUE,
      body: issueBody(FIRST.tags, SECOND),
      title: SECOND.title,
      comments: [
        'e2e@0.26.1 を確認しました',
        '<!-- release-watch:notify {"tags":"e2e@0.26.1"} -->',
        '<!-- release-watch:notify not json -->',
        `前置き ${notification(['e2e@0.26.1'])}`,
        `${notification(['e2e@0.26.1']).replace(' -->', ' --> 追記')}`,
        `メモ\n${notification(['e2e@0.26.1'])}`,
      ].map(fromWorkflow),
    };

    expect(plan([issue], SECOND)).toEqual([
      { kind: 'comment', issue: 30, body: notification(['e2e@0.26.1']) },
    ]);
  });

  it('notifies every added tag in one comment', () => {
    const third = report([...FIRST.tags, 'e2e@0.26.1', '@e2e-dev/web@0.17.2']);

    expect(plan([TRACKING_ISSUE], third)).toContainEqual({
      kind: 'comment',
      issue: 30,
      body: '<!-- release-watch:notify {"tags":["e2e@0.26.1","@e2e-dev/web@0.17.2"]} -->\n新しいリリースを本文に追加しました: `e2e@0.26.1`, `@e2e-dev/web@0.17.2`',
    });
  });

  it('reads the marker only at the very start of the first line', () => {
    const shifted = { ...TRACKING_ISSUE, body: ` ${TRACKING_ISSUE.body}` };

    expect(
      planIssueSync({ candidates: [shifted], comments: [], report: SECOND }),
    ).toEqual([
      {
        kind: 'fail',
        message:
          '#30 の 1 行目にある管理マーカーを読めません。マーカーを直すか、docs-sync ラベルを外してから再実行してください',
      },
    ]);
  });

  it('reads markers written with CRLF line endings', () => {
    const issue = {
      ...TRACKING_ISSUE,
      body: issueBody(FIRST.tags, FIRST).replaceAll('\n', '\r\n'),
      comments: [
        fromWorkflow(notification(['e2e@0.26.1']).replaceAll('\n', '\r\n')),
      ],
    };

    expect(plan([issue], SECOND)).toEqual([
      {
        kind: 'edit',
        issue: 30,
        title: SECOND.title,
        body: issueBody(FIRST.tags, SECOND),
      },
    ]);
  });

  it.each([
    '<!-- release-watch:report {"baseline":["e2e@0.26.0"] -->\n本文',
    '<!-- release-watch:report {"tags":["e2e@0.26.0"]} -->\n本文',
    '<!-- release-watch:report {"baseline":"e2e@0.26.0"} -->\n本文',
    '<!-- release-watch:report\n{"baseline":[]} -->',
    '<!-- release-watch:report {"baseline":[],"tags":[]} --> 追記\n本文',
  ])('fails instead of editing when the marker cannot be read: %s', (body) => {
    expect(plan([{ ...TRACKING_ISSUE, body }], SECOND)).toEqual([
      {
        kind: 'fail',
        message:
          '#30 の 1 行目にある管理マーカーを読めません。マーカーを直すか、docs-sync ラベルを外してから再実行してください',
      },
    ]);
  });

  it('keeps the whole body, marker included, within the issue body limit', () => {
    const tags = ['e2e@0.26.0'];
    const markerLength = reportMarker(tags, tags).length + 1;
    const sized = (length: number): Report => ({
      tags,
      title: 'e2e リリース追従: e2e@0.26.0',
      markdown: 'x'.repeat(length - markerLength),
    });

    const atLimit = plan([], sized(ISSUE_BODY_LIMIT));
    expect(atLimit).toHaveLength(1);
    expect(atLimit[0]).toMatchObject({ kind: 'create' });
    expect(atLimit[0].kind === 'create' && atLimit[0].body.length).toBe(65536);

    expect(plan([], sized(ISSUE_BODY_LIMIT + 1))).toEqual([
      {
        kind: 'fail',
        message:
          'Issue の本文が 65537 文字になり、上限の 65536 文字を超えます。release-diff の --max-chars を下げてください',
      },
    ]);
  });
});
