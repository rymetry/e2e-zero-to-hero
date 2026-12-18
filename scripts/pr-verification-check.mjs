#!/usr/bin/env node
// PR の差分検証記録と変更差分から、PR 上の差分検証ガイドコメントを 1 件に保って作成・更新する。
//
//   node scripts/pr-verification-check.mjs --pr <番号>           指定した PR を確認・更新する
//   node scripts/pr-verification-check.mjs --all-open            main 向けの open PR を全件確認・更新する
//   node scripts/pr-verification-check.mjs --pr <番号> --dry-run 計画だけを表示し書き込まない
//
// 対象リポジトリは gh の既定（GH_REPO か、カレントディレクトリの remote）。

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { collectPages } from './lib/pages.mjs';
import {
  analyzeImpact,
  evaluateVerificationRecords,
  extractChapterMetadata,
  planVerificationGuide,
} from './lib/pr-verification.mjs';

const CHAPTERS_DIR = new URL('../src/content/chapters/', import.meta.url);
const PR_FILES_LIMIT = 3000;
const COMPARE_FILES_LIMIT = 300;

/**
 * @param {string[]} args
 * @param {string} [input]
 */
function gh(args, input) {
  return JSON.parse(
    execFileSync('gh', args, {
      encoding: 'utf8',
      input,
      maxBuffer: 64 * 1024 * 1024,
    }),
  );
}

/**
 * @param {'POST' | 'PATCH'} method
 * @param {string} path
 * @param {Record<string, unknown>} payload
 */
function send(method, path, payload) {
  return gh(
    ['api', '--method', method, path, '--input', '-'],
    JSON.stringify(payload),
  );
}

function loadChapterMetadata() {
  const files = readdirSync(CHAPTERS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.mdx'))
    .map((entry) => ({
      slug: entry.name.slice(0, -'.mdx'.length),
      content: readFileSync(new URL(entry.name, CHAPTERS_DIR), 'utf8'),
    }));
  return extractChapterMetadata(files);
}

/**
 * @param {Record<string, any>} raw
 */
function toPrMeta(raw) {
  return {
    number: raw.number,
    baseSha: raw.base.sha,
    headSha: raw.head.sha,
    mergeCandidateSha: raw.merge_commit_sha ?? null,
    user: {
      login: raw.user?.login ?? '',
      type: raw.user?.type ?? 'User',
    },
    authorAssociation: raw.author_association ?? 'NONE',
    body: raw.body ?? '',
  };
}

/**
 * @param {Record<string, any>} rawFile
 */
function toDiffEntry(rawFile) {
  return {
    status: rawFile.status ?? 'modified',
    path: rawFile.filename,
    previousPath: rawFile.previous_filename ?? null,
  };
}

/**
 * @param {number} prNumber
 * @param {{ chapterOrder: { slug: string, label: string }[], imageToChapters: Record<string, string[]> }} metadata
 * @param {boolean} dryRun
 */
function processPullRequest(prNumber, metadata, dryRun) {
  const rawPr = gh(['api', `repos/{owner}/{repo}/pulls/${prNumber}`]);
  if (rawPr.state !== 'open') {
    console.log(
      `PR #${prNumber}: state=${rawPr.state} のため更新をスキップします`,
    );
    return;
  }

  const pr = toPrMeta(rawPr);
  const comments = collectPages((page) =>
    gh([
      'api',
      `repos/{owner}/{repo}/issues/${prNumber}/comments?per_page=100&page=${page}`,
    ]),
  );
  const prCommits = collectPages((page) =>
    gh([
      'api',
      `repos/{owner}/{repo}/pulls/${prNumber}/commits?per_page=100&page=${page}`,
    ]),
  );
  const prCommitShas = prCommits
    .map((commit) => commit?.sha)
    .filter((sha) => typeof sha === 'string');

  const evaluation = evaluateVerificationRecords({
    pr,
    comments,
    prCommitShas,
  });

  /** @type {{ status: string, path: string, previousPath: string | null }[]} */
  let prFiles = [];
  /** @type {'ok' | 'truncated' | 'error'} */
  let diffStatus = 'ok';
  /** @type {string | null} */
  let diffErrorMessage = null;

  try {
    const rawFiles = collectPages((page) =>
      gh([
        'api',
        `repos/{owner}/{repo}/pulls/${prNumber}/files?per_page=100&page=${page}`,
      ]),
    );
    prFiles = rawFiles.map(toDiffEntry);
    if (
      (typeof rawPr.changed_files === 'number' &&
        rawFiles.length < rawPr.changed_files) ||
      rawFiles.length >= PR_FILES_LIMIT
    ) {
      diffStatus = 'truncated';
      diffErrorMessage = `PR 差分が ${rawFiles.length} 件で打ち切られました（changed_files=${rawPr.changed_files ?? '不明'}）`;
    }
  } catch (error) {
    diffStatus = 'error';
    diffErrorMessage = error instanceof Error ? error.message : String(error);
  }

  /** @type {{ status: string, path: string, previousPath: string | null }[]} */
  let sinceLastReviewFiles = [];
  if (
    evaluation.status === 'stale-head' &&
    evaluation.lastRecordedHeadSha &&
    diffStatus !== 'error'
  ) {
    try {
      const compare = gh([
        'api',
        `repos/{owner}/{repo}/compare/${encodeURIComponent(evaluation.lastRecordedHeadSha)}...${encodeURIComponent(pr.headSha)}`,
      ]);
      const hasFilesArray = Array.isArray(compare?.files);
      const rawCompareFiles = hasFilesArray ? compare.files : [];
      sinceLastReviewFiles = rawCompareFiles.map(toDiffEntry);
      if (!hasFilesArray && compare?.status !== 'identical') {
        diffStatus = 'truncated';
        diffErrorMessage = `前回記録（${evaluation.lastRecordedHeadSha}）からの Compare API 差分一覧が省略されました`;
      } else if (rawCompareFiles.length >= COMPARE_FILES_LIMIT) {
        diffStatus = 'truncated';
        diffErrorMessage = `前回記録（${evaluation.lastRecordedHeadSha}）からの Compare API 差分が ${COMPARE_FILES_LIMIT} 件上限に達しました`;
      }
    } catch (error) {
      diffStatus = 'error';
      diffErrorMessage = `前回記録（${evaluation.lastRecordedHeadSha}）からの差分取得に失敗しました: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  const impact = analyzeImpact({
    prFiles,
    sinceLastReviewFiles,
    diffStatus,
    diffErrorMessage,
    chapterOrder: metadata.chapterOrder,
    imageToChapters: metadata.imageToChapters,
  });

  const latestRawPr = gh(['api', `repos/{owner}/{repo}/pulls/${prNumber}`]);
  if (latestRawPr.state !== 'open') {
    console.log(
      `PR #${prNumber}: 処理中に state=${latestRawPr.state} へ変わったため書き込みをスキップします`,
    );
    return;
  }

  const plan = planVerificationGuide({
    pr,
    livePr: {
      baseSha: latestRawPr.base.sha,
      headSha: latestRawPr.head.sha,
    },
    comments,
    evaluation,
    impact,
  });

  if (plan.kind === 'noop') {
    console.log(
      `PR #${prNumber}: 変更なし（status=${evaluation.status}, reason=${plan.reason}）`,
    );
    return;
  }

  const firstMarkerLine = plan.body.split('\n', 1)[0];
  console.log(
    `PR #${prNumber}: ${plan.kind}${plan.kind === 'edit' ? ` comment #${plan.commentId}` : ''}（status=${evaluation.status}, ${plan.body.length} 文字）\n  ${firstMarkerLine}`,
  );
  if (dryRun) {
    console.log(plan.body);
    return;
  }

  if (plan.kind === 'create') {
    const created = send(
      'POST',
      `repos/{owner}/{repo}/issues/${prNumber}/comments`,
      { body: plan.body },
    );
    console.log(`  ${created.html_url}`);
  } else {
    const updated = send(
      'PATCH',
      `repos/{owner}/{repo}/issues/comments/${plan.commentId}`,
      { body: plan.body },
    );
    console.log(`  ${updated.html_url}`);
  }
}

/**
 * @param {string[]} args
 */
function parseArgs(args) {
  let prNumber = null;
  let allOpen = false;
  let baseBranch = 'main';
  let dryRun = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--pr') {
      const value = args[i + 1];
      if (!value || !/^\d+$/.test(value) || Number(value) <= 0) {
        throw new Error('--pr には正の整数の PR 番号を指定してください');
      }
      prNumber = Number(value);
      i += 1;
    } else if (arg === '--all-open') {
      allOpen = true;
    } else if (arg === '--base') {
      const value = args[i + 1];
      if (!value || value.startsWith('--')) {
        throw new Error('--base にはブランチ名を指定してください');
      }
      baseBranch = value;
      i += 1;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else {
      throw new Error(`不明な引数です: ${arg}`);
    }
  }

  if ((prNumber !== null && allOpen) || (prNumber === null && !allOpen)) {
    throw new Error(
      '--pr <番号> または --all-open のいずれか一方を指定してください',
    );
  }

  return { prNumber, allOpen, baseBranch, dryRun };
}

/** @param {string[]} args */
function main(args) {
  const { prNumber, allOpen, baseBranch, dryRun } = parseArgs(args);
  const metadata = loadChapterMetadata();

  if (prNumber !== null) {
    processPullRequest(prNumber, metadata, dryRun);
    return;
  }

  if (allOpen) {
    const openPrs = collectPages((page) =>
      gh([
        'api',
        `repos/{owner}/{repo}/pulls?state=open&base=${encodeURIComponent(baseBranch)}&per_page=100&page=${page}`,
      ]),
    );
    if (openPrs.length === 0) {
      console.log(`${baseBranch} 向けの open PR はありません`);
      return;
    }
    /** @type {string[]} */
    const failures = [];
    for (const openPr of openPrs) {
      try {
        processPullRequest(openPr.number, metadata, dryRun);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`PR #${openPr.number}: 処理に失敗しました: ${message}`);
        failures.push(`#${openPr.number}: ${message}`);
      }
    }
    if (failures.length > 0) {
      throw new Error(`一部の PR の処理に失敗しました: ${failures.join('; ')}`);
    }
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
