import { describe, expect, it } from 'vitest';
import {
  type ApprovalRecord,
  allowedStateAuthors,
  applyGateCommand,
  buildRevocationAudit,
  COMMIT_STATUS_DESCRIPTION_LIMIT,
  createInitialState,
  type EvidenceRef,
  evaluatePrGate,
  findLedgerIssues,
  formatStatusDescription,
  type GateState,
  isValidEvidenceRef,
  isValidFullSha,
  LEDGER_LABEL,
  LEDGER_MARKER,
  type LedgerIssue,
  type PrComment,
  type PrSnapshot,
  parseLedgerBody,
  renderAuditComment,
  renderLedgerBody,
  renderRevocationAuditComment,
  resolveLedgerState,
  validateGateState,
  verifyEvidenceRefs,
} from './release-gate.mjs';

const OWNER_A = 'release-owner-a';
const OWNER_B = 'release-owner-b';
const OTHER_USER = 'external-contributor';
const BOT_USER = 'github-actions[bot]';

const BASE_SHA_1 = '1111111111111111111111111111111111111111';
const BASE_SHA_2 = '2222222222222222222222222222222222222222';
const HEAD_SHA_1 = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const HEAD_SHA_2 = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const CAND_SHA_1 = 'cccccccccccccccccccccccccccccccccccccccc';
const CAND_SHA_2 = 'dddddddddddddddddddddddddddddddddddddddd';
const MERGE_COMMIT_SHA = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

const DECISION_URL = 'https://github.com/org/repo/issues/99#issuecomment-500';
const COMMENT_URL = 'https://github.com/org/repo/pull/42#issuecomment-701';
const INDEPENDENT_URL = 'https://github.com/org/repo/actions/runs/123456';

const COMMENT_REF: Extract<EvidenceRef, { kind: 'issue-comment' }> = {
  kind: 'issue-comment',
  commentId: 701,
  evidenceIds: ['EV-01', 'EV-02'],
  authorLogin: OWNER_A,
  url: COMMENT_URL,
};

const URL_REF: Extract<EvidenceRef, { kind: 'independent-url' }> = {
  kind: 'independent-url',
  url: INDEPENDENT_URL,
  evidenceIds: ['EV-URL-01'],
  reuseReason: '同一ビルド成果物の再検証記録',
};

const VALID_COMMENT: PrComment = {
  id: 701,
  body: '検証完了:\n- EV-01: ローカルビルド確認\n- EV-02: 画面遷移確認',
  user: { login: OWNER_A, type: 'User' },
};

const UNRELATED_COMMENT: PrComment = {
  id: 999,
  body: '補足コメントです',
  user: { login: OTHER_USER, type: 'User' },
};

function makePr(overrides: Partial<PrSnapshot> = {}): PrSnapshot {
  return {
    number: 42,
    state: 'open',
    merged: false,
    mergeable: true,
    baseSha: BASE_SHA_1,
    headSha: HEAD_SHA_1,
    mergeCandidateSha: CAND_SHA_1,
    ...overrides,
  };
}

function makeHoldState(): GateState {
  const created = createInitialState({
    releaseOwners: [OWNER_A, OWNER_B],
    reason: '初期公開保留',
    handoffRef: 'docs/handoff.md',
    updatedBy: OWNER_A,
    updatedAt: '2026-12-18T10:00:00Z',
  });
  if (!created.ok) throw new Error(created.message);
  return created.state;
}

function makeReleasedState(): GateState {
  const res = applyGateCommand(makeHoldState(), {
    type: 'hold-release',
    actor: OWNER_A,
    timestamp: '2026-12-18T11:00:00Z',
    reason: '確認完了につき保留解除',
  });
  if (!res.ok) throw new Error(res.message);
  return res.nextState;
}

function makeLedgerIssue(
  state: GateState,
  overrides: Partial<LedgerIssue> = {},
): LedgerIssue {
  return {
    number: 100,
    state: 'open',
    body: renderLedgerBody(state),
    user: { login: BOT_USER, type: 'Bot' },
    labels: [{ name: LEDGER_LABEL }],
    html_url: 'https://github.com/org/repo/issues/100',
    ...overrides,
  };
}

describe('primitives and formatting', () => {
  it('validates strictly 40-character lowercase hex SHAs', () => {
    expect(isValidFullSha(BASE_SHA_1)).toBe(true);
    expect(isValidFullSha('0123456789abcdef0123456789abcdef01234567')).toBe(
      true,
    );
    for (const bad of [
      '',
      BASE_SHA_1.slice(0, 39),
      `${BASE_SHA_1}a`,
      BASE_SHA_1.toUpperCase().replaceAll('1', 'A'),
      'gggggggggggggggggggggggggggggggggggggggg',
      null,
      123,
    ]) {
      expect(isValidFullSha(bad)).toBe(false);
    }
  });

  it('truncates commit status descriptions only when exceeding 140 characters', () => {
    const exact = 'a'.repeat(COMMIT_STATUS_DESCRIPTION_LIMIT);
    const over = `${'b'.repeat(COMMIT_STATUS_DESCRIPTION_LIMIT)}x`;

    expect(formatStatusDescription(exact)).toBe(exact);
    expect(formatStatusDescription(exact)).toHaveLength(140);
    expect(formatStatusDescription(over)).toBe(`${'b'.repeat(137)}...`);
    expect(formatStatusDescription(over)).toHaveLength(140);
  });

  it('computes deduplicated allowed state authors with github-actions[bot]', () => {
    expect(
      allowedStateAuthors([OWNER_A, ' ', BOT_USER, OWNER_B, OWNER_A]),
    ).toEqual([BOT_USER, OWNER_A, OWNER_B]);
  });

  it('validates both evidence reference variants strictly', () => {
    expect(isValidEvidenceRef(COMMENT_REF)).toBe(true);
    expect(isValidEvidenceRef(URL_REF)).toBe(true);
    expect(
      isValidEvidenceRef({
        kind: 'issue-comment',
        commentId: 1,
        evidenceIds: ['EV-1'],
        url: COMMENT_URL,
      }),
    ).toBe(true);
    expect(isValidEvidenceRef({ ...URL_REF, expired: false })).toBe(true);

    for (const invalid of [
      null,
      [],
      { kind: 'unknown' },
      { ...COMMENT_REF, commentId: 0 },
      { ...COMMENT_REF, commentId: 1.5 },
      { ...COMMENT_REF, evidenceIds: [] },
      { ...COMMENT_REF, evidenceIds: ['EV-01', '   '] },
      { ...COMMENT_REF, url: 'http://example.com/pr/1' },
      { ...COMMENT_REF, url: ` ${COMMENT_URL} ` },
      { ...COMMENT_REF, url: 'not-a-url' },
      { ...COMMENT_REF, url: '' },
      { ...COMMENT_REF, authorLogin: '   ' },
      { ...URL_REF, url: 'http://example.com/run/1' },
      { ...URL_REF, url: 'https://' },
      { ...URL_REF, evidenceIds: [] },
      { ...URL_REF, reuseReason: '   ' },
      { ...URL_REF, expired: 'yes' },
    ]) {
      expect(isValidEvidenceRef(invalid)).toBe(false);
    }
    expect(LEDGER_MARKER).toBe('<!-- release-gate:state -->');
    expect(LEDGER_LABEL).toBe('release-gate');
  });
});

describe('createInitialState', () => {
  it('creates a hold-active initial state with generation 1 and trims text fields', () => {
    const res = createInitialState({
      releaseOwners: [OWNER_A, OWNER_B],
      reason: '  初回デプロイ前保留  ',
      handoffRef: '  docs/handoff.md  ',
      updatedBy: OWNER_B,
      updatedAt: '2026-12-18T09:00:00Z',
    });

    expect(res).toEqual({
      ok: true,
      state: {
        version: 1,
        generation: 1,
        releaseOwners: [OWNER_A, OWNER_B],
        globalHold: {
          active: true,
          generation: 1,
          reason: '初回デプロイ前保留',
          updatedAt: '2026-12-18T09:00:00Z',
          updatedBy: OWNER_B,
          handoffRef: 'docs/handoff.md',
        },
        approvals: {},
      },
    });
  });

  it.each([
    [
      'empty releaseOwners',
      { releaseOwners: [] as string[] },
      'INVALID_RELEASE_OWNERS',
    ],
    [
      'duplicate releaseOwners',
      { releaseOwners: [OWNER_A, OWNER_A] },
      'INVALID_RELEASE_OWNERS',
    ],
    [
      'blank releaseOwner entry',
      { releaseOwners: [OWNER_A, '  '] },
      'INVALID_RELEASE_OWNERS',
    ],
    ['unauthorized updatedBy', { updatedBy: OTHER_USER }, 'UNAUTHORIZED_ACTOR'],
    ['blank reason', { reason: '   ' }, 'REASON_REQUIRED'],
    ['blank handoffRef', { handoffRef: '' }, 'HANDOFF_REF_REQUIRED'],
    ['blank updatedAt', { updatedAt: ' ' }, 'INVALID_TIMESTAMP'],
  ])('rejects %s with %s', (_, overrides, expectedCode) => {
    const res = createInitialState({
      releaseOwners: [OWNER_A],
      reason: '初期保留',
      handoffRef: 'docs/handoff.md',
      updatedBy: OWNER_A,
      updatedAt: '2026-12-18T09:00:00Z',
      ...overrides,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe(expectedCode);
  });
});

describe('ledger rendering, parsing, and discovery', () => {
  it('round-trips a GateState through renderLedgerBody and parseLedgerBody including CRLF and active approval count', () => {
    const state = makeHoldState();
    const body = renderLedgerBody(state);

    expect(body).toBe(
      [
        '<!-- release-gate:state -->',
        '# Release Gate Ledger',
        '',
        '- 状態: 保留中（holdGeneration: 1）',
        '- 世代: 1',
        '- 有効な承認数: 0',
        `- 最終更新: 2026-12-18T10:00:00Z (${OWNER_A})`,
        '',
        '```json',
        JSON.stringify(state, null, 2),
        '```',
      ].join('\n'),
    );
    expect(parseLedgerBody(body)).toEqual({ ok: true, state });
    expect(parseLedgerBody(body.replaceAll('\n', '\r\n'))).toEqual({
      ok: true,
      state,
    });

    const released = makeReleasedState();
    const approved = applyGateCommand(released, {
      type: 'approve-release',
      actor: OWNER_A,
      timestamp: '2026-12-18T11:30:00Z',
      prNumber: 42,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      reason: '承認',
      decisionRecordUrl: DECISION_URL,
      evidenceRefs: [COMMENT_REF],
    });
    if (!approved.ok) throw new Error(approved.message);
    const withRevoked = applyGateCommand(approved.nextState, {
      type: 'revoke-pr',
      actor: OWNER_A,
      timestamp: '2026-12-18T11:35:00Z',
      prNumber: 43,
      reason: '取り消し',
    });
    if (!withRevoked.ok) throw new Error(withRevoked.message);

    const mixedBody = renderLedgerBody(withRevoked.nextState);
    expect(mixedBody).toContain('状態: 解除済み（holdGeneration: 2）');
    expect(mixedBody).toContain('有効な承認数: 1');
    expect(parseLedgerBody(mixedBody)).toEqual({
      ok: true,
      state: withRevoked.nextState,
    });
  });

  it('fails closed on invalid ledger marker, multiple/missing/malformed json blocks, or broken JSON', () => {
    const valid = renderLedgerBody(makeHoldState());

    expect(parseLedgerBody(null)).toMatchObject({
      ok: false,
      code: 'INVALID_LEDGER_MARKER',
    });
    expect(parseLedgerBody(` ${valid}`)).toMatchObject({
      ok: false,
      code: 'INVALID_LEDGER_MARKER',
    });
    expect(
      parseLedgerBody('<!-- release-gate:state -->\nno json block'),
    ).toMatchObject({
      ok: false,
      code: 'INVALID_LEDGER_FORMAT',
    });
    expect(
      parseLedgerBody('<!-- release-gate:state -->\nprefix ```json\n{}\n```'),
    ).toMatchObject({
      ok: false,
      code: 'INVALID_LEDGER_FORMAT',
    });
    expect(
      parseLedgerBody('<!-- release-gate:state -->\n```json\n{}\n``` trailing'),
    ).toMatchObject({
      ok: false,
      code: 'INVALID_LEDGER_FORMAT',
    });
    expect(
      parseLedgerBody(`${valid}\n\n\`\`\`json\n{"extra":true}\n\`\`\``),
    ).toMatchObject({
      ok: false,
      code: 'INVALID_LEDGER_FORMAT',
    });
    expect(
      parseLedgerBody('<!-- release-gate:state -->\n```json\n{not-json}\n```'),
    ).toMatchObject({
      ok: false,
      code: 'INVALID_LEDGER_JSON',
    });
    expect(
      parseLedgerBody(
        '<!-- release-gate:state -->\n```json\n{"version":2}\n```',
      ),
    ).toMatchObject({
      ok: false,
      code: 'INVALID_LEDGER_SCHEMA',
    });
  });

  it('rejects malformed GateState schemas thoroughly', () => {
    const base = makeReleasedState();
    const approvedRes = applyGateCommand(base, {
      type: 'approve-release',
      actor: OWNER_A,
      timestamp: '2026-12-18T12:00:00Z',
      prNumber: 42,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      reason: '出荷可',
      decisionRecordUrl: DECISION_URL,
      evidenceRefs: [COMMENT_REF],
    });
    if (!approvedRes.ok) throw new Error(approvedRes.message);
    const activeApproval = approvedRes.nextState.approvals['42'];
    const revokedRes = applyGateCommand(approvedRes.nextState, {
      type: 'revoke-pr',
      actor: OWNER_A,
      timestamp: '2026-12-18T12:05:00Z',
      prNumber: 42,
      reason: '取り消し',
    });
    if (!revokedRes.ok) throw new Error(revokedRes.message);
    const revokedApproval = revokedRes.nextState.approvals['42'];

    const invalidStates: unknown[] = [
      null,
      [],
      { ...base, version: 2 },
      { ...base, generation: -1 },
      { ...base, generation: 1.5 },
      { ...base, releaseOwners: [] },
      { ...base, releaseOwners: [OWNER_A, OWNER_A] },
      { ...base, releaseOwners: [''] },
      { ...base, globalHold: null },
      { ...base, globalHold: { ...base.globalHold, active: 'no' } },
      { ...base, globalHold: { ...base.globalHold, generation: -1 } },
      { ...base, globalHold: { ...base.globalHold, reason: '' } },
      { ...base, globalHold: { ...base.globalHold, updatedAt: '' } },
      { ...base, globalHold: { ...base.globalHold, updatedBy: '' } },
      { ...base, globalHold: { ...base.globalHold, handoffRef: 123 } },
      {
        ...base,
        globalHold: { ...base.globalHold, active: true, handoffRef: '' },
      },
      { ...base, approvals: null },
      { ...base, approvals: [] },
      { ...approvedRes.nextState, approvals: { '42': null } },
      {
        ...approvedRes.nextState,
        approvals: { '42': { ...activeApproval, prNumber: 43 } },
      },
      {
        ...approvedRes.nextState,
        approvals: { '42': { ...activeApproval, mode: 'other' } },
      },
      {
        ...approvedRes.nextState,
        approvals: { '42': { ...activeApproval, status: 'pending' } },
      },
      {
        ...approvedRes.nextState,
        approvals: { '42': { ...activeApproval, generation: 99 } },
      },
      {
        ...approvedRes.nextState,
        approvals: { '42': { ...activeApproval, holdGeneration: 99 } },
      },
      {
        ...approvedRes.nextState,
        approvals: {
          '42': { ...activeApproval, acknowledgesDeployment: 'true' },
        },
      },
      {
        ...approvedRes.nextState,
        approvals: { '42': { ...activeApproval, handoffRef: 42 } },
      },
      {
        ...approvedRes.nextState,
        approvals: { '42': { ...activeApproval, evidenceRefs: 'bad' } },
      },
      {
        ...approvedRes.nextState,
        approvals: { '42': { ...activeApproval, baseSha: 'short' } },
      },
      {
        ...approvedRes.nextState,
        approvals: { '42': { ...activeApproval, headSha: 'short' } },
      },
      {
        ...approvedRes.nextState,
        approvals: { '42': { ...activeApproval, mergeCandidateSha: 'short' } },
      },
      {
        ...approvedRes.nextState,
        approvals: { '42': { ...activeApproval, approvedBy: '' } },
      },
      {
        ...approvedRes.nextState,
        approvals: { '42': { ...activeApproval, approvedAt: '' } },
      },
      {
        ...approvedRes.nextState,
        approvals: { '42': { ...activeApproval, reason: '' } },
      },
      {
        ...approvedRes.nextState,
        approvals: {
          '42': { ...activeApproval, decisionRecordUrl: 'http://bad' },
        },
      },
      {
        ...approvedRes.nextState,
        approvals: { '42': { ...activeApproval, evidenceRefs: [] } },
      },
      {
        ...approvedRes.nextState,
        approvals: {
          '42': { ...activeApproval, revokedAt: '2026-12-18T12:05:00Z' },
        },
      },
      {
        ...approvedRes.nextState,
        approvals: { '42': { ...activeApproval, revokedBy: OWNER_A } },
      },
      {
        ...approvedRes.nextState,
        approvals: { '42': { ...activeApproval, revocationReason: 'x' } },
      },
      {
        ...revokedRes.nextState,
        approvals: { '42': { ...revokedApproval, baseSha: 'not-40-hex' } },
      },
      {
        ...revokedRes.nextState,
        approvals: { '42': { ...revokedApproval, approvedBy: 123 } },
      },
      {
        ...revokedRes.nextState,
        approvals: { '42': { ...revokedApproval, approvedAt: 123 } },
      },
      {
        ...revokedRes.nextState,
        approvals: { '42': { ...revokedApproval, reason: 123 } },
      },
      {
        ...revokedRes.nextState,
        approvals: { '42': { ...revokedApproval, decisionRecordUrl: 123 } },
      },
      {
        ...revokedRes.nextState,
        approvals: {
          '42': {
            ...revokedApproval,
            evidenceRefs: [COMMENT_REF, { kind: 'x' }],
          },
        },
      },
      {
        ...approvedRes.nextState,
        approvals: {
          '42': {
            ...activeApproval,
            evidenceRefs: [COMMENT_REF, { kind: 'x' }],
          },
        },
      },
      { ...base, releaseOwners: [OWNER_A, ''] },
      {
        ...revokedRes.nextState,
        approvals: { '42': { ...revokedApproval, revokedAt: null } },
      },
      {
        ...revokedRes.nextState,
        approvals: { '42': { ...revokedApproval, revokedBy: null } },
      },
      {
        ...revokedRes.nextState,
        approvals: { '42': { ...revokedApproval, revocationReason: null } },
      },
    ];

    expect(invalidStates.length).toBeGreaterThan(35);
    for (const bad of invalidStates) {
      expect(validateGateState(bad).ok).toBe(false);
    }
    expect(
      validateGateState({
        ...base,
        generation: 0,
        globalHold: { ...base.globalHold, generation: 0 },
        approvals: {},
      }),
    ).toEqual({ ok: true });
    expect(validateGateState(approvedRes.nextState)).toEqual({ ok: true });
    expect(validateGateState(revokedRes.nextState)).toEqual({ ok: true });
  });

  it('filters ledger issues strictly by open state, non-PR, label, marker, and allowed author', () => {
    const state = makeHoldState();
    const allowed = allowedStateAuthors(state.releaseOwners);
    const validBot = makeLedgerIssue(state, {
      number: 100,
      labels: [{ name: 'triage' }, { name: 'release-gate' }],
    });
    const validOwnerStringLabel = makeLedgerIssue(state, {
      number: 101,
      user: { login: OWNER_A },
      labels: ['release-gate'],
    });
    const pullRequest = makeLedgerIssue(state, {
      number: 102,
      pull_request: { url: 'https://api.github.com/repos/org/repo/pulls/102' },
    });
    const closed = makeLedgerIssue(state, { number: 103, state: 'closed' });
    const wrongLabel = makeLedgerIssue(state, {
      number: 104,
      labels: [{ name: 'docs-sync' }],
    });
    const missingLabelsArray = makeLedgerIssue(state, {
      number: 108,
      labels: undefined as unknown as LedgerIssue['labels'],
    });
    const wrongMarker = makeLedgerIssue(state, {
      number: 105,
      body: 'not a ledger',
    });
    const untrustedAuthor = makeLedgerIssue(state, {
      number: 106,
      user: { login: OTHER_USER },
    });
    const nullUser = makeLedgerIssue(state, { number: 107, user: null });

    expect(
      findLedgerIssues(
        [
          validBot,
          validOwnerStringLabel,
          pullRequest,
          closed,
          wrongLabel,
          missingLabelsArray,
          wrongMarker,
          untrustedAuthor,
          nullUser,
        ],
        allowed,
      ).map((issue) => issue.number),
    ).toEqual([100, 101]);
  });

  it('resolves a single valid ledger and fails closed on 0, 2+, invalid body, or state author mismatch', () => {
    const state = makeHoldState();
    const allowed = allowedStateAuthors(state.releaseOwners);
    const issueA = makeLedgerIssue(state, { number: 100 });
    const issueB = makeLedgerIssue(state, { number: 101 });

    expect(resolveLedgerState([], allowed)).toMatchObject({
      ok: false,
      code: 'LEDGER_NOT_FOUND',
    });
    expect(resolveLedgerState([issueA, issueB], allowed)).toMatchObject({
      ok: false,
      code: 'MULTIPLE_LEDGERS',
      issueNumbers: [100, 101],
    });
    expect(
      resolveLedgerState(
        [
          makeLedgerIssue(state, {
            body: `${LEDGER_MARKER}\n\`\`\`json\n{\`\`\``,
          }),
        ],
        allowed,
      ),
    ).toMatchObject({
      ok: false,
      code: 'INVALID_LEDGER_FORMAT',
    });
    expect(
      resolveLedgerState(
        [makeLedgerIssue(state, { user: { login: OTHER_USER } })],
        [...allowed, OTHER_USER],
      ),
    ).toMatchObject({
      ok: false,
      code: 'UNAUTHORIZED_LEDGER_AUTHOR',
    });
    expect(resolveLedgerState([issueA], allowed)).toEqual({
      ok: true,
      issue: issueA,
      state,
    });
  });
});

describe('applyGateCommand state machine', () => {
  it('enforces state validity, releaseOwners authorization, timestamp, and command type', () => {
    const state = makeHoldState();

    expect(
      applyGateCommand({ ...state, version: 2 } as unknown as GateState, {
        type: 'hold-release',
        actor: OWNER_A,
        timestamp: '2026-12-18T11:00:00Z',
        reason: '解除',
      }),
    ).toMatchObject({ ok: false, code: 'INVALID_STATE' });

    expect(
      applyGateCommand(
        state,
        null as unknown as Parameters<typeof applyGateCommand>[1],
      ),
    ).toMatchObject({ ok: false, code: 'UNKNOWN_COMMAND' });

    expect(
      applyGateCommand(state, {
        type: 'hold-release',
        actor: OTHER_USER,
        timestamp: '2026-12-18T11:00:00Z',
        reason: '解除',
      }),
    ).toMatchObject({ ok: false, code: 'UNAUTHORIZED_ACTOR' });

    expect(
      applyGateCommand(state, {
        type: 'hold-release',
        actor: OWNER_A,
        timestamp: '   ',
        reason: '解除',
      }),
    ).toMatchObject({ ok: false, code: 'INVALID_TIMESTAMP' });

    expect(
      applyGateCommand(state, {
        type: 'noop',
        actor: OWNER_A,
        timestamp: '2026-12-18T11:00:00Z',
      } as unknown as Parameters<typeof applyGateCommand>[1]),
    ).toMatchObject({ ok: false, code: 'UNKNOWN_COMMAND' });
  });

  it('invalidates every active approval on hold-start while preserving non-active records', () => {
    const released = makeReleasedState();
    const approved1 = applyGateCommand(released, {
      type: 'approve-release',
      actor: OWNER_A,
      timestamp: '2026-12-18T11:10:00Z',
      prNumber: 42,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      reason: '通常承認',
      decisionRecordUrl: DECISION_URL,
      evidenceRefs: [COMMENT_REF],
    });
    if (!approved1.ok) throw new Error(approved1.message);

    const revoked2 = applyGateCommand(approved1.nextState, {
      type: 'revoke-pr',
      actor: OWNER_A,
      timestamp: '2026-12-18T11:15:00Z',
      prNumber: 43,
      reason: '事前取り消し',
    });
    if (!revoked2.ok) throw new Error(revoked2.message);

    const beforeSnapshot = JSON.stringify(revoked2.nextState);
    const held = applyGateCommand(revoked2.nextState, {
      type: 'hold-start',
      actor: OWNER_B,
      timestamp: '2026-12-18T11:20:00Z',
      reason: '  緊急停止  ',
      handoffRef: '  docs/incident-1.md  ',
    });
    expect(JSON.stringify(revoked2.nextState)).toBe(beforeSnapshot);
    expect(held.ok).toBe(true);
    if (!held.ok) return;

    expect(held.nextState.generation).toBe(revoked2.nextState.generation + 1);
    expect(held.nextState.globalHold).toEqual({
      active: true,
      generation: revoked2.nextState.globalHold.generation + 1,
      reason: '緊急停止',
      updatedAt: '2026-12-18T11:20:00Z',
      updatedBy: OWNER_B,
      handoffRef: 'docs/incident-1.md',
    });
    expect(held.nextState.approvals['42']).toMatchObject({
      status: 'invalidated',
      generation: held.nextState.generation,
      revokedAt: '2026-12-18T11:20:00Z',
      revokedBy: OWNER_B,
      revocationReason: 'global-hold-started',
    });
    expect(held.nextState.approvals['43']).toEqual(
      revoked2.nextState.approvals['43'],
    );
    expect(held.auditEntry).toEqual({
      type: 'hold-start',
      generation: held.nextState.generation,
      holdGeneration: held.nextState.globalHold.generation,
      actor: OWNER_B,
      timestamp: '2026-12-18T11:20:00Z',
      reason: '緊急停止',
      handoffRef: 'docs/incident-1.md',
      invalidatedPrNumbers: [42],
    });
  });

  it('rejects hold-start with missing reason or handoffRef', () => {
    const state = makeReleasedState();
    expect(
      applyGateCommand(state, {
        type: 'hold-start',
        actor: OWNER_A,
        timestamp: '2026-12-18T11:20:00Z',
        reason: '',
        handoffRef: 'docs/handoff.md',
      }),
    ).toMatchObject({ ok: false, code: 'REASON_REQUIRED' });

    expect(
      applyGateCommand(state, {
        type: 'hold-start',
        actor: OWNER_A,
        timestamp: '2026-12-18T11:20:00Z',
        reason: '停止',
        handoffRef: '   ',
      }),
    ).toMatchObject({ ok: false, code: 'HANDOFF_REF_REQUIRED' });
  });

  it('invalidates active early-merge approvals on hold-release so lifting hold never resurrects old approvals', () => {
    const hold = makeHoldState();
    const early = applyGateCommand(hold, {
      type: 'approve-early-merge',
      actor: OWNER_A,
      timestamp: '2026-12-18T10:10:00Z',
      prNumber: 42,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      reason: '緊急修正の先行反映',
      handoffRef: 'docs/handoff.md',
      acknowledgesDeployment: true,
      decisionRecordUrl: DECISION_URL,
      evidenceRefs: [COMMENT_REF],
    });
    if (!early.ok) throw new Error(early.message);

    const revokedOther = applyGateCommand(early.nextState, {
      type: 'revoke-pr',
      actor: OWNER_A,
      timestamp: '2026-12-18T10:15:00Z',
      prNumber: 44,
      reason: '却下済み',
    });
    if (!revokedOther.ok) throw new Error(revokedOther.message);

    expect(
      applyGateCommand(revokedOther.nextState, {
        type: 'hold-release',
        actor: OWNER_A,
        timestamp: '2026-12-18T10:20:00Z',
        reason: '   ',
      }),
    ).toMatchObject({ ok: false, code: 'REASON_REQUIRED' });

    const released = applyGateCommand(revokedOther.nextState, {
      type: 'hold-release',
      actor: OWNER_B,
      timestamp: '2026-12-18T10:20:00Z',
      reason: '  通常運用へ移行  ',
      handoffRef: '  docs/release-ready.md  ',
    });
    expect(released.ok).toBe(true);
    if (!released.ok) return;

    expect(released.nextState.globalHold).toEqual({
      active: false,
      generation: revokedOther.nextState.globalHold.generation + 1,
      reason: '通常運用へ移行',
      updatedAt: '2026-12-18T10:20:00Z',
      updatedBy: OWNER_B,
      handoffRef: 'docs/release-ready.md',
    });
    expect(released.nextState.approvals['42']).toMatchObject({
      status: 'invalidated',
      revocationReason: 'global-hold-released',
      generation: released.nextState.generation,
    });
    expect(released.nextState.approvals['44']).toEqual(
      revokedOther.nextState.approvals['44'],
    );
    expect(released.auditEntry.invalidatedPrNumbers).toEqual([42]);
  });

  it('enforces all approve-release preconditions and records release approvals', () => {
    const holdState = makeHoldState();
    const baseCmd = {
      type: 'approve-release' as const,
      actor: OWNER_A,
      timestamp: '2026-12-18T12:00:00Z',
      prNumber: 42,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      reason: '  全確認完了  ',
      handoffRef: '  docs/release.md  ',
      acknowledgesDeployment: true,
      decisionRecordUrl: DECISION_URL,
      evidenceRefs: [COMMENT_REF, URL_REF],
    };

    expect(applyGateCommand(holdState, baseCmd)).toMatchObject({
      ok: false,
      code: 'GLOBAL_HOLD_ACTIVE',
    });

    const releasedState = makeReleasedState();
    const badCases: Array<[string, Partial<typeof baseCmd>, string]> = [
      ['non-positive prNumber', { prNumber: 0 }, 'INVALID_PR_NUMBER'],
      ['invalid baseSha', { baseSha: 'short' }, 'INVALID_BASE_SHA'],
      ['invalid headSha', { headSha: 'short' }, 'INVALID_HEAD_SHA'],
      [
        'invalid mergeCandidateSha',
        { mergeCandidateSha: 'short' },
        'INVALID_MERGE_CANDIDATE_SHA',
      ],
      ['blank reason', { reason: '' }, 'REASON_REQUIRED'],
      [
        'invalid decisionRecordUrl',
        { decisionRecordUrl: 'http://example.com' },
        'INVALID_DECISION_RECORD_URL',
      ],
      ['empty evidenceRefs', { evidenceRefs: [] }, 'INVALID_EVIDENCE_REFS'],
      [
        'malformed evidenceRef',
        { evidenceRefs: [{ ...URL_REF, reuseReason: '' }] },
        'INVALID_EVIDENCE_REFS',
      ],
    ];
    for (const [, patch, code] of badCases) {
      expect(
        applyGateCommand(releasedState, { ...baseCmd, ...patch }),
      ).toMatchObject({
        ok: false,
        code,
      });
    }

    const okRes = applyGateCommand(releasedState, {
      ...baseCmd,
      evidenceRefs: [COMMENT_REF, { ...URL_REF, expired: false }],
    });
    expect(okRes.ok).toBe(true);
    if (!okRes.ok) return;

    expect(okRes.nextState.generation).toBe(releasedState.generation + 1);
    expect(okRes.nextState.approvals['42']).toEqual({
      prNumber: 42,
      mode: 'release',
      status: 'active',
      generation: releasedState.generation + 1,
      holdGeneration: releasedState.globalHold.generation,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      approvedBy: OWNER_A,
      approvedAt: '2026-12-18T12:00:00Z',
      reason: '全確認完了',
      handoffRef: 'docs/release.md',
      acknowledgesDeployment: true,
      decisionRecordUrl: DECISION_URL,
      evidenceRefs: [COMMENT_REF, { ...URL_REF, expired: false }],
      revokedAt: null,
      revokedBy: null,
      revocationReason: null,
    });
    expect(okRes.auditEntry).toEqual({
      type: 'approve-release',
      generation: releasedState.generation + 1,
      holdGeneration: releasedState.globalHold.generation,
      actor: OWNER_A,
      timestamp: '2026-12-18T12:00:00Z',
      reason: '全確認完了',
      prNumber: 42,
    });

    expect(
      applyGateCommand(releasedState, {
        ...baseCmd,
        evidenceRefs: [COMMENT_REF, { ...URL_REF, reuseReason: '' }],
      }),
    ).toMatchObject({ ok: false, code: 'INVALID_EVIDENCE_REFS' });

    const withoutOptional = applyGateCommand(releasedState, {
      ...baseCmd,
      handoffRef: undefined,
      acknowledgesDeployment: undefined,
      evidenceRefs: [
        {
          kind: 'issue-comment',
          commentId: 701,
          evidenceIds: ['EV-01'],
          url: COMMENT_URL,
        },
        URL_REF,
      ],
    });
    expect(withoutOptional.ok).toBe(true);
    if (withoutOptional.ok) {
      expect(withoutOptional.nextState.approvals['42'].handoffRef).toBe('');
      expect(
        withoutOptional.nextState.approvals['42'].acknowledgesDeployment,
      ).toBe(false);
      expect(withoutOptional.nextState.approvals['42'].evidenceRefs).toEqual([
        {
          kind: 'issue-comment',
          commentId: 701,
          evidenceIds: ['EV-01'],
          url: COMMENT_URL,
        },
        URL_REF,
      ]);
    }
  });

  it('enforces all approve-early-merge preconditions while keeping globalHold active', () => {
    const releasedState = makeReleasedState();
    const baseCmd = {
      type: 'approve-early-merge' as const,
      actor: OWNER_A,
      timestamp: '2026-12-18T10:30:00Z',
      prNumber: 42,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      reason: '  障害対応の先行マージ  ',
      handoffRef: '  docs/handoff.md  ',
      acknowledgesDeployment: true,
      decisionRecordUrl: DECISION_URL,
      evidenceRefs: [COMMENT_REF] as EvidenceRef[],
    };

    expect(applyGateCommand(releasedState, baseCmd)).toMatchObject({
      ok: false,
      code: 'GLOBAL_HOLD_NOT_ACTIVE',
    });

    const holdState = makeHoldState();
    const badCases: Array<[Partial<typeof baseCmd>, string]> = [
      [{ prNumber: 0 }, 'INVALID_PR_NUMBER'],
      [{ baseSha: 'short' }, 'INVALID_BASE_SHA'],
      [{ headSha: 'short' }, 'INVALID_HEAD_SHA'],
      [{ mergeCandidateSha: 'short' }, 'INVALID_MERGE_CANDIDATE_SHA'],
      [{ reason: '' }, 'REASON_REQUIRED'],
      [{ handoffRef: '   ' }, 'HANDOFF_REF_REQUIRED'],
      [{ acknowledgesDeployment: false }, 'DEPLOYMENT_ACK_REQUIRED'],
      [
        { decisionRecordUrl: 'ftp://example.com' },
        'INVALID_DECISION_RECORD_URL',
      ],
      [{ evidenceRefs: [] }, 'INVALID_EVIDENCE_REFS'],
      [
        { evidenceRefs: [COMMENT_REF, { ...URL_REF, reuseReason: '' }] },
        'INVALID_EVIDENCE_REFS',
      ],
    ];
    for (const [patch, code] of badCases) {
      expect(
        applyGateCommand(holdState, { ...baseCmd, ...patch }),
      ).toMatchObject({ ok: false, code });
    }

    const okRes = applyGateCommand(holdState, baseCmd);
    expect(okRes.ok).toBe(true);
    if (!okRes.ok) return;

    expect(okRes.nextState.globalHold).toEqual(holdState.globalHold);
    expect(okRes.nextState.generation).toBe(holdState.generation + 1);
    expect(okRes.nextState.approvals['42']).toMatchObject({
      mode: 'early-merge',
      status: 'active',
      holdGeneration: holdState.globalHold.generation,
      acknowledgesDeployment: true,
      reason: '障害対応の先行マージ',
      handoffRef: 'docs/handoff.md',
    });
    expect(okRes.auditEntry).toEqual({
      type: 'approve-early-merge',
      generation: holdState.generation + 1,
      holdGeneration: holdState.globalHold.generation,
      actor: OWNER_A,
      timestamp: '2026-12-18T10:30:00Z',
      reason: '障害対応の先行マージ',
      handoffRef: 'docs/handoff.md',
      prNumber: 42,
    });
  });

  it('fences delayed workers by bumping generation on revoke-pr even without prior approval', () => {
    const holdState = makeHoldState();

    expect(
      applyGateCommand(holdState, {
        type: 'revoke-pr',
        actor: OWNER_A,
        timestamp: '2026-12-18T10:35:00Z',
        prNumber: 0,
        reason: '中止',
      }),
    ).toMatchObject({ ok: false, code: 'INVALID_PR_NUMBER' });

    expect(
      applyGateCommand(holdState, {
        type: 'revoke-pr',
        actor: OWNER_A,
        timestamp: '2026-12-18T10:35:00Z',
        prNumber: 77,
        reason: '   ',
      }),
    ).toMatchObject({ ok: false, code: 'REASON_REQUIRED' });

    const revokedDuringHold = applyGateCommand(holdState, {
      type: 'revoke-pr',
      actor: OWNER_A,
      timestamp: '2026-12-18T10:35:00Z',
      prNumber: 77,
      reason: '  事前取り消し  ',
    });
    expect(revokedDuringHold.ok).toBe(true);
    if (!revokedDuringHold.ok) return;

    expect(revokedDuringHold.nextState.generation).toBe(
      holdState.generation + 1,
    );
    expect(revokedDuringHold.nextState.approvals['77']).toEqual({
      prNumber: 77,
      mode: 'early-merge',
      status: 'revoked',
      generation: holdState.generation + 1,
      holdGeneration: holdState.globalHold.generation,
      baseSha: '',
      headSha: '',
      mergeCandidateSha: '',
      approvedBy: '',
      approvedAt: '',
      reason: '',
      handoffRef: '',
      acknowledgesDeployment: false,
      decisionRecordUrl: '',
      evidenceRefs: [],
      revokedAt: '2026-12-18T10:35:00Z',
      revokedBy: OWNER_A,
      revocationReason: '事前取り消し',
    });
    expect(revokedDuringHold.auditEntry).toEqual({
      type: 'revoke-pr',
      generation: holdState.generation + 1,
      holdGeneration: holdState.globalHold.generation,
      actor: OWNER_A,
      timestamp: '2026-12-18T10:35:00Z',
      reason: '事前取り消し',
      prNumber: 77,
    });
    expect(validateGateState(revokedDuringHold.nextState)).toEqual({
      ok: true,
    });

    const approved = applyGateCommand(makeReleasedState(), {
      type: 'approve-release',
      actor: OWNER_A,
      timestamp: '2026-12-18T11:30:00Z',
      prNumber: 88,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      reason: '承認済み',
      decisionRecordUrl: DECISION_URL,
      evidenceRefs: [COMMENT_REF],
    });
    if (!approved.ok) throw new Error(approved.message);
    const revokedExisting = applyGateCommand(approved.nextState, {
      type: 'revoke-pr',
      actor: OWNER_B,
      timestamp: '2026-12-18T11:35:00Z',
      prNumber: 88,
      reason: '既存承認の取り消し',
    });
    expect(revokedExisting.ok).toBe(true);
    if (revokedExisting.ok) {
      expect(revokedExisting.nextState.approvals['88']).toMatchObject({
        status: 'revoked',
        baseSha: BASE_SHA_1,
        headSha: HEAD_SHA_1,
        mergeCandidateSha: CAND_SHA_1,
        approvedBy: OWNER_A,
        revokedBy: OWNER_B,
        revocationReason: '既存承認の取り消し',
      });
    }

    const revokedOutsideHold = applyGateCommand(makeReleasedState(), {
      type: 'revoke-pr',
      actor: OWNER_A,
      timestamp: '2026-12-18T11:35:00Z',
      prNumber: 89,
      reason: '保留外取り消し',
    });
    expect(revokedOutsideHold.ok).toBe(true);
    if (revokedOutsideHold.ok) {
      expect(revokedOutsideHold.nextState.approvals['89'].mode).toBe('release');
    }
  });

  it('invalidates only active approvals with invalidate-pr', () => {
    const released = makeReleasedState();

    expect(
      applyGateCommand(released, {
        type: 'invalidate-pr',
        actor: OWNER_A,
        timestamp: '2026-12-18T12:10:00Z',
        prNumber: 0,
        reason: 'base 更新',
      }),
    ).toMatchObject({ ok: false, code: 'INVALID_PR_NUMBER' });

    expect(
      applyGateCommand(released, {
        type: 'invalidate-pr',
        actor: OWNER_A,
        timestamp: '2026-12-18T12:10:00Z',
        prNumber: 42,
        reason: '',
      }),
    ).toMatchObject({ ok: false, code: 'REASON_REQUIRED' });

    expect(
      applyGateCommand(released, {
        type: 'invalidate-pr',
        actor: OWNER_A,
        timestamp: '2026-12-18T12:10:00Z',
        prNumber: 42,
        reason: 'base 更新',
      }),
    ).toMatchObject({ ok: false, code: 'NO_ACTIVE_APPROVAL' });

    const approved = applyGateCommand(released, {
      type: 'approve-release',
      actor: OWNER_A,
      timestamp: '2026-12-18T12:00:00Z',
      prNumber: 42,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      reason: '承認',
      decisionRecordUrl: DECISION_URL,
      evidenceRefs: [COMMENT_REF],
    });
    if (!approved.ok) throw new Error(approved.message);

    const invalidated = applyGateCommand(approved.nextState, {
      type: 'invalidate-pr',
      actor: OWNER_B,
      timestamp: '2026-12-18T12:10:00Z',
      prNumber: 42,
      reason: '  head SHA 変更  ',
    });
    expect(invalidated.ok).toBe(true);
    if (!invalidated.ok) return;

    expect(invalidated.nextState.generation).toBe(
      approved.nextState.generation + 1,
    );
    expect(invalidated.nextState.approvals['42']).toMatchObject({
      status: 'invalidated',
      revokedBy: OWNER_B,
      revokedAt: '2026-12-18T12:10:00Z',
      revocationReason: 'head SHA 変更',
    });
    expect(invalidated.auditEntry).toEqual({
      type: 'invalidate-pr',
      generation: approved.nextState.generation + 1,
      holdGeneration: approved.nextState.globalHold.generation,
      actor: OWNER_B,
      timestamp: '2026-12-18T12:10:00Z',
      reason: 'head SHA 変更',
      prNumber: 42,
    });

    expect(
      applyGateCommand(invalidated.nextState, {
        type: 'invalidate-pr',
        actor: OWNER_B,
        timestamp: '2026-12-18T12:15:00Z',
        prNumber: 42,
        reason: '再失効',
      }),
    ).toMatchObject({ ok: false, code: 'NO_ACTIVE_APPROVAL' });
  });
});

describe('verifyEvidenceRefs', () => {
  it('passes for valid issue-comment and independent-url references and ignores unrelated comments', () => {
    expect(
      verifyEvidenceRefs(
        [COMMENT_REF, URL_REF],
        [VALID_COMMENT, UNRELATED_COMMENT],
        [OWNER_A, OWNER_B],
      ),
    ).toEqual({ ok: true });

    expect(
      verifyEvidenceRefs([COMMENT_REF, URL_REF], [VALID_COMMENT], [OWNER_A]),
    ).toEqual({ ok: true });
    expect(
      verifyEvidenceRefs(
        [COMMENT_REF],
        [VALID_COMMENT, { ...UNRELATED_COMMENT, body: '' }],
        [OWNER_A],
      ),
    ).toEqual({ ok: true });
  });

  it('rejects empty/malformed refs, missing comments, unauthorized/bot authors, placeholders, missing IDs, and expired evidence', () => {
    expect(verifyEvidenceRefs([], [VALID_COMMENT], [OWNER_A])).toMatchObject({
      ok: false,
      code: 'EVIDENCE_MISSING',
    });

    expect(
      verifyEvidenceRefs(
        [{ ...URL_REF, reuseReason: '' }],
        [VALID_COMMENT],
        [OWNER_A],
      ),
    ).toMatchObject({ ok: false, code: 'EVIDENCE_MISSING' });

    expect(
      verifyEvidenceRefs([COMMENT_REF], [UNRELATED_COMMENT], [OWNER_A]),
    ).toMatchObject({ ok: false, code: 'EVIDENCE_COMMENT_MISSING' });

    for (const user of [
      { login: OWNER_A, type: 'Bot' },
      { login: 'my-app[bot]', type: 'User' },
      null,
      { login: OTHER_USER, type: 'User' },
      { login: OWNER_B, type: 'User' },
    ]) {
      expect(
        verifyEvidenceRefs(
          [COMMENT_REF],
          [{ ...VALID_COMMENT, user }],
          [OWNER_A, OWNER_B, 'my-app[bot]'],
        ),
      ).toMatchObject({ ok: false, code: 'EVIDENCE_UNAUTHORIZED_AUTHOR' });
    }

    const refWithoutAuthor: EvidenceRef = {
      kind: 'issue-comment',
      commentId: 701,
      evidenceIds: ['EV-01'],
      url: COMMENT_URL,
    };
    expect(
      verifyEvidenceRefs(
        [refWithoutAuthor],
        [{ ...VALID_COMMENT, user: { login: '[bot]human', type: 'User' } }],
        [OWNER_A, '[bot]human'],
      ),
    ).toEqual({ ok: true });

    expect(
      verifyEvidenceRefs(
        [COMMENT_REF],
        [
          {
            ...VALID_COMMENT,
            body: '<!-- note 1 -->検証 EV-01: TBD 残課題なし<!-- note 2 --> EV-02 ... - ok',
          },
        ],
        [OWNER_A],
      ),
    ).toEqual({ ok: true });

    for (const body of [
      '',
      '   ',
      '<!-- EV-01 EV-02 -->',
      '<!-- first --><!-- EV-01 EV-02 -->',
      '  TBD  ',
      'tbd',
      '...',
      '---',
      '確認中',
      '検証完了: EV-01 のみ記載',
      null as unknown as string,
    ]) {
      expect(
        verifyEvidenceRefs(
          [COMMENT_REF],
          [{ ...VALID_COMMENT, body }],
          [OWNER_A],
        ),
      ).toMatchObject({ ok: false, code: 'EVIDENCE_MISSING' });
    }

    expect(
      verifyEvidenceRefs(
        [COMMENT_REF],
        [
          {
            ...VALID_COMMENT,
            body: `<!-- release-gate:evidence-expired EV-02 -->\n${VALID_COMMENT.body}`,
          },
        ],
        [OWNER_A],
      ),
    ).toMatchObject({ ok: false, code: 'EVIDENCE_EXPIRED' });

    expect(
      verifyEvidenceRefs(
        [COMMENT_REF],
        [{ ...VALID_COMMENT, expiredEvidenceIds: ['EV-01'] }],
        [OWNER_A],
      ),
    ).toMatchObject({ ok: false, code: 'EVIDENCE_EXPIRED' });

    expect(
      verifyEvidenceRefs([{ ...URL_REF, expired: true }], [], [OWNER_A]),
    ).toMatchObject({ ok: false, code: 'EVIDENCE_EXPIRED' });
  });
});

describe('evaluatePrGate', () => {
  function approvedReleaseState() {
    const res = applyGateCommand(makeReleasedState(), {
      type: 'approve-release',
      actor: OWNER_A,
      timestamp: '2026-12-18T12:00:00Z',
      prNumber: 42,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      reason: '出荷可',
      decisionRecordUrl: DECISION_URL,
      evidenceRefs: [COMMENT_REF, URL_REF],
    });
    if (!res.ok) throw new Error(res.message);
    return res.nextState;
  }

  function approvedEarlyMergeState() {
    const res = applyGateCommand(makeHoldState(), {
      type: 'approve-early-merge',
      actor: OWNER_A,
      timestamp: '2026-12-18T10:30:00Z',
      prNumber: 42,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      reason: '先行マージ可',
      handoffRef: 'docs/handoff.md',
      acknowledgesDeployment: true,
      decisionRecordUrl: DECISION_URL,
      evidenceRefs: [COMMENT_REF],
    });
    if (!res.ok) throw new Error(res.message);
    return res.nextState;
  }

  it('allows a matching release approval and formats a <=140 char description', () => {
    const state = approvedReleaseState();
    const res = evaluatePrGate({
      state,
      pr: makePr(),
      comments: [VALID_COMMENT, UNRELATED_COMMENT],
      allowedEvidenceAuthors: [OWNER_A],
      expectedGeneration: state.generation,
    });

    expect(res).toEqual({
      allowed: true,
      commitState: 'success',
      code: 'APPROVED_RELEASE',
      description: `gen=${state.generation} release base=${BASE_SHA_1.slice(0, 7)} cand=${CAND_SHA_1.slice(0, 7)}`,
      skipPublish: false,
      alreadyMerged: false,
      generation: state.generation,
      mode: 'release',
    });
    expect(res.description.length).toBeLessThanOrEqual(
      COMMIT_STATUS_DESCRIPTION_LIMIT,
    );
  });

  it('allows a matching early-merge approval while globalHold is active', () => {
    const state = approvedEarlyMergeState();
    const res = evaluatePrGate({
      state,
      pr: makePr({ mergeable: null }),
      comments: [VALID_COMMENT],
      allowedEvidenceAuthors: [OWNER_A],
    });

    expect(res).toEqual({
      allowed: true,
      commitState: 'success',
      code: 'APPROVED_EARLY_MERGE',
      description: `gen=${state.generation} early-merge base=${BASE_SHA_1.slice(0, 7)} cand=${CAND_SHA_1.slice(0, 7)}`,
      skipPublish: false,
      alreadyMerged: false,
      generation: state.generation,
      mode: 'early-merge',
    });
  });

  it('fails closed on missing state, stale generation, closed/merged PR, and unavailable merge candidate', () => {
    const state = approvedReleaseState();

    expect(
      evaluatePrGate({
        state: null,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
      }),
    ).toMatchObject({
      allowed: false,
      commitState: 'failure',
      code: 'STATE_UNAVAILABLE',
      skipPublish: false,
    });

    expect(
      evaluatePrGate({
        state,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        expectedGeneration: state.generation - 1,
      }),
    ).toMatchObject({
      allowed: false,
      commitState: 'failure',
      code: 'STALE_GENERATION',
      skipPublish: true,
    });

    expect(
      evaluatePrGate({
        state,
        pr: makePr({ state: 'closed', merged: false }),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
      }),
    ).toMatchObject({
      allowed: false,
      commitState: 'failure',
      code: 'PR_ALREADY_MERGED_OR_CLOSED',
      alreadyMerged: false,
    });

    expect(
      evaluatePrGate({
        state,
        pr: makePr({ state: 'closed', merged: true }),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
      }),
    ).toMatchObject({
      allowed: false,
      commitState: 'failure',
      code: 'PR_ALREADY_MERGED_OR_CLOSED',
      alreadyMerged: true,
    });

    for (const prPatch of [
      { baseSha: null },
      { headSha: 'short' },
      { mergeCandidateSha: null },
      { mergeable: false },
    ]) {
      expect(
        evaluatePrGate({
          state,
          pr: makePr(prPatch),
          comments: [VALID_COMMENT],
          allowedEvidenceAuthors: [OWNER_A],
        }),
      ).toMatchObject({
        allowed: false,
        commitState: 'failure',
        code: 'MERGE_CANDIDATE_UNAVAILABLE',
      });
    }
  });

  it('distinguishes missing, revoked, invalidated, hold-blocked, stale-hold, and wrong-mode approvals', () => {
    const released = makeReleasedState();
    expect(
      evaluatePrGate({
        state: released,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
      }),
    ).toMatchObject({ allowed: false, code: 'NO_ACTIVE_APPROVAL' });

    const approved = approvedReleaseState();
    const revoked = applyGateCommand(approved, {
      type: 'revoke-pr',
      actor: OWNER_A,
      timestamp: '2026-12-18T12:05:00Z',
      prNumber: 42,
      reason: '取り消し',
    });
    if (!revoked.ok) throw new Error(revoked.message);
    expect(
      evaluatePrGate({
        state: revoked.nextState,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
      }),
    ).toMatchObject({ allowed: false, code: 'APPROVAL_REVOKED' });

    const invalidated = applyGateCommand(approved, {
      type: 'invalidate-pr',
      actor: OWNER_A,
      timestamp: '2026-12-18T12:05:00Z',
      prNumber: 42,
      reason: '失効',
    });
    if (!invalidated.ok) throw new Error(invalidated.message);
    expect(
      evaluatePrGate({
        state: invalidated.nextState,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
      }),
    ).toMatchObject({ allowed: false, code: 'APPROVAL_INVALIDATED' });

    const craftedHoldWithRelease: GateState = {
      ...approved,
      globalHold: {
        ...approved.globalHold,
        active: true,
        handoffRef: 'docs/handoff.md',
      },
      approvals: {
        '42': {
          ...(approved.approvals['42'] as ApprovalRecord),
          acknowledgesDeployment: true,
          handoffRef: 'docs/handoff.md',
        },
      },
    };
    expect(
      evaluatePrGate({
        state: craftedHoldWithRelease,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
      }),
    ).toMatchObject({ allowed: false, code: 'BLOCKED_BY_GLOBAL_HOLD' });

    const early = approvedEarlyMergeState();
    const craftedStaleEarly: GateState = {
      ...early,
      globalHold: {
        ...early.globalHold,
        generation: early.globalHold.generation + 1,
      },
    };
    expect(
      evaluatePrGate({
        state: craftedStaleEarly,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
      }),
    ).toMatchObject({ allowed: false, code: 'STALE_HOLD_GENERATION' });

    const craftedUnackedEarly: GateState = {
      ...early,
      approvals: {
        '42': {
          ...(early.approvals['42'] as ApprovalRecord),
          acknowledgesDeployment: false,
        },
      },
    };
    expect(
      evaluatePrGate({
        state: craftedUnackedEarly,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
      }),
    ).toMatchObject({ allowed: false, code: 'BLOCKED_BY_GLOBAL_HOLD' });

    const craftedNoHandoffEarly: GateState = {
      ...early,
      approvals: {
        '42': {
          ...(early.approvals['42'] as ApprovalRecord),
          handoffRef: '',
        },
      },
    };
    expect(
      evaluatePrGate({
        state: craftedNoHandoffEarly,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
      }),
    ).toMatchObject({ allowed: false, code: 'BLOCKED_BY_GLOBAL_HOLD' });

    const craftedEarlyOutsideHold: GateState = {
      ...early,
      globalHold: { ...early.globalHold, active: false },
    };
    expect(
      evaluatePrGate({
        state: craftedEarlyOutsideHold,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
      }),
    ).toMatchObject({ allowed: false, code: 'INVALID_APPROVAL_MODE' });

    const craftedStaleRelease: GateState = {
      ...approved,
      globalHold: {
        ...approved.globalHold,
        generation: approved.globalHold.generation + 1,
      },
    };
    expect(
      evaluatePrGate({
        state: craftedStaleRelease,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
      }),
    ).toMatchObject({ allowed: false, code: 'STALE_HOLD_GENERATION' });
  });

  it('rejects baseSha, headSha, mergeCandidateSha mismatches and evidence failures individually', () => {
    const state = approvedReleaseState();

    expect(
      evaluatePrGate({
        state,
        pr: makePr({ baseSha: BASE_SHA_2 }),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
      }),
    ).toMatchObject({
      allowed: false,
      code: 'BASE_SHA_MISMATCH',
      description: `BASE_SHA_MISMATCH: approved=${BASE_SHA_1.slice(0, 7)} live=${BASE_SHA_2.slice(0, 7)}`,
    });

    expect(
      evaluatePrGate({
        state,
        pr: makePr({ headSha: HEAD_SHA_2 }),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
      }),
    ).toMatchObject({
      allowed: false,
      code: 'HEAD_SHA_MISMATCH',
      description: `HEAD_SHA_MISMATCH: approved=${HEAD_SHA_1.slice(0, 7)} live=${HEAD_SHA_2.slice(0, 7)}`,
    });

    expect(
      evaluatePrGate({
        state,
        pr: makePr({ mergeCandidateSha: CAND_SHA_2 }),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
      }),
    ).toMatchObject({
      allowed: false,
      code: 'MERGE_CANDIDATE_MISMATCH',
      description: `MERGE_CANDIDATE_MISMATCH: approved=${CAND_SHA_1.slice(0, 7)} live=${CAND_SHA_2.slice(0, 7)}`,
    });

    expect(
      evaluatePrGate({
        state,
        pr: null,
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
      }),
    ).toMatchObject({
      allowed: false,
      code: 'PR_ALREADY_MERGED_OR_CLOSED',
      alreadyMerged: false,
      description: 'PR_ALREADY_MERGED_OR_CLOSED: PR は open ではありません',
    });

    expect(
      evaluatePrGate({
        state,
        pr: makePr({ state: 'open', merged: true }),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
      }),
    ).toMatchObject({
      allowed: false,
      code: 'PR_ALREADY_MERGED_OR_CLOSED',
      alreadyMerged: true,
      description: 'PR_ALREADY_MERGED_OR_CLOSED: PR はマージ済みです',
    });

    expect(
      evaluatePrGate({
        state,
        pr: makePr(),
        comments: [],
        allowedEvidenceAuthors: [OWNER_A],
      }),
    ).toMatchObject({ allowed: false, code: 'EVIDENCE_COMMENT_MISSING' });
  });

  it('enforces end-to-end hold, early-merge, release, base advance, hold-start, and stale-worker fencing', () => {
    let state = makeHoldState();
    const early = applyGateCommand(state, {
      type: 'approve-early-merge',
      actor: OWNER_A,
      timestamp: '2026-12-18T10:10:00Z',
      prNumber: 42,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      reason: '先行反映',
      handoffRef: 'docs/handoff.md',
      acknowledgesDeployment: true,
      decisionRecordUrl: DECISION_URL,
      evidenceRefs: [COMMENT_REF],
    });
    if (!early.ok) throw new Error(early.message);
    state = early.nextState;

    expect(
      evaluatePrGate({
        state,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
      }).code,
    ).toBe('APPROVED_EARLY_MERGE');

    const released = applyGateCommand(state, {
      type: 'hold-release',
      actor: OWNER_A,
      timestamp: '2026-12-18T11:00:00Z',
      reason: '保留解除',
    });
    if (!released.ok) throw new Error(released.message);
    state = released.nextState;

    expect(
      evaluatePrGate({
        state,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
      }).code,
    ).toBe('APPROVAL_INVALIDATED');

    const approved = applyGateCommand(state, {
      type: 'approve-release',
      actor: OWNER_B,
      timestamp: '2026-12-18T11:10:00Z',
      prNumber: 42,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      reason: '本番公開承認',
      decisionRecordUrl: DECISION_URL,
      evidenceRefs: [COMMENT_REF],
    });
    if (!approved.ok) throw new Error(approved.message);
    state = approved.nextState;
    const approvedGen = state.generation;

    expect(
      evaluatePrGate({
        state,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        expectedGeneration: approvedGen,
      }).code,
    ).toBe('APPROVED_RELEASE');

    expect(
      evaluatePrGate({
        state,
        pr: makePr({ baseSha: BASE_SHA_2, mergeCandidateSha: CAND_SHA_2 }),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
      }).code,
    ).toBe('BASE_SHA_MISMATCH');

    const reheld = applyGateCommand(state, {
      type: 'hold-start',
      actor: OWNER_A,
      timestamp: '2026-12-18T11:20:00Z',
      reason: '障害検知',
      handoffRef: 'docs/incident.md',
    });
    if (!reheld.ok) throw new Error(reheld.message);
    state = reheld.nextState;

    expect(
      evaluatePrGate({
        state,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        expectedGeneration: approvedGen,
      }),
    ).toMatchObject({
      allowed: false,
      code: 'STALE_GENERATION',
      skipPublish: true,
    });
  });
});

describe('buildRevocationAudit and audit comment renderers', () => {
  it('distinguishes rejected-confirmed, already-merged, and rejection-unconfirmed outcomes', () => {
    expect(
      buildRevocationAudit({
        pr: { number: 42, merged: false },
        requestedAt: '2026-12-18T12:00:00Z',
        rejectedConfirmedAt: '2026-12-18T12:00:04Z',
        observedStatus: {
          state: 'pending',
          statuses: [
            { context: 'check', state: 'success' },
            { context: 'release-gate', state: 'failure' },
          ],
        },
      }),
    ).toEqual({
      outcome: 'rejected-confirmed',
      prNumber: 42,
      requestedAt: '2026-12-18T12:00:00Z',
      rejectedConfirmedAt: '2026-12-18T12:00:04Z',
      alreadyMerged: false,
      mergeCommitSha: null,
      mergedAt: null,
      postDeployFollowUpRequired: false,
      observedState: 'failure',
    });

    expect(
      buildRevocationAudit({
        pr: { number: 42, merged: false },
        requestedAt: '2026-12-18T12:00:00Z',
        rejectedConfirmedAt: '2026-12-18T12:00:04Z',
        observedStatus: { state: 'failure' },
      }),
    ).toMatchObject({
      outcome: 'rejected-confirmed',
      observedState: 'failure',
    });

    expect(
      buildRevocationAudit({
        pr: { number: 42, merged: false },
        requestedAt: '2026-12-18T12:00:00Z',
        rejectedConfirmedAt: '2026-12-18T12:00:04Z',
        observedStatus: { context: 'release-gate', state: 'failure' },
      }),
    ).toMatchObject({
      outcome: 'rejected-confirmed',
      observedState: 'failure',
    });

    const alreadyMerged = buildRevocationAudit({
      pr: {
        number: 42,
        merged: true,
        mergeCommitSha: MERGE_COMMIT_SHA,
        mergedAt: '2026-12-18T12:00:01Z',
      },
      requestedAt: '2026-12-18T12:00:00Z',
      rejectedConfirmedAt: '2026-12-18T12:00:04Z',
      observedStatus: { context: 'release-gate', state: 'success' },
    });
    expect(alreadyMerged).toEqual({
      outcome: 'already-merged',
      prNumber: 42,
      requestedAt: '2026-12-18T12:00:00Z',
      rejectedConfirmedAt: null,
      alreadyMerged: true,
      mergeCommitSha: MERGE_COMMIT_SHA,
      mergedAt: '2026-12-18T12:00:01Z',
      postDeployFollowUpRequired: true,
      observedState: 'success',
    });

    expect(
      buildRevocationAudit({
        pr: { number: 42, merged: false },
        requestedAt: '2026-12-18T12:00:00Z',
        rejectedConfirmedAt: '2026-12-18T12:00:04Z',
        observedStatus: { context: 'release-gate', state: 'success' },
      }),
    ).toEqual({
      outcome: 'rejection-unconfirmed',
      prNumber: 42,
      requestedAt: '2026-12-18T12:00:00Z',
      rejectedConfirmedAt: null,
      alreadyMerged: false,
      mergeCommitSha: null,
      mergedAt: null,
      postDeployFollowUpRequired: false,
      observedState: 'success',
    });

    expect(
      buildRevocationAudit({
        pr: { number: 42, merged: false },
        requestedAt: '2026-12-18T12:00:00Z',
        rejectedConfirmedAt: '2026-12-18T12:00:04Z',
        observedStatus: { context: 'other-check', state: 'failure' },
      }),
    ).toMatchObject({
      outcome: 'rejection-unconfirmed',
      observedState: null,
    });

    expect(
      buildRevocationAudit({
        pr: { number: 42, merged: false },
        requestedAt: '2026-12-18T12:00:00Z',
        rejectedConfirmedAt: null,
        observedStatus: { context: 'release-gate', state: 'failure' },
      }),
    ).toMatchObject({
      outcome: 'rejection-unconfirmed',
      observedState: 'failure',
    });

    expect(
      buildRevocationAudit({
        pr: { number: 42, merged: false },
        requestedAt: '2026-12-18T12:00:00Z',
        rejectedConfirmedAt: '2026-12-18T12:00:04Z',
        observedStatus: null,
      }),
    ).toMatchObject({
      outcome: 'rejection-unconfirmed',
      observedState: null,
    });
  });

  it('renders audit and revocation-audit comments with exact lines and optional fields', () => {
    expect(
      renderAuditComment({
        type: 'hold-start',
        generation: 5,
        holdGeneration: 3,
        actor: OWNER_A,
        timestamp: '2026-12-18T12:00:00Z',
        reason: '障害調査',
        prNumber: 42,
        handoffRef: 'docs/incident.md',
        invalidatedPrNumbers: [42, 43],
      }),
    ).toBe(
      [
        '<!-- release-gate:audit gen=5 type=hold-start -->',
        '### hold-start (generation 5)',
        '',
        `- 実行者: \`${OWNER_A}\``,
        '- 時刻: 2026-12-18T12:00:00Z',
        '- holdGeneration: 3',
        '- 理由: 障害調査',
        '- 対象 PR: #42',
        '- 引き継ぎ参照: docs/incident.md',
        '- 失効した承認: #42, #43',
      ].join('\n'),
    );

    expect(
      renderAuditComment({
        type: 'hold-release',
        generation: 6,
        holdGeneration: 4,
        actor: OWNER_B,
        timestamp: '2026-12-18T12:30:00Z',
        reason: '復旧完了',
        invalidatedPrNumbers: [],
      }),
    ).toBe(
      [
        '<!-- release-gate:audit gen=6 type=hold-release -->',
        '### hold-release (generation 6)',
        '',
        `- 実行者: \`${OWNER_B}\``,
        '- 時刻: 2026-12-18T12:30:00Z',
        '- holdGeneration: 4',
        '- 理由: 復旧完了',
      ].join('\n'),
    );

    expect(
      renderRevocationAuditComment({
        outcome: 'already-merged',
        prNumber: 42,
        requestedAt: '2026-12-18T12:00:00Z',
        rejectedConfirmedAt: null,
        alreadyMerged: true,
        mergeCommitSha: MERGE_COMMIT_SHA,
        mergedAt: '2026-12-18T12:00:01Z',
        postDeployFollowUpRequired: true,
        observedState: 'success',
      }),
    ).toBe(
      [
        '<!-- release-gate:revocation-audit pr=42 outcome=already-merged -->',
        '### 取り消し・保留の反映確認 (PR #42)',
        '',
        '- 結果: `already-merged`',
        '- 要求時刻: 2026-12-18T12:00:00Z',
        '- GitHub 拒否確認時刻: 未確認',
        '- 観測ステータス: success',
        `- マージ済み検知: mergeCommitSha=\`${MERGE_COMMIT_SHA}\` / mergedAt=2026-12-18T12:00:01Z`,
        '- 事後対応: デプロイ影響確認とロールバック要否の判断が必要です',
      ].join('\n'),
    );

    expect(
      renderRevocationAuditComment({
        outcome: 'already-merged',
        prNumber: 43,
        requestedAt: '2026-12-18T12:00:00Z',
        rejectedConfirmedAt: null,
        alreadyMerged: true,
        mergeCommitSha: null,
        mergedAt: null,
        postDeployFollowUpRequired: true,
        observedState: null,
      }),
    ).toContain(
      '- 観測ステータス: なし\n- マージ済み検知: mergeCommitSha=`unknown` / mergedAt=unknown',
    );

    expect(
      renderRevocationAuditComment({
        outcome: 'rejected-confirmed',
        prNumber: 44,
        requestedAt: '2026-12-18T12:00:00Z',
        rejectedConfirmedAt: '2026-12-18T12:00:04Z',
        alreadyMerged: false,
        mergeCommitSha: null,
        mergedAt: null,
        postDeployFollowUpRequired: false,
        observedState: 'failure',
      }),
    ).toBe(
      [
        '<!-- release-gate:revocation-audit pr=44 outcome=rejected-confirmed -->',
        '### 取り消し・保留の反映確認 (PR #44)',
        '',
        '- 結果: `rejected-confirmed`',
        '- 要求時刻: 2026-12-18T12:00:00Z',
        '- GitHub 拒否確認時刻: 2026-12-18T12:00:04Z',
        '- 観測ステータス: failure',
      ].join('\n'),
    );
  });
});
