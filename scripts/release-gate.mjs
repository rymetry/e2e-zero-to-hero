#!/usr/bin/env node
// Release Gate の署名付きイベント台帳操作、承認前確認トークン発行、および PR 単位の Commit Status 評価・配信を行う。
//
//   node scripts/release-gate.mjs init --owners owner1 --actor owner1 --reason ... --handoff-ref ...
//   node scripts/release-gate.mjs prepare [--pr 42] [--evidence latest-record|pr-body|comment:<id>|url:<https://...>] [--evidence-ids EV-01,EV-02] [--reuse-reason ...] [--expires-at <iso>]
//   node scripts/release-gate.mjs command hold-start --actor owner1 --reason ... --handoff-ref ...
//   node scripts/release-gate.mjs command hold-release --actor owner1 --reason ... --confirm-token <token>
//   node scripts/release-gate.mjs command approve-release --actor owner1 --pr 42 --reason ... [--evidence latest-record] --confirm-token <token>
//   node scripts/release-gate.mjs command approve-early-merge --actor owner1 --pr 42 --reason ... --handoff-ref ... --acknowledges-deployment=true [--evidence latest-record] --confirm-token <token>
//   node scripts/release-gate.mjs command revoke-pr --actor owner1 --pr 42 --reason ...
//   node scripts/release-gate.mjs reconcile --pr 42 [--verify-rejection]
//   node scripts/release-gate.mjs reconcile --all-open [--verify-rejection]
//
// 全サブコマンドで --dry-run に対応する。対象リポジトリは gh の既定（GH_REPO か remote）。

import { execFileSync } from 'node:child_process';
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  createSign,
  createVerify,
} from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { collectPages } from './lib/pages.mjs';
import {
  allowedStateAuthors,
  buildInitEvent,
  buildRevocationAudit,
  computeConfirmationToken,
  computeEvidenceRefsDigest,
  computeHoldReleaseToken,
  createSignedCheckpoint,
  DEFAULT_STATUS_CONTEXT,
  evaluatePrGate,
  findLedgerIssues,
  formatStatusDescription,
  isValidFullSha,
  LEDGER_LABEL,
  prepareCommandEvent,
  renderEventComment,
  renderLedgerBody,
  renderRevocationAuditComment,
  replayLedgerEvents,
  resolveEvidenceSelection,
  selectLedgerIssue,
  signLedgerEvent,
  validateStatusPublisherToken,
} from './lib/release-gate.mjs';

const LEDGER_TITLE = 'Release Gate Ledger';
const MERGEABLE_POLL_ATTEMPTS = 5;
const MERGEABLE_POLL_INTERVAL_MS = 2000;
const TRUSTED_AUTHOR_ASSOCIATIONS = new Set([
  'OWNER',
  'MEMBER',
  'COLLABORATOR',
]);

function hashText(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function normalizePem(raw) {
  const trimmed = raw.trim();
  if (trimmed.includes('\\n') && !trimmed.includes('\n')) {
    return trimmed.replaceAll('\\n', '\n');
  }
  return trimmed;
}

function createVerifierFromPublicKey(publicKey) {
  return (canonicalPayload, signature) => {
    try {
      const verifier = createVerify('RSA-SHA256');
      verifier.update(canonicalPayload, 'utf8');
      verifier.end();
      return verifier.verify(publicKey, signature, 'base64');
    } catch {
      return false;
    }
  };
}

function loadSigningCrypto() {
  const rawPrivateKey = process.env.RELEASE_GATE_APP_PRIVATE_KEY ?? '';
  if (rawPrivateKey.trim().length === 0) {
    throw new Error(
      '[SIGNING_KEY_REQUIRED] RELEASE_GATE_APP_PRIVATE_KEY が未設定のため署名できません',
    );
  }
  const privateKey = createPrivateKey(normalizePem(rawPrivateKey));
  const publicKey = createPublicKey(privateKey);
  const signPayload = (canonicalPayload) => {
    const signer = createSign('RSA-SHA256');
    signer.update(canonicalPayload, 'utf8');
    signer.end();
    return signer.sign(privateKey, 'base64');
  };
  return {
    signPayload,
    verifySignature: createVerifierFromPublicKey(publicKey),
  };
}

function loadVerifyCrypto() {
  const rawPublicKey = process.env.RELEASE_GATE_PUBLIC_KEY ?? '';
  if (rawPublicKey.trim().length > 0) {
    const publicKey = createPublicKey(normalizePem(rawPublicKey));
    return { verifySignature: createVerifierFromPublicKey(publicKey) };
  }
  const rawPrivateKey = process.env.RELEASE_GATE_APP_PRIVATE_KEY ?? '';
  if (rawPrivateKey.trim().length > 0) {
    const publicKey = createPublicKey(normalizePem(rawPrivateKey));
    return { verifySignature: createVerifierFromPublicKey(publicKey) };
  }
  throw new Error(
    '[VERIFY_KEY_REQUIRED] RELEASE_GATE_PUBLIC_KEY または RELEASE_GATE_APP_PRIVATE_KEY が未設定のため署名を検証できません',
  );
}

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

function parseCsvList(raw) {
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function appendStepSummary(lines) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY ?? '';
  if (!summaryPath) return;
  appendFileSync(summaryPath, `${lines.join('\n')}\n`);
}

function writeGitHubOutput(outputPath, entries) {
  if (!outputPath) return;
  const lines = Object.entries(entries)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  appendFileSync(outputPath, `${lines}\n`);
}

function resolveAllowedLedgerAuthors(flags) {
  const rawOwners = stringFlag(
    flags,
    'owners',
    process.env.RELEASE_GATE_OWNERS ?? '',
  );
  const owners = parseCsvList(rawOwners);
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

function fetchIssueComments(issueNumber) {
  return collectPages((page) =>
    ghJson([
      'api',
      `repos/{owner}/{repo}/issues/${issueNumber}/comments?per_page=100&page=${page}`,
    ]),
  );
}

function loadLiveLedger(allowedAuthors, verifySignature) {
  const issues = fetchLedgerIssues();
  const selected = selectLedgerIssue(issues, allowedAuthors);
  if (!selected.ok) return selected;
  const comments = fetchIssueComments(selected.issue.number);
  return replayLedgerEvents({
    ledgerIssue: selected.issue,
    ledgerComments: comments,
    allowedLedgerAuthors: allowedAuthors,
    verifySignature,
    hashText,
  });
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
    body: pr.body ?? '',
    author: pr.user ?? null,
  };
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
  const statusToken = process.env.RELEASE_GATE_STATUS_TOKEN ?? '';
  const ghToken = process.env.GH_TOKEN ?? '';
  const tokenCheck = validateStatusPublisherToken({ statusToken, ghToken });
  if (!tokenCheck.ok) {
    throw new Error(`[${tokenCheck.code}] ${tokenCheck.message}`);
  }
  ghSend('POST', `repos/{owner}/{repo}/statuses/${headSha}`, payload, {
    GH_TOKEN: statusToken.trim(),
  });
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
  verifySignature,
  expectedGeneration,
  prSnapshot,
  comments,
  allowedEvidenceAuthors,
  nowIso,
}) {
  const recheckedLedger = loadLiveLedger(allowedAuthors, verifySignature);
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
      nowIso,
      hashText,
    }),
  };
}

async function reconcilePrList({
  prNumbers,
  allowedAuthors,
  verifySignature,
  context,
  dryRun,
  verifyRejection,
  requestedAt,
}) {
  const initialLedger = loadLiveLedger(allowedAuthors, verifySignature);
  if (!initialLedger.ok) {
    console.error(
      `[ledger-error] ${initialLedger.code}: ${initialLedger.message}`,
    );
  }
  let hadLedgerError = !initialLedger.ok;
  const nowIso = new Date().toISOString();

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

    const comments = fetchIssueComments(prNumber);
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
      nowIso,
      hashText,
    });

    if (decision.allowed && !dryRun) {
      const rechecked = recheckGenerationBeforePublish({
        allowedAuthors,
        verifySignature,
        expectedGeneration: initialLedger.state.generation,
        prSnapshot,
        comments,
        allowedEvidenceAuthors,
        nowIso,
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
      'Release Gate 台帳の読み込みまたは署名検証に失敗したため、対象 PR へ failure を配信して終了します',
    );
  }
}

async function resolveLivePrApprovalContext({
  prNumber,
  state,
  flags,
  nowIso,
}) {
  if (!Number.isInteger(prNumber) || prNumber <= 0) {
    throw new Error('[INVALID_PR_NUMBER] 正の整数の --pr を指定してください');
  }
  const livePr = await fetchPrWithMergeCandidate(prNumber);
  const prSnapshot = toPrSnapshot(livePr);
  if (prSnapshot.state !== 'open' || prSnapshot.merged) {
    throw new Error(
      `[PR_ALREADY_MERGED_OR_CLOSED] PR #${prNumber} は open ではありません`,
    );
  }
  if (
    !isValidFullSha(prSnapshot.baseSha) ||
    !isValidFullSha(prSnapshot.headSha) ||
    !isValidFullSha(prSnapshot.mergeCandidateSha) ||
    prSnapshot.mergeable === false
  ) {
    throw new Error(
      `[MERGE_CANDIDATE_UNAVAILABLE] PR #${prNumber} の base/head/mergeCandidate SHA または mergeable 状態が未確定です`,
    );
  }

  const prComments = fetchIssueComments(prNumber);
  const allowedEvidenceAuthors = collectAllowedEvidenceAuthors(
    state,
    livePr,
    prComments,
  );
  const selection = stringFlag(flags, 'evidence', 'latest-record');
  const explicitEvidenceIds = parseCsvList(
    stringFlag(flags, 'evidence-ids', ''),
  );
  const reuseReason = stringFlag(flags, 'reuse-reason', '');
  const expiresAt = stringFlag(flags, 'expires-at', '');

  const resolvedEvidence = resolveEvidenceSelection({
    selection,
    prUrl: livePr.html_url ?? '',
    prBody: livePr.body ?? '',
    prAuthor: livePr.user ?? null,
    prComments,
    allowedEvidenceAuthors,
    explicitEvidenceIds,
    reuseReason,
    expiresAt,
    nowIso,
    hashText,
  });
  if (!resolvedEvidence.ok) {
    throw new Error(`[${resolvedEvidence.code}] ${resolvedEvidence.message}`);
  }

  const evidenceRefs = [resolvedEvidence.evidenceRef];
  const evidenceDigest = computeEvidenceRefsDigest(evidenceRefs, hashText);
  const confirmToken = computeConfirmationToken({
    prNumber,
    generation: state.generation,
    holdGeneration: state.globalHold.generation,
    baseSha: /** @type {string} */ (prSnapshot.baseSha),
    headSha: /** @type {string} */ (prSnapshot.headSha),
    mergeCandidateSha: /** @type {string} */ (prSnapshot.mergeCandidateSha),
    evidenceDigest,
    hashText,
  });

  return {
    prSnapshot,
    evidenceRefs,
    evidenceDigest,
    decisionRecordUrl:
      stringFlag(flags, 'decision-record-url', '') ||
      resolvedEvidence.decisionRecordUrl,
    confirmToken,
    selection,
  };
}

function formatPrPrepareSummary(ctx, state) {
  const recommendedCommand = state.globalHold.active
    ? 'approve-early-merge'
    : 'approve-release';
  const ref = ctx.evidenceRefs[0];
  const evidenceDetail =
    ref.kind === 'issue-comment'
      ? `comment:${ref.commentId} (${ref.url}) / IDs: ${ref.evidenceIds.join(', ')} / digest: ${ref.snapshotDigest.slice(0, 12)}`
      : ref.kind === 'pr-body'
        ? `pr-body (${ref.url}) / IDs: ${ref.evidenceIds.join(', ')} / digest: ${ref.snapshotDigest.slice(0, 12)}`
        : `url:${ref.url} / IDs: ${ref.evidenceIds.join(', ')} / reuse: ${ref.reuseReason}`;

  return [
    `## Release Gate 承認前確認（PR #${ctx.prSnapshot.number}）`,
    '',
    `- 推奨コマンド: \`${recommendedCommand}\`（公開保留: ${state.globalHold.active ? '有効' : '解除済み'}）`,
    `- 台帳世代: \`generation=${state.generation}\` / \`holdGeneration=${state.globalHold.generation}\``,
    `- base SHA: \`${ctx.prSnapshot.baseSha}\``,
    `- head SHA: \`${ctx.prSnapshot.headSha}\``,
    `- mergeCandidate SHA: \`${ctx.prSnapshot.mergeCandidateSha}\``,
    `- 選択証跡: ${evidenceDetail}`,
    `- evidenceDigest: \`${ctx.evidenceDigest.slice(0, 16)}\``,
    `- confirm_token: \`${ctx.confirmToken}\``,
    '',
    '内容を確認のうえ、上の `confirm_token` を承認コマンドへ貼り付けて実行してください。PR や台帳が更新された場合は再確認が必要です。',
  ];
}

function formatHoldReleasePrepareSummary(state, confirmToken) {
  return [
    '## Release Gate 保留解除前確認（hold-release）',
    '',
    `- 現在の公開保留: ${state.globalHold.active ? '有効' : '解除済み'}`,
    `- 台帳世代: \`generation=${state.generation}\` / \`holdGeneration=${state.globalHold.generation}\``,
    `- confirm_token: \`${confirmToken}\``,
    '',
    '内容を確認のうえ、上の `confirm_token` を `hold-release` コマンドへ貼り付けて実行してください。',
  ];
}

async function runPrepare(flags) {
  const { verifySignature } = loadVerifyCrypto();
  const allowedAuthors = resolveAllowedLedgerAuthors(flags);
  const loaded = loadLiveLedger(allowedAuthors, verifySignature);
  if (!loaded.ok) {
    throw new Error(`[${loaded.code}] ${loaded.message}`);
  }

  const prRaw = stringFlag(flags, 'pr', '');
  const mode = stringFlag(flags, 'mode', '');
  if (!prRaw || mode === 'hold-release') {
    const token = computeHoldReleaseToken({
      generation: loaded.state.generation,
      holdGeneration: loaded.state.globalHold.generation,
      hashText,
    });
    const summaryLines = formatHoldReleasePrepareSummary(loaded.state, token);
    console.log(summaryLines.join('\n'));
    appendStepSummary(summaryLines);
    return;
  }

  const prNumber = Number(prRaw);
  const nowIso = new Date().toISOString();
  const ctx = await resolveLivePrApprovalContext({
    prNumber,
    state: loaded.state,
    flags,
    nowIso,
  });
  const summaryLines = formatPrPrepareSummary(ctx, loaded.state);
  console.log(summaryLines.join('\n'));
  appendStepSummary(summaryLines);
}

async function runInit(flags, dryRun, context) {
  const { signPayload, verifySignature } = loadSigningCrypto();
  const owners = parseCsvList(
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
  const requestId = stringFlag(
    flags,
    'request-id',
    process.env.RELEASE_GATE_REQUEST_ID || `init-${Date.now()}`,
  );

  const built = buildInitEvent({
    requestId,
    actor,
    timestamp,
    releaseOwners: owners,
    reason,
    handoffRef,
  });
  if (!built.ok) {
    throw new Error(`[${built.code}] ${built.message}`);
  }

  const allowedAuthors = allowedStateAuthors(built.payload.releaseOwners);
  const existing = findLedgerIssues(fetchLedgerIssues(), allowedAuthors);
  if (existing.length > 0) {
    throw new Error(
      `既存の Release Gate 台帳 Issue が見つかりました（${existing.map((issue) => `#${issue.number}`).join(', ')}）`,
    );
  }

  const signedInit = signLedgerEvent(built.payload, signPayload);
  const eventBody = renderEventComment(signedInit);
  const bootstrapCheckpoint = createSignedCheckpoint({
    state: null,
    eventCount: 0,
    maxCommentId: 0,
    signPayload,
    hashText,
  });
  const bootstrapBody = renderLedgerBody(null, bootstrapCheckpoint);

  console.log(
    `init: ${LEDGER_TITLE} requestId=${requestId} (bootstrap=${bootstrapBody.length} 文字, event=${eventBody.length} 文字)`,
  );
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
    body: bootstrapBody,
    labels: [LEDGER_LABEL],
  });
  console.log(`created ledger issue #${issue.number}: ${issue.html_url}`);

  ghSend('POST', `repos/{owner}/{repo}/issues/${issue.number}/comments`, {
    body: eventBody,
  });

  const comments = fetchIssueComments(issue.number);
  const replayed = replayLedgerEvents({
    ledgerIssue: issue,
    ledgerComments: comments,
    allowedLedgerAuthors: allowedAuthors,
    verifySignature,
    hashText,
  });
  if (!replayed.ok) {
    throw new Error(`[${replayed.code}] ${replayed.message}`);
  }

  const finalCheckpoint = createSignedCheckpoint({
    state: replayed.state,
    eventCount: replayed.eventCount,
    maxCommentId: replayed.maxCommentId,
    signPayload,
    hashText,
  });
  ghSend('PATCH', `repos/{owner}/{repo}/issues/${issue.number}`, {
    body: renderLedgerBody(replayed.state, finalCheckpoint),
  });

  const outputPath = stringFlag(
    flags,
    'github-output',
    process.env.GITHUB_OUTPUT ?? '',
  );
  writeGitHubOutput(outputPath, {
    'target-mode': 'all-open',
    'pr-number': '',
    'verify-rejection': 'false',
    'requested-at': timestamp,
    generation: String(replayed.state.generation),
  });

  if (boolFlag(flags, 'no-reconcile')) return;
  await reconcilePrList({
    prNumbers: fetchOpenMainPrNumbers(),
    allowedAuthors,
    verifySignature,
    context,
    dryRun,
    verifyRejection: false,
    requestedAt: timestamp,
  });
}

async function runCommand(commandType, flags, dryRun, context) {
  if (!commandType) {
    throw new Error(
      'command サブコマンドには操作種別（hold-start / hold-release / approve-release / approve-early-merge / revoke-pr）を指定してください',
    );
  }

  const { signPayload, verifySignature } = loadSigningCrypto();
  const allowedAuthors = resolveAllowedLedgerAuthors(flags);
  const loaded = loadLiveLedger(allowedAuthors, verifySignature);
  if (!loaded.ok) {
    throw new Error(`[${loaded.code}] ${loaded.message}`);
  }

  const actor = stringFlag(
    flags,
    'actor',
    process.env.RELEASE_GATE_ACTOR ?? '',
  );
  const timestamp = stringFlag(flags, 'timestamp', new Date().toISOString());
  const requestId = stringFlag(
    flags,
    'request-id',
    process.env.RELEASE_GATE_REQUEST_ID || `cmd-${Date.now()}`,
  );
  const prRaw = stringFlag(flags, 'pr', '');
  const prNumber = prRaw ? Number(prRaw) : Number.NaN;
  const reason = stringFlag(flags, 'reason', '');
  const handoffRef = stringFlag(flags, 'handoff-ref', '');
  const confirmTokenInput = stringFlag(flags, 'confirm-token', '');

  let command;
  /** @type {string | undefined} */
  let expectedConfirmToken;
  /** @type {string[] | null} */
  let mismatchSummaryLines = null;

  if (commandType === 'hold-start') {
    command = {
      type: 'hold-start',
      requestId,
      actor,
      timestamp,
      reason,
      handoffRef,
    };
  } else if (commandType === 'hold-release') {
    expectedConfirmToken = computeHoldReleaseToken({
      generation: loaded.state.generation,
      holdGeneration: loaded.state.globalHold.generation,
      hashText,
    });
    mismatchSummaryLines = formatHoldReleasePrepareSummary(
      loaded.state,
      expectedConfirmToken,
    );
    command = {
      type: 'hold-release',
      requestId,
      expectedGeneration: loaded.state.generation,
      actor,
      timestamp,
      reason,
      ...(handoffRef ? { handoffRef } : {}),
      confirmToken: confirmTokenInput,
    };
  } else if (
    commandType === 'approve-release' ||
    commandType === 'approve-early-merge'
  ) {
    const ctx = await resolveLivePrApprovalContext({
      prNumber,
      state: loaded.state,
      flags,
      nowIso: timestamp,
    });
    expectedConfirmToken = ctx.confirmToken;
    mismatchSummaryLines = formatPrPrepareSummary(ctx, loaded.state);
    command =
      commandType === 'approve-early-merge'
        ? {
            type: 'approve-early-merge',
            requestId,
            expectedGeneration: loaded.state.generation,
            actor,
            timestamp,
            prNumber,
            baseSha: /** @type {string} */ (ctx.prSnapshot.baseSha),
            headSha: /** @type {string} */ (ctx.prSnapshot.headSha),
            mergeCandidateSha: /** @type {string} */ (
              ctx.prSnapshot.mergeCandidateSha
            ),
            confirmToken: confirmTokenInput,
            reason,
            handoffRef,
            acknowledgesDeployment: boolFlag(flags, 'acknowledges-deployment'),
            decisionRecordUrl: ctx.decisionRecordUrl,
            evidenceRefs: ctx.evidenceRefs,
          }
        : {
            type: 'approve-release',
            requestId,
            expectedGeneration: loaded.state.generation,
            actor,
            timestamp,
            prNumber,
            baseSha: /** @type {string} */ (ctx.prSnapshot.baseSha),
            headSha: /** @type {string} */ (ctx.prSnapshot.headSha),
            mergeCandidateSha: /** @type {string} */ (
              ctx.prSnapshot.mergeCandidateSha
            ),
            confirmToken: confirmTokenInput,
            reason,
            ...(handoffRef ? { handoffRef } : {}),
            acknowledgesDeployment: boolFlag(flags, 'acknowledges-deployment'),
            decisionRecordUrl: ctx.decisionRecordUrl,
            evidenceRefs: ctx.evidenceRefs,
          };
  } else if (commandType === 'revoke-pr') {
    command = {
      type: 'revoke-pr',
      requestId,
      actor,
      timestamp,
      prNumber,
      reason,
    };
  } else {
    throw new Error(`未対応のコマンド種別です: ${commandType}`);
  }

  const prepared = prepareCommandEvent({
    currentState: loaded.state,
    processedRequestIds: loaded.processedRequestIds,
    command,
    expectedConfirmToken,
  });
  if (!prepared.ok) {
    if (prepared.code === 'CONFIRMATION_MISMATCH' && mismatchSummaryLines) {
      console.error(mismatchSummaryLines.join('\n'));
      appendStepSummary(mismatchSummaryLines);
    }
    throw new Error(`[${prepared.code}] ${prepared.message}`);
  }

  const signedEvent = signLedgerEvent(prepared.payload, signPayload);
  const eventBody = renderEventComment(signedEvent);
  const isGlobalCommand =
    commandType === 'hold-start' || commandType === 'hold-release';
  const verifyRejection =
    commandType === 'hold-start' || commandType === 'revoke-pr';

  console.log(
    `[command] type=${commandType} requestId=${requestId} ledger=#${loaded.issue.number} baseGen=${loaded.state.generation}`,
  );

  let finalState = loaded.state;
  let wasApplied = true;
  /** @type {string | null} */
  let rejectionDetail = null;

  if (!dryRun) {
    ghSend(
      'POST',
      `repos/{owner}/{repo}/issues/${loaded.issue.number}/comments`,
      { body: eventBody },
    );

    const latestComments = fetchIssueComments(loaded.issue.number);
    const replayed = replayLedgerEvents({
      ledgerIssue: loaded.issue,
      ledgerComments: latestComments,
      allowedLedgerAuthors: allowedAuthors,
      verifySignature,
      hashText,
    });
    if (!replayed.ok) {
      throw new Error(`[${replayed.code}] ${replayed.message}`);
    }

    finalState = replayed.state;
    const nextCheckpoint = createSignedCheckpoint({
      state: replayed.state,
      eventCount: replayed.eventCount,
      maxCommentId: replayed.maxCommentId,
      signPayload,
      hashText,
    });
    ghSend('PATCH', `repos/{owner}/{repo}/issues/${loaded.issue.number}`, {
      body: renderLedgerBody(replayed.state, nextCheckpoint),
    });

    if (!replayed.appliedRequestIds.includes(requestId)) {
      wasApplied = false;
      const rejected = replayed.rejectedEvents.find(
        (entry) => entry.requestId === requestId,
      );
      rejectionDetail = rejected
        ? `${rejected.code}: ${rejected.message}`
        : '並行操作により無効化されました';
    }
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
    generation: String(finalState.generation),
  });

  if (!boolFlag(flags, 'no-reconcile')) {
    const targetPrNumbers = isGlobalCommand
      ? fetchOpenMainPrNumbers()
      : [prNumber];
    await reconcilePrList({
      prNumbers: targetPrNumbers,
      allowedAuthors: allowedStateAuthors(finalState.releaseOwners),
      verifySignature,
      context,
      dryRun,
      verifyRejection,
      requestedAt: timestamp,
    });
  }

  if (!wasApplied) {
    throw new Error(
      `[CONCURRENT_SUPERSEDED] コマンド ${commandType} (${requestId}) は並行する操作により適用されませんでした（${rejectionDetail}）。最新世代を確認してやり直してください`,
    );
  }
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
  const { verifySignature } = loadVerifyCrypto();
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
    verifySignature,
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
    await runInit(flags, dryRun, context);
    return;
  }
  if (subcommand === 'prepare') {
    await runPrepare(flags);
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
    `サブコマンドは init / prepare / command / reconcile のいずれかを指定してください（受け取った値: ${subcommand ?? 'なし'}）`,
  );
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
