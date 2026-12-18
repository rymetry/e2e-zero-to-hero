#!/usr/bin/env node
// Release Gate 台帳 Issue の操作と、PR 単位の Commit Status 評価・配信を行う。
//
//   node scripts/release-gate.mjs init --owners owner1 --actor owner1 --reason ... --handoff-ref ...
//   node scripts/release-gate.mjs command hold-start --actor owner1 --reason ... --handoff-ref ...
//   node scripts/release-gate.mjs command hold-release --actor owner1 --reason ...
//   node scripts/release-gate.mjs command approve-release --actor owner1 --pr 42 --base-sha ... --head-sha ... --merge-candidate-sha ... --reason ... --decision-record-url ... --evidence-refs-json '...'
//   node scripts/release-gate.mjs command approve-early-merge --actor owner1 --pr 42 ... --handoff-ref ... --acknowledges-deployment=true
//   node scripts/release-gate.mjs command revoke-pr --actor owner1 --pr 42 --reason ...
//   node scripts/release-gate.mjs reconcile --pr 42 [--verify-rejection]
//   node scripts/release-gate.mjs reconcile --all-open [--verify-rejection]
//
// 全サブコマンドで --dry-run に対応する。対象リポジトリは gh の既定（GH_REPO か remote）。

import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { collectPages } from './lib/pages.mjs';
import {
  allowedStateAuthors,
  applyGateCommand,
  buildRevocationAudit,
  createInitialState,
  DEFAULT_STATUS_CONTEXT,
  evaluatePrGate,
  findLedgerIssues,
  formatStatusDescription,
  LEDGER_LABEL,
  renderAuditComment,
  renderLedgerBody,
  renderRevocationAuditComment,
  resolveLedgerState,
} from './lib/release-gate.mjs';

const LEDGER_TITLE = 'Release Gate Ledger';
const MERGEABLE_POLL_ATTEMPTS = 5;
const MERGEABLE_POLL_INTERVAL_MS = 2000;
const TRUSTED_AUTHOR_ASSOCIATIONS = new Set([
  'OWNER',
  'MEMBER',
  'COLLABORATOR',
]);

function ghRaw(args, input, extraEnv = {}) {
  return execFileSync('gh', args, {
    encoding: 'utf8',
    input,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, ...extraEnv },
  });
}

function ghJson(args, input, extraEnv = {}) {
  return JSON.parse(ghRaw(args, input, extraEnv));
}

function ghSend(method, path, payload, extraEnv = {}) {
  return ghJson(
    ['api', '--method', method, path, '--input', '-'],
    JSON.stringify(payload),
    extraEnv,
  );
}

function parseArgs(argv) {
  const positionals = [];
  /** @type {Record<string, string | boolean>} */
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      positionals.push(token);
      continue;
    }
    const stripped = token.slice(2);
    const eqIndex = stripped.indexOf('=');
    if (eqIndex !== -1) {
      flags[stripped.slice(0, eqIndex)] = stripped.slice(eqIndex + 1);
      continue;
    }
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags[stripped] = next;
      i += 1;
    } else {
      flags[stripped] = true;
    }
  }
  return { positionals, flags };
}

function stringFlag(flags, key, fallback = '') {
  const value = flags[key];
  if (typeof value === 'string') return value;
  return fallback;
}

function boolFlag(flags, key) {
  const value = flags[key];
  if (value === true) return true;
  if (typeof value === 'string') return value.toLowerCase() === 'true';
  return false;
}

function parseOwners(raw) {
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function resolveAllowedLedgerAuthors(flags) {
  const rawOwners = stringFlag(
    flags,
    'owners',
    process.env.RELEASE_GATE_OWNERS ?? '',
  );
  const owners = parseOwners(rawOwners);
  if (owners.length > 0) {
    return allowedStateAuthors(owners);
  }
  const repo = ghJson(['api', 'repos/{owner}/{repo}']);
  const fallbackOwners = [
    repo?.owner?.login,
    stringFlag(flags, 'actor', process.env.RELEASE_GATE_ACTOR ?? ''),
  ].filter((entry) => typeof entry === 'string' && entry.trim().length > 0);
  return allowedStateAuthors(fallbackOwners);
}

function fetchLedgerIssues() {
  return collectPages((page) =>
    ghJson([
      'api',
      `repos/{owner}/{repo}/issues?state=open&labels=${LEDGER_LABEL}&per_page=100&page=${page}`,
    ]),
  );
}

function loadLiveLedger(allowedAuthors) {
  const issues = fetchLedgerIssues();
  return resolveLedgerState(issues, allowedAuthors);
}

async function fetchPrWithMergeCandidate(prNumber) {
  let pr = ghJson(['api', `repos/{owner}/{repo}/pulls/${prNumber}`]);
  for (let attempt = 1; attempt < MERGEABLE_POLL_ATTEMPTS; attempt += 1) {
    if (pr.state !== 'open' || pr.merged === true) break;
    if (pr.mergeable !== null && typeof pr.merge_commit_sha === 'string') break;
    await delay(MERGEABLE_POLL_INTERVAL_MS);
    pr = ghJson(['api', `repos/{owner}/{repo}/pulls/${prNumber}`]);
  }
  return pr;
}

function toPrSnapshot(pr) {
  return {
    number: pr.number,
    state: pr.state,
    merged: Boolean(pr.merged),
    mergeable: pr.mergeable ?? null,
    baseSha: pr.base?.sha ?? null,
    headSha: pr.head?.sha ?? null,
    mergeCandidateSha: pr.merge_commit_sha ?? null,
    mergeCommitSha: pr.merge_commit_sha ?? null,
    mergedAt: pr.merged_at ?? null,
  };
}

function fetchPrComments(prNumber) {
  return collectPages((page) =>
    ghJson([
      'api',
      `repos/{owner}/{repo}/issues/${prNumber}/comments?per_page=100&page=${page}`,
    ]),
  );
}

function collectAllowedEvidenceAuthors(state, pr, comments) {
  const authors = new Set(state ? state.releaseOwners : []);
  if (
    pr?.user?.login &&
    pr.user.type !== 'Bot' &&
    !pr.user.login.endsWith('[bot]')
  ) {
    authors.add(pr.user.login);
  }
  for (const comment of comments) {
    if (
      comment?.user?.login &&
      TRUSTED_AUTHOR_ASSOCIATIONS.has(comment.author_association)
    ) {
      authors.add(comment.user.login);
    }
  }
  return [...authors];
}

function fetchOpenMainPrNumbers() {
  const pulls = collectPages((page) =>
    ghJson([
      'api',
      `repos/{owner}/{repo}/pulls?state=open&base=main&per_page=100&page=${page}`,
    ]),
  );
  return pulls.map((pull) => pull.number);
}

function publishCommitStatus({
  headSha,
  commitState,
  context,
  description,
  targetUrl,
  dryRun,
}) {
  const payload = {
    state: commitState,
    context,
    description: formatStatusDescription(description),
    ...(targetUrl ? { target_url: targetUrl } : {}),
  };
  console.log(
    `[status] sha=${headSha.slice(0, 7)} context=${context} state=${payload.state} desc="${payload.description}"`,
  );
  if (dryRun) return;
  const statusToken = process.env.RELEASE_GATE_STATUS_TOKEN || '';
  const extraEnv = statusToken ? { GH_TOKEN: statusToken } : {};
  ghSend('POST', `repos/{owner}/{repo}/statuses/${headSha}`, payload, extraEnv);
}

function verifyAndRecordRejection({
  prNumber,
  headSha,
  context,
  requestedAt,
  ledgerIssueNumber,
  dryRun,
}) {
  if (dryRun) {
    console.log(
      `[dry-run] PR #${prNumber} の拒否反映読み戻し確認をスキップしました`,
    );
    return;
  }
  const latestPr = ghJson(['api', `repos/{owner}/{repo}/pulls/${prNumber}`]);
  const combined = ghJson([
    'api',
    `repos/{owner}/{repo}/commits/${headSha}/status`,
  ]);
  const confirmedAt = new Date().toISOString();
  const audit = buildRevocationAudit({
    pr: toPrSnapshot(latestPr),
    requestedAt,
    rejectedConfirmedAt: confirmedAt,
    observedStatus: combined,
    context,
  });
  console.log(
    `[revocation-audit] pr=#${prNumber} outcome=${audit.outcome} observed=${audit.observedState ?? 'none'} alreadyMerged=${audit.alreadyMerged}`,
  );
  if (ledgerIssueNumber) {
    ghSend(
      'POST',
      `repos/{owner}/{repo}/issues/${ledgerIssueNumber}/comments`,
      {
        body: renderRevocationAuditComment(audit),
      },
    );
  }
}

function recheckGenerationBeforePublish({
  allowedAuthors,
  expectedGeneration,
  prSnapshot,
  comments,
  allowedEvidenceAuthors,
}) {
  const recheckedLedger = loadLiveLedger(allowedAuthors);
  if (!recheckedLedger.ok) {
    return {
      hadLedgerError: true,
      decision: {
        allowed: false,
        commitState: 'failure',
        code: 'STATE_UNAVAILABLE',
        description: formatStatusDescription(
          `STATE_UNAVAILABLE: ${recheckedLedger.code}`,
        ),
        skipPublish: false,
        alreadyMerged: false,
      },
    };
  }
  return {
    hadLedgerError: false,
    decision: evaluatePrGate({
      state: recheckedLedger.state,
      pr: prSnapshot,
      comments,
      allowedEvidenceAuthors,
      expectedGeneration,
    }),
  };
}

async function reconcilePrList({
  prNumbers,
  allowedAuthors,
  context,
  dryRun,
  verifyRejection,
  requestedAt,
}) {
  const initialLedger = loadLiveLedger(allowedAuthors);
  if (!initialLedger.ok) {
    console.error(
      `[ledger-error] ${initialLedger.code}: ${initialLedger.message}`,
    );
  }
  let hadLedgerError = !initialLedger.ok;

  for (const prNumber of prNumbers) {
    const livePr = await fetchPrWithMergeCandidate(prNumber);
    const prSnapshot = toPrSnapshot(livePr);
    if (!prSnapshot.headSha) {
      console.error(`[skip] PR #${prNumber} に head SHA がありません`);
      continue;
    }

    if (!initialLedger.ok) {
      const description = formatStatusDescription(
        `STATE_UNAVAILABLE: ${initialLedger.code} (${initialLedger.message})`,
      );
      publishCommitStatus({
        headSha: prSnapshot.headSha,
        commitState: 'failure',
        context,
        description,
        targetUrl: undefined,
        dryRun,
      });
      continue;
    }

    const comments = fetchPrComments(prNumber);
    const allowedEvidenceAuthors = collectAllowedEvidenceAuthors(
      initialLedger.state,
      livePr,
      comments,
    );
    let decision = evaluatePrGate({
      state: initialLedger.state,
      pr: prSnapshot,
      comments,
      allowedEvidenceAuthors,
      expectedGeneration: initialLedger.state.generation,
    });

    if (decision.allowed && !dryRun) {
      const rechecked = recheckGenerationBeforePublish({
        allowedAuthors,
        expectedGeneration: initialLedger.state.generation,
        prSnapshot,
        comments,
        allowedEvidenceAuthors,
      });
      hadLedgerError = hadLedgerError || rechecked.hadLedgerError;
      decision = rechecked.decision;
    }

    console.log(
      `[evaluate] pr=#${prNumber} allowed=${decision.allowed} code=${decision.code} skipPublish=${decision.skipPublish}`,
    );
    if (decision.skipPublish) {
      console.log(
        `[fence] PR #${prNumber} は世代競合（${decision.code}）のため Commit Status 配信を中止しました`,
      );
      continue;
    }

    const approval = initialLedger.state.approvals[String(prNumber)];
    const targetUrl =
      approval?.decisionRecordUrl || initialLedger.issue.html_url || undefined;
    publishCommitStatus({
      headSha: prSnapshot.headSha,
      commitState: decision.commitState,
      context,
      description: decision.description,
      targetUrl,
      dryRun,
    });

    if (verifyRejection) {
      verifyAndRecordRejection({
        prNumber,
        headSha: prSnapshot.headSha,
        context,
        requestedAt,
        ledgerIssueNumber: initialLedger.issue.number,
        dryRun,
      });
    }
  }

  if (hadLedgerError) {
    throw new Error(
      'Release Gate 台帳の読み込みに失敗したため、対象 PR へ failure を配信して終了します',
    );
  }
}

function writeGitHubOutput(outputPath, entries) {
  if (!outputPath) return;
  const lines = Object.entries(entries)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  appendFileSync(outputPath, `${lines}\n`);
}

function runInit(flags, dryRun) {
  const owners = parseOwners(
    stringFlag(flags, 'owners', process.env.RELEASE_GATE_OWNERS ?? ''),
  );
  const actor = stringFlag(
    flags,
    'actor',
    process.env.RELEASE_GATE_ACTOR ?? '',
  );
  const reason = stringFlag(flags, 'reason', '初期公開保留');
  const handoffRef = stringFlag(flags, 'handoff-ref', '');
  const timestamp = stringFlag(flags, 'timestamp', new Date().toISOString());

  const created = createInitialState({
    releaseOwners: owners,
    reason,
    handoffRef,
    updatedBy: actor,
    updatedAt: timestamp,
  });
  if (!created.ok) {
    throw new Error(`[${created.code}] ${created.message}`);
  }

  const allowedAuthors = allowedStateAuthors(created.state.releaseOwners);
  const existing = findLedgerIssues(fetchLedgerIssues(), allowedAuthors);
  if (existing.length > 0) {
    throw new Error(
      `既存の Release Gate 台帳 Issue が見つかりました（${existing.map((issue) => `#${issue.number}`).join(', ')}）`,
    );
  }

  const body = renderLedgerBody(created.state);
  console.log(`init: ${LEDGER_TITLE} (${body.length} 文字)`);
  if (dryRun) return;

  ghRaw([
    'label',
    'create',
    LEDGER_LABEL,
    '--force',
    '--color',
    'd93f0b',
    '--description',
    'Release Gate 状態台帳',
  ]);
  const issue = ghSend('POST', 'repos/{owner}/{repo}/issues', {
    title: LEDGER_TITLE,
    body,
    labels: [LEDGER_LABEL],
  });
  console.log(`created ledger issue #${issue.number}: ${issue.html_url}`);
  ghSend('POST', `repos/{owner}/{repo}/issues/${issue.number}/comments`, {
    body: renderAuditComment({
      type: 'hold-start',
      generation: created.state.generation,
      holdGeneration: created.state.globalHold.generation,
      actor,
      timestamp,
      reason: created.state.globalHold.reason,
      handoffRef: created.state.globalHold.handoffRef,
    }),
  });
}

function parseEvidenceRefsFlag(raw) {
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `--evidence-refs-json の JSON 解釈に失敗しました: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function runCommand(commandType, flags, dryRun, context) {
  if (!commandType) {
    throw new Error(
      'command サブコマンドには操作種別（hold-start / hold-release / approve-release / approve-early-merge / revoke-pr / invalidate-pr）を指定してください',
    );
  }
  const allowedAuthors = resolveAllowedLedgerAuthors(flags);
  const loaded = loadLiveLedger(allowedAuthors);
  if (!loaded.ok) {
    throw new Error(`[${loaded.code}] ${loaded.message}`);
  }

  const actor = stringFlag(
    flags,
    'actor',
    process.env.RELEASE_GATE_ACTOR ?? '',
  );
  const timestamp = stringFlag(flags, 'timestamp', new Date().toISOString());
  const prRaw = stringFlag(flags, 'pr', '');
  const prNumber = prRaw ? Number(prRaw) : Number.NaN;
  const reason = stringFlag(flags, 'reason', '');
  const handoffRef = stringFlag(flags, 'handoff-ref', '');

  let command;
  if (commandType === 'hold-start') {
    command = { type: 'hold-start', actor, timestamp, reason, handoffRef };
  } else if (commandType === 'hold-release') {
    command = {
      type: 'hold-release',
      actor,
      timestamp,
      reason,
      ...(handoffRef ? { handoffRef } : {}),
    };
  } else if (commandType === 'approve-release') {
    command = {
      type: 'approve-release',
      actor,
      timestamp,
      prNumber,
      baseSha: stringFlag(flags, 'base-sha', ''),
      headSha: stringFlag(flags, 'head-sha', ''),
      mergeCandidateSha: stringFlag(flags, 'merge-candidate-sha', ''),
      reason,
      ...(handoffRef ? { handoffRef } : {}),
      acknowledgesDeployment: boolFlag(flags, 'acknowledges-deployment'),
      decisionRecordUrl: stringFlag(flags, 'decision-record-url', ''),
      evidenceRefs: parseEvidenceRefsFlag(
        stringFlag(flags, 'evidence-refs-json', ''),
      ),
    };
  } else if (commandType === 'approve-early-merge') {
    command = {
      type: 'approve-early-merge',
      actor,
      timestamp,
      prNumber,
      baseSha: stringFlag(flags, 'base-sha', ''),
      headSha: stringFlag(flags, 'head-sha', ''),
      mergeCandidateSha: stringFlag(flags, 'merge-candidate-sha', ''),
      reason,
      handoffRef,
      acknowledgesDeployment: boolFlag(flags, 'acknowledges-deployment'),
      decisionRecordUrl: stringFlag(flags, 'decision-record-url', ''),
      evidenceRefs: parseEvidenceRefsFlag(
        stringFlag(flags, 'evidence-refs-json', ''),
      ),
    };
  } else if (commandType === 'revoke-pr' || commandType === 'invalidate-pr') {
    command = { type: commandType, actor, timestamp, prNumber, reason };
  } else {
    throw new Error(`未対応のコマンド種別です: ${commandType}`);
  }

  const result = applyGateCommand(loaded.state, command);
  if (!result.ok) {
    throw new Error(`[${result.code}] ${result.message}`);
  }

  const nextBody = renderLedgerBody(result.nextState);
  const auditBody = renderAuditComment(result.auditEntry);
  const isGlobalCommand =
    commandType === 'hold-start' || commandType === 'hold-release';
  const verifyRejection =
    commandType === 'hold-start' || commandType === 'revoke-pr';

  console.log(
    `[command] type=${commandType} ledger=#${loaded.issue.number} gen=${loaded.state.generation}->${result.nextState.generation}`,
  );
  if (!dryRun) {
    ghSend('PATCH', `repos/{owner}/{repo}/issues/${loaded.issue.number}`, {
      body: nextBody,
    });
    ghSend(
      'POST',
      `repos/{owner}/{repo}/issues/${loaded.issue.number}/comments`,
      { body: auditBody },
    );
  }

  const outputPath = stringFlag(
    flags,
    'github-output',
    process.env.GITHUB_OUTPUT ?? '',
  );
  writeGitHubOutput(outputPath, {
    'target-mode': isGlobalCommand ? 'all-open' : 'pr',
    'pr-number': isGlobalCommand ? '' : String(prNumber),
    'verify-rejection': String(verifyRejection),
    'requested-at': timestamp,
    generation: String(result.nextState.generation),
  });

  if (boolFlag(flags, 'no-reconcile')) return;

  const targetPrNumbers = isGlobalCommand
    ? fetchOpenMainPrNumbers()
    : [prNumber];
  await reconcilePrList({
    prNumbers: targetPrNumbers,
    allowedAuthors: allowedStateAuthors(result.nextState.releaseOwners),
    context,
    dryRun,
    verifyRejection,
    requestedAt: timestamp,
  });
}

async function runReconcile(flags, dryRun, context) {
  const allOpen = boolFlag(flags, 'all-open');
  const prRaw = stringFlag(flags, 'pr', '');
  if (!allOpen && !prRaw) {
    throw new Error(
      'reconcile には --pr <番号> または --all-open を指定してください',
    );
  }
  const prNumbers = allOpen ? fetchOpenMainPrNumbers() : [Number(prRaw)];
  if (prNumbers.some((num) => !Number.isInteger(num) || num <= 0)) {
    throw new Error(`--pr に正の整数を指定してください: ${prRaw}`);
  }
  const allowedAuthors = resolveAllowedLedgerAuthors(flags);
  const verifyRejection = boolFlag(flags, 'verify-rejection');
  const requestedAt = stringFlag(
    flags,
    'requested-at',
    new Date().toISOString(),
  );
  await reconcilePrList({
    prNumbers,
    allowedAuthors,
    context,
    dryRun,
    verifyRejection,
    requestedAt,
  });
}

async function main(argv) {
  const { positionals, flags } = parseArgs(argv);
  const subcommand = positionals[0];
  const dryRun = boolFlag(flags, 'dry-run');
  const context = stringFlag(
    flags,
    'context',
    process.env.RELEASE_GATE_CONTEXT || DEFAULT_STATUS_CONTEXT,
  );

  if (subcommand === 'init') {
    runInit(flags, dryRun);
    return;
  }
  if (subcommand === 'command') {
    await runCommand(positionals[1], flags, dryRun, context);
    return;
  }
  if (subcommand === 'reconcile') {
    await runReconcile(flags, dryRun, context);
    return;
  }
  throw new Error(
    `サブコマンドは init / command / reconcile のいずれかを指定してください（受け取った値: ${subcommand ?? 'なし'}）`,
  );
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
