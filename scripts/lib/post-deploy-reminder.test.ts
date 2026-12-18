import { describe, expect, it } from 'vitest';
import {
  classifyPostDeployObservation,
  extractReleaseGateContext,
  extractWorkersBuildStatus,
  findUnmatchedIssueCandidates,
  formatReminderMarker,
  type GitHubComment,
  type GitHubIssue,
  type LandedTarget,
  POST_DEPLOY_BOT_LOGIN,
  POST_DEPLOY_LABEL,
  type PullRequestSummary,
  parseReminderMarker,
  planPostDeployReminders,
  type ReminderAction,
  renderReminderComment,
  renderUnmatchedIssueBody,
  resolveLandedTargets,
  type TargetMetadata,
  UNMATCHED_ISSUE_MARKER,
  UNMATCHED_ISSUE_TITLE,
  WORKERS_BUILDS_CHECK_NAME,
} from './post-deploy-reminder.mjs';

const BOT = { login: POST_DEPLOY_BOT_LOGIN };
const MAINTAINER = { login: 'maintainer' };
const OUTSIDER = { login: 'outsider' };

const SHA_39 = '3939393939393939393939393939393939393939';
const SHA_72 = '32961bd000000000000000000000000000000072';
const SHA_76 = 'c85a85e000000000000000000000000000000076';
const SHA_99_C1 = '9900000000000000000000000000000000000001';
const SHA_99_C2 = '9900000000000000000000000000000000000002';
const SHA_99_C3 = '9900000000000000000000000000000000000003';
const SHA_DIRECT = 'dddddddddddddddddddddddddddddddddddddddd';
const SHA_LOOKUP_FAIL = 'ffffffffffffffffffffffffffffffffffffffff';
const SHA_PREV = '1111111111111111111111111111111111111111';
const SHA_NEXT = '2222222222222222222222222222222222222222';
const SHA_CANDIDATE = 'cccccccccccccccccccccccccccccccccccccccc';

type FakeIssue = GitHubIssue & { comments: GitHubComment[] };
type FakeRepoState = {
  prComments: Record<number, GitHubComment[]>;
  fallbackIssues: FakeIssue[];
};

function prSummary(
  overrides: Partial<PullRequestSummary> & { number: number },
): PullRequestSummary {
  return {
    title: `PR #${overrides.number}`,
    mergedAt: '2026-12-18T10:00:00Z',
    mergeCommitSha: SHA_72,
    baseRef: 'main',
    state: 'closed',
    ...overrides,
  };
}

function fromBot(body: string): GitHubComment {
  return { body, user: BOT };
}

function fromHuman(body: string, user = MAINTAINER): GitHubComment {
  return { body, user };
}

function planWithState(
  state: FakeRepoState,
  targets: LandedTarget[],
  metadataBySha: Record<string, TargetMetadata> = {},
) {
  const candidates = findUnmatchedIssueCandidates(state.fallbackIssues);
  return planPostDeployReminders({
    targets,
    commentsByPr: state.prComments,
    fallbackIssueCandidates: candidates,
    fallbackIssueComments:
      candidates.length === 1 ? candidates[0].comments : [],
    metadataBySha,
  });
}

function apply(
  state: FakeRepoState,
  actions: ReminderAction[],
  failOnTargetShas: readonly string[] = [],
): { state: FakeRepoState; failedShas: string[] } {
  const failSet = new Set(failOnTargetShas);
  const nextPrComments: Record<number, GitHubComment[]> = {};
  for (const [prNum, comments] of Object.entries(state.prComments)) {
    nextPrComments[Number(prNum)] = [...comments];
  }
  const nextFallbackIssues: FakeIssue[] = state.fallbackIssues.map((issue) => ({
    ...issue,
    comments: [...issue.comments],
  }));
  const failedShas: string[] = [];

  for (const action of actions) {
    if (action.kind === 'fail') {
      throw new Error(action.message);
    }
    if (action.kind === 'comment-pr') {
      if (failSet.has(action.targetSha)) {
        failedShas.push(action.targetSha);
        continue;
      }
      nextPrComments[action.prNumber] ??= [];
      nextPrComments[action.prNumber].push(fromBot(action.body));
      continue;
    }
    if (action.kind === 'comment-fallback-issue') {
      if (failSet.has(action.targetSha)) {
        failedShas.push(action.targetSha);
        continue;
      }
      const targetIssue = nextFallbackIssues.find(
        (issue) => issue.number === action.issueNumber,
      );
      if (!targetIssue) throw new Error(`no issue #${action.issueNumber}`);
      targetIssue.comments.push(fromBot(action.body));
      continue;
    }
    const nextNumber =
      Math.max(100, ...nextFallbackIssues.map((issue) => issue.number)) + 1;
    const created: FakeIssue = {
      number: nextNumber,
      title: action.title,
      body: action.body,
      user: BOT,
      comments: [],
    };
    nextFallbackIssues.push(created);
    for (const notification of action.notifications) {
      if (failSet.has(notification.targetSha)) {
        failedShas.push(notification.targetSha);
        continue;
      }
      created.comments.push(fromBot(notification.body));
    }
  }

  return {
    state: { prComments: nextPrComments, fallbackIssues: nextFallbackIssues },
    failedShas,
  };
}

describe('resolveLandedTargets', () => {
  it('returns an empty list when no first-parent commits exist', () => {
    expect(
      resolveLandedTargets({ firstParentShas: [], prsByCommit: {} }),
    ).toEqual([]);
  });

  it('resolves consecutive squash and merge commits (6d9253d..c85a85e) into exactly 2 PR targets in order', () => {
    const targets = resolveLandedTargets({
      firstParentShas: [SHA_72, SHA_76],
      prsByCommit: {
        [SHA_72]: [
          prSummary({
            number: 72,
            title: 'docs: 公開前チェックリストを整備',
            mergeCommitSha: SHA_72,
            mergedAt: '2026-12-18T08:00:00Z',
          }),
        ],
        [SHA_76]: [
          prSummary({
            number: 76,
            title: 'fix: 観点 18 の判定条件を更新',
            mergeCommitSha: SHA_76,
            mergedAt: '2026-12-18T09:00:00Z',
          }),
        ],
      },
    });

    expect(targets).toEqual([
      {
        kind: 'pr',
        prNumber: 72,
        prTitle: 'docs: 公開前チェックリストを整備',
        targetSha: SHA_72,
        mergedAt: '2026-12-18T08:00:00Z',
      },
      {
        kind: 'pr',
        prNumber: 76,
        prTitle: 'fix: 観点 18 の判定条件を更新',
        targetSha: SHA_76,
        mergedAt: '2026-12-18T09:00:00Z',
      },
    ]);
  });

  it('reconciles a bot-merged PR whose push event was skipped when scanned on schedule', () => {
    const targets = resolveLandedTargets({
      firstParentShas: [SHA_39],
      prsByCommit: {
        [SHA_39]: [
          prSummary({
            number: 39,
            title: 'chore(deps): bump vitest from 5.0.0 to 5.0.1',
            mergeCommitSha: SHA_39,
            mergedAt: '2026-12-17T01:00:00Z',
          }),
        ],
      },
    });

    expect(targets).toEqual([
      {
        kind: 'pr',
        prNumber: 39,
        prTitle: 'chore(deps): bump vitest from 5.0.0 to 5.0.1',
        targetSha: SHA_39,
        mergedAt: '2026-12-17T01:00:00Z',
      },
    ]);
  });

  it('emits only the tip commit for a 3-commit rebase-and-merge PR', () => {
    const rebasePr = prSummary({
      number: 99,
      title: 'feat: 3 commits rebased onto main',
      mergeCommitSha: SHA_99_C3,
      mergedAt: '2026-12-18T11:00:00Z',
    });

    const targets = resolveLandedTargets({
      firstParentShas: [SHA_99_C1, SHA_99_C2, SHA_99_C3],
      prsByCommit: {
        [SHA_99_C1]: [rebasePr],
        [SHA_99_C2]: [rebasePr],
        [SHA_99_C3]: [rebasePr],
      },
    });

    expect(targets).toEqual([
      {
        kind: 'pr',
        prNumber: 99,
        prTitle: 'feat: 3 commits rebased onto main',
        targetSha: SHA_99_C3,
        mergedAt: '2026-12-18T11:00:00Z',
      },
    ]);
  });

  it.each([
    ['mergeCommitSha is null', null],
    ['mergeCommitSha is outside firstParentShas', SHA_NEXT],
  ])(
    'falls back to the last associated commit once when %s',
    (_, mergeCommitSha) => {
      const rebasePr = prSummary({
        number: 105,
        title: 'refactor: rebase fallback',
        mergeCommitSha,
        mergedAt: '2026-12-18T12:00:00Z',
      });

      const targets = resolveLandedTargets({
        firstParentShas: [SHA_99_C1, SHA_99_C2, SHA_99_C3],
        prsByCommit: {
          [SHA_99_C1]: [rebasePr],
          [SHA_99_C2]: [rebasePr],
          [SHA_99_C3]: [rebasePr],
        },
      });

      expect(targets).toEqual([
        {
          kind: 'pr',
          prNumber: 105,
          prTitle: 'refactor: rebase fallback',
          targetSha: SHA_99_C3,
          mergedAt: '2026-12-18T12:00:00Z',
        },
      ]);
    },
  );

  it('skips intermediate rebase commits when the tip commit failed PR lookup and marks the tip unmatched', () => {
    const rebasePr = prSummary({
      number: 99,
      title: 'feat: tip lookup failed',
      mergeCommitSha: SHA_99_C3,
      mergedAt: '2026-12-18T11:00:00Z',
    });

    const targets = resolveLandedTargets({
      firstParentShas: [SHA_99_C1, SHA_99_C2, SHA_99_C3],
      prsByCommit: {
        [SHA_99_C1]: [rebasePr],
        [SHA_99_C2]: [rebasePr],
      },
      lookupFailedShas: [SHA_99_C3],
    });

    expect(targets).toEqual([
      {
        kind: 'unmatched',
        targetSha: SHA_99_C3,
        reason: 'PR 照会に失敗したため対象 PR を特定できませんでした',
      },
    ]);
  });

  it('routes direct commits, unmerged PRs, non-main PRs, and lookup failures to unmatched targets', () => {
    const targets = resolveLandedTargets({
      firstParentShas: [SHA_DIRECT, SHA_72, SHA_76, SHA_LOOKUP_FAIL],
      prsByCommit: {
        [SHA_DIRECT]: [],
        [SHA_72]: [
          prSummary({
            number: 80,
            baseRef: 'develop',
            mergeCommitSha: SHA_72,
          }),
          prSummary({
            number: 81,
            baseRef: 'main',
            mergedAt: null,
            mergeCommitSha: SHA_72,
            state: 'open',
          }),
        ],
        [SHA_76]: [
          prSummary({
            number: 82,
            baseRef: 'main',
            mergedAt: '',
            mergeCommitSha: SHA_76,
          }),
        ],
        [SHA_LOOKUP_FAIL]: [
          prSummary({ number: 83, mergeCommitSha: SHA_LOOKUP_FAIL }),
        ],
      },
      lookupFailedShas: [SHA_LOOKUP_FAIL],
    });

    expect(targets).toEqual([
      {
        kind: 'unmatched',
        targetSha: SHA_DIRECT,
        reason:
          '対応するマージ済み PR を特定できませんでした（直接 push または PR 紐付けなし）',
      },
      {
        kind: 'unmatched',
        targetSha: SHA_72,
        reason:
          '対応するマージ済み PR を特定できませんでした（直接 push または PR 紐付けなし）',
      },
      {
        kind: 'unmatched',
        targetSha: SHA_76,
        reason:
          '対応するマージ済み PR を特定できませんでした（直接 push または PR 紐付けなし）',
      },
      {
        kind: 'unmatched',
        targetSha: SHA_LOOKUP_FAIL,
        reason: 'PR 照会に失敗したため対象 PR を特定できませんでした',
      },
    ]);
  });

  it('prefers exact mergeCommitSha over the last associated commit when both appear in firstParentShas', () => {
    const pr = prSummary({
      number: 99,
      title: 'feat: mergeCommitSha is C2',
      mergeCommitSha: SHA_99_C2,
      mergedAt: '2026-12-18T11:00:00Z',
    });

    expect(
      resolveLandedTargets({
        firstParentShas: [SHA_99_C1, SHA_99_C2, SHA_99_C3],
        prsByCommit: {
          [SHA_99_C1]: [pr],
          [SHA_99_C2]: [pr],
          [SHA_99_C3]: [pr],
        },
      }),
    ).toEqual([
      {
        kind: 'pr',
        prNumber: 99,
        prTitle: 'feat: mergeCommitSha is C2',
        targetSha: SHA_99_C2,
        mergedAt: '2026-12-18T11:00:00Z',
      },
    ]);
  });

  it('deduplicates repeated SHAs (both PR and unmatched) and duplicate PR entries, sorting multiple PRs on the same SHA by number', () => {
    const pr76 = prSummary({ number: 76, mergeCommitSha: SHA_76 });
    const pr72 = prSummary({ number: 72, mergeCommitSha: SHA_76 });
    const pr72Duplicate = prSummary({
      number: 72,
      title: 'duplicate should be ignored',
      mergeCommitSha: SHA_76,
    });

    const targets = resolveLandedTargets({
      firstParentShas: [SHA_76, SHA_76, SHA_DIRECT, SHA_DIRECT],
      prsByCommit: {
        [SHA_76]: [pr76, pr72, pr72Duplicate, pr76],
      },
    });

    expect(targets).toEqual([
      {
        kind: 'pr',
        prNumber: 72,
        prTitle: 'PR #72',
        targetSha: SHA_76,
        mergedAt: '2026-12-18T10:00:00Z',
      },
      {
        kind: 'pr',
        prNumber: 76,
        prTitle: 'PR #76',
        targetSha: SHA_76,
        mergedAt: '2026-12-18T10:00:00Z',
      },
      {
        kind: 'unmatched',
        targetSha: SHA_DIRECT,
        reason:
          '対応するマージ済み PR を特定できませんでした（直接 push または PR 紐付けなし）',
      },
    ]);
  });
});

describe('domain constants', () => {
  it('exports exact bot login, label, check name, and fallback issue metadata', () => {
    expect(POST_DEPLOY_BOT_LOGIN).toBe('github-actions[bot]');
    expect(POST_DEPLOY_LABEL).toBe('post-deploy-check');
    expect(WORKERS_BUILDS_CHECK_NAME).toBe('Workers Builds: e2e-zero-to-hero');
    expect(UNMATCHED_ISSUE_MARKER).toBe('<!-- post-deploy-check:unmatched -->');
    expect(UNMATCHED_ISSUE_TITLE).toBe(
      '配信後確認（観点 18）: 対象 PR 未特定コミットの追跡',
    );
  });
});

describe('classifyPostDeployObservation', () => {
  it.each(['failure', 'cancelled', 'timed_out'] as const)(
    'classifies Workers Builds %s with non-matching live SHA as 未配信 (BUILD_FAILED)',
    (workersBuildStatus) => {
      expect(
        classifyPostDeployObservation({
          targetSha: SHA_76,
          preReleaseDecision: '公開可能',
          workersBuildStatus,
          liveRunningSha: SHA_PREV,
          liveShaRelation: 'older',
          viewpoint18Result: 'not_started',
        }),
      ).toEqual({
        postDeployStatus: '未配信',
        reasonCode: 'BUILD_FAILED',
        summary: `Workers Builds の結果が ${workersBuildStatus} であり、対象 SHA は本番環境へ未配信です`,
        historyPreserved: false,
      });

      expect(
        classifyPostDeployObservation({
          targetSha: SHA_76,
          preReleaseDecision: '公開可能',
          workersBuildStatus,
          liveRunningSha: null,
          viewpoint18Result: 'not_started',
        }),
      ).toMatchObject({
        postDeployStatus: '未配信',
        reasonCode: 'BUILD_FAILED',
        historyPreserved: false,
      });
    },
  );

  it.each(['missing', 'in_progress', 'unknown'] as const)(
    'classifies unconfirmed live SHA with build status %s as 未配信 (DELIVERY_UNKNOWN)',
    (workersBuildStatus) => {
      expect(
        classifyPostDeployObservation({
          targetSha: SHA_76,
          preReleaseDecision: '公開可能',
          workersBuildStatus,
          liveRunningSha: null,
          viewpoint18Result: 'not_started',
        }),
      ).toEqual({
        postDeployStatus: '未配信',
        reasonCode: 'DELIVERY_UNKNOWN',
        summary:
          '本番環境への到達と稼働 SHA を確認できていないため「未配信」として扱います',
        historyPreserved: false,
      });
    },
  );

  it('never marks Workers Builds success alone as 公開確認済み when live SHA is unverified', () => {
    expect(
      classifyPostDeployObservation({
        targetSha: SHA_76,
        preReleaseDecision: '公開可能',
        workersBuildStatus: 'success',
        liveRunningSha: null,
        viewpoint18Result: 'not_started',
      }),
    ).toEqual({
      postDeployStatus: '配信済み・未検証',
      reasonCode: 'WORKERS_SUCCESS_LIVE_SHA_UNVERIFIED',
      summary:
        'Workers Builds は成功していますが、公開 URL の稼働 SHA と観点 18 が未確認のため「配信済み・未検証」です',
      historyPreserved: false,
    });
  });

  it.each(['older', 'other', 'unknown', undefined] as const)(
    'classifies different live SHA (%s) as 未配信 (DIFFERENT_SHA_RUNNING)',
    (liveShaRelation) => {
      expect(
        classifyPostDeployObservation({
          targetSha: SHA_76,
          preReleaseDecision: '公開可能',
          workersBuildStatus: 'success',
          liveRunningSha: SHA_PREV,
          ...(liveShaRelation !== undefined ? { liveShaRelation } : {}),
          viewpoint18Result: 'not_started',
        }),
      ).toEqual({
        postDeployStatus: '未配信',
        reasonCode: 'DIFFERENT_SHA_RUNNING',
        summary:
          '公開 URL では別の SHA が稼働しているため、対象 SHA は「未配信」です',
        historyPreserved: false,
      });
    },
  );

  it.each(['success', 'unknown'] as const)(
    'classifies newer live SHA with build status %s as 配信済み・未検証 (never falsely 未配信)',
    (workersBuildStatus) => {
      expect(
        classifyPostDeployObservation({
          targetSha: SHA_72,
          preReleaseDecision: '公開可能',
          workersBuildStatus,
          liveRunningSha: SHA_NEXT,
          liveShaRelation: 'newer',
          viewpoint18Result: 'not_started',
        }),
      ).toEqual({
        postDeployStatus: '配信済み・未検証',
        reasonCode: 'SUPERSEDED_BY_NEWER_SHA',
        summary:
          '公開 URL では後続 SHA が稼働していますが、対象 SHA の未配信は断定できないため「配信済み・未検証」とします',
        historyPreserved: false,
      });
    },
  );

  it.each(['in_progress', 'missing'] as const)(
    'classifies newer live SHA with non-success build status %s as 未配信',
    (workersBuildStatus) => {
      expect(
        classifyPostDeployObservation({
          targetSha: SHA_72,
          preReleaseDecision: '公開可能',
          workersBuildStatus,
          liveRunningSha: SHA_NEXT,
          liveShaRelation: 'newer',
          viewpoint18Result: 'not_started',
        }),
      ).toMatchObject({
        postDeployStatus: '未配信',
        reasonCode: 'DIFFERENT_SHA_RUNNING',
        historyPreserved: false,
      });
    },
  );

  it.each([
    [
      'not_started',
      'AWAITING_VIEWPOINT_18',
      '公開 URL で対象 SHA が稼働していますが、観点 18 が未着手のため「配信済み・未検証」です',
    ],
    [
      'focused_only',
      'FOCUSED_CHECK_ONLY',
      '影響箇所の重点確認のみ完了しているため、第 12 節・観点 18 の全項目合格まで「配信済み・未検証」です',
    ],
    [
      'unverifiable',
      'VIEWPOINT_18_UNVERIFIABLE',
      '公開環境での観点 18 確認が完了できないため「配信済み・未検証」として記録します',
    ],
  ] as const)(
    'classifies matching live SHA with %s as 配信済み・未検証 (%s)',
    (viewpoint18Result, reasonCode, summary) => {
      expect(
        classifyPostDeployObservation({
          targetSha: SHA_76,
          preReleaseDecision: '公開可能',
          workersBuildStatus: 'success',
          liveRunningSha: SHA_76,
          liveShaRelation: 'same',
          viewpoint18Result,
        }),
      ).toEqual({
        postDeployStatus: '配信済み・未検証',
        reasonCode,
        summary,
        historyPreserved: false,
      });
    },
  );

  it('blocks 公開確認済み when preReleaseDecision is 公開保留 even if Viewpoint 18 passes in full', () => {
    expect(
      classifyPostDeployObservation({
        targetSha: SHA_76,
        preReleaseDecision: '公開保留',
        workersBuildStatus: 'success',
        liveRunningSha: SHA_76,
        liveShaRelation: 'same',
        viewpoint18Result: 'full_pass',
      }),
    ).toEqual({
      postDeployStatus: '配信済み・未検証',
      reasonCode: 'HOLD_BLOCKS_VERIFIED_STATUS',
      summary:
        '観点 18 に合格しても公開前判定が「公開保留」のため「公開確認済み」にはせず「配信済み・未検証」を維持します',
      historyPreserved: false,
    });
  });

  it('marks 公開確認済み only when preReleaseDecision is 公開可能 and Viewpoint 18 passes on the same live SHA', () => {
    expect(
      classifyPostDeployObservation({
        targetSha: SHA_76,
        preReleaseDecision: '公開可能',
        workersBuildStatus: 'success',
        liveRunningSha: SHA_76,
        liveShaRelation: 'same',
        viewpoint18Result: 'full_pass',
      }),
    ).toEqual({
      postDeployStatus: '公開確認済み',
      reasonCode: 'VERIFIED_PUBLISHED',
      summary:
        '公開前判定が「公開可能」であり、同一稼働 SHA で観点 18 の全項目に合格したため「公開確認済み」です',
      historyPreserved: false,
    });
  });

  it('evaluates Viewpoint 18 when target SHA is already live even if an earlier build run failed', () => {
    expect(
      classifyPostDeployObservation({
        targetSha: SHA_76,
        preReleaseDecision: '公開可能',
        workersBuildStatus: 'failure',
        liveRunningSha: SHA_76,
        liveShaRelation: 'same',
        viewpoint18Result: 'full_pass',
      }),
    ).toMatchObject({
      postDeployStatus: '公開確認済み',
      reasonCode: 'VERIFIED_PUBLISHED',
      historyPreserved: false,
    });
  });

  it('preserves 配信済み・不合格 history on failure both with and without rollback', () => {
    expect(
      classifyPostDeployObservation({
        targetSha: SHA_76,
        preReleaseDecision: '公開可能',
        workersBuildStatus: 'success',
        liveRunningSha: SHA_76,
        liveShaRelation: 'same',
        viewpoint18Result: 'fail',
        rolledBackToSha: null,
      }),
    ).toEqual({
      postDeployStatus: '配信済み・不合格',
      reasonCode: 'VIEWPOINT_18_FAILED',
      summary:
        '公開環境での観点 18 確認で不合格となりました。原因と対応方針を記録し、履歴を保持します',
      historyPreserved: true,
    });

    expect(
      classifyPostDeployObservation({
        targetSha: SHA_76,
        preReleaseDecision: '公開可能',
        workersBuildStatus: 'success',
        liveRunningSha: SHA_PREV,
        liveShaRelation: 'older',
        viewpoint18Result: 'fail',
        rolledBackToSha: SHA_PREV,
      }),
    ).toEqual({
      postDeployStatus: '配信済み・不合格',
      reasonCode: 'ROLLED_BACK_AFTER_FAILURE',
      summary: `観点 18 で不合格となり ${SHA_PREV} へ切り戻されましたが、対象 SHA の履歴は「配信済み・不合格」として保持します`,
      historyPreserved: true,
    });

    expect(
      classifyPostDeployObservation({
        targetSha: SHA_76,
        preReleaseDecision: '公開保留',
        workersBuildStatus: 'failure',
        liveRunningSha: null,
        viewpoint18Result: 'fail',
        rolledBackToSha: '',
      }),
    ).toMatchObject({
      postDeployStatus: '配信済み・不合格',
      reasonCode: 'VIEWPOINT_18_FAILED',
      historyPreserved: true,
    });
  });
});

describe('findUnmatchedIssueCandidates', () => {
  const validIssue: GitHubIssue = {
    number: 200,
    title: UNMATCHED_ISSUE_TITLE,
    body: `${UNMATCHED_ISSUE_MARKER}\n本文`,
    user: BOT,
  };

  it('keeps only non-PR issues whose first line is exactly the unmatched marker', () => {
    const manualIssue: GitHubIssue = {
      number: 199,
      title: '手動の追跡 Issue',
      body: '手書きの本文',
      user: MAINTAINER,
    };
    const bodyless: GitHubIssue = {
      number: 201,
      title: '本文なし',
      body: null,
      user: MAINTAINER,
    };
    const prWithMarker: GitHubIssue = {
      ...validIssue,
      number: 202,
      pull_request: { url: 'https://api.github.com/repos/o/r/pulls/202' },
    };

    expect(
      findUnmatchedIssueCandidates([
        manualIssue,
        bodyless,
        prWithMarker,
        validIssue,
      ]),
    ).toEqual([validIssue]);
  });

  it.each([
    ['marker-only body', UNMATCHED_ISSUE_MARKER],
    ['CRLF line endings', `${UNMATCHED_ISSUE_MARKER}\r\n本文`],
  ])('accepts %s', (_, body) => {
    const issue = { ...validIssue, body };
    expect(findUnmatchedIssueCandidates([issue])).toEqual([issue]);
  });

  it.each([
    ` ${UNMATCHED_ISSUE_MARKER}\n本文`,
    `${UNMATCHED_ISSUE_MARKER} extra\n本文`,
    `前置き\n${UNMATCHED_ISSUE_MARKER}`,
    '<!-- release-gate:state -->\n本文',
    '<!-- pr-verification:guide -->\n本文',
  ])('rejects invalid marker placement: %s', (body) => {
    expect(findUnmatchedIssueCandidates([{ ...validIssue, body }])).toEqual([]);
  });
});

describe('parseReminderMarker', () => {
  it('parses valid PR and unmatched markers across LF and CRLF', () => {
    expect(
      parseReminderMarker(`${formatReminderMarker(SHA_72, 72)}\n本文`),
    ).toEqual({
      sha: SHA_72,
      pr: 72,
    });
    expect(
      parseReminderMarker(`${formatReminderMarker(SHA_DIRECT, null)}\r\n本文`),
    ).toEqual({
      sha: SHA_DIRECT,
      pr: null,
    });
  });

  it.each([
    null,
    undefined,
    '',
    '<!-- pr-verification:guide -->',
    '<!-- release-gate:state -->',
    '<!-- post-deploy-check:v1 not-json -->',
    '<!-- post-deploy-check:v1 null -->',
    '<!-- post-deploy-check:v1 [] -->',
    '<!-- post-deploy-check:v1 "text" -->',
    `<!-- post-deploy-check:v1 {"sha":"short","pr":72} -->`,
    `<!-- post-deploy-check:v1 {"sha":"a${SHA_72}","pr":72} -->`,
    `<!-- post-deploy-check:v1 {"sha":"${SHA_72}a","pr":72} -->`,
    `<!-- post-deploy-check:v1 {"sha":"${SHA_72.toUpperCase()}","pr":72} -->`,
    `<!-- post-deploy-check:v1 {"sha":"${SHA_72}","pr":0} -->`,
    `<!-- post-deploy-check:v1 {"sha":"${SHA_72}","pr":-1} -->`,
    `<!-- post-deploy-check:v1 {"sha":"${SHA_72}","pr":1.5} -->`,
    `<!-- post-deploy-check:v1 {"sha":"${SHA_72}","pr":"72"} -->`,
    ` ${formatReminderMarker(SHA_72, 72)}`,
    `${formatReminderMarker(SHA_72, 72)} trailing`,
    `line1\n${formatReminderMarker(SHA_72, 72)}`,
  ])('rejects malformed or non-matching marker: %s', (text) => {
    expect(parseReminderMarker(text)).toBeNull();
  });
});

describe('extractWorkersBuildStatus', () => {
  it('returns missing when no matching check run exists', () => {
    expect(
      extractWorkersBuildStatus([
        { id: 1, name: 'check', status: 'completed', conclusion: 'success' },
      ]),
    ).toBe('missing');
  });

  it.each([
    ['queued', null, 'in_progress'],
    ['in_progress', null, 'in_progress'],
    ['completed', 'success', 'success'],
    ['completed', 'failure', 'failure'],
    ['completed', 'cancelled', 'cancelled'],
    ['completed', 'timed_out', 'timed_out'],
    ['completed', 'neutral', 'unknown'],
    ['completed', null, 'unknown'],
  ] as const)(
    'maps status=%s conclusion=%s to %s',
    (status, conclusion, expected) => {
      expect(
        extractWorkersBuildStatus([
          { id: 10, name: WORKERS_BUILDS_CHECK_NAME, status, conclusion },
        ]),
      ).toBe(expected);
    },
  );

  it('picks the latest check run by highest id regardless of array order, and prefers the later item when ids are absent', () => {
    const failedRun = {
      id: 100,
      name: WORKERS_BUILDS_CHECK_NAME,
      status: 'completed',
      conclusion: 'failure',
    };
    const retriedSuccess = {
      id: 200,
      name: WORKERS_BUILDS_CHECK_NAME,
      status: 'completed',
      conclusion: 'success',
    };

    expect(extractWorkersBuildStatus([failedRun, retriedSuccess])).toBe(
      'success',
    );
    expect(extractWorkersBuildStatus([retriedSuccess, failedRun])).toBe(
      'success',
    );
    expect(
      extractWorkersBuildStatus([
        {
          name: WORKERS_BUILDS_CHECK_NAME,
          status: 'completed',
          conclusion: 'failure',
        },
        {
          name: WORKERS_BUILDS_CHECK_NAME,
          status: 'completed',
          conclusion: 'success',
        },
      ]),
    ).toBe('success');
  });
});

describe('extractReleaseGateContext', () => {
  it('reads per-PR preReleaseDecision and mergeCandidateSha from a release-gate JSON fence ledger', () => {
    const ledgerDuringHold: GitHubIssue = {
      number: 48,
      title: 'Release Gate Ledger',
      body: [
        '<!-- release-gate:state -->',
        '# Release Gate Ledger',
        '',
        '```json',
        JSON.stringify({
          version: 1,
          generation: 2,
          releaseOwners: ['maintainer'],
          globalHold: { active: true, generation: 1 },
          approvals: {
            '72': {
              prNumber: 72,
              mode: 'early-merge',
              status: 'active',
              mergeCandidateSha: SHA_CANDIDATE,
            },
          },
        }),
        '```',
      ].join('\n'),
      user: BOT,
    };

    expect(extractReleaseGateContext([ledgerDuringHold], 72)).toEqual({
      preReleaseDecision: '公開保留',
      mergeCandidateSha: SHA_CANDIDATE,
    });
    expect(extractReleaseGateContext([ledgerDuringHold], null)).toEqual({
      preReleaseDecision: '公開保留',
      mergeCandidateSha: null,
    });

    const ledgerReleased: GitHubIssue = {
      number: 49,
      title: 'Release Gate Ledger',
      body: [
        '<!-- release-gate:state -->',
        '```json',
        JSON.stringify({
          version: 1,
          generation: 3,
          releaseOwners: ['maintainer'],
          globalHold: { active: false, generation: 1 },
          approvals: {
            '72': {
              prNumber: 72,
              mode: 'release',
              status: 'active',
              mergeCandidateSha: SHA_CANDIDATE,
            },
            '76': {
              prNumber: 76,
              mode: 'early-merge',
              status: 'active',
              mergeCandidateSha: SHA_76,
            },
            '80': {
              prNumber: 80,
              mode: 'release',
              status: 'revoked',
              mergeCandidateSha: SHA_PREV,
            },
            '81': {
              prNumber: 81,
              mode: 'release',
              status: 'active',
              mergeCandidateSha: 'not-a-full-sha',
            },
            '82': 'invalid-entry',
            '83': {
              prNumber: 83,
              mode: 'unknown-mode',
              status: 'active',
              mergeCandidateSha: SHA_PREV,
            },
          },
        }),
        '```',
      ].join('\r\n'),
      user: BOT,
    };

    const unrelatedIssue: GitHubIssue = {
      number: 47,
      title: '手動の公開相談 Issue',
      body: '管理マーカーのない本文',
      user: MAINTAINER,
    };

    expect(
      extractReleaseGateContext([unrelatedIssue, ledgerReleased], 72),
    ).toEqual({
      preReleaseDecision: '公開可能',
      mergeCandidateSha: SHA_CANDIDATE,
    });
    expect(extractReleaseGateContext([ledgerReleased], 76)).toEqual({
      preReleaseDecision: '公開保留',
      mergeCandidateSha: SHA_76,
    });
    expect(extractReleaseGateContext([ledgerReleased], 80)).toEqual({
      preReleaseDecision: '未確認',
      mergeCandidateSha: SHA_PREV,
    });
    expect(extractReleaseGateContext([ledgerReleased], 81)).toEqual({
      preReleaseDecision: '公開可能',
      mergeCandidateSha: null,
    });
    expect(extractReleaseGateContext([ledgerReleased], 82)).toEqual({
      preReleaseDecision: '未確認',
      mergeCandidateSha: null,
    });
    expect(extractReleaseGateContext([ledgerReleased], 83)).toEqual({
      preReleaseDecision: '未確認',
      mergeCandidateSha: SHA_PREV,
    });
    expect(extractReleaseGateContext([ledgerReleased], 39)).toEqual({
      preReleaseDecision: '未確認',
      mergeCandidateSha: null,
    });
  });

  it.each([
    ['no json fence', '<!-- release-gate:state -->\n本文のみ'],
    [
      'two json fences',
      '<!-- release-gate:state -->\n```json\n{"globalHold":{"active":true},"approvals":{}}\n```\n```json\n{}\n```',
    ],
    ['invalid json', '<!-- release-gate:state -->\n```json\n{bad\n```'],
    ['non-object json', '<!-- release-gate:state -->\n```json\n[]\n```'],
    [
      'missing globalHold',
      '<!-- release-gate:state -->\n```json\n{"version":1}\n```',
    ],
    [
      'non-boolean globalHold.active',
      '<!-- release-gate:state -->\n```json\n{"globalHold":{"active":"yes"}}\n```',
    ],
    [
      'inline fence prefix',
      '<!-- release-gate:state -->\n prefix ```json\n{"globalHold":{"active":true}}\n```',
    ],
    [
      'trailing text on fence close',
      '<!-- release-gate:state -->\n```json\n{"globalHold":{"active":true}}\n``` trailing',
    ],
  ])('returns unconfirmed defaults when ledger body has %s', (_, body) => {
    const issue: GitHubIssue = {
      number: 55,
      title: 'Release Gate Ledger',
      body,
      user: BOT,
    };
    expect(extractReleaseGateContext([issue], 72)).toEqual({
      preReleaseDecision: '未確認',
      mergeCandidateSha: null,
    });
  });

  it('returns unconfirmed defaults when 0, 2+, null-body, or PR candidates exist', () => {
    const valid: GitHubIssue = {
      number: 50,
      title: '公開判定状態',
      body: '<!-- release-gate:state -->\n```json\n{"globalHold":{"active":true},"approvals":{}}\n```',
      user: BOT,
    };
    const pr: GitHubIssue = {
      ...valid,
      number: 51,
      pull_request: {},
    };
    const bodyless: GitHubIssue = {
      number: 53,
      title: '本文なし',
      body: null,
      user: BOT,
    };

    expect(extractReleaseGateContext([])).toEqual({
      preReleaseDecision: '未確認',
      mergeCandidateSha: null,
    });
    expect(extractReleaseGateContext([pr])).toEqual({
      preReleaseDecision: '未確認',
      mergeCandidateSha: null,
    });
    expect(extractReleaseGateContext([bodyless])).toEqual({
      preReleaseDecision: '未確認',
      mergeCandidateSha: null,
    });
    expect(
      extractReleaseGateContext([valid, { ...valid, number: 52 }]),
    ).toEqual({
      preReleaseDecision: '未確認',
      mergeCandidateSha: null,
    });
  });
});

describe('renderReminderComment and renderUnmatchedIssueBody', () => {
  it('renders complete checklist, metadata defaults, and hold/unconfirmed notices without em-dashes', () => {
    const target: LandedTarget = {
      kind: 'pr',
      prNumber: 72,
      prTitle: 'docs: 整備',
      targetSha: SHA_72,
      mergedAt: '2026-12-18T08:00:00Z',
    };

    const defaultRendered = renderReminderComment(target);
    expect(defaultRendered).toBe(
      [
        `<!-- post-deploy-check:v1 {"sha":"${SHA_72}","pr":72} -->`,
        '## 配信後の公開環境確認（第 12 節・観点 18）リマインド',
        '',
        'このコミットが `main` へ取り込まれました。デプロイ後の公開 URL で `docs/release-checklist.md` 第 12 節（観点 18）を確認してください。',
        '',
        '| 項目 | 内容 |',
        '| --- | --- |',
        `| 確定 SHA | \`${SHA_72}\` |`,
        '| 対象 PR | #72（docs: 整備） |',
        '| 統合候補 SHA | 未取得（PR コメントまたは版ごとの公開判定記録で確認） |',
        '| Workers Builds: e2e-zero-to-hero | 不明（`unknown`） |',
        '| 公開前判定 | `未確認` |',
        '',
        '> 補足: 公開前判定が自動取得できていないため、PR コメントと版ごとの公開判定記録で確認してください。`公開保留` の版は観点 18 に合格しても `公開確認済み` にしません。',
        '',
        '### 確認チェックリスト',
        '',
        `- [ ] 統合候補 SHA と確定 SHA（\`${SHA_72}\`）の差分を確認し、差があれば影響を再判定して公開判定記録へ追記する（正本手順 5）。`,
        '- [ ] `Workers Builds: e2e-zero-to-hero` の結果と公開 URL の稼働 SHA を照合し、ビルド失敗・到達不明・別 SHA 稼働を切り分けて記録する（後続 SHA が稼働しているだけでは旧候補を `未配信` と断定しない）。',
        '- [ ] ローカルとは独立したブラウザ環境（PC 幅・モバイル幅）で `docs/release-checklist.md` 第 12 節・観点 18 を実施する。影響箇所の重点確認のみでは `配信済み・未検証` とし、`公開前判定` が `公開可能` かつ同一稼働 SHA で全項目に合格した場合のみ `公開確認済み` へ更新する。異常や前回安定版への切り戻し時も、不合格だった候補 SHA は `配信済み・不合格` のまま履歴を保持する。',
        '',
        '確認結果はこのコメントを編集せず、新しいコメントおよび `docs/curriculum-verification-matrix.md` の様式に沿った公開判定記録へ追記してください。',
      ].join('\n'),
    );

    const holdRendered = renderReminderComment(target, {
      workersBuildStatus: 'failure',
      preReleaseDecision: '公開保留',
      mergeCandidateSha: SHA_CANDIDATE,
    });
    expect(holdRendered).toContain(
      '| Workers Builds: e2e-zero-to-hero | 失敗（`failure`） |',
    );
    expect(holdRendered).toContain(
      '> 注意: 公開前判定が `公開保留` の版は、観点 18 に合格しても `公開確認済み` にしません。`配信済み・未検証`（異常時は `配信済み・不合格`）として記録してください。',
    );
    expect(holdRendered).not.toContain('> 補足:');

    const releasedRendered = renderReminderComment(target, {
      workersBuildStatus: 'success',
      preReleaseDecision: '公開可能',
      mergeCandidateSha: SHA_CANDIDATE,
    });
    expect(releasedRendered).toContain(
      '| Workers Builds: e2e-zero-to-hero | 成功（`success`。Workers Builds の成功だけでは `公開確認済み` になりません） |',
    );
    expect(releasedRendered).not.toContain('> 注意:');
    expect(releasedRendered).not.toContain('> 補足:');

    for (const [status, expectedLabel] of [
      ['cancelled', 'キャンセル（`cancelled`）'],
      ['timed_out', 'タイムアウト（`timed_out`）'],
      ['in_progress', '実行中（`in_progress`）'],
      ['missing', '未検出（`missing`）'],
    ] as const) {
      expect(
        renderReminderComment(target, { workersBuildStatus: status }),
      ).toContain(`| Workers Builds: e2e-zero-to-hero | ${expectedLabel} |`);
    }

    expect(renderUnmatchedIssueBody()).toBe(
      [
        '<!-- post-deploy-check:unmatched -->',
        '## 目的',
        '',
        '`main` ブランチへ取り込まれたコミットのうち、マージ済み PR を特定できなかったコミット（直接 push、PR 紐付けなし、または PR 照会失敗）について、配信後の公開環境確認（`docs/release-checklist.md` 第 12 節・観点 18）を追跡する Issue です。',
        '',
        '## 運用ルール',
        '',
        '- 1 行目の管理マーカーは自動処理が識別するため削除しないでください。',
        '- 各コミットのリマインドコメントは編集せず、確認結果は新しいコメントまたは版ごとの公開判定記録へ追記してください。',
      ].join('\n'),
    );
  });
});

describe('planPostDeployReminders', () => {
  const TARGET_72: LandedTarget = {
    kind: 'pr',
    prNumber: 72,
    prTitle: 'docs: 公開前チェックリスト整備',
    targetSha: SHA_72,
    mergedAt: '2026-12-18T08:00:00Z',
  };
  const TARGET_76: LandedTarget = {
    kind: 'pr',
    prNumber: 76,
    prTitle: 'fix: 観点 18 判定更新',
    targetSha: SHA_76,
    mergedAt: '2026-12-18T09:00:00Z',
  };
  const TARGET_DIRECT: LandedTarget = {
    kind: 'unmatched',
    targetSha: SHA_DIRECT,
    reason:
      '対応するマージ済み PR を特定できませんでした（直接 push または PR 紐付けなし）',
  };
  const TARGET_LOOKUP_FAIL: LandedTarget = {
    kind: 'unmatched',
    targetSha: SHA_LOOKUP_FAIL,
    reason: 'PR 照会に失敗したため対象 PR を特定できませんでした',
  };

  it('plans exactly 2 distinct PR reminders for consecutive merges (#72 + #76) and is idempotent on re-run', () => {
    const initial: FakeRepoState = { prComments: {}, fallbackIssues: [] };
    const metadata = {
      [SHA_72]: {
        workersBuildStatus: 'success' as const,
        preReleaseDecision: '公開可能' as const,
        mergeCandidateSha: SHA_CANDIDATE,
      },
      [SHA_76]: {
        workersBuildStatus: 'in_progress' as const,
        preReleaseDecision: '公開保留' as const,
        mergeCandidateSha: null,
      },
    };

    const firstPlan = planWithState(initial, [TARGET_72, TARGET_76], metadata);
    expect(firstPlan).toHaveLength(2);
    expect(firstPlan[0]).toMatchObject({
      kind: 'comment-pr',
      prNumber: 72,
      targetSha: SHA_72,
    });
    expect(firstPlan[1]).toMatchObject({
      kind: 'comment-pr',
      prNumber: 76,
      targetSha: SHA_76,
    });

    const firstBody =
      firstPlan[0].kind === 'comment-pr' ? firstPlan[0].body : '';
    const secondBody =
      firstPlan[1].kind === 'comment-pr' ? firstPlan[1].body : '';
    expect(firstBody.split('\n', 1)[0]).toBe(formatReminderMarker(SHA_72, 72));
    expect(firstBody).toContain(SHA_72);
    expect(firstBody).toContain(SHA_CANDIDATE);
    expect(firstBody).toContain(
      'Workers Builds の成功だけでは `公開確認済み` になりません',
    );
    expect(firstBody).not.toContain('—');
    expect(firstBody).not.toContain(' – ');

    expect(secondBody.split('\n', 1)[0]).toBe(formatReminderMarker(SHA_76, 76));
    expect(secondBody).toContain(
      '公開前判定が `公開保留` の版は、観点 18 に合格しても `公開確認済み` にしません',
    );
    expect(secondBody).not.toContain('—');
    expect(secondBody).not.toContain(' – ');

    const { state: afterFirst } = apply(initial, firstPlan);
    expect(afterFirst.prComments[72]).toHaveLength(1);
    expect(afterFirst.prComments[76]).toHaveLength(1);
    expect(afterFirst.fallbackIssues).toEqual([]);

    expect(planWithState(afterFirst, [TARGET_72, TARGET_76], metadata)).toEqual(
      [],
    );
  });

  it('recovers cleanly from partial failure (posting #72 fails while #76 succeeds) with zero duplicates', () => {
    const initial: FakeRepoState = { prComments: {}, fallbackIssues: [] };
    const firstPlan = planWithState(initial, [TARGET_72, TARGET_76]);
    const { state: halfDone, failedShas } = apply(initial, firstPlan, [SHA_72]);

    expect(failedShas).toEqual([SHA_72]);
    expect(halfDone.prComments[72]).toBeUndefined();
    expect(halfDone.prComments[76]).toHaveLength(1);

    const retryPlan = planWithState(halfDone, [TARGET_72, TARGET_76]);
    expect(retryPlan).toHaveLength(1);
    expect(retryPlan[0]).toMatchObject({
      kind: 'comment-pr',
      prNumber: 72,
      targetSha: SHA_72,
    });

    const { state: recovered, failedShas: retryFailed } = apply(
      halfDone,
      retryPlan,
    );
    expect(retryFailed).toEqual([]);
    expect(recovered.prComments[72]).toHaveLength(1);
    expect(recovered.prComments[76]).toHaveLength(1);
    expect(planWithState(recovered, [TARGET_72, TARGET_76])).toEqual([]);
  });

  it('never edits human comments and ignores spoofed non-bot markers, malformed markers, and unrelated markers', () => {
    const humanResultComment = fromHuman(
      '## 観点 18 確認結果\n- 稼働 SHA 確認済み\n- 全項目合格',
    );
    const spoofedByHuman = fromHuman(
      `${formatReminderMarker(SHA_72, 72)}\n偽装マーカー`,
      OUTSIDER,
    );
    const spoofedByNullUser: GitHubComment = {
      body: `${formatReminderMarker(SHA_72, 72)}\n匿名ユーザー`,
      user: null,
    };
    const unrelatedPrGuide = fromBot(
      '<!-- pr-verification:guide -->\nPR 検証ガイド',
    );
    const wrongPrMarker = fromBot(
      `${formatReminderMarker(SHA_72, 999)}\n別 PR 番号のマーカー`,
    );
    const malformedBotMarker = fromBot(
      '<!-- post-deploy-check:v1 {"sha":"invalid"} -->\n壊れたマーカー',
    );

    const initial: FakeRepoState = {
      prComments: {
        72: [
          humanResultComment,
          spoofedByHuman,
          spoofedByNullUser,
          unrelatedPrGuide,
          wrongPrMarker,
          malformedBotMarker,
        ],
      },
      fallbackIssues: [],
    };

    const actions = planWithState(initial, [TARGET_72]);
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      kind: 'comment-pr',
      prNumber: 72,
      targetSha: SHA_72,
    });

    const { state: after } = apply(initial, actions);
    expect(after.prComments[72].slice(0, 6)).toEqual(initial.prComments[72]);
    expect(after.prComments[72]).toHaveLength(7);
    expect(planWithState(after, [TARGET_72])).toEqual([]);
  });

  it('recognizes existing bot comments saved with CRLF line endings', () => {
    const crlfReminder = renderReminderComment(TARGET_72).replaceAll(
      '\n',
      '\r\n',
    );
    const state: FakeRepoState = {
      prComments: { 72: [fromBot(crlfReminder)] },
      fallbackIssues: [],
    };

    expect(planWithState(state, [TARGET_72])).toEqual([]);
  });

  it('routes unmatched commits to a new fallback tracking issue and recovers from partial notification failure', () => {
    const initial: FakeRepoState = { prComments: {}, fallbackIssues: [] };
    const firstPlan = planWithState(initial, [
      TARGET_DIRECT,
      TARGET_LOOKUP_FAIL,
    ]);

    expect(firstPlan).toHaveLength(1);
    expect(firstPlan[0]).toMatchObject({
      kind: 'create-fallback-issue',
      title: UNMATCHED_ISSUE_TITLE,
    });
    if (firstPlan[0].kind !== 'create-fallback-issue') {
      throw new Error('expected create-fallback-issue');
    }
    expect(firstPlan[0].body.split('\n', 1)[0]).toBe(UNMATCHED_ISSUE_MARKER);
    expect(firstPlan[0].notifications).toHaveLength(2);
    expect(firstPlan[0].notifications[0].targetSha).toBe(SHA_DIRECT);
    expect(firstPlan[0].notifications[0].body).toContain(SHA_DIRECT);
    expect(firstPlan[0].notifications[0].body).toContain(TARGET_DIRECT.reason);
    expect(firstPlan[0].notifications[1].targetSha).toBe(SHA_LOOKUP_FAIL);
    expect(firstPlan[0].notifications[1].body).toContain(SHA_LOOKUP_FAIL);
    expect(firstPlan[0].notifications[1].body).toContain(
      TARGET_LOOKUP_FAIL.reason,
    );

    const { state: halfDone, failedShas } = apply(initial, firstPlan, [
      SHA_LOOKUP_FAIL,
    ]);
    expect(failedShas).toEqual([SHA_LOOKUP_FAIL]);
    expect(halfDone.fallbackIssues).toHaveLength(1);
    expect(halfDone.fallbackIssues[0].comments).toHaveLength(1);

    const retryPlan = planWithState(halfDone, [
      TARGET_DIRECT,
      TARGET_LOOKUP_FAIL,
    ]);
    expect(retryPlan).toHaveLength(1);
    expect(retryPlan[0]).toMatchObject({
      kind: 'comment-fallback-issue',
      issueNumber: halfDone.fallbackIssues[0].number,
      targetSha: SHA_LOOKUP_FAIL,
    });

    const { state: recovered } = apply(halfDone, retryPlan);
    expect(recovered.fallbackIssues[0].comments).toHaveLength(2);
    expect(
      planWithState(recovered, [TARGET_DIRECT, TARGET_LOOKUP_FAIL]),
    ).toEqual([]);
  });

  it('ignores spoofed comments on the fallback issue and counts only markers from the issue author', () => {
    const trackingIssue: FakeIssue = {
      number: 300,
      title: UNMATCHED_ISSUE_TITLE,
      body: `${UNMATCHED_ISSUE_MARKER}\n追跡 Issue`,
      user: BOT,
      comments: [
        fromHuman(
          `${formatReminderMarker(SHA_DIRECT, null)}\n第三者による偽装コメント`,
          OUTSIDER,
        ),
        {
          body: `${formatReminderMarker(SHA_DIRECT, null)}\nユーザー不明`,
          user: null,
        },
        fromBot(
          `${formatReminderMarker(SHA_DIRECT, 72)}\nPR 番号付きマーカーは未特定扱いしない`,
        ),
      ],
    };

    const actions = planWithState(
      { prComments: {}, fallbackIssues: [trackingIssue] },
      [TARGET_DIRECT],
    );
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      kind: 'comment-fallback-issue',
      issueNumber: 300,
      targetSha: SHA_DIRECT,
    });

    const issueWithNullAuthor: FakeIssue = {
      ...trackingIssue,
      user: null,
      comments: [
        {
          body: `${formatReminderMarker(SHA_DIRECT, null)}\nnull 同士で一致させない`,
          user: null,
        },
      ],
    };
    expect(
      planWithState({ prComments: {}, fallbackIssues: [issueWithNullAuthor] }, [
        TARGET_DIRECT,
      ]),
    ).toHaveLength(1);
  });

  it('deduplicates repeated PR and unmatched targets within a single planning call', () => {
    const actions = planWithState({ prComments: {}, fallbackIssues: [] }, [
      TARGET_72,
      TARGET_72,
      TARGET_DIRECT,
      TARGET_DIRECT,
    ]);

    expect(actions).toHaveLength(2);
    expect(actions[0]).toMatchObject({
      kind: 'comment-pr',
      prNumber: 72,
      targetSha: SHA_72,
    });
    expect(actions[1]).toMatchObject({
      kind: 'create-fallback-issue',
    });
    if (actions[1].kind === 'create-fallback-issue') {
      expect(actions[1].notifications).toHaveLength(1);
      expect(actions[1].notifications[0].targetSha).toBe(SHA_DIRECT);
    }
  });

  it.each([
    ['unmatched targets exist', [TARGET_DIRECT]],
    ['only PR targets exist', [TARGET_72]],
    ['no targets exist', []],
  ])(
    'fails loudly without emitting writes when 2+ fallback issues exist and %s',
    (_, targets) => {
      const first: FakeIssue = {
        number: 301,
        title: UNMATCHED_ISSUE_TITLE,
        body: `${UNMATCHED_ISSUE_MARKER}\n1 件目`,
        user: BOT,
        comments: [],
      };
      const second: FakeIssue = {
        number: 302,
        title: UNMATCHED_ISSUE_TITLE,
        body: `${UNMATCHED_ISSUE_MARKER}\n2 件目`,
        user: BOT,
        comments: [],
      };

      expect(
        planWithState(
          { prComments: {}, fallbackIssues: [first, second] },
          targets,
        ),
      ).toEqual([
        {
          kind: 'fail',
          message:
            '管理マーカー付きの open な post-deploy-check Issue が複数あります（#301, #302）。1 件だけ残して再実行してください',
        },
      ]);
    },
  );
});
