#!/usr/bin/env node
// main ブランチへ取り込まれたコミットごとに、配信後の公開環境確認（第 12 節・観点 18）のリマインドを投稿する。
//
//   node scripts/post-deploy-remind.mjs --since-sha <sha>              指定 SHA 以降の未通知対象へ投稿する
//   node scripts/post-deploy-remind.mjs --since-sha <sha> --dry-run    投稿せず計画だけを表示する
//   node scripts/post-deploy-remind.mjs --head-sha <sha>               比較先の HEAD を明示する（既定: HEAD）
//
// --since-sha 未指定時は環境変数 POST_DEPLOY_START_SHA を参照し、どちらも未設定なら HEAD~1 を使う。
// 対象リポジトリは gh の既定（GH_REPO か、カレントディレクトリの remote）。

import { execFileSync } from 'node:child_process';
import { collectPages } from './lib/pages.mjs';
import {
  extractReleaseGateContext,
  extractWorkersBuildStatus,
  findUnmatchedIssueCandidates,
  POST_DEPLOY_BOT_LOGIN,
  POST_DEPLOY_LABEL,
  planPostDeployReminders,
  resolveLandedTargets,
} from './lib/post-deploy-reminder.mjs';

const RELEASE_GATE_LABEL = 'release-gate';

function git(args) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  }).trim();
}

function gh(args, input) {
  return JSON.parse(
    execFileSync('gh', args, {
      encoding: 'utf8',
      input,
      maxBuffer: 64 * 1024 * 1024,
    }),
  );
}

function send(method, path, payload) {
  return gh(
    ['api', '--method', method, path, '--input', '-'],
    JSON.stringify(payload),
  );
}

function formatError(error) {
  return error instanceof Error ? error.message : String(error);
}

function parseArgs(args) {
  /** @type {{ sinceSha: string | null, headSha: string, botLogin: string, dryRun: boolean }} */
  const options = {
    sinceSha: null,
    headSha: 'HEAD',
    botLogin: POST_DEPLOY_BOT_LOGIN,
    dryRun: false,
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--dry-run') {
      options.dryRun = true;
      continue;
    }
    if (
      arg === '--since-sha' ||
      arg === '--head-sha' ||
      arg === '--bot-login'
    ) {
      const value = args[index + 1];
      if (!value || value.startsWith('--')) {
        throw new Error(`${arg} には値を指定してください`);
      }
      index += 1;
      if (arg === '--since-sha') options.sinceSha = value.trim();
      else if (arg === '--head-sha') options.headSha = value.trim();
      else options.botLogin = value.trim();
      continue;
    }
    throw new Error(`未対応のオプションです: ${arg}`);
  }

  return options;
}

function resolveCommit(ref, label) {
  try {
    return git(['rev-parse', '--verify', `${ref}^{commit}`]);
  } catch (error) {
    throw new Error(
      `${label}（${ref}）をコミットとして解決できませんでした。fetch-depth: 0 で履歴を取得しているか確認してください: ${formatError(error)}`,
    );
  }
}

function ensureAncestor(sinceSha, headSha) {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', sinceSha, headSha], {
      stdio: 'ignore',
    });
  } catch {
    throw new Error(
      `開始 SHA（${sinceSha}）は対象 HEAD（${headSha}）の祖先コミットではありません。fetch-depth: 0 と開始 SHA の設定を確認してください`,
    );
  }
}

function listFirstParentShas(sinceSha, headSha) {
  const output = git([
    'rev-list',
    '--first-parent',
    '--reverse',
    `${sinceSha}..${headSha}`,
  ]);
  if (!output) return [];
  return output.split(/\r?\n/).filter((line) => line.length > 0);
}

function fetchCommitPulls(sha) {
  const pulls = collectPages((page) =>
    gh([
      'api',
      `repos/{owner}/{repo}/commits/${sha}/pulls?per_page=100&page=${page}`,
    ]),
  );
  return pulls.map((pr) => ({
    number: pr.number,
    title: pr.title ?? '',
    mergedAt: pr.merged_at ?? null,
    mergeCommitSha: pr.merge_commit_sha ?? null,
    baseRef: pr.base?.ref ?? '',
    state: pr.state ?? '',
  }));
}

function fetchWorkersBuildStatus(sha) {
  try {
    const checkRuns = collectPages((page) => {
      const response = gh([
        'api',
        `repos/{owner}/{repo}/commits/${sha}/check-runs?per_page=100&page=${page}`,
      ]);
      return Array.isArray(response?.check_runs) ? response.check_runs : [];
    });
    return extractWorkersBuildStatus(checkRuns);
  } catch (error) {
    console.error(
      `check-runs 取得に失敗したため ${sha} のビルド状態を unknown として続行します: ${formatError(error)}`,
    );
    return 'unknown';
  }
}

function fetchReleaseGateIssues() {
  try {
    return collectPages((page) =>
      gh([
        'api',
        `repos/{owner}/{repo}/issues?state=open&labels=${RELEASE_GATE_LABEL}&per_page=100&page=${page}`,
      ]),
    );
  } catch (error) {
    console.error(
      `公開判定状態 Issue の取得に失敗したため公開前判定を 未確認 として続行します: ${formatError(error)}`,
    );
    return [];
  }
}

function summarize(text) {
  return [`  1 行目: ${text.split('\n', 1)[0]}`, `  本文: ${text.length} 文字`];
}

function describeAction(action) {
  if (action.kind === 'comment-pr') {
    return [
      `comment-pr #${action.prNumber} (${action.targetSha})`,
      ...summarize(action.body),
    ].join('\n');
  }
  if (action.kind === 'comment-fallback-issue') {
    return [
      `comment-fallback-issue #${action.issueNumber} (${action.targetSha})`,
      ...summarize(action.body),
    ].join('\n');
  }
  if (action.kind === 'create-fallback-issue') {
    return [
      `create-fallback-issue: ${action.title}`,
      ...summarize(action.body),
      ...action.notifications.flatMap((notification) => [
        `  notification (${notification.targetSha})`,
        ...summarize(notification.body),
      ]),
    ].join('\n');
  }
  return `fail: ${action.message}`;
}

function main(args) {
  const options = parseArgs(args);
  const headSha = resolveCommit(options.headSha, '対象 HEAD');
  const envStartSha = (process.env.POST_DEPLOY_START_SHA ?? '').trim();
  const rawSinceRef = options.sinceSha ?? (envStartSha || null);
  const sinceSha = rawSinceRef
    ? resolveCommit(rawSinceRef, '開始 SHA')
    : resolveCommit(`${headSha}~1`, '既定の開始 SHA（HEAD~1）');

  ensureAncestor(sinceSha, headSha);

  const firstParentShas = listFirstParentShas(sinceSha, headSha);
  console.log(
    `確認範囲: ${sinceSha}..${headSha}（first-parent コミット ${firstParentShas.length} 件）`,
  );
  if (firstParentShas.length === 0) {
    console.log('対象のコミットはありません');
    return;
  }

  /** @type {string[]} */
  const failures = [];
  /** @type {Record<string, ReturnType<typeof fetchCommitPulls>>} */
  const prsByCommit = {};
  /** @type {string[]} */
  const lookupFailedShas = [];

  for (const sha of firstParentShas) {
    try {
      prsByCommit[sha] = fetchCommitPulls(sha);
    } catch (error) {
      const detail = `PR 照会に失敗しました (${sha}): ${formatError(error)}`;
      console.error(detail);
      failures.push(detail);
      lookupFailedShas.push(sha);
    }
  }

  const allTargets = resolveLandedTargets({
    firstParentShas,
    prsByCommit,
    lookupFailedShas,
  });

  const releaseGateIssues = fetchReleaseGateIssues();
  /** @type {Record<string, { workersBuildStatus: ReturnType<typeof fetchWorkersBuildStatus>, preReleaseDecision: ReturnType<typeof extractReleaseGateContext>['preReleaseDecision'], mergeCandidateSha: string | null }>} */
  const metadataBySha = {};
  for (const target of allTargets) {
    if (Object.hasOwn(metadataBySha, target.targetSha)) continue;
    const prNumber = target.kind === 'pr' ? target.prNumber : null;
    const releaseGate = extractReleaseGateContext(releaseGateIssues, prNumber);
    metadataBySha[target.targetSha] = {
      workersBuildStatus: fetchWorkersBuildStatus(target.targetSha),
      preReleaseDecision: releaseGate.preReleaseDecision,
      mergeCandidateSha: releaseGate.mergeCandidateSha,
    };
  }

  /** @type {Record<number, Array<{ body: string | null, user: { login: string } | null }>>} */
  const commentsByPr = {};
  const failedPrReads = new Set();

  for (const target of allTargets) {
    if (target.kind !== 'pr') continue;
    if (
      Object.hasOwn(commentsByPr, target.prNumber) ||
      failedPrReads.has(target.prNumber)
    ) {
      continue;
    }
    try {
      commentsByPr[target.prNumber] = collectPages((page) =>
        gh([
          'api',
          `repos/{owner}/{repo}/issues/${target.prNumber}/comments?per_page=100&page=${page}`,
        ]),
      );
    } catch (error) {
      const detail = `PR #${target.prNumber} の既存コメント取得に失敗しました（重複防止のため今回スキップ）: ${formatError(error)}`;
      console.error(detail);
      failures.push(detail);
      failedPrReads.add(target.prNumber);
    }
  }

  const targets = allTargets.filter(
    (target) => target.kind !== 'pr' || !failedPrReads.has(target.prNumber),
  );

  const fallbackIssues = collectPages((page) =>
    gh([
      'api',
      `repos/{owner}/{repo}/issues?state=open&labels=${POST_DEPLOY_LABEL}&per_page=100&page=${page}`,
    ]),
  );
  const fallbackIssueCandidates = findUnmatchedIssueCandidates(fallbackIssues);
  const fallbackIssueComments =
    fallbackIssueCandidates.length === 1
      ? collectPages((page) =>
          gh([
            'api',
            `repos/{owner}/{repo}/issues/${fallbackIssueCandidates[0].number}/comments?per_page=100&page=${page}`,
          ]),
        )
      : [];

  const actions = planPostDeployReminders({
    targets,
    commentsByPr,
    fallbackIssueCandidates,
    fallbackIssueComments,
    metadataBySha,
    botLogin: options.botLogin,
  });

  if (actions.length === 0) {
    console.log('投稿すべき配信後確認リマインドはありません');
  }

  for (const action of actions) {
    if (action.kind === 'fail') {
      throw new Error(action.message);
    }
    console.log(describeAction(action));
    if (options.dryRun) continue;

    if (action.kind === 'comment-pr') {
      try {
        send(
          'POST',
          `repos/{owner}/{repo}/issues/${action.prNumber}/comments`,
          {
            body: action.body,
          },
        );
      } catch (error) {
        const detail = `PR #${action.prNumber} (${action.targetSha}) へのコメント投稿に失敗しました: ${formatError(error)}`;
        console.error(detail);
        failures.push(detail);
      }
      continue;
    }

    if (action.kind === 'comment-fallback-issue') {
      try {
        send(
          'POST',
          `repos/{owner}/{repo}/issues/${action.issueNumber}/comments`,
          {
            body: action.body,
          },
        );
      } catch (error) {
        const detail = `未特定コミット追跡 Issue #${action.issueNumber} (${action.targetSha}) へのコメント投稿に失敗しました: ${formatError(error)}`;
        console.error(detail);
        failures.push(detail);
      }
      continue;
    }

    if (action.kind === 'create-fallback-issue') {
      let created;
      try {
        created = send('POST', 'repos/{owner}/{repo}/issues', {
          title: action.title,
          body: action.body,
          labels: [POST_DEPLOY_LABEL],
        });
        console.log(`  ${created.html_url}`);
      } catch (error) {
        const detail = `未特定コミット追跡 Issue の作成に失敗しました: ${formatError(error)}`;
        console.error(detail);
        failures.push(detail);
        continue;
      }

      for (const notification of action.notifications) {
        try {
          send(
            'POST',
            `repos/{owner}/{repo}/issues/${created.number}/comments`,
            {
              body: notification.body,
            },
          );
        } catch (error) {
          const detail = `作成した追跡 Issue #${created.number} (${notification.targetSha}) への通知投稿に失敗しました: ${formatError(error)}`;
          console.error(detail);
          failures.push(detail);
        }
      }
    }
  }

  if (failures.length > 0) {
    throw new Error(
      `一部のリマインド処理に失敗しました（${failures.length} 件）。再実行すると未投稿分だけを補完します`,
    );
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(formatError(error));
  process.exit(1);
}
