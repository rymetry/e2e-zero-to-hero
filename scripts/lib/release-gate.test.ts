import {
  createHash,
  createHmac,
  createSign,
  createVerify,
  generateKeyPairSync,
  type KeyObject,
} from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { extractReleaseGateContext } from './post-deploy-reminder.mjs';
import {
  allowedStateAuthors,
  buildInitEvent,
  buildRevocationAudit,
  COMMIT_STATUS_DESCRIPTION_LIMIT,
  canonicalizeJson,
  computeConfirmationToken,
  computeEvidenceRefsDigest,
  computeHoldReleaseToken,
  createSignedCheckpoint,
  discoverEvidenceIds,
  type EvidenceRef,
  evaluatePrGate,
  extractEvidenceSnapshot,
  findLedgerIssues,
  formatStatusDescription,
  type GateState,
  type IssueComment,
  isValidEvidenceRef,
  isValidFullSha,
  LEDGER_LABEL,
  LEDGER_MARKER,
  type LedgerIssue,
  type PrSnapshot,
  prepareCommandEvent,
  renderEventComment,
  renderLedgerBody,
  renderRevocationAuditComment,
  replayLedgerEvents,
  resolveEvidenceSelection,
  selectLedgerIssue,
  signLedgerEvent,
  validateGateState,
  validateStatusPublisherToken,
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

const PR_URL = 'https://github.com/org/repo/pull/76';
const COMMENT_URL = 'https://github.com/org/repo/pull/76#issuecomment-701';
const DECISION_URL = 'https://github.com/org/repo/pull/76#issuecomment-701';
const INDEPENDENT_URL = 'https://github.com/org/repo/actions/runs/123456';

function hashText(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function fastSign(canonical: string): string {
  return createHmac('sha256', 'test-signing-key')
    .update(canonical, 'utf8')
    .digest('base64');
}

function wrongFastSign(canonical: string): string {
  return createHmac('sha256', 'wrong-signing-key')
    .update(canonical, 'utf8')
    .digest('base64');
}

function fastVerify(canonical: string, sig: string): boolean {
  return fastSign(canonical) === sig;
}

function expectFailure(
  res: { ok: boolean; code?: string; message?: string },
  expectedCode: string,
) {
  expect(res.ok).toBe(false);
  if (!res.ok) {
    expect(res.code).toBe(expectedCode);
    expect((res.message ?? '').trim().length).toBeGreaterThan(0);
  }
}

let cachedRsaKeys: {
  privateKey: KeyObject;
  publicKey: KeyObject;
  wrongPrivateKey: KeyObject;
} | null = null;

function getRsaCrypto() {
  if (!cachedRsaKeys) {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
    });
    const { privateKey: wrongPrivateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
    });
    cachedRsaKeys = { privateKey, publicKey, wrongPrivateKey };
  }
  const keys = cachedRsaKeys;
  const rsaSign = (canonical: string): string => {
    const signer = createSign('RSA-SHA256');
    signer.update(canonical, 'utf8');
    signer.end();
    return signer.sign(keys.privateKey, 'base64');
  };
  const wrongRsaSign = (canonical: string): string => {
    const signer = createSign('RSA-SHA256');
    signer.update(canonical, 'utf8');
    signer.end();
    return signer.sign(keys.wrongPrivateKey, 'base64');
  };
  const rsaVerify = (canonical: string, sig: string): boolean => {
    try {
      const verifier = createVerify('RSA-SHA256');
      verifier.update(canonical, 'utf8');
      verifier.end();
      return verifier.verify(keys.publicKey, sig, 'base64');
    } catch {
      return false;
    }
  };
  return { rsaSign, wrongRsaSign, rsaVerify };
}

const VALID_MATRIX_COMMENT_BODY = [
  '### PR 差分検証記録',
  '',
  '#### 影響先と選定理由',
  '',
  '| 影響先（章・ページ・共通機能・横断項目） | 選定理由 | 過去の「対象外」の見直し |',
  '| --- | --- | --- |',
  '| 第 07 章 | キャッシュ手順を更新 | なし |',
  '',
  '#### 再検証対象と実施結果',
  '',
  '| 対象 | 観点・項目 ID | 検証方法 | 実施結果の要約 | 判定 | 証跡 ID |',
  '| --- | --- | --- | --- | --- | --- |',
  '| リポジトリ全体 | X-01・X-02・X-03 | 実行確認 | `pnpm check`・`pnpm test`・`pnpm build` 成功 | 合格 | `EV-76-01` |',
  '| 第 07 章 | 01 | 実行確認 | キャッシュリプレイ成功 | 合格 | `EV-76-07a` |',
  '| 公開環境 | X-14 | 実行確認 | デプロイ後確認待ち | 未検証 | - |',
  '',
  '#### 証跡の要約と保管先',
  '',
  '| 証跡 ID | 要約 | 原本の保管先と保持期限 | 秘密情報除外確認 |',
  '| --- | --- | --- | --- |',
  '| EV-76-01 | CI 全自動検査成功 | PR #76 コメント（無期限） | 確認済み |',
  '| EV-76-07a | strict-cache リプレイ成功 | PR #76 コメント（無期限） | 確認済み |',
  '',
  '#### 再利用した過去明細と根拠',
  '',
  '| 対象・観点 | 再利用元 SHA | 証跡 ID | 再利用が有効である根拠 |',
  '| --- | --- | --- | --- |',
  '| 第 06 章・観点 01 | `1111111` | EV-76-REUSE | 対象コード、依存関係、実行条件、証跡に変更と失効がないため |',
].join('\n');

const VALID_PR_MEMO_BODY = [
  '## 変更内容',
  '',
  '第 07 章の説明を修正しました。',
  '',
  '### 差分検証メモ',
  '',
  '| 項目 | 内容 |',
  '| --- | --- |',
  `| 基準 SHA・比較元 SHA・対象 SHA | 基準: なし / base: ${BASE_SHA_1} / head: ${HEAD_SHA_1} |`,
  '| 影響範囲と選定理由 | 第 07 章の説明文のみ |',
  '| 確認結果・証跡リンク | 合格（EV-76-MEMO: pnpm check/test/build 成功） |',
  '| 未検証の必須項目と理由 | なし |',
  `| 該当する公開判定記録へのリンク | ${PR_URL} |`,
].join('\n');

const VALID_COMMENT: IssueComment = {
  id: 701,
  body: VALID_MATRIX_COMMENT_BODY,
  user: { login: OWNER_A, type: 'User' },
  html_url: COMMENT_URL,
};

const UNRELATED_COMMENT: IssueComment = {
  id: 999,
  body: '補足コメントです',
  user: { login: OTHER_USER, type: 'User' },
  html_url: 'https://github.com/org/repo/pull/76#issuecomment-999',
};

function makeValidCommentRef(
  evidenceIds: string[] = ['EV-76-01', 'EV-76-07a'],
  body: string = VALID_MATRIX_COMMENT_BODY,
): Extract<EvidenceRef, { kind: 'issue-comment' }> {
  const snap = extractEvidenceSnapshot({ body, evidenceIds, hashText });
  if (!snap.ok) throw new Error(snap.message);
  return {
    kind: 'issue-comment',
    commentId: 701,
    evidenceIds,
    authorLogin: OWNER_A,
    url: COMMENT_URL,
    snapshotDigest: snap.snapshotDigest,
  };
}

function makeValidPrBodyRef(
  evidenceIds: string[] = ['EV-76-MEMO'],
  body: string = VALID_PR_MEMO_BODY,
): Extract<EvidenceRef, { kind: 'pr-body' }> {
  const snap = extractEvidenceSnapshot({ body, evidenceIds, hashText });
  if (!snap.ok) throw new Error(snap.message);
  return {
    kind: 'pr-body',
    evidenceIds,
    authorLogin: OWNER_A,
    url: PR_URL,
    snapshotDigest: snap.snapshotDigest,
  };
}

const VALID_URL_REF: Extract<EvidenceRef, { kind: 'independent-url' }> = {
  kind: 'independent-url',
  url: INDEPENDENT_URL,
  evidenceIds: ['EV-URL-01'],
  reuseReason: '同一ビルド成果物の再検証記録',
  expiresAt: '2026-12-25T00:00:00Z',
};

function makePr(overrides: Partial<PrSnapshot> = {}): PrSnapshot {
  return {
    number: 76,
    state: 'open',
    merged: false,
    mergeable: true,
    baseSha: BASE_SHA_1,
    headSha: HEAD_SHA_1,
    mergeCandidateSha: CAND_SHA_1,
    body: VALID_PR_MEMO_BODY,
    author: { login: OWNER_A, type: 'User' },
    ...overrides,
  };
}

interface SimulatedLedger {
  issue: LedgerIssue;
  comments: IssueComment[];
  nextCommentId: number;
  state: GateState;
  processedRequestIds: Set<string>;
  sign: (canonical: string) => string;
  verify: (canonical: string, sig: string) => boolean;
}

function createSimulatedLedger(
  owners: string[] = [OWNER_A, OWNER_B],
  cryptoPair: {
    sign: (canonical: string) => string;
    verify: (canonical: string, sig: string) => boolean;
  } = { sign: fastSign, verify: fastVerify },
): SimulatedLedger {
  const built = buildInitEvent({
    requestId: '  req-init-1  ',
    actor: OWNER_A,
    timestamp: '2026-12-18T10:00:00Z',
    releaseOwners: owners,
    reason: '  初期公開保留  ',
    handoffRef: '  docs/handoff.md  ',
  });
  if (!built.ok) throw new Error(built.message);
  const signedInit = signLedgerEvent(built.payload, cryptoPair.sign);
  const initComment: IssueComment = {
    id: 101,
    body: renderEventComment(signedInit),
    user: { login: BOT_USER, type: 'Bot' },
  };
  const bootstrapCheckpoint = createSignedCheckpoint({
    state: null,
    eventCount: 0,
    maxCommentId: 0,
    signPayload: cryptoPair.sign,
    hashText,
  });
  const bootstrapIssue: LedgerIssue = {
    number: 100,
    state: 'open',
    body: renderLedgerBody(null, bootstrapCheckpoint),
    user: { login: BOT_USER, type: 'Bot' },
    labels: [{ name: LEDGER_LABEL }],
    html_url: 'https://github.com/org/repo/issues/100',
  };
  const replayed = replayLedgerEvents({
    ledgerIssue: bootstrapIssue,
    ledgerComments: [initComment],
    allowedLedgerAuthors: allowedStateAuthors(owners),
    verifySignature: cryptoPair.verify,
    hashText,
  });
  if (!replayed.ok) throw new Error(replayed.message);
  const checkpoint = createSignedCheckpoint({
    state: replayed.state,
    eventCount: replayed.eventCount,
    maxCommentId: replayed.maxCommentId,
    signPayload: cryptoPair.sign,
    hashText,
  });
  return {
    issue: {
      ...bootstrapIssue,
      body: renderLedgerBody(replayed.state, checkpoint),
    },
    comments: [initComment],
    nextCommentId: 102,
    state: replayed.state,
    processedRequestIds: replayed.processedRequestIds,
    sign: cryptoPair.sign,
    verify: cryptoPair.verify,
  };
}

function appendSignedCommand(
  ledger: SimulatedLedger,
  command: Parameters<typeof prepareCommandEvent>[0]['command'],
  expectedConfirmToken?: string,
  { patchCheckpoint = true }: { patchCheckpoint?: boolean } = {},
) {
  const prepared = prepareCommandEvent({
    currentState: ledger.state,
    processedRequestIds: ledger.processedRequestIds,
    command,
    expectedConfirmToken,
  });
  if (!prepared.ok) return prepared;
  const signed = signLedgerEvent(prepared.payload, ledger.sign);
  const comment: IssueComment = {
    id: ledger.nextCommentId,
    body: renderEventComment(signed),
    user: { login: BOT_USER, type: 'Bot' },
  };
  ledger.nextCommentId += 1;
  ledger.comments = [...ledger.comments, comment];

  const replayed = replayLedgerEvents({
    ledgerIssue: ledger.issue,
    ledgerComments: ledger.comments,
    allowedLedgerAuthors: allowedStateAuthors(ledger.state.releaseOwners),
    verifySignature: ledger.verify,
    hashText,
  });
  if (!replayed.ok) throw new Error(replayed.message);
  ledger.state = replayed.state;
  ledger.processedRequestIds = replayed.processedRequestIds;
  if (patchCheckpoint) {
    const checkpoint = createSignedCheckpoint({
      state: replayed.state,
      eventCount: replayed.eventCount,
      maxCommentId: replayed.maxCommentId,
      signPayload: ledger.sign,
      hashText,
    });
    ledger.issue = {
      ...ledger.issue,
      body: renderLedgerBody(replayed.state, checkpoint),
    };
  }
  return { ok: true as const, comment, replayed };
}

function releaseHold(ledger: SimulatedLedger, requestId = 'req-release-1') {
  const token = computeHoldReleaseToken({
    generation: ledger.state.generation,
    holdGeneration: ledger.state.globalHold.generation,
    hashText,
  });
  const res = appendSignedCommand(
    ledger,
    {
      type: 'hold-release',
      requestId,
      expectedGeneration: ledger.state.generation,
      actor: OWNER_A,
      timestamp: '2026-12-18T11:00:00Z',
      reason: '確認完了につき保留解除',
      confirmToken: token,
    },
    token,
  );
  if (!res.ok) throw new Error(res.message);
  return res;
}

describe('primitives, canonicalization, and App-only status publisher guard', () => {
  it('canonicalizes objects with sorted keys and omits undefined values deterministically', () => {
    const a = canonicalizeJson({
      z: 1,
      a: { d: 4, b: undefined, c: [3, { y: 2, x: 1 }] },
      skip: undefined,
    });
    const b = canonicalizeJson({
      a: { c: [3, { x: 1, y: 2 }], d: 4 },
      z: 1,
    });
    expect(a).toBe('{"a":{"c":[3,{"x":1,"y":2}],"d":4},"z":1}');
    expect(a).toBe(b);
  });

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
    expect(LEDGER_MARKER).toBe('<!-- release-gate:state -->');
    expect(LEDGER_LABEL).toBe('release-gate');
  });

  it('refuses publishing without a dedicated GitHub App token distinct from GH_TOKEN (3.4)', () => {
    expectFailure(
      validateStatusPublisherToken({
        statusToken: '',
        ghToken: 'ghs_actions_token',
      }),
      'APP_TOKEN_REQUIRED',
    );
    expectFailure(
      validateStatusPublisherToken({
        statusToken: '   ',
        ghToken: 'ghs_actions_token',
      }),
      'APP_TOKEN_REQUIRED',
    );
    expectFailure(
      validateStatusPublisherToken({
        statusToken: 'ghs_same_token',
        ghToken: 'ghs_same_token',
      }),
      'APP_TOKEN_REQUIRED',
    );
    expectFailure(
      validateStatusPublisherToken({
        statusToken: ' ghs_same_token ',
        ghToken: ' ghs_same_token ',
      }),
      'APP_TOKEN_REQUIRED',
    );
    expect(
      validateStatusPublisherToken({
        statusToken: 'ghs_dedicated_app_token',
        ghToken: 'ghs_actions_token',
      }),
    ).toEqual({ ok: true });
    expect(
      validateStatusPublisherToken({
        statusToken: 'ghs_dedicated_app_token',
        ghToken: '',
      }),
    ).toEqual({ ok: true });
  });

  it('validates all three EvidenceRef variants strictly', () => {
    const commentRef = makeValidCommentRef();
    const prBodyRef = makeValidPrBodyRef();

    expect(isValidEvidenceRef(commentRef)).toBe(true);
    expect(isValidEvidenceRef(prBodyRef)).toBe(true);
    expect(isValidEvidenceRef(VALID_URL_REF)).toBe(true);
    expect(
      isValidEvidenceRef({
        kind: 'pr-body',
        url: PR_URL,
        evidenceIds: ['EV-1'],
        snapshotDigest: 'abc',
      }),
    ).toBe(true);
    expect(
      isValidEvidenceRef({
        kind: 'issue-comment',
        commentId: 1,
        url: COMMENT_URL,
        evidenceIds: ['EV-1'],
        snapshotDigest: 'abc',
      }),
    ).toBe(true);
    expect(
      isValidEvidenceRef({
        ...VALID_URL_REF,
        expired: false,
        expiresAt: undefined,
      }),
    ).toBe(true);

    for (const invalid of [
      null,
      [],
      { kind: 'unknown' },
      { ...prBodyRef, evidenceIds: [] },
      { ...prBodyRef, url: 123 },
      { ...prBodyRef, url: 'http://example.com/pr/1' },
      { ...prBodyRef, url: ` ${PR_URL} ` },
      { ...prBodyRef, snapshotDigest: '   ' },
      { ...prBodyRef, authorLogin: '' },
      { ...commentRef, commentId: 0 },
      { ...commentRef, commentId: 1.5 },
      { ...commentRef, evidenceIds: ['EV-1', ' '] },
      { ...commentRef, url: 'not-a-url' },
      { ...commentRef, snapshotDigest: '' },
      { ...commentRef, authorLogin: ' ' },
      { ...VALID_URL_REF, url: 'http://example.com/run/1' },
      { ...VALID_URL_REF, url: 'https://' },
      { ...VALID_URL_REF, evidenceIds: [] },
      { ...VALID_URL_REF, reuseReason: ' ' },
      { ...VALID_URL_REF, expired: 'yes' },
      { ...VALID_URL_REF, expiresAt: 'not-a-date' },
      { ...VALID_URL_REF, expiresAt: '' },
    ]) {
      expect(isValidEvidenceRef(invalid)).toBe(false);
    }
  });
});

describe('Section 1 UX: confirmation tokens and evidence selection', () => {
  it('binds PR number, generation, holdGeneration, all 3 SHAs, and evidenceDigest into computeConfirmationToken', () => {
    const baseInput = {
      prNumber: 76,
      generation: 3,
      holdGeneration: 2,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      evidenceDigest: 'digest-a',
      hashText,
    };
    const token = computeConfirmationToken(baseInput);
    const { hashText: _h, ...tokenFields } = baseInput;
    expect(token).toBe(
      `rg1-${hashText(canonicalizeJson({ kind: 'pr-approval', ...tokenFields })).slice(0, 16)}`,
    );

    const mutations = [
      { ...baseInput, prNumber: 77 },
      { ...baseInput, generation: 4 },
      { ...baseInput, holdGeneration: 3 },
      { ...baseInput, baseSha: BASE_SHA_2 },
      { ...baseInput, headSha: HEAD_SHA_2 },
      { ...baseInput, mergeCandidateSha: CAND_SHA_2 },
      { ...baseInput, evidenceDigest: 'digest-b' },
    ];
    for (const mutated of mutations) {
      expect(computeConfirmationToken(mutated)).not.toBe(token);
    }

    const hrToken = computeHoldReleaseToken({
      generation: 1,
      holdGeneration: 1,
      hashText,
    });
    expect(hrToken).toBe(
      `rg1-hr-${hashText(canonicalizeJson({ kind: 'hold-release', generation: 1, holdGeneration: 1 })).slice(0, 16)}`,
    );
    expect(
      computeHoldReleaseToken({ generation: 2, holdGeneration: 1, hashText }),
    ).not.toBe(hrToken);
    expect(
      computeHoldReleaseToken({ generation: 1, holdGeneration: 2, hashText }),
    ).not.toBe(hrToken);
  });

  it('discovers evidence IDs only from concrete verification table rows and ignores code fences, placeholders, and comments', () => {
    expect(discoverEvidenceIds(null)).toEqual([]);
    expect(discoverEvidenceIds('   ')).toEqual([]);
    expect(discoverEvidenceIds(VALID_MATRIX_COMMENT_BODY)).toEqual([
      'EV-76-01',
      'EV-76-07a',
      'EV-76-REUSE',
    ]);
    expect(discoverEvidenceIds(VALID_PR_MEMO_BODY)).toEqual(['EV-76-MEMO']);

    const fencedAndCommented = [
      '<!-- EV-HIDDEN -->',
      '#### 再検証対象と実施結果',
      '| 対象 | 証跡 |',
      '| --- | --- |',
      '| --- | <EV-PLACEHOLDER> |',
      '````markdown',
      '```',
      '| 対象 | 観点 | 方法 | 要約 | 判定 | 証跡 ID |',
      '| --- | --- | --- | --- | --- | --- |',
      '| 第 01 章 | 01 | 実行 | test | 合格 | EV-FENCED |',
      '````',
      '~~~',
      '| a | EV-TILDE |',
      '~~~',
      '#### 補足',
      '| 列1 | 列2 |',
      '| --- | --- |',
      '| 値 | EV-OTHER-SECTION |',
    ].join('\n');
    expect(discoverEvidenceIds(fencedAndCommented)).toEqual([]);
  });

  it('resolves latest-record, pr-body, comment:<id>, and url:<https://...> selections accurately including trimming and boundaries', () => {
    const olderValidComment: IssueComment = {
      id: 700,
      body: VALID_MATRIX_COMMENT_BODY.replaceAll('EV-76-07a', 'EV-76-OLD'),
      user: { login: OWNER_A, type: 'User' },
      html_url: undefined,
    };
    const emptyAuthorizedComment: IssueComment = {
      id: 704,
      body: 'ただのメモ',
      user: { login: OWNER_A, type: 'User' },
    };
    const failedAuthorizedComment: IssueComment = {
      id: 705,
      body: VALID_MATRIX_COMMENT_BODY.replace(
        '| 合格 | `EV-76-07a` |',
        '| 不合格 | `EV-76-07a` |',
      ),
      user: { login: OWNER_A, type: 'User' },
    };
    const newerUnauthorizedComment: IssueComment = {
      id: 702,
      body: VALID_MATRIX_COMMENT_BODY,
      user: { login: OTHER_USER, type: 'User' },
      html_url: 'https://github.com/org/repo/pull/76#issuecomment-702',
    };
    const newerBotComment: IssueComment = {
      id: 703,
      body: VALID_MATRIX_COMMENT_BODY,
      user: { login: BOT_USER, type: 'Bot' },
    };

    const latest = resolveEvidenceSelection({
      selection: '',
      prUrl: PR_URL,
      prBody: VALID_PR_MEMO_BODY,
      prAuthor: { login: OWNER_A, type: 'User' },
      prComments: [
        olderValidComment,
        VALID_COMMENT,
        newerUnauthorizedComment,
        newerBotComment,
        emptyAuthorizedComment,
        failedAuthorizedComment,
      ],
      allowedEvidenceAuthors: [OWNER_A, ' '],
      hashText,
    });
    expect(latest.ok).toBe(true);
    if (latest.ok) {
      expect(latest.evidenceRef.kind).toBe('issue-comment');
      if (latest.evidenceRef.kind === 'issue-comment') {
        expect(latest.evidenceRef.commentId).toBe(701);
        expect(latest.evidenceRef.evidenceIds).toEqual([
          'EV-76-01',
          'EV-76-07a',
          'EV-76-REUSE',
        ]);
      }
      expect(latest.decisionRecordUrl).toBe(COMMENT_URL);
    }

    const latestFallbackUrl = resolveEvidenceSelection({
      selection: ' latest-record ',
      prUrl: PR_URL,
      prBody: '',
      prAuthor: null,
      prComments: [olderValidComment],
      allowedEvidenceAuthors: [OWNER_A],
      explicitEvidenceIds: [' EV-76-OLD ', '  '],
      hashText,
    });
    expect(latestFallbackUrl.ok).toBe(true);
    if (latestFallbackUrl.ok) {
      expect(latestFallbackUrl.decisionRecordUrl).toBe(
        `${PR_URL}#issuecomment-700`,
      );
      expect(latestFallbackUrl.evidenceRef.evidenceIds).toEqual(['EV-76-OLD']);
    }

    const fallbackToBody = resolveEvidenceSelection({
      selection: 'latest-record',
      prUrl: PR_URL,
      prBody: VALID_PR_MEMO_BODY,
      prAuthor: { login: OWNER_A, type: 'User' },
      prComments: [UNRELATED_COMMENT],
      allowedEvidenceAuthors: [OWNER_A],
      explicitEvidenceIds: ['EV-76-MEMO'],
      hashText,
    });
    expect(fallbackToBody.ok).toBe(true);
    if (fallbackToBody.ok) {
      expect(fallbackToBody.evidenceRef).toMatchObject({
        kind: 'pr-body',
        url: PR_URL,
        evidenceIds: ['EV-76-MEMO'],
        authorLogin: OWNER_A,
      });
    }

    expectFailure(
      resolveEvidenceSelection({
        selection: 'latest-record',
        prUrl: PR_URL,
        prBody: 'no tables',
        prAuthor: { login: OWNER_A, type: 'User' },
        prComments: [UNRELATED_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_MISSING',
    );

    const byComment = resolveEvidenceSelection({
      selection: ' comment: 701 ',
      prUrl: PR_URL,
      prBody: '',
      prAuthor: { login: OWNER_A, type: 'User' },
      prComments: [{ ...VALID_COMMENT, html_url: undefined }],
      allowedEvidenceAuthors: [OWNER_A],
      explicitEvidenceIds: [' EV-76-07a '],
      hashText,
    });
    expect(byComment).toEqual({
      ok: true,
      decisionRecordUrl: `${PR_URL}#issuecomment-701`,
      evidenceRef: {
        kind: 'issue-comment',
        commentId: 701,
        url: `${PR_URL}#issuecomment-701`,
        evidenceIds: ['EV-76-07a'],
        snapshotDigest: makeValidCommentRef(['EV-76-07a']).snapshotDigest,
        authorLogin: OWNER_A,
      },
    });

    const byCommentWithValidHtmlUrl = resolveEvidenceSelection({
      selection: 'comment:701',
      prUrl: 'http://ignored-when-comment-url-valid',
      prBody: '',
      prAuthor: null,
      prComments: [VALID_COMMENT],
      allowedEvidenceAuthors: [OWNER_A],
      explicitEvidenceIds: ['EV-76-07a'],
      hashText,
    });
    expect(byCommentWithValidHtmlUrl).toEqual({
      ok: true,
      decisionRecordUrl: COMMENT_URL,
      evidenceRef: makeValidCommentRef(['EV-76-07a']),
    });

    const byCommentWithInvalidHtmlUrl = resolveEvidenceSelection({
      selection: 'comment:701',
      prUrl: PR_URL,
      prBody: '',
      prAuthor: null,
      prComments: [{ ...VALID_COMMENT, html_url: 'http://not-https' }],
      allowedEvidenceAuthors: [OWNER_A],
      explicitEvidenceIds: ['EV-76-07a'],
      hashText,
    });
    expect(byCommentWithInvalidHtmlUrl).toMatchObject({
      ok: true,
      decisionRecordUrl: `${PR_URL}#issuecomment-701`,
    });

    const byPrBodyAutoIds = resolveEvidenceSelection({
      selection: 'pr-body',
      prUrl: PR_URL,
      prBody: VALID_PR_MEMO_BODY,
      prAuthor: { login: OWNER_A, type: 'User' },
      prComments: [],
      allowedEvidenceAuthors: [OWNER_A],
      hashText,
    });
    expect(byPrBodyAutoIds).toEqual({
      ok: true,
      decisionRecordUrl: PR_URL,
      evidenceRef: makeValidPrBodyRef(['EV-76-MEMO']),
    });

    const byPrBodyExplicitIds = resolveEvidenceSelection({
      selection: 'pr-body',
      prUrl: PR_URL,
      prBody: VALID_PR_MEMO_BODY,
      prAuthor: { login: OWNER_A, type: 'User' },
      prComments: [],
      allowedEvidenceAuthors: [OWNER_A],
      explicitEvidenceIds: ['EV-76-MEMO'],
      hashText,
    });
    expect(byPrBodyExplicitIds).toEqual({
      ok: true,
      decisionRecordUrl: PR_URL,
      evidenceRef: makeValidPrBodyRef(['EV-76-MEMO']),
    });

    const latestFallbackAutoIds = resolveEvidenceSelection({
      selection: 'latest-record',
      prUrl: PR_URL,
      prBody: VALID_PR_MEMO_BODY,
      prAuthor: { login: OWNER_A, type: 'User' },
      prComments: [{ ...VALID_COMMENT, html_url: 'http://bad-url' }].map(
        (c) => ({ ...c, id: 706, body: 'no ids here' }),
      ),
      allowedEvidenceAuthors: [OWNER_A],
      hashText,
    });
    expect(latestFallbackAutoIds).toEqual({
      ok: true,
      decisionRecordUrl: PR_URL,
      evidenceRef: makeValidPrBodyRef(['EV-76-MEMO']),
    });

    expectFailure(
      resolveEvidenceSelection({
        selection: 'latest-record',
        prUrl: 'http://bad-pr-url',
        prBody: VALID_PR_MEMO_BODY,
        prAuthor: { login: OWNER_A, type: 'User' },
        prComments: [{ ...VALID_COMMENT, html_url: 'http://bad-comment-url' }],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_MISSING',
    );
    expectFailure(
      resolveEvidenceSelection({
        selection: 'latest-record',
        prUrl: PR_URL,
        prBody: VALID_PR_MEMO_BODY,
        prAuthor: { login: BOT_USER, type: 'Bot' },
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A, BOT_USER],
        hashText,
      }),
      'EVIDENCE_MISSING',
    );
    expectFailure(
      resolveEvidenceSelection({
        selection: 'latest-record',
        prUrl: PR_URL,
        prBody: VALID_PR_MEMO_BODY,
        prAuthor: { login: OTHER_USER, type: 'User' },
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_MISSING',
    );
    expectFailure(
      resolveEvidenceSelection({
        selection: 'latest-record',
        prUrl: PR_URL,
        prBody: VALID_PR_MEMO_BODY.replace(
          '合格（EV-76-MEMO',
          '不合格（EV-76-MEMO',
        ),
        prAuthor: { login: OWNER_A, type: 'User' },
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_MISSING',
    );
    expectFailure(
      resolveEvidenceSelection({
        selection: `url:${INDEPENDENT_URL}`,
        prUrl: PR_URL,
        prBody: '',
        prAuthor: null,
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        explicitEvidenceIds: ['EV-1'],
        hashText,
      }),
      'REUSE_REASON_REQUIRED',
    );

    expectFailure(
      resolveEvidenceSelection({
        selection: 'pr-body',
        prUrl: PR_URL,
        prBody: 'no tables here',
        prAuthor: { login: OWNER_A, type: 'User' },
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_MISSING',
    );

    expectFailure(
      resolveEvidenceSelection({
        selection: 'comment:705',
        prUrl: PR_URL,
        prBody: '',
        prAuthor: null,
        prComments: [failedAuthorizedComment],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_JUDGMENT_INVALID',
    );

    const byUrlExactBoundary = resolveEvidenceSelection({
      selection: ` url: ${INDEPENDENT_URL} `,
      prUrl: PR_URL,
      prBody: '',
      prAuthor: null,
      prComments: [],
      allowedEvidenceAuthors: [OWNER_A],
      explicitEvidenceIds: [' EV-URL-01 '],
      reuseReason: '  同一ビルド成果物の再検証記録  ',
      expiresAt: '  2026-12-25T00:00:00Z  ',
      nowIso: '2026-12-25T00:00:00Z',
      hashText,
    });
    expect(byUrlExactBoundary).toEqual({
      ok: true,
      evidenceRef: VALID_URL_REF,
      decisionRecordUrl: INDEPENDENT_URL,
    });

    const byUrlNoExpiry = resolveEvidenceSelection({
      selection: `url:${INDEPENDENT_URL}`,
      prUrl: PR_URL,
      prBody: '',
      prAuthor: null,
      prComments: [],
      allowedEvidenceAuthors: [OWNER_A],
      explicitEvidenceIds: ['EV-URL-01'],
      reuseReason: '理由',
      hashText,
    });
    expect(byUrlNoExpiry).toEqual({
      ok: true,
      evidenceRef: {
        kind: 'independent-url',
        url: INDEPENDENT_URL,
        evidenceIds: ['EV-URL-01'],
        reuseReason: '理由',
      },
      decisionRecordUrl: INDEPENDENT_URL,
    });

    expectFailure(
      resolveEvidenceSelection({
        selection: `url:${INDEPENDENT_URL}`,
        prUrl: PR_URL,
        prBody: '',
        prAuthor: null,
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        explicitEvidenceIds: ['EV-URL-01'],
        reuseReason: '再利用',
        expiresAt: '2026-12-19T00:00:00Z',
        nowIso: '2026-12-20T00:00:00Z',
        hashText,
      }),
      'EVIDENCE_EXPIRED',
    );
    expectFailure(
      resolveEvidenceSelection({
        selection: `url:${INDEPENDENT_URL}`,
        prUrl: PR_URL,
        prBody: '',
        prAuthor: null,
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        explicitEvidenceIds: ['EV-URL-01'],
        reuseReason: '再利用',
        expiresAt: 'invalid-date',
        nowIso: '2026-12-20T00:00:00Z',
        hashText,
      }),
      'INVALID_EVIDENCE_REFS',
    );
    expectFailure(
      resolveEvidenceSelection({
        selection: 'url:http://insecure.example.com',
        prUrl: PR_URL,
        prBody: '',
        prAuthor: null,
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        explicitEvidenceIds: ['EV-1'],
        reuseReason: 'ok',
        hashText,
      }),
      'INVALID_EVIDENCE_REFS',
    );
    expectFailure(
      resolveEvidenceSelection({
        selection: `url:${INDEPENDENT_URL}`,
        prUrl: PR_URL,
        prBody: '',
        prAuthor: null,
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        explicitEvidenceIds: [],
        reuseReason: 'ok',
        hashText,
      }),
      'EVIDENCE_MISSING',
    );
    expectFailure(
      resolveEvidenceSelection({
        selection: `url:${INDEPENDENT_URL}`,
        prUrl: PR_URL,
        prBody: '',
        prAuthor: null,
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        explicitEvidenceIds: ['EV-1'],
        reuseReason: '   ',
        hashText,
      }),
      'REUSE_REASON_REQUIRED',
    );
    expectFailure(
      resolveEvidenceSelection({
        selection: 'comment:abc',
        prUrl: PR_URL,
        prBody: '',
        prAuthor: null,
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'INVALID_EVIDENCE_REFS',
    );
    expectFailure(
      resolveEvidenceSelection({
        selection: 'comment:9999',
        prUrl: PR_URL,
        prBody: '',
        prAuthor: null,
        prComments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_COMMENT_MISSING',
    );
    expectFailure(
      resolveEvidenceSelection({
        selection: 'comment:702',
        prUrl: PR_URL,
        prBody: '',
        prAuthor: null,
        prComments: [newerUnauthorizedComment],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_UNAUTHORIZED_AUTHOR',
    );
    expectFailure(
      resolveEvidenceSelection({
        selection: 'comment:701',
        prUrl: 'http://invalid',
        prBody: '',
        prAuthor: null,
        prComments: [{ ...VALID_COMMENT, html_url: undefined }],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'INVALID_DECISION_RECORD_URL',
    );
    expectFailure(
      resolveEvidenceSelection({
        selection: 'pr-body',
        prUrl: PR_URL,
        prBody: VALID_PR_MEMO_BODY,
        prAuthor: { login: OTHER_USER, type: 'User' },
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_UNAUTHORIZED_AUTHOR',
    );
    expectFailure(
      resolveEvidenceSelection({
        selection: 'pr-body',
        prUrl: 'http://bad',
        prBody: VALID_PR_MEMO_BODY,
        prAuthor: { login: OWNER_A, type: 'User' },
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'INVALID_DECISION_RECORD_URL',
    );
    expectFailure(
      resolveEvidenceSelection({
        selection: 'unknown-mode',
        prUrl: PR_URL,
        prBody: '',
        prAuthor: null,
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'INVALID_EVIDENCE_REFS',
    );
  });
});

describe('Section 3.2: evidence content validity and snapshot stability', () => {
  it('invalidates approval when 合格 is edited to 不合格 or 未検証 while keeping EV-76-07a', () => {
    const ref = makeValidCommentRef(['EV-76-07a']);

    const failEditedBody = VALID_MATRIX_COMMENT_BODY.replace(
      '| 第 07 章 | 01 | 実行確認 | キャッシュリプレイ成功 | 合格 | `EV-76-07a` |',
      '| 第 07 章 | 01 | 実行確認 | 失敗を検出 | 不合格 | `EV-76-07a` |',
    );
    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [ref],
        prComments: [{ ...VALID_COMMENT, body: failEditedBody }],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_JUDGMENT_INVALID',
    );

    const unverifiedEditedBody = VALID_MATRIX_COMMENT_BODY.replace(
      '| 第 07 章 | 01 | 実行確認 | キャッシュリプレイ成功 | 合格 | `EV-76-07a` |',
      '| 第 07 章 | 01 | 実行確認 | 未実施 | 未検証 | `EV-76-07a` |',
    );
    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [ref],
        prComments: [{ ...VALID_COMMENT, body: unverifiedEditedBody }],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_JUDGMENT_INVALID',
    );
  });

  it('invalidates approval when the verification row is deleted or modified even if EV-76-07a remains elsewhere', () => {
    const ref = makeValidCommentRef(['EV-76-07a']);

    const footnoteOnlyBody =
      '### PR 差分検証記録\n\n注記: 旧記録 EV-76-07a は削除しました。';
    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [ref],
        prComments: [{ ...VALID_COMMENT, body: footnoteOnlyBody }],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_MISSING',
    );

    const deletedResultRowKeepingLedger = VALID_MATRIX_COMMENT_BODY.replace(
      '| 第 07 章 | 01 | 実行確認 | キャッシュリプレイ成功 | 合格 | `EV-76-07a` |\n',
      '',
    );
    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [ref],
        prComments: [{ ...VALID_COMMENT, body: deletedResultRowKeepingLedger }],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_CONTENT_CHANGED',
    );

    const changedUnreferencedResultRow = VALID_MATRIX_COMMENT_BODY.replace(
      '| 公開環境 | X-14 | 実行確認 | デプロイ後確認待ち | 未検証 | - |',
      '| 公開環境 | X-14 | 実行確認 | 異常あり | 不合格 | - |',
    );
    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [ref],
        prComments: [{ ...VALID_COMMENT, body: changedUnreferencedResultRow }],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_CONTENT_CHANGED',
    );

    const changedImpactRow = VALID_MATRIX_COMMENT_BODY.replace(
      '| 第 07 章 | キャッシュ手順を更新 | なし |',
      '| 第 08 章 | デバッグ手順を更新 | なし |',
    );
    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [ref],
        prComments: [{ ...VALID_COMMENT, body: changedImpactRow }],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_CONTENT_CHANGED',
    );
  });

  it('extracts canonical rows cleanly across single-section tables, fallback columns, CRLF, <br>, escaped pipes, and multi-comments', () => {
    const resultOnlyBody = [
      '<!-- c1 -->',
      '<!-- c2 -->',
      '#### 実施結果',
      '| 対象 | 内容 | 結果 | 証跡 |',
      '| --- | --- | --- | --- |',
      '| 第 01 章 | A \\| B<br/>C<BR>D | 対象外（NA-01） | **EV-ONLY-RES** |',
      '| 空行 | --- | --- | --- |',
      '| 単列は表終了',
    ].join('\r\n');
    const snap1 = extractEvidenceSnapshot({
      body: resultOnlyBody,
      evidenceIds: ['EV-ONLY-RES'],
      hashText,
    });
    expect(snap1).toEqual({
      ok: true,
      canonicalRows: ['result|第 01 章|A | B C D|対象外（NA-01）|EV-ONLY-RES'],
      snapshotDigest: hashText(
        'result|第 01 章|A | B C D|対象外（NA-01）|EV-ONLY-RES',
      ),
    });

    const crOnlyBody = resultOnlyBody.replaceAll('\r\n', '\r');
    expect(
      extractEvidenceSnapshot({
        body: crOnlyBody,
        evidenceIds: ['EV-ONLY-RES'],
        hashText,
      }),
    ).toEqual(snap1);

    const threeColNoJudgmentHeader = [
      '#### 実施結果',
      '| 対象 | 要約 | 証跡 |',
      '| --- | --- | --- |',
      '| 第 01 章 | 合格 | EV-3COL |',
    ].join('\n');
    expectFailure(
      extractEvidenceSnapshot({
        body: threeColNoJudgmentHeader,
        evidenceIds: ['EV-3COL'],
        hashText,
      }),
      'EVIDENCE_JUDGMENT_INVALID',
    );

    const judgmentAtCol0Body = [
      '#### 再検証対象と実施結果',
      '| 判定 | 対象 | 証跡 ID |',
      '| --- | --- | --- |',
      '| 合格 | 第 01 章 | EV-COL0 |',
    ].join('\n');
    expect(
      extractEvidenceSnapshot({
        body: judgmentAtCol0Body,
        evidenceIds: ['EV-COL0'],
        hashText,
      }),
    ).toEqual({
      ok: true,
      canonicalRows: ['result|合格|第 01 章|EV-COL0'],
      snapshotDigest: hashText('result|合格|第 01 章|EV-COL0'),
    });

    const shortRowUnderJudgmentHeader = [
      '#### 再検証対象と実施結果',
      '| 対象 | 証跡 ID | 判定 |',
      '| --- | --- | --- |',
      '| 第 01 章 | EV-SHORT |',
    ].join('\n');
    expectFailure(
      extractEvidenceSnapshot({
        body: shortRowUnderJudgmentHeader,
        evidenceIds: ['EV-SHORT'],
        hashText,
      }),
      'EVIDENCE_JUDGMENT_INVALID',
    );

    const evidenceOnlyBody = [
      '#### 証跡の要約と保管先',
      '| 証跡 ID | 要約 | 保管先 |',
      '| --- | --- | --- |',
      '| EV-OTHER | 無関係な証跡 | PR #1 |',
      '| EV-KEEP | テスト成功ログ | PR #76 |',
      '| EV-EMPTY |   | PR #76 |',
      '| EV-PUNCT | --- : | PR #76 |',
    ].join('\n');
    expect(
      extractEvidenceSnapshot({
        body: evidenceOnlyBody,
        evidenceIds: ['EV-KEEP'],
        hashText,
      }),
    ).toEqual({
      ok: true,
      canonicalRows: ['evidence|EV-KEEP|テスト成功ログ|PR #76'],
      snapshotDigest: hashText('evidence|EV-KEEP|テスト成功ログ|PR #76'),
    });
    expectFailure(
      extractEvidenceSnapshot({
        body: evidenceOnlyBody,
        evidenceIds: ['EV-EMPTY'],
        hashText,
      }),
      'EVIDENCE_MISSING',
    );
    expectFailure(
      extractEvidenceSnapshot({
        body: evidenceOnlyBody,
        evidenceIds: ['EV-PUNCT'],
        hashText,
      }),
      'EVIDENCE_MISSING',
    );

    const memoCanonicalBody = [
      '### 差分検証メモ',
      '| 項目 | 内容 |',
      '| --- | --- |',
      '| 変更点の要約 | 対象外キー |',
      '| 影響範囲と選定理由 | 第 07 章 |',
      '| 確認結果・証跡リンク | 合格（EV-M1） |',
      '| 補足欄 | TBD |',
      '| 公開判定記録 | https://github.com/org/repo/issues/1 |',
      '| カスタム行 | EV-M2 を確認済み |',
    ].join('\n');
    expect(
      extractEvidenceSnapshot({
        body: memoCanonicalBody,
        evidenceIds: ['EV-M1', 'EV-M2'],
        hashText,
      }),
    ).toEqual({
      ok: true,
      canonicalRows: [
        'memo|影響範囲と選定理由|第 07 章',
        'memo|確認結果・証跡リンク|合格（EV-M1）',
        'memo|公開判定記録|https://github.com/org/repo/issues/1',
        'memo|カスタム行|EV-M2 を確認済み',
      ],
      snapshotDigest: hashText(
        [
          'memo|影響範囲と選定理由|第 07 章',
          'memo|確認結果・証跡リンク|合格（EV-M1）',
          'memo|公開判定記録|https://github.com/org/repo/issues/1',
          'memo|カスタム行|EV-M2 を確認済み',
        ].join('\n'),
      ),
    });

    const memoEvidenceFailWithoutResultWord = [
      '### 差分検証メモ',
      '| 項目 | 内容 |',
      '| --- | --- |',
      '| 証跡リンク | 不合格 |',
      '| カスタム行 | EV-M1 合格 |',
    ].join('\n');
    expectFailure(
      extractEvidenceSnapshot({
        body: memoEvidenceFailWithoutResultWord,
        evidenceIds: ['EV-M1'],
        hashText,
      }),
      'EVIDENCE_JUDGMENT_INVALID',
    );

    const separatorWithoutHeader = [
      '#### 実施結果',
      '| --- | --- |',
      '| 第 01 章 | EV-NOHDR |',
    ].join('\n');
    expectFailure(
      extractEvidenceSnapshot({
        body: separatorWithoutHeader,
        evidenceIds: ['EV-NOHDR'],
        hashText,
      }),
      'EVIDENCE_MISSING',
    );

    expectFailure(
      extractEvidenceSnapshot({
        body: null,
        evidenceIds: ['EV-1'],
        hashText,
      }),
      'EVIDENCE_MISSING',
    );
  });

  it('keeps approval valid when an unrelated note is appended to the SAME comment or an unrelated comment is deleted', () => {
    const ref = makeValidCommentRef(['EV-76-01', 'EV-76-07a']);
    const commentWithAppendedNote: IssueComment = {
      ...VALID_COMMENT,
      body: `${VALID_COMMENT.body}\n\n補足: レビュー対応メモを末尾へ追記しました。\n\n#### 連絡事項\nデプロイは明朝予定です。`,
    };

    expect(
      verifyEvidenceRefs({
        evidenceRefs: [ref],
        prComments: [commentWithAppendedNote],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toEqual({ ok: true });

    expect(
      verifyEvidenceRefs({
        evidenceRefs: [ref],
        prComments: [VALID_COMMENT, UNRELATED_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toEqual({ ok: true });
  });

  it('enforces evidence ID token boundaries and detects expiration or placeholder cells without false positives on 失効がない', () => {
    const reuseRef = makeValidCommentRef(['EV-76-REUSE']);
    expect(
      verifyEvidenceRefs({
        evidenceRefs: [reuseRef],
        prComments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toEqual({ ok: true });

    expectFailure(
      extractEvidenceSnapshot({
        body: VALID_MATRIX_COMMENT_BODY,
        evidenceIds: ['EV-76-0'],
        hashText,
      }),
      'EVIDENCE_MISSING',
    );

    const expiredMarkerBody = `<!-- release-gate:evidence-expired EV-76-07a -->\n${VALID_MATRIX_COMMENT_BODY}`;
    expectFailure(
      extractEvidenceSnapshot({
        body: expiredMarkerBody,
        evidenceIds: ['EV-76-07a'],
        hashText,
      }),
      'EVIDENCE_EXPIRED',
    );

    const expiredLedgerRowBody = VALID_MATRIX_COMMENT_BODY.replace(
      '| EV-76-07a | strict-cache リプレイ成功 | PR #76 コメント（無期限） | 確認済み |',
      '| EV-76-07a | strict-cache リプレイ成功 | 保持期限切れにより失効 | 確認済み |',
    );
    expectFailure(
      extractEvidenceSnapshot({
        body: expiredLedgerRowBody,
        evidenceIds: ['EV-76-07a'],
        hashText,
      }),
      'EVIDENCE_EXPIRED',
    );

    const invalidLedgerJudgmentBody = VALID_MATRIX_COMMENT_BODY.replace(
      '| EV-76-07a | strict-cache リプレイ成功 | PR #76 コメント（無期限） | 確認済み |',
      '| EV-76-07a | 不合格ログ | PR #76 コメント（無期限） | 確認済み |',
    );
    expectFailure(
      extractEvidenceSnapshot({
        body: invalidLedgerJudgmentBody,
        evidenceIds: ['EV-76-07a'],
        hashText,
      }),
      'EVIDENCE_JUDGMENT_INVALID',
    );

    const placeholderLedgerSummaryBody = VALID_MATRIX_COMMENT_BODY.replace(
      '| EV-76-07a | strict-cache リプレイ成功 | PR #76 コメント（無期限） | 確認済み |',
      '| EV-76-07a | TBD | PR #76 コメント（無期限） | 確認済み |',
    );
    expectFailure(
      extractEvidenceSnapshot({
        body: placeholderLedgerSummaryBody,
        evidenceIds: ['EV-76-07a'],
        hashText,
      }),
      'EVIDENCE_MISSING',
    );

    const expiredResultRowBody = VALID_MATRIX_COMMENT_BODY.replace(
      '| 第 07 章 | 01 | 実行確認 | キャッシュリプレイ成功 | 合格 | `EV-76-07a` |',
      '| 第 07 章 | 01 | 実行確認 | 証跡が失効済み | 合格 | `EV-76-07a` |',
    );
    expectFailure(
      extractEvidenceSnapshot({
        body: expiredResultRowBody,
        evidenceIds: ['EV-76-07a'],
        hashText,
      }),
      'EVIDENCE_EXPIRED',
    );

    const expiredReuseRowBody = VALID_MATRIX_COMMENT_BODY.replace(
      '対象コード、依存関係、実行条件、証跡に変更と失効がないため',
      '原本の保持期限切れにより失効',
    );
    expectFailure(
      extractEvidenceSnapshot({
        body: expiredReuseRowBody,
        evidenceIds: ['EV-76-REUSE'],
        hashText,
      }),
      'EVIDENCE_EXPIRED',
    );

    const placeholderReuseRowBody = VALID_MATRIX_COMMENT_BODY.replace(
      '対象コード、依存関係、実行条件、証跡に変更と失効がないため',
      'TBD',
    );
    expectFailure(
      extractEvidenceSnapshot({
        body: placeholderReuseRowBody,
        evidenceIds: ['EV-76-REUSE'],
        hashText,
      }),
      'EVIDENCE_MISSING',
    );

    expectFailure(
      extractEvidenceSnapshot({
        body: VALID_MATRIX_COMMENT_BODY,
        evidenceIds: ['EV-76-07a'],
        hashText,
        expiredEvidenceIds: ['EV-76-07a'],
      }),
      'EVIDENCE_EXPIRED',
    );
  });

  it('validates pr-body 差分検証メモ evidence and detects memo edits while ignoring unrelated PR sections', () => {
    const prBodyRef = makeValidPrBodyRef();

    expect(
      verifyEvidenceRefs({
        evidenceRefs: [prBodyRef],
        prBody: `${VALID_PR_MEMO_BODY}\n\n## 関連 Issue\n\nCloses #77`,
        prAuthor: { login: OWNER_A, type: 'User' },
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toEqual({ ok: true });

    expect(
      verifyEvidenceRefs({
        evidenceRefs: [prBodyRef],
        prBody: VALID_PR_MEMO_BODY,
        prAuthor: null,
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toEqual({ ok: true });

    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [prBodyRef],
        prBody: VALID_PR_MEMO_BODY.replace(
          '合格（EV-76-MEMO',
          '不合格（EV-76-MEMO',
        ),
        prAuthor: { login: OWNER_A, type: 'User' },
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_JUDGMENT_INVALID',
    );

    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [prBodyRef],
        prBody: VALID_PR_MEMO_BODY.replace(
          '合格（EV-76-MEMO',
          '未検証（EV-76-MEMO',
        ),
        prAuthor: { login: OWNER_A, type: 'User' },
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_JUDGMENT_INVALID',
    );

    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [prBodyRef],
        prBody: VALID_PR_MEMO_BODY.replace(
          '合格（EV-76-MEMO',
          '失効（EV-76-MEMO',
        ),
        prAuthor: { login: OWNER_A, type: 'User' },
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_EXPIRED',
    );

    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [prBodyRef],
        prBody: VALID_PR_MEMO_BODY.replace(
          '| 未検証の必須項目と理由 | なし |',
          '| 未検証の必須項目と理由 | X-11 実機未実施 |',
        ),
        prAuthor: { login: OWNER_A, type: 'User' },
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_CONTENT_CHANGED',
    );

    const memoWithSecondFailRow = `${VALID_PR_MEMO_BODY}\n| 追加の確認結果 | 不合格 |`;
    expectFailure(
      extractEvidenceSnapshot({
        body: memoWithSecondFailRow,
        evidenceIds: ['EV-76-MEMO'],
        hashText,
      }),
      'EVIDENCE_JUDGMENT_INVALID',
    );

    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [prBodyRef],
        prBody: VALID_PR_MEMO_BODY,
        prAuthor: { login: OTHER_USER, type: 'User' },
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_UNAUTHORIZED_AUTHOR',
    );

    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [prBodyRef],
        prBody: VALID_PR_MEMO_BODY,
        prAuthor: { login: OWNER_B, type: 'User' },
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A, OWNER_B],
        hashText,
      }),
      'EVIDENCE_UNAUTHORIZED_AUTHOR',
    );
  });

  it('validates independent-url reuseReason, expired flag, and expiresAt boundary against nowIso', () => {
    expect(
      verifyEvidenceRefs({
        evidenceRefs: [VALID_URL_REF],
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        nowIso: '2026-12-25T00:00:00Z',
        hashText,
      }),
    ).toEqual({ ok: true });

    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [VALID_URL_REF],
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        nowIso: '2026-12-25T00:00:01Z',
        hashText,
      }),
      'EVIDENCE_EXPIRED',
    );

    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [VALID_URL_REF],
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        nowIso: undefined,
        hashText,
      }),
      'EVIDENCE_EXPIRED',
    );

    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [{ ...VALID_URL_REF, expired: true }],
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        nowIso: '2026-12-20T00:00:00Z',
        hashText,
      }),
      'EVIDENCE_EXPIRED',
    );
  });

  it('rejects missing comments, unauthorized/bot authors, placeholder bodies, and malformed evidence lists', () => {
    const ref = makeValidCommentRef(['EV-76-07a']);

    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [],
        prComments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_MISSING',
    );
    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [{ kind: 'bad' } as unknown as EvidenceRef],
        prComments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_MISSING',
    );
    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [ref],
        prComments: [],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_COMMENT_MISSING',
    );
    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [ref],
        prComments: [
          { ...VALID_COMMENT, user: { login: BOT_USER, type: 'Bot' } },
        ],
        allowedEvidenceAuthors: [OWNER_A, BOT_USER],
        hashText,
      }),
      'EVIDENCE_UNAUTHORIZED_AUTHOR',
    );
    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [ref],
        prComments: [
          { ...VALID_COMMENT, user: { login: 'custom[bot]', type: 'User' } },
        ],
        allowedEvidenceAuthors: [OWNER_A, 'custom[bot]'],
        hashText,
      }),
      'EVIDENCE_UNAUTHORIZED_AUTHOR',
    );
    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [ref],
        prComments: [{ ...VALID_COMMENT, user: null }],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
      'EVIDENCE_UNAUTHORIZED_AUTHOR',
    );
    expectFailure(
      verifyEvidenceRefs({
        evidenceRefs: [ref],
        prComments: [
          { ...VALID_COMMENT, user: { login: OWNER_B, type: 'User' } },
        ],
        allowedEvidenceAuthors: [OWNER_A, OWNER_B],
        hashText,
      }),
      'EVIDENCE_UNAUTHORIZED_AUTHOR',
    );
    expectFailure(
      extractEvidenceSnapshot({ body: '   ', evidenceIds: ['EV-1'], hashText }),
      'EVIDENCE_MISSING',
    );
    expectFailure(
      extractEvidenceSnapshot({ body: 'TBD', evidenceIds: ['EV-1'], hashText }),
      'EVIDENCE_MISSING',
    );
    expectFailure(
      extractEvidenceSnapshot({
        body: VALID_MATRIX_COMMENT_BODY,
        evidenceIds: [],
        hashText,
      }),
      'EVIDENCE_MISSING',
    );
  });
});

describe('Section 3.1: replay-proof approvals, defensive cloning, and explicit re-approval', () => {
  it('blocks replaying the same requestId or stale expectedGeneration after revoke, and allows fresh explicit re-approval', () => {
    const ledger = createSimulatedLedger();
    releaseHold(ledger);
    const commentRef = makeValidCommentRef(['EV-76-01', 'EV-76-07a']);
    const evidenceDigest = computeEvidenceRefsDigest([commentRef], hashText);

    const genAtApprove1 = ledger.state.generation;
    const token1 = computeConfirmationToken({
      prNumber: 76,
      generation: genAtApprove1,
      holdGeneration: ledger.state.globalHold.generation,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      evidenceDigest,
      hashText,
    });
    const approve1Command = {
      type: 'approve-release' as const,
      requestId: '  gha-run-1001  ',
      expectedGeneration: genAtApprove1,
      actor: OWNER_A,
      timestamp: '2026-12-18T11:10:00Z',
      prNumber: 76,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      confirmToken: `  ${token1}  `,
      reason: '  初回承認  ',
      handoffRef: '  docs/release-note.md  ',
      acknowledgesDeployment: true,
      decisionRecordUrl: DECISION_URL,
      evidenceRefs: [commentRef],
    };
    const approve1Res = appendSignedCommand(ledger, approve1Command, token1);
    expect(approve1Res.ok).toBe(true);
    expect(ledger.state.approvals['76']).toMatchObject({
      reason: '初回承認',
      handoffRef: 'docs/release-note.md',
      acknowledgesDeployment: true,
    });

    const eval1 = evaluatePrGate({
      state: ledger.state,
      pr: makePr(),
      comments: [VALID_COMMENT],
      allowedEvidenceAuthors: [OWNER_A],
      expectedGeneration: ledger.state.generation,
      nowIso: '2026-12-18T11:11:00Z',
      hashText,
    });
    expect(eval1).toEqual({
      allowed: true,
      commitState: 'success',
      code: 'APPROVED_RELEASE',
      description: 'gen=3 release base=1111111 cand=ccccccc',
      skipPublish: false,
      alreadyMerged: false,
      generation: 3,
      mode: 'release',
    });

    const revokeRes = appendSignedCommand(ledger, {
      type: 'revoke-pr',
      requestId: 'gha-run-1002',
      actor: OWNER_A,
      timestamp: '2026-12-18T11:15:00Z',
      prNumber: 76,
      reason: '  回帰検知により取り消し  ',
    });
    expect(revokeRes.ok).toBe(true);
    expect(ledger.state.approvals['76'].status).toBe('revoked');
    expect(ledger.state.approvals['76'].revocationReason).toBe(
      '回帰検知により取り消し',
    );

    expectFailure(
      prepareCommandEvent({
        currentState: ledger.state,
        processedRequestIds: ledger.processedRequestIds,
        command: approve1Command,
      }),
      'DUPLICATE_REQUEST_ID',
    );

    expectFailure(
      prepareCommandEvent({
        currentState: ledger.state,
        processedRequestIds: ledger.processedRequestIds,
        command: { ...approve1Command, requestId: 'gha-run-1003' },
      }),
      'EXPECTED_GENERATION_MISMATCH',
    );

    const duplicateSignedComment: IssueComment = {
      id: ledger.nextCommentId,
      body: ledger.comments[2].body,
      user: { login: BOT_USER, type: 'Bot' },
    };
    const replayedWithDup = replayLedgerEvents({
      ledgerIssue: ledger.issue,
      ledgerComments: [...ledger.comments, duplicateSignedComment],
      allowedLedgerAuthors: allowedStateAuthors(ledger.state.releaseOwners),
      verifySignature: fastVerify,
      hashText,
    });
    expect(replayedWithDup.ok).toBe(true);
    if (replayedWithDup.ok) {
      expect(replayedWithDup.state.approvals['76'].status).toBe('revoked');
      expect(replayedWithDup.rejectedEvents).toEqual([
        expect.objectContaining({
          commentId: ledger.nextCommentId,
          requestId: 'gha-run-1001',
          code: 'DUPLICATE_REQUEST_ID',
        }),
      ]);
    }

    const genAtApprove2 = ledger.state.generation;
    const token2 = computeConfirmationToken({
      prNumber: 76,
      generation: genAtApprove2,
      holdGeneration: ledger.state.globalHold.generation,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      evidenceDigest,
      hashText,
    });
    expect(token2).not.toBe(token1);

    expectFailure(
      prepareCommandEvent({
        currentState: ledger.state,
        processedRequestIds: ledger.processedRequestIds,
        command: {
          ...approve1Command,
          requestId: 'gha-run-1004',
          expectedGeneration: genAtApprove2,
          confirmToken: token1,
        },
        expectedConfirmToken: token2,
      }),
      'CONFIRMATION_MISMATCH',
    );

    const reapproveRes = appendSignedCommand(
      ledger,
      {
        ...approve1Command,
        requestId: 'gha-run-1005',
        expectedGeneration: genAtApprove2,
        confirmToken: token2,
        timestamp: '2026-12-18T11:30:00Z',
        reason: '修正確認後の明示的な再承認',
        handoffRef: '   ',
        acknowledgesDeployment: false,
      },
      token2,
    );
    expect(reapproveRes.ok).toBe(true);
    expect(ledger.state.approvals['76'].status).toBe('active');
    expect(ledger.state.approvals['76'].handoffRef).toBe('');
    expect(ledger.state.approvals['76'].acknowledgesDeployment).toBe(false);
  });

  it('clones all EvidenceRef variants defensively across approvals and hold transitions', () => {
    const ledger = createSimulatedLedger();
    releaseHold(ledger);
    const prBodyWithAuthor = makeValidPrBodyRef();
    const prBodyNoAuthor: EvidenceRef = {
      kind: 'pr-body',
      url: PR_URL,
      evidenceIds: ['EV-76-MEMO'],
      snapshotDigest: prBodyWithAuthor.snapshotDigest,
    };
    const commentNoAuthor: EvidenceRef = {
      kind: 'issue-comment',
      commentId: 701,
      url: COMMENT_URL,
      evidenceIds: ['EV-76-07a'],
      snapshotDigest: makeValidCommentRef(['EV-76-07a']).snapshotDigest,
    };
    const urlWithFlags: EvidenceRef = {
      ...VALID_URL_REF,
      expired: false,
    };
    const urlMinimal: EvidenceRef = {
      kind: 'independent-url',
      url: INDEPENDENT_URL,
      evidenceIds: ['EV-URL-02'],
      reuseReason: '最小再利用',
    };
    const inputRefs: EvidenceRef[] = [
      prBodyWithAuthor,
      prBodyNoAuthor,
      commentNoAuthor,
      urlWithFlags,
      urlMinimal,
    ];
    const digest = computeEvidenceRefsDigest(inputRefs, hashText);
    const token = computeConfirmationToken({
      prNumber: 76,
      generation: ledger.state.generation,
      holdGeneration: ledger.state.globalHold.generation,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      evidenceDigest: digest,
      hashText,
    });

    const prepared = prepareCommandEvent({
      currentState: ledger.state,
      processedRequestIds: ledger.processedRequestIds,
      command: {
        type: 'approve-release',
        requestId: 'req-clone-all',
        expectedGeneration: ledger.state.generation,
        actor: OWNER_A,
        timestamp: '2026-12-18T11:20:00Z',
        prNumber: 76,
        baseSha: BASE_SHA_1,
        headSha: HEAD_SHA_1,
        mergeCandidateSha: CAND_SHA_1,
        confirmToken: token,
        reason: '全証跡種別テスト',
        decisionRecordUrl: DECISION_URL,
        evidenceRefs: inputRefs,
      },
      expectedConfirmToken: token,
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok || prepared.payload.type !== 'approve-release') return;

    const snapshotBeforeMutation = structuredClone(prepared.payload);
    expect(prepared.payload.evidenceRefs).toStrictEqual([
      {
        kind: 'pr-body',
        evidenceIds: ['EV-76-MEMO'],
        url: PR_URL,
        snapshotDigest: prBodyWithAuthor.snapshotDigest,
        authorLogin: OWNER_A,
      },
      {
        kind: 'pr-body',
        evidenceIds: ['EV-76-MEMO'],
        url: PR_URL,
        snapshotDigest: prBodyWithAuthor.snapshotDigest,
      },
      {
        kind: 'issue-comment',
        commentId: 701,
        evidenceIds: ['EV-76-07a'],
        url: COMMENT_URL,
        snapshotDigest: commentNoAuthor.snapshotDigest,
      },
      {
        kind: 'independent-url',
        url: INDEPENDENT_URL,
        evidenceIds: ['EV-URL-01'],
        reuseReason: '同一ビルド成果物の再検証記録',
        expired: false,
        expiresAt: '2026-12-25T00:00:00Z',
      },
      {
        kind: 'independent-url',
        url: INDEPENDENT_URL,
        evidenceIds: ['EV-URL-02'],
        reuseReason: '最小再利用',
      },
    ]);
    prBodyWithAuthor.evidenceIds.push('MUTATED');
    commentNoAuthor.evidenceIds.push('MUTATED');
    urlWithFlags.evidenceIds.push('MUTATED');
    expect(prepared.payload).toEqual(snapshotBeforeMutation);

    const appRes = appendSignedCommand(
      ledger,
      {
        type: 'approve-release',
        requestId: 'req-clone-all-apply',
        expectedGeneration: ledger.state.generation,
        actor: OWNER_A,
        timestamp: '2026-12-18T11:21:00Z',
        prNumber: 76,
        baseSha: BASE_SHA_1,
        headSha: HEAD_SHA_1,
        mergeCandidateSha: CAND_SHA_1,
        confirmToken: token,
        reason: '全証跡種別適用',
        decisionRecordUrl: DECISION_URL,
        evidenceRefs: [
          makeValidPrBodyRef(),
          prBodyNoAuthor,
          {
            kind: 'issue-comment',
            commentId: 701,
            url: COMMENT_URL,
            evidenceIds: ['EV-76-07a'],
            snapshotDigest: commentNoAuthor.snapshotDigest,
          },
          { ...VALID_URL_REF, expired: false },
          urlMinimal,
        ],
      },
      token,
    );
    expect(appRes.ok).toBe(true);
    expect(ledger.state.approvals['76'].evidenceRefs).toHaveLength(5);
    expect(
      evaluatePrGate({
        state: ledger.state,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        nowIso: '2026-12-20T00:00:00Z',
        hashText,
      }),
    ).toMatchObject({ allowed: true, code: 'APPROVED_RELEASE' });
  });

  it('invalidates active approvals on hold-start and hold-release without ever resurrecting old approvals', () => {
    const ledger = createSimulatedLedger();
    const commentRef = makeValidCommentRef(['EV-76-07a']);
    const evidenceDigest = computeEvidenceRefsDigest([commentRef], hashText);

    const earlyToken = computeConfirmationToken({
      prNumber: 76,
      generation: ledger.state.generation,
      holdGeneration: ledger.state.globalHold.generation,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      evidenceDigest,
      hashText,
    });
    const earlyRes = appendSignedCommand(
      ledger,
      {
        type: 'approve-early-merge',
        requestId: 'req-early-1',
        expectedGeneration: ledger.state.generation,
        actor: OWNER_B,
        timestamp: '2026-12-18T10:30:00Z',
        prNumber: 76,
        baseSha: BASE_SHA_1,
        headSha: HEAD_SHA_1,
        mergeCandidateSha: CAND_SHA_1,
        confirmToken: earlyToken,
        reason: '  先行マージ承認  ',
        handoffRef: '  docs/handoff.md  ',
        acknowledgesDeployment: true,
        decisionRecordUrl: DECISION_URL,
        evidenceRefs: [commentRef],
      },
      earlyToken,
    );
    expect(earlyRes.ok).toBe(true);
    expect(
      evaluatePrGate({
        state: ledger.state,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toEqual({
      allowed: true,
      commitState: 'success',
      code: 'APPROVED_EARLY_MERGE',
      description: 'gen=2 early-merge base=1111111 cand=ccccccc',
      skipPublish: false,
      alreadyMerged: false,
      generation: 2,
      mode: 'early-merge',
    });

    const hrToken = computeHoldReleaseToken({
      generation: ledger.state.generation,
      holdGeneration: ledger.state.globalHold.generation,
      hashText,
    });
    const hrRes = appendSignedCommand(
      ledger,
      {
        type: 'hold-release',
        requestId: 'req-release-with-handoff',
        expectedGeneration: ledger.state.generation,
        actor: OWNER_A,
        timestamp: '2026-12-18T11:00:00Z',
        reason: '  解除理由  ',
        handoffRef: '  docs/released.md  ',
        confirmToken: `  ${hrToken}  `,
      },
      hrToken,
    );
    expect(hrRes.ok).toBe(true);
    expect(ledger.state.globalHold).toEqual({
      active: false,
      generation: 2,
      reason: '解除理由',
      updatedAt: '2026-12-18T11:00:00Z',
      updatedBy: OWNER_A,
      handoffRef: 'docs/released.md',
    });
    expect(ledger.state.approvals['76']).toMatchObject({
      status: 'invalidated',
      revocationReason: 'global-hold-released',
    });

    const releaseToken = computeConfirmationToken({
      prNumber: 76,
      generation: ledger.state.generation,
      holdGeneration: ledger.state.globalHold.generation,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      evidenceDigest,
      hashText,
    });
    appendSignedCommand(
      ledger,
      {
        type: 'approve-release',
        requestId: 'req-rel-approve',
        expectedGeneration: ledger.state.generation,
        actor: OWNER_A,
        timestamp: '2026-12-18T11:20:00Z',
        prNumber: 76,
        baseSha: BASE_SHA_1,
        headSha: HEAD_SHA_1,
        mergeCandidateSha: CAND_SHA_1,
        confirmToken: releaseToken,
        reason: '通常承認',
        decisionRecordUrl: DECISION_URL,
        evidenceRefs: [commentRef],
      },
      releaseToken,
    );

    appendSignedCommand(ledger, {
      type: 'revoke-pr',
      requestId: 'req-revoke-other',
      actor: OWNER_A,
      timestamp: '2026-12-18T11:25:00Z',
      prNumber: 88,
      reason: '未承認 PR の事前取り消し',
    });
    expect(ledger.state.approvals['88']).toEqual({
      prNumber: 88,
      mode: 'release',
      status: 'revoked',
      generation: ledger.state.generation,
      holdGeneration: ledger.state.globalHold.generation,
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
      revokedAt: '2026-12-18T11:25:00Z',
      revokedBy: OWNER_A,
      revocationReason: '未承認 PR の事前取り消し',
    });
    const revoked88BeforeHold = structuredClone(ledger.state.approvals['88']);

    appendSignedCommand(ledger, {
      type: 'hold-start',
      requestId: 'req-hold-2',
      actor: OWNER_B,
      timestamp: '2026-12-18T11:30:00Z',
      reason: '  緊急停止  ',
      handoffRef: '  docs/incident.md  ',
    });
    expect(ledger.state.globalHold).toEqual({
      active: true,
      generation: 3,
      reason: '緊急停止',
      updatedAt: '2026-12-18T11:30:00Z',
      updatedBy: OWNER_B,
      handoffRef: 'docs/incident.md',
    });
    expect(ledger.state.approvals['76']).toMatchObject({
      status: 'invalidated',
      revocationReason: 'global-hold-started',
    });
    expect(ledger.state.approvals['88']).toEqual(revoked88BeforeHold);

    appendSignedCommand(ledger, {
      type: 'revoke-pr',
      requestId: 'req-revoke-during-hold',
      actor: OWNER_A,
      timestamp: '2026-12-18T11:35:00Z',
      prNumber: 89,
      reason: '保留中の事前取り消し',
    });
    expect(ledger.state.approvals['89']).toEqual({
      prNumber: 89,
      mode: 'early-merge',
      status: 'revoked',
      generation: ledger.state.generation,
      holdGeneration: 3,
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
      revokedAt: '2026-12-18T11:35:00Z',
      revokedBy: OWNER_A,
      revocationReason: '保留中の事前取り消し',
    });
  });
});

describe('Section 3.3: concurrent append-only ordering and stale generation fencing', () => {
  it('ensures concurrent hold-start or revoke-pr always wins over concurrent approve-release regardless of comment ID order', () => {
    const commentRef = makeValidCommentRef(['EV-76-07a']);
    const evidenceDigest = computeEvidenceRefsDigest([commentRef], hashText);

    for (const order of ['emergency-first', 'approve-first'] as const) {
      for (const emergencyType of ['hold-start', 'revoke-pr'] as const) {
        const ledger = createSimulatedLedger();
        releaseHold(ledger);
        const gen = ledger.state.generation;
        const token = computeConfirmationToken({
          prNumber: 76,
          generation: gen,
          holdGeneration: ledger.state.globalHold.generation,
          baseSha: BASE_SHA_1,
          headSha: HEAD_SHA_1,
          mergeCandidateSha: CAND_SHA_1,
          evidenceDigest,
          hashText,
        });

        const approvePrepared = prepareCommandEvent({
          currentState: ledger.state,
          processedRequestIds: ledger.processedRequestIds,
          command: {
            type: 'approve-release',
            requestId: 'req-concurrent-approve',
            expectedGeneration: gen,
            actor: OWNER_A,
            timestamp: '2026-12-18T12:00:00Z',
            prNumber: 76,
            baseSha: BASE_SHA_1,
            headSha: HEAD_SHA_1,
            mergeCandidateSha: CAND_SHA_1,
            confirmToken: token,
            reason: '並行承認',
            decisionRecordUrl: DECISION_URL,
            evidenceRefs: [commentRef],
          },
          expectedConfirmToken: token,
        });
        const emergencyPrepared = prepareCommandEvent({
          currentState: ledger.state,
          processedRequestIds: ledger.processedRequestIds,
          command:
            emergencyType === 'hold-start'
              ? {
                  type: 'hold-start',
                  requestId: 'req-concurrent-emergency',
                  actor: OWNER_B,
                  timestamp: '2026-12-18T12:00:01Z',
                  reason: '緊急停止',
                  handoffRef: 'docs/incident.md',
                }
              : {
                  type: 'revoke-pr',
                  requestId: 'req-concurrent-emergency',
                  actor: OWNER_B,
                  timestamp: '2026-12-18T12:00:01Z',
                  prNumber: 76,
                  reason: '緊急取り消し',
                },
        });
        if (!approvePrepared.ok || !emergencyPrepared.ok) {
          throw new Error('prepare failed');
        }

        const approveBody = renderEventComment(
          signLedgerEvent(approvePrepared.payload, fastSign),
        );
        const emergencyBody = renderEventComment(
          signLedgerEvent(emergencyPrepared.payload, fastSign),
        );

        const c1: IssueComment = {
          id: 200,
          body: order === 'emergency-first' ? emergencyBody : approveBody,
          user: { login: BOT_USER, type: 'Bot' },
        };
        const c2: IssueComment = {
          id: 201,
          body: order === 'emergency-first' ? approveBody : emergencyBody,
          user: { login: BOT_USER, type: 'Bot' },
        };

        const replayed = replayLedgerEvents({
          ledgerIssue: ledger.issue,
          ledgerComments: [...ledger.comments, c2, c1],
          allowedLedgerAuthors: allowedStateAuthors(ledger.state.releaseOwners),
          verifySignature: fastVerify,
          hashText,
        });
        expect(replayed.ok).toBe(true);
        if (!replayed.ok) continue;

        const evaluation = evaluatePrGate({
          state: replayed.state,
          pr: makePr(),
          comments: [VALID_COMMENT],
          allowedEvidenceAuthors: [OWNER_A],
          hashText,
        });
        expect(evaluation.allowed).toBe(false);
        expect(evaluation.commitState).toBe('failure');
        if (order === 'emergency-first') {
          expect(replayed.rejectedEvents).toEqual([
            expect.objectContaining({
              commentId: 201,
              requestId: 'req-concurrent-approve',
              code: 'EXPECTED_GENERATION_MISMATCH',
            }),
          ]);
        }
      }
    }
  });

  it('applies newly appended signed hold-start immediately even before the summary checkpoint body patch finishes', () => {
    const ledger = createSimulatedLedger();
    releaseHold(ledger);

    const res = appendSignedCommand(
      ledger,
      {
        type: 'hold-start',
        requestId: 'req-hold-unpatched',
        actor: OWNER_A,
        timestamp: '2026-12-18T12:10:00Z',
        reason: '緊急停止（本文パッチ前）',
        handoffRef: 'docs/incident.md',
      },
      undefined,
      { patchCheckpoint: false },
    );
    expect(res.ok).toBe(true);
    expect(ledger.state.globalHold.active).toBe(true);
    expect(ledger.state.generation).toBe(3);
  });

  it('skips publishing when a delayed reconcile sees a newer generation (STALE_GENERATION)', () => {
    const ledger = createSimulatedLedger();
    releaseHold(ledger);
    const decision = evaluatePrGate({
      state: ledger.state,
      pr: makePr(),
      comments: [VALID_COMMENT],
      allowedEvidenceAuthors: [OWNER_A],
      expectedGeneration: ledger.state.generation - 1,
      hashText,
    });
    expect(decision).toEqual({
      allowed: false,
      commitState: 'failure',
      code: 'STALE_GENERATION',
      description: 'STALE_GENERATION: expected=1 live=2',
      skipPublish: true,
      alreadyMerged: false,
    });
  });
});

describe('Section 3.4: tamper-proof signed ledger with real RSA-SHA256', () => {
  it('fails closed on direct Ledger Issue body edit, forged event comments, and deleted event comments under real RSA-SHA256', () => {
    const { rsaSign, wrongRsaSign, rsaVerify } = getRsaCrypto();
    const ledger = createSimulatedLedger([OWNER_A, OWNER_B], {
      sign: rsaSign,
      verify: rsaVerify,
    });
    releaseHold(ledger);
    const commentRef = makeValidCommentRef(['EV-76-07a']);
    const evidenceDigest = computeEvidenceRefsDigest([commentRef], hashText);
    const token = computeConfirmationToken({
      prNumber: 76,
      generation: ledger.state.generation,
      holdGeneration: ledger.state.globalHold.generation,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      evidenceDigest,
      hashText,
    });
    appendSignedCommand(
      ledger,
      {
        type: 'approve-release',
        requestId: 'req-app-34',
        expectedGeneration: ledger.state.generation,
        actor: OWNER_A,
        timestamp: '2026-12-18T12:00:00Z',
        prNumber: 76,
        baseSha: BASE_SHA_1,
        headSha: HEAD_SHA_1,
        mergeCandidateSha: CAND_SHA_1,
        confirmToken: token,
        reason: '承認',
        decisionRecordUrl: DECISION_URL,
        evidenceRefs: [commentRef],
      },
      token,
    );
    appendSignedCommand(ledger, {
      type: 'revoke-pr',
      requestId: 'req-rev-34',
      actor: OWNER_A,
      timestamp: '2026-12-18T12:05:00Z',
      prNumber: 76,
      reason: '取り消し',
    });

    const allowed = allowedStateAuthors(ledger.state.releaseOwners);

    const tamperedBody = (ledger.issue.body ?? '').replace(
      '"status": "revoked"',
      '"status": "active"',
    );
    expectFailure(
      replayLedgerEvents({
        ledgerIssue: { ...ledger.issue, body: tamperedBody },
        ledgerComments: ledger.comments,
        allowedLedgerAuthors: allowed,
        verifySignature: rsaVerify,
        hashText,
      }),
      'LEDGER_CHECKPOINT_INVALID',
    );

    const wrongKeyCheckpoint = createSignedCheckpoint({
      state: ledger.state,
      eventCount: ledger.comments.length,
      maxCommentId: ledger.comments[ledger.comments.length - 1].id,
      signPayload: wrongRsaSign,
      hashText,
    });
    expectFailure(
      replayLedgerEvents({
        ledgerIssue: {
          ...ledger.issue,
          body: renderLedgerBody(ledger.state, wrongKeyCheckpoint),
        },
        ledgerComments: ledger.comments,
        allowedLedgerAuthors: allowed,
        verifySignature: rsaVerify,
        hashText,
      }),
      'LEDGER_CHECKPOINT_INVALID',
    );

    const forgedEvent = signLedgerEvent(
      {
        version: 1,
        requestId: 'req-forged',
        type: 'hold-release',
        expectedGeneration: ledger.state.generation,
        actor: OWNER_A,
        timestamp: '2026-12-18T12:10:00Z',
        reason: '偽造解除',
      },
      wrongRsaSign,
    );
    expectFailure(
      replayLedgerEvents({
        ledgerIssue: ledger.issue,
        ledgerComments: [
          ...ledger.comments,
          {
            id: 200,
            body: renderEventComment(forgedEvent),
            user: { login: OTHER_USER, type: 'User' },
          },
        ],
        allowedLedgerAuthors: allowed,
        verifySignature: rsaVerify,
        hashText,
      }),
      'EVENT_SIGNATURE_INVALID',
    );

    expectFailure(
      replayLedgerEvents({
        ledgerIssue: ledger.issue,
        ledgerComments: ledger.comments.slice(0, -1),
        allowedLedgerAuthors: allowed,
        verifySignature: rsaVerify,
        hashText,
      }),
      'LEDGER_HISTORY_TRUNCATED',
    );

    const arrowRes = appendSignedCommand(ledger, {
      type: 'hold-start',
      requestId: 'req-arrow-rsa',
      actor: OWNER_A,
      timestamp: '2026-12-18T12:30:00Z',
      reason: '確認フロー A --> B の異常を検知',
      handoffRef: 'docs/handoff.md',
    });
    expect(arrowRes.ok).toBe(true);
    expect(ledger.state.globalHold.reason).toBe(
      '確認フロー A --> B の異常を検知',
    );
  });

  it('validates signed checkpoint schemas, truncated maxCommentId/generation, malformed event comments, and post-deploy-reminder compatibility', () => {
    const ledger = createSimulatedLedger();
    const allowed = allowedStateAuthors(ledger.state.releaseOwners);

    const makeSignedRawCheckpointBody = (
      rawUnsigned: Record<string, unknown>,
    ) => {
      const sig = fastSign(canonicalizeJson(rawUnsigned));
      const full = { ...rawUnsigned, sig };
      return [
        LEDGER_MARKER,
        `<!-- release-gate:checkpoint ${canonicalizeJson(full)} -->`,
        '```json',
        JSON.stringify(ledger.state, null, 2),
        '```',
      ].join('\n');
    };

    const validCrlfBody = (ledger.issue.body ?? '').replaceAll('\n', '\r\n');
    expect(
      replayLedgerEvents({
        ledgerIssue: { ...ledger.issue, body: validCrlfBody },
        ledgerComments: ledger.comments,
        allowedLedgerAuthors: allowed,
        verifySignature: fastVerify,
        hashText,
      }).ok,
    ).toBe(true);

    const badBodies: Array<string | null> = [
      null,
      `wrong-line-1\n${ledger.issue.body}`,
      `${LEDGER_MARKER}\nno checkpoint`,
      `${LEDGER_MARKER}\n<!-- release-gate:checkpoint malformed -->`,
      `${LEDGER_MARKER}\n<!-- release-gate:checkpoint {} --> trailing`,
      `${LEDGER_MARKER}\n<!-- release-gate:checkpoint {not-json} -->`,
      `${ledger.issue.body}\n<!-- release-gate:checkpoint {} -->`,
      (ledger.issue.body ?? '').replace(/```json[\s\S]*```/, 'no json block'),
      (ledger.issue.body ?? '').replace('```json', 'prefix ```json'),
      (ledger.issue.body ?? '').replace(/```$/, '``` trailing'),
      (ledger.issue.body ?? '').replace(
        /```json[\s\S]*```/,
        '```json\n{bad-json}\n```',
      ),
      makeSignedRawCheckpointBody({
        version: 2,
        eventCount: 1,
        maxCommentId: 101,
        generation: 1,
        stateDigest: null,
      }),
      makeSignedRawCheckpointBody({
        version: 1,
        eventCount: -1,
        maxCommentId: 101,
        generation: 1,
        stateDigest: null,
      }),
      makeSignedRawCheckpointBody({
        version: 1,
        eventCount: 1,
        maxCommentId: -1,
        generation: 1,
        stateDigest: null,
      }),
      makeSignedRawCheckpointBody({
        version: 1,
        eventCount: 1,
        maxCommentId: 101,
        generation: -1,
        stateDigest: null,
      }),
      makeSignedRawCheckpointBody({
        version: 1,
        eventCount: 1,
        maxCommentId: 101,
        generation: 1,
        stateDigest: '   ',
      }),
    ];
    for (const badBody of badBodies) {
      expectFailure(
        replayLedgerEvents({
          ledgerIssue: { ...ledger.issue, body: badBody },
          ledgerComments: ledger.comments,
          allowedLedgerAuthors: allowed,
          verifySignature: fastVerify,
          hashText,
        }),
        'LEDGER_CHECKPOINT_INVALID',
      );
    }

    const futureCommentIdCheckpoint = createSignedCheckpoint({
      state: ledger.state,
      eventCount: 1,
      maxCommentId: 500,
      signPayload: fastSign,
      hashText,
    });
    expectFailure(
      replayLedgerEvents({
        ledgerIssue: {
          ...ledger.issue,
          body: renderLedgerBody(ledger.state, futureCommentIdCheckpoint),
        },
        ledgerComments: ledger.comments,
        allowedLedgerAuthors: allowed,
        verifySignature: fastVerify,
        hashText,
      }),
      'LEDGER_HISTORY_TRUNCATED',
    );

    const futureGenCheckpoint = makeSignedRawCheckpointBody({
      version: 1,
      eventCount: 1,
      maxCommentId: 101,
      generation: 99,
      stateDigest: hashText(canonicalizeJson(ledger.state)),
    });
    expectFailure(
      replayLedgerEvents({
        ledgerIssue: { ...ledger.issue, body: futureGenCheckpoint },
        ledgerComments: ledger.comments,
        allowedLedgerAuthors: allowed,
        verifySignature: fastVerify,
        hashText,
      }),
      'LEDGER_HISTORY_TRUNCATED',
    );

    for (const badComment of [
      {
        id: 0,
        body: '<!-- release-gate:event {"version":1} -->',
        user: { login: BOT_USER, type: 'Bot' },
      },
      {
        id: 200,
        body: '<!-- release-gate:event malformed -->',
        user: { login: BOT_USER, type: 'Bot' },
      },
      {
        id: 200,
        body: '<!-- release-gate:event {"version":1} --> trailing',
        user: { login: BOT_USER, type: 'Bot' },
      },
      {
        id: 201,
        body: '<!-- release-gate:event {broken-json} -->',
        user: { login: OTHER_USER, type: 'User' },
      },
      {
        id: 202,
        body: '<!-- release-gate:event {"version":1,"requestId":"no-sig"} -->',
        user: { login: OTHER_USER, type: 'User' },
      },
      {
        id: 203,
        body: renderEventComment(
          signLedgerEvent(
            {
              version: 1,
              requestId: 'wrong-key',
              type: 'hold-start',
              expectedGeneration: null,
              actor: OWNER_A,
              timestamp: '2026-12-18T12:00:00Z',
              reason: 'x',
              handoffRef: 'y',
            },
            wrongFastSign,
          ),
        ),
        user: { login: OTHER_USER, type: 'User' },
      },
    ]) {
      expectFailure(
        replayLedgerEvents({
          ledgerIssue: ledger.issue,
          ledgerComments: [...ledger.comments, badComment],
          allowedLedgerAuthors: allowed,
          verifySignature: fastVerify,
          hashText,
        }),
        'EVENT_SIGNATURE_INVALID',
      );
    }

    const signedBadVersion = {
      version: 2,
      requestId: 'req-v2',
      type: 'hold-start',
      actor: OWNER_A,
      timestamp: '2026-12-18T12:35:00Z',
      reason: 'r',
      handoffRef: 'h',
    };
    const signedMissingType = {
      version: 1,
      requestId: 'req-notype',
      actor: OWNER_A,
      timestamp: '2026-12-18T12:36:00Z',
    };
    const makeRawSignedComment = (
      id: number,
      payload: Record<string, unknown>,
    ): IssueComment => {
      const sig = fastSign(canonicalizeJson(payload));
      return {
        id,
        body: `<!-- release-gate:event ${canonicalizeJson({ ...payload, sig })} -->`,
        user: { login: BOT_USER, type: 'Bot' },
      };
    };

    const replayed = replayLedgerEvents({
      ledgerIssue: ledger.issue,
      ledgerComments: [
        ...ledger.comments,
        { id: 899, body: null, user: { login: OWNER_A, type: 'User' } },
        {
          id: 900,
          body: '人間による運用メモです',
          user: { login: OWNER_A, type: 'User' },
        },
        makeRawSignedComment(901, signedBadVersion),
        makeRawSignedComment(902, signedMissingType),
        makeRawSignedComment(903, {
          version: 1,
          requestId: 'req-dup-init',
          type: 'init',
          expectedGeneration: null,
          actor: OWNER_A,
          timestamp: '2026-12-18T12:40:00Z',
          releaseOwners: [OWNER_A],
          reason: '不正な再初期化',
          handoffRef: 'docs/handoff.md',
        }),
        makeRawSignedComment(904, {
          version: 1,
          requestId: '  req-init-1  ',
          type: 'revoke-pr',
          expectedGeneration: null,
          actor: OWNER_A,
          timestamp: '2026-12-18T12:41:00Z',
          prNumber: 76,
          reason: 'init と同一の requestId 再利用',
        }),
      ],
      allowedLedgerAuthors: allowed,
      verifySignature: fastVerify,
      hashText,
    });
    expect(replayed.ok).toBe(true);
    if (replayed.ok) {
      expect(replayed.state).toEqual(ledger.state);
      expect(replayed.appliedRequestIds).toEqual(['req-init-1']);
      expect(replayed.rejectedEvents).toEqual([
        expect.objectContaining({
          commentId: 901,
          requestId: 'req-v2',
          type: 'hold-start',
          code: 'INVALID_EVENT_VERSION',
        }),
        expect.objectContaining({
          commentId: 902,
          requestId: 'req-notype',
          type: 'unknown',
          code: 'UNKNOWN_COMMAND',
        }),
        expect.objectContaining({
          commentId: 903,
          requestId: 'req-dup-init',
          type: 'init',
          code: 'DUPLICATE_INIT',
        }),
        expect.objectContaining({
          commentId: 904,
          requestId: 'req-init-1',
          type: 'revoke-pr',
          code: 'DUPLICATE_REQUEST_ID',
        }),
      ]);
      for (const rej of replayed.rejectedEvents) {
        expect(rej.message.trim().length).toBeGreaterThan(0);
      }
    }

    const ledgerForMiddleDelete = createSimulatedLedger();
    releaseHold(ledgerForMiddleDelete, 'req-mid-release');
    appendSignedCommand(ledgerForMiddleDelete, {
      type: 'revoke-pr',
      requestId: 'req-mid-revoke',
      actor: OWNER_A,
      timestamp: '2026-12-18T12:00:00Z',
      prNumber: 76,
      reason: '取り消し',
    });
    expectFailure(
      replayLedgerEvents({
        ledgerIssue: ledgerForMiddleDelete.issue,
        ledgerComments: [
          ledgerForMiddleDelete.comments[0],
          ledgerForMiddleDelete.comments[2],
        ],
        allowedLedgerAuthors: allowed,
        verifySignature: fastVerify,
        hashText,
      }),
      'LEDGER_HISTORY_TRUNCATED',
    );

    expect(
      extractReleaseGateContext(
        [{ ...ledger.issue, title: 'Release Gate Ledger' }],
        76,
      ),
    ).toEqual({
      preReleaseDecision: '公開保留',
      mergeCandidateSha: null,
    });

    releaseHold(ledger, 'req-release-for-reminder');
    const commentRef = makeValidCommentRef(['EV-76-07a']);
    const evidenceDigest = computeEvidenceRefsDigest([commentRef], hashText);
    const token = computeConfirmationToken({
      prNumber: 76,
      generation: ledger.state.generation,
      holdGeneration: ledger.state.globalHold.generation,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      evidenceDigest,
      hashText,
    });
    appendSignedCommand(
      ledger,
      {
        type: 'approve-release',
        requestId: 'req-approve-for-reminder',
        expectedGeneration: ledger.state.generation,
        actor: OWNER_A,
        timestamp: '2026-12-18T13:00:00Z',
        prNumber: 76,
        baseSha: BASE_SHA_1,
        headSha: HEAD_SHA_1,
        mergeCandidateSha: CAND_SHA_1,
        confirmToken: token,
        reason: '公開可',
        decisionRecordUrl: DECISION_URL,
        evidenceRefs: [commentRef],
      },
      token,
    );
    expect(
      extractReleaseGateContext(
        [{ ...ledger.issue, title: 'Release Gate Ledger' }],
        76,
      ),
    ).toEqual({
      preReleaseDecision: '公開可能',
      mergeCandidateSha: CAND_SHA_1,
    });
  });

  it('renders exact event comments, ledger bodies (bootstrap, held, released), and revocation audit comments', () => {
    const ledger = createSimulatedLedger();
    const bootstrapCp = createSignedCheckpoint({
      state: null,
      eventCount: 0,
      maxCommentId: 0,
      signPayload: fastSign,
      hashText,
    });
    expect(renderLedgerBody(null, bootstrapCp)).toBe(
      [
        '<!-- release-gate:state -->',
        `<!-- release-gate:checkpoint ${canonicalizeJson(bootstrapCp)} -->`,
        '# Release Gate Ledger',
        '',
        '- 状態: 初期化中（署名付き init イベントの追記待ち）',
      ].join('\n'),
    );

    const cp1 = createSignedCheckpoint({
      state: ledger.state,
      eventCount: 1,
      maxCommentId: 101,
      signPayload: fastSign,
      hashText,
    });
    expect(renderLedgerBody(ledger.state, cp1)).toBe(
      [
        '<!-- release-gate:state -->',
        `<!-- release-gate:checkpoint ${canonicalizeJson(cp1)} -->`,
        '# Release Gate Ledger',
        '',
        '- 状態: 保留中（holdGeneration: 1）',
        '- 世代: 1',
        '- 有効な承認数: 0',
        `- 最終更新: 2026-12-18T10:00:00Z (${OWNER_A})`,
        '',
        '> 注記: 正本は署名付きイベントコメント列です。本文の JSON は閲覧および配信後通知用の要約であり、ゲート判定では署名付きイベント列を再再生して検証します。',
        '',
        '```json',
        JSON.stringify(ledger.state, null, 2),
        '```',
      ].join('\n'),
    );

    releaseHold(ledger);
    const commentRef = makeValidCommentRef(['EV-76-07a']);
    const digest = computeEvidenceRefsDigest([commentRef], hashText);
    const tok = computeConfirmationToken({
      prNumber: 76,
      generation: ledger.state.generation,
      holdGeneration: ledger.state.globalHold.generation,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      evidenceDigest: digest,
      hashText,
    });
    const signedApprove = signLedgerEvent(
      {
        version: 1,
        requestId: 'req-render-app',
        type: 'approve-release',
        expectedGeneration: ledger.state.generation,
        actor: OWNER_A,
        timestamp: '2026-12-18T12:00:00Z',
        prNumber: 76,
        baseSha: BASE_SHA_1,
        headSha: HEAD_SHA_1,
        mergeCandidateSha: CAND_SHA_1,
        confirmToken: tok,
        reason: '承認理由',
        handoffRef: 'docs/handoff.md',
        decisionRecordUrl: DECISION_URL,
        evidenceRefs: [commentRef],
      },
      fastSign,
    );
    expect(renderEventComment(signedApprove)).toBe(
      [
        `<!-- release-gate:event ${canonicalizeJson(signedApprove)} -->`,
        '### approve-release (`req-render-app`)',
        '',
        `- 実行者: \`${OWNER_A}\``,
        '- 時刻: 2026-12-18T12:00:00Z',
        '- 理由: 承認理由',
        '- 期待世代: 2',
        '- 対象 PR: #76',
        '- 対象 SHA: base=`1111111` head=`aaaaaaa` cand=`ccccccc`',
        '- 引き継ぎ参照: docs/handoff.md',
      ].join('\n'),
    );

    const signedRevoke = signLedgerEvent(
      {
        version: 1,
        requestId: 'req-render-rev',
        type: 'revoke-pr',
        expectedGeneration: null,
        actor: OWNER_B,
        timestamp: '2026-12-18T12:05:00Z',
        prNumber: 76,
        reason: '取り消し理由',
      },
      fastSign,
    );
    expect(renderEventComment(signedRevoke)).toBe(
      [
        `<!-- release-gate:event ${canonicalizeJson(signedRevoke)} -->`,
        '### revoke-pr (`req-render-rev`)',
        '',
        `- 実行者: \`${OWNER_B}\``,
        '- 時刻: 2026-12-18T12:05:00Z',
        '- 理由: 取り消し理由',
        '- 対象 PR: #76',
      ].join('\n'),
    );

    const signedHold = signLedgerEvent(
      {
        version: 1,
        requestId: 'req-render-hold',
        type: 'hold-start',
        expectedGeneration: null,
        actor: OWNER_A,
        timestamp: '2026-12-18T12:06:00Z',
        reason: '保留理由',
        handoffRef: 'docs/hold.md',
      },
      fastSign,
    );
    expect(renderEventComment(signedHold)).toBe(
      [
        `<!-- release-gate:event ${canonicalizeJson(signedHold)} -->`,
        '### hold-start (`req-render-hold`)',
        '',
        `- 実行者: \`${OWNER_A}\``,
        '- 時刻: 2026-12-18T12:06:00Z',
        '- 理由: 保留理由',
        '- 引き継ぎ参照: docs/hold.md',
      ].join('\n'),
    );

    appendSignedCommand(
      ledger,
      {
        type: 'approve-release',
        requestId: 'req-active-count',
        expectedGeneration: ledger.state.generation,
        actor: OWNER_A,
        timestamp: '2026-12-18T12:01:00Z',
        prNumber: 76,
        baseSha: BASE_SHA_1,
        headSha: HEAD_SHA_1,
        mergeCandidateSha: CAND_SHA_1,
        confirmToken: tok,
        reason: '承認',
        decisionRecordUrl: DECISION_URL,
        evidenceRefs: [commentRef],
      },
      tok,
    );
    appendSignedCommand(ledger, {
      type: 'revoke-pr',
      requestId: 'req-rev-count',
      actor: OWNER_A,
      timestamp: '2026-12-18T12:02:00Z',
      prNumber: 77,
      reason: '別 PR 取り消し',
    });
    const mixedBody = renderLedgerBody(
      ledger.state,
      createSignedCheckpoint({
        state: ledger.state,
        eventCount: ledger.comments.length,
        maxCommentId: ledger.comments[ledger.comments.length - 1].id,
        signPayload: fastSign,
        hashText,
      }),
    );
    expect(mixedBody).toContain('- 状態: 解除済み（holdGeneration: 2）');
    expect(mixedBody).toContain('- 有効な承認数: 1');

    expect(
      renderRevocationAuditComment({
        outcome: 'rejected-confirmed',
        prNumber: 76,
        requestedAt: '2026-12-18T12:00:00Z',
        rejectedConfirmedAt: '2026-12-18T12:01:00Z',
        alreadyMerged: false,
        mergeCommitSha: null,
        mergedAt: null,
        postDeployFollowUpRequired: false,
        observedState: 'failure',
      }),
    ).toBe(
      [
        '<!-- release-gate:revocation-audit pr=76 outcome=rejected-confirmed -->',
        '### 取り消し・保留の反映確認 (PR #76)',
        '',
        '- 結果: `rejected-confirmed`',
        '- 要求時刻: 2026-12-18T12:00:00Z',
        '- GitHub 拒否確認時刻: 2026-12-18T12:01:00Z',
        '- 観測ステータス: failure',
      ].join('\n'),
    );

    expect(
      renderRevocationAuditComment({
        outcome: 'already-merged',
        prNumber: 76,
        requestedAt: '2026-12-18T12:00:00Z',
        rejectedConfirmedAt: null,
        alreadyMerged: true,
        mergeCommitSha: null,
        mergedAt: null,
        postDeployFollowUpRequired: true,
        observedState: null,
      }),
    ).toBe(
      [
        '<!-- release-gate:revocation-audit pr=76 outcome=already-merged -->',
        '### 取り消し・保留の反映確認 (PR #76)',
        '',
        '- 結果: `already-merged`',
        '- 要求時刻: 2026-12-18T12:00:00Z',
        '- GitHub 拒否確認時刻: 未確認',
        '- 観測ステータス: なし',
        '- マージ済み検知: mergeCommitSha=`unknown` / mergedAt=unknown',
        '- 事後対応: デプロイ影響確認とロールバック要否の判断が必要です',
      ].join('\n'),
    );
  });
});

describe('ledger discovery, init validation, command validation, gate evaluation, and revocation audit', () => {
  it('filters and selects a single ledger issue strictly', () => {
    const ledger = createSimulatedLedger();
    const allowed = allowedStateAuthors(ledger.state.releaseOwners);

    const validOwnerStringLabel: LedgerIssue = {
      ...ledger.issue,
      number: 101,
      user: { login: OWNER_A },
      labels: ['release-gate'],
    };
    const prIssue: LedgerIssue = {
      ...ledger.issue,
      number: 102,
      pull_request: { url: PR_URL },
    };
    const closedIssue: LedgerIssue = {
      ...ledger.issue,
      number: 103,
      state: 'closed',
    };
    const wrongLabelIssue: LedgerIssue = {
      ...ledger.issue,
      number: 104,
      labels: [{ name: 'docs-sync' }],
    };
    const missingLabelsIssue: LedgerIssue = {
      ...ledger.issue,
      number: 108,
      labels: undefined as unknown as LedgerIssue['labels'],
    };
    const wrongMarkerIssue: LedgerIssue = {
      ...ledger.issue,
      number: 105,
      body: 'not a ledger',
    };
    const untrustedAuthorIssue: LedgerIssue = {
      ...ledger.issue,
      number: 106,
      user: { login: OTHER_USER },
    };
    const nullUserIssue: LedgerIssue = {
      ...ledger.issue,
      number: 107,
      user: null,
    };

    expect(
      findLedgerIssues(
        [
          ledger.issue,
          validOwnerStringLabel,
          prIssue,
          closedIssue,
          wrongLabelIssue,
          missingLabelsIssue,
          wrongMarkerIssue,
          untrustedAuthorIssue,
          nullUserIssue,
        ],
        [...allowed, ' '],
      ).map((i) => i.number),
    ).toEqual([100, 101]);

    expectFailure(selectLedgerIssue([], allowed), 'LEDGER_NOT_FOUND');
    const multi = selectLedgerIssue(
      [ledger.issue, validOwnerStringLabel],
      allowed,
    );
    expectFailure(multi, 'MULTIPLE_LEDGERS');
    if (!multi.ok) {
      expect(multi.issueNumbers).toEqual([100, 101]);
      expect(multi.message).toContain('#100, #101');
    }
    expect(selectLedgerIssue([ledger.issue], allowed)).toEqual({
      ok: true,
      issue: ledger.issue,
    });
  });

  it('rejects invalid buildInitEvent inputs and invalid/missing ledger issue attributes in replayLedgerEvents', () => {
    const cases: Array<
      [Partial<Parameters<typeof buildInitEvent>[0]>, string]
    > = [
      [{ requestId: ' ' }, 'REQUEST_ID_REQUIRED'],
      [{ releaseOwners: [] }, 'INVALID_RELEASE_OWNERS'],
      [{ releaseOwners: [OWNER_A, OWNER_A] }, 'INVALID_RELEASE_OWNERS'],
      [{ releaseOwners: [OWNER_A, '  '] }, 'INVALID_RELEASE_OWNERS'],
      [{ actor: OTHER_USER }, 'UNAUTHORIZED_ACTOR'],
      [{ reason: '' }, 'REASON_REQUIRED'],
      [{ handoffRef: ' ' }, 'HANDOFF_REF_REQUIRED'],
      [{ timestamp: '' }, 'INVALID_TIMESTAMP'],
    ];
    for (const [overrides, code] of cases) {
      expectFailure(
        buildInitEvent({
          requestId: 'req-1',
          actor: OWNER_A,
          timestamp: '2026-12-18T10:00:00Z',
          releaseOwners: [OWNER_A],
          reason: '初期保留',
          handoffRef: 'docs/handoff.md',
          ...overrides,
        }),
        code,
      );
    }

    const ledger = createSimulatedLedger();
    for (const badIssue of [
      null as unknown as LedgerIssue,
      { ...ledger.issue, pull_request: { url: PR_URL } },
      { ...ledger.issue, state: 'closed' },
      { ...ledger.issue, labels: [{ name: 'other' }] },
      { ...ledger.issue, user: null },
      { ...ledger.issue, user: { login: OTHER_USER } },
    ]) {
      expectFailure(
        replayLedgerEvents({
          ledgerIssue: badIssue,
          ledgerComments: ledger.comments,
          allowedLedgerAuthors: [BOT_USER, OWNER_A],
          verifySignature: fastVerify,
          hashText,
        }),
        'UNAUTHORIZED_LEDGER_AUTHOR',
      );
    }

    expectFailure(
      replayLedgerEvents({
        ledgerIssue: { ...ledger.issue, user: { login: OTHER_USER } },
        ledgerComments: ledger.comments,
        allowedLedgerAuthors: [BOT_USER, OWNER_A, OTHER_USER],
        verifySignature: fastVerify,
        hashText,
      }),
      'UNAUTHORIZED_LEDGER_AUTHOR',
    );

    const bootstrapCheckpoint = createSignedCheckpoint({
      state: null,
      eventCount: 0,
      maxCommentId: 0,
      signPayload: fastSign,
      hashText,
    });
    expectFailure(
      replayLedgerEvents({
        ledgerIssue: {
          ...ledger.issue,
          body: renderLedgerBody(null, bootstrapCheckpoint),
        },
        ledgerComments: [],
        allowedLedgerAuthors: [BOT_USER],
        verifySignature: fastVerify,
        hashText,
      }),
      'LEDGER_MISSING_INIT',
    );

    const nonInitFirstEvent = signLedgerEvent(
      {
        version: 1,
        requestId: 'req-non-init',
        type: 'hold-start',
        expectedGeneration: null,
        actor: OWNER_A,
        timestamp: '2026-12-18T10:00:00Z',
        reason: 'r',
        handoffRef: 'h',
      },
      fastSign,
    );
    expectFailure(
      replayLedgerEvents({
        ledgerIssue: {
          ...ledger.issue,
          body: renderLedgerBody(null, bootstrapCheckpoint),
        },
        ledgerComments: [
          {
            id: 1,
            body: renderEventComment(nonInitFirstEvent),
            user: { login: BOT_USER, type: 'Bot' },
          },
        ],
        allowedLedgerAuthors: [BOT_USER],
        verifySignature: fastVerify,
        hashText,
      }),
      'LEDGER_MISSING_INIT',
    );

    const invalidInitRaw = {
      version: 1,
      requestId: 'req-bad-init',
      type: 'init',
      expectedGeneration: null,
      actor: OWNER_A,
      timestamp: '2026-12-18T10:00:00Z',
      releaseOwners: [OWNER_A],
      reason: '   ',
      handoffRef: 'docs/handoff.md',
    };
    const invalidInitSig = fastSign(canonicalizeJson(invalidInitRaw));
    expectFailure(
      replayLedgerEvents({
        ledgerIssue: {
          ...ledger.issue,
          body: renderLedgerBody(null, bootstrapCheckpoint),
        },
        ledgerComments: [
          {
            id: 1,
            body: `<!-- release-gate:event ${canonicalizeJson({ ...invalidInitRaw, sig: invalidInitSig })} -->`,
            user: { login: BOT_USER, type: 'Bot' },
          },
        ],
        allowedLedgerAuthors: [BOT_USER],
        verifySignature: fastVerify,
        hashText,
      }),
      'LEDGER_MISSING_INIT',
    );
  });

  it('rejects malformed GateState schemas thoroughly', () => {
    const ledger = createSimulatedLedger();
    releaseHold(ledger);
    const commentRef = makeValidCommentRef(['EV-76-07a']);
    const evidenceDigest = computeEvidenceRefsDigest([commentRef], hashText);
    const token = computeConfirmationToken({
      prNumber: 76,
      generation: ledger.state.generation,
      holdGeneration: ledger.state.globalHold.generation,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      evidenceDigest,
      hashText,
    });
    appendSignedCommand(
      ledger,
      {
        type: 'approve-release',
        requestId: 'req-schema-app',
        expectedGeneration: ledger.state.generation,
        actor: OWNER_A,
        timestamp: '2026-12-18T12:00:00Z',
        prNumber: 76,
        baseSha: BASE_SHA_1,
        headSha: HEAD_SHA_1,
        mergeCandidateSha: CAND_SHA_1,
        confirmToken: token,
        reason: '出荷可',
        decisionRecordUrl: DECISION_URL,
        evidenceRefs: [commentRef],
      },
      token,
    );
    const activeState = structuredClone(ledger.state);
    const activeApproval = activeState.approvals['76'];

    appendSignedCommand(ledger, {
      type: 'revoke-pr',
      requestId: 'req-schema-rev',
      actor: OWNER_A,
      timestamp: '2026-12-18T12:05:00Z',
      prNumber: 76,
      reason: '取り消し',
    });
    const revokedState = structuredClone(ledger.state);
    const revokedApproval = revokedState.approvals['76'];

    const invalidStates: unknown[] = [
      null,
      [],
      { ...activeState, version: 2 },
      { ...activeState, generation: -1 },
      { ...activeState, generation: 1.5 },
      { ...activeState, releaseOwners: [] },
      { ...activeState, releaseOwners: [OWNER_A, OWNER_A] },
      { ...activeState, releaseOwners: [''] },
      { ...activeState, globalHold: null },
      {
        ...activeState,
        globalHold: { ...activeState.globalHold, active: 'no' },
      },
      {
        ...activeState,
        globalHold: { ...activeState.globalHold, generation: -1 },
      },
      { ...activeState, globalHold: { ...activeState.globalHold, reason: '' } },
      {
        ...activeState,
        globalHold: { ...activeState.globalHold, updatedAt: '' },
      },
      {
        ...activeState,
        globalHold: { ...activeState.globalHold, updatedBy: '' },
      },
      {
        ...activeState,
        globalHold: { ...activeState.globalHold, handoffRef: 123 },
      },
      {
        ...activeState,
        globalHold: { ...activeState.globalHold, active: true, handoffRef: '' },
      },
      { ...activeState, approvals: null },
      { ...activeState, approvals: [] },
      { ...activeState, approvals: { '76': null } },
      {
        ...activeState,
        approvals: { '76': { ...activeApproval, prNumber: 77 } },
      },
      {
        ...activeState,
        approvals: { '76': { ...activeApproval, mode: 'other' } },
      },
      {
        ...activeState,
        approvals: { '76': { ...activeApproval, status: 'pending' } },
      },
      {
        ...activeState,
        approvals: { '76': { ...activeApproval, generation: 99 } },
      },
      {
        ...activeState,
        approvals: { '76': { ...activeApproval, holdGeneration: 99 } },
      },
      {
        ...activeState,
        approvals: {
          '76': { ...activeApproval, acknowledgesDeployment: 'true' },
        },
      },
      {
        ...activeState,
        approvals: { '76': { ...activeApproval, handoffRef: 42 } },
      },
      {
        ...activeState,
        approvals: { '76': { ...activeApproval, evidenceRefs: 'bad' } },
      },
      {
        ...activeState,
        approvals: { '76': { ...activeApproval, baseSha: 'short' } },
      },
      {
        ...activeState,
        approvals: { '76': { ...activeApproval, headSha: 'short' } },
      },
      {
        ...activeState,
        approvals: { '76': { ...activeApproval, mergeCandidateSha: 'short' } },
      },
      {
        ...activeState,
        approvals: { '76': { ...activeApproval, approvedBy: '' } },
      },
      {
        ...activeState,
        approvals: { '76': { ...activeApproval, approvedAt: '' } },
      },
      {
        ...activeState,
        approvals: { '76': { ...activeApproval, reason: '' } },
      },
      {
        ...activeState,
        approvals: {
          '76': { ...activeApproval, decisionRecordUrl: 'http://bad' },
        },
      },
      {
        ...activeState,
        approvals: { '76': { ...activeApproval, evidenceRefs: [] } },
      },
      {
        ...activeState,
        approvals: {
          '76': {
            ...activeApproval,
            evidenceRefs: [commentRef, { kind: 'x' }],
          },
        },
      },
      {
        ...activeState,
        approvals: {
          '76': { ...activeApproval, revokedAt: '2026-12-18T12:05:00Z' },
        },
      },
      {
        ...activeState,
        approvals: { '76': { ...activeApproval, revokedBy: OWNER_A } },
      },
      {
        ...activeState,
        approvals: { '76': { ...activeApproval, revocationReason: 'x' } },
      },
      {
        ...revokedState,
        approvals: { '76': { ...revokedApproval, baseSha: 'not-40-hex' } },
      },
      {
        ...revokedState,
        approvals: { '76': { ...revokedApproval, approvedBy: 123 } },
      },
      {
        ...revokedState,
        approvals: { '76': { ...revokedApproval, approvedAt: 123 } },
      },
      {
        ...revokedState,
        approvals: { '76': { ...revokedApproval, reason: 123 } },
      },
      {
        ...revokedState,
        approvals: { '76': { ...revokedApproval, decisionRecordUrl: 123 } },
      },
      {
        ...revokedState,
        approvals: {
          '76': {
            ...revokedApproval,
            evidenceRefs: [commentRef, { kind: 'x' }],
          },
        },
      },
      {
        ...revokedState,
        approvals: { '76': { ...revokedApproval, revokedAt: null } },
      },
      {
        ...revokedState,
        approvals: { '76': { ...revokedApproval, revokedBy: null } },
      },
      {
        ...revokedState,
        approvals: { '76': { ...revokedApproval, revocationReason: null } },
      },
    ];

    expect(invalidStates.length).toBeGreaterThan(40);
    for (const bad of invalidStates) {
      const check = validateGateState(bad);
      expect(check.ok).toBe(false);
      if (!check.ok) expect(check.message.trim().length).toBeGreaterThan(0);
    }
    expect(
      validateGateState({
        ...activeState,
        generation: 0,
        globalHold: { ...activeState.globalHold, generation: 0 },
        approvals: {},
      }),
    ).toEqual({ ok: true });
    expect(validateGateState(activeState)).toEqual({ ok: true });
    expect(validateGateState(revokedState)).toEqual({ ok: true });
  });

  it('validates all prepareCommandEvent preconditions and rejected inputs', () => {
    const ledger = createSimulatedLedger();
    const commentRef = makeValidCommentRef(['EV-76-07a']);

    const checkReject = (
      state: GateState,
      command: unknown,
      expectedCode: string,
      expectedConfirmToken?: string,
    ) => {
      expectFailure(
        prepareCommandEvent({
          currentState: state,
          processedRequestIds: ledger.processedRequestIds,
          command: command as Parameters<
            typeof prepareCommandEvent
          >[0]['command'],
          expectedConfirmToken,
        }),
        expectedCode,
      );
    };

    const hrWithoutToken = prepareCommandEvent({
      currentState: ledger.state,
      processedRequestIds: ledger.processedRequestIds,
      command: {
        type: 'hold-release',
        requestId: 'r-hr-no-tok',
        expectedGeneration: 1,
        actor: OWNER_A,
        timestamp: '2026-12-18T11:00:00Z',
        reason: '  解除  ',
        handoffRef: '   ',
      },
    });
    expect(hrWithoutToken).toEqual({
      ok: true,
      payload: {
        version: 1,
        requestId: 'r-hr-no-tok',
        type: 'hold-release',
        expectedGeneration: 1,
        actor: OWNER_A,
        timestamp: '2026-12-18T11:00:00Z',
        reason: '解除',
      },
    });

    checkReject(
      { ...ledger.state, version: 2 } as unknown as GateState,
      { type: 'hold-start' },
      'INVALID_STATE',
    );
    checkReject(ledger.state, null, 'UNKNOWN_COMMAND');
    checkReject(
      ledger.state,
      {
        type: 'unknown',
        requestId: 'r-u',
        actor: OWNER_A,
        timestamp: '2026-12-18T11:00:00Z',
      },
      'UNKNOWN_COMMAND',
    );
    checkReject(
      ledger.state,
      {
        type: 'hold-start',
        requestId: '',
        actor: OWNER_A,
        timestamp: '2026-12-18T11:00:00Z',
        reason: 'r',
        handoffRef: 'h',
      },
      'REQUEST_ID_REQUIRED',
    );
    checkReject(
      ledger.state,
      {
        type: 'hold-start',
        requestId: 'r-auth',
        actor: OTHER_USER,
        timestamp: '2026-12-18T11:00:00Z',
        reason: 'r',
        handoffRef: 'h',
      },
      'UNAUTHORIZED_ACTOR',
    );
    checkReject(
      ledger.state,
      {
        type: 'hold-start',
        requestId: 'r-ts',
        actor: OWNER_A,
        timestamp: ' ',
        reason: 'r',
        handoffRef: 'h',
      },
      'INVALID_TIMESTAMP',
    );
    checkReject(
      ledger.state,
      {
        type: 'hold-start',
        requestId: 'r-hs1',
        actor: OWNER_A,
        timestamp: '2026-12-18T11:00:00Z',
        reason: ' ',
        handoffRef: 'h',
      },
      'REASON_REQUIRED',
    );
    checkReject(
      ledger.state,
      {
        type: 'hold-start',
        requestId: 'r-hs2',
        actor: OWNER_A,
        timestamp: '2026-12-18T11:00:00Z',
        reason: 'r',
        handoffRef: ' ',
      },
      'HANDOFF_REF_REQUIRED',
    );
    checkReject(
      ledger.state,
      {
        type: 'hold-release',
        requestId: 'r-hr1',
        expectedGeneration: 99,
        actor: OWNER_A,
        timestamp: '2026-12-18T11:00:00Z',
        reason: 'r',
      },
      'EXPECTED_GENERATION_MISMATCH',
    );
    checkReject(
      ledger.state,
      {
        type: 'hold-release',
        requestId: 'r-hr2',
        expectedGeneration: 1,
        actor: OWNER_A,
        timestamp: '2026-12-18T11:00:00Z',
        reason: ' ',
      },
      'REASON_REQUIRED',
    );
    checkReject(
      ledger.state,
      {
        type: 'hold-release',
        requestId: 'r-hr3',
        expectedGeneration: 1,
        actor: OWNER_A,
        timestamp: '2026-12-18T11:00:00Z',
        reason: '解除',
        confirmToken: 'wrong',
      },
      'CONFIRMATION_MISMATCH',
      'rg1-hr-expected',
    );
    checkReject(
      ledger.state,
      {
        type: 'revoke-pr',
        requestId: 'r-rev1',
        actor: OWNER_A,
        timestamp: '2026-12-18T11:00:00Z',
        prNumber: 0,
        reason: 'r',
      },
      'INVALID_PR_NUMBER',
    );
    checkReject(
      ledger.state,
      {
        type: 'revoke-pr',
        requestId: 'r-rev2',
        actor: OWNER_A,
        timestamp: '2026-12-18T11:00:00Z',
        prNumber: 76,
        reason: ' ',
      },
      'REASON_REQUIRED',
    );

    const baseEarly = {
      type: 'approve-early-merge' as const,
      requestId: 'r-e',
      expectedGeneration: 1,
      actor: OWNER_A,
      timestamp: '2026-12-18T11:00:00Z',
      prNumber: 76,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      confirmToken: 'rg1-0000000000000000',
      reason: 'r',
      handoffRef: 'docs/handoff.md',
      acknowledgesDeployment: true,
      decisionRecordUrl: DECISION_URL,
      evidenceRefs: [commentRef],
    };
    checkReject(
      ledger.state,
      { ...baseEarly, type: 'approve-release' },
      'GLOBAL_HOLD_ACTIVE',
    );
    checkReject(
      ledger.state,
      { ...baseEarly, expectedGeneration: 2 },
      'EXPECTED_GENERATION_MISMATCH',
    );
    checkReject(
      ledger.state,
      { ...baseEarly, prNumber: -1 },
      'INVALID_PR_NUMBER',
    );
    checkReject(
      ledger.state,
      { ...baseEarly, baseSha: 'bad' },
      'INVALID_BASE_SHA',
    );
    checkReject(
      ledger.state,
      { ...baseEarly, headSha: 'bad' },
      'INVALID_HEAD_SHA',
    );
    checkReject(
      ledger.state,
      { ...baseEarly, mergeCandidateSha: 'bad' },
      'INVALID_MERGE_CANDIDATE_SHA',
    );
    checkReject(ledger.state, { ...baseEarly, reason: ' ' }, 'REASON_REQUIRED');
    checkReject(
      ledger.state,
      { ...baseEarly, handoffRef: ' ' },
      'HANDOFF_REF_REQUIRED',
    );
    checkReject(
      ledger.state,
      { ...baseEarly, acknowledgesDeployment: false },
      'DEPLOYMENT_ACK_REQUIRED',
    );
    checkReject(
      ledger.state,
      { ...baseEarly, decisionRecordUrl: 'http://bad' },
      'INVALID_DECISION_RECORD_URL',
    );
    checkReject(
      ledger.state,
      { ...baseEarly, evidenceRefs: [] },
      'INVALID_EVIDENCE_REFS',
    );
    checkReject(
      ledger.state,
      { ...baseEarly, evidenceRefs: [commentRef, { kind: 'bad' }] },
      'INVALID_EVIDENCE_REFS',
    );
    checkReject(
      ledger.state,
      { ...baseEarly, confirmToken: ' ' },
      'CONFIRMATION_MISMATCH',
    );

    const hrWithTokenAndHandoff = prepareCommandEvent({
      currentState: ledger.state,
      processedRequestIds: ledger.processedRequestIds,
      command: {
        type: 'hold-release',
        requestId: '  r-hr-full  ',
        expectedGeneration: 1,
        actor: OWNER_A,
        timestamp: '2026-12-18T11:00:00Z',
        reason: '  解除  ',
        handoffRef: '  docs/h.md  ',
        confirmToken: '  rg1-hr-ok  ',
      },
      expectedConfirmToken: 'rg1-hr-ok',
    });
    expect(hrWithTokenAndHandoff).toEqual({
      ok: true,
      payload: {
        version: 1,
        requestId: 'r-hr-full',
        type: 'hold-release',
        expectedGeneration: 1,
        actor: OWNER_A,
        timestamp: '2026-12-18T11:00:00Z',
        reason: '解除',
        handoffRef: 'docs/h.md',
        confirmToken: 'rg1-hr-ok',
      },
    });

    releaseHold(ledger);
    checkReject(
      ledger.state,
      { ...baseEarly, expectedGeneration: ledger.state.generation },
      'GLOBAL_HOLD_NOT_ACTIVE',
    );
    const releaseMinimal = prepareCommandEvent({
      currentState: ledger.state,
      processedRequestIds: ledger.processedRequestIds,
      command: {
        type: 'approve-release',
        requestId: '  r-rel-min  ',
        expectedGeneration: ledger.state.generation,
        actor: OWNER_A,
        timestamp: '2026-12-18T11:10:00Z',
        prNumber: 76,
        baseSha: BASE_SHA_1,
        headSha: HEAD_SHA_1,
        mergeCandidateSha: CAND_SHA_1,
        confirmToken: '  rg1-ok  ',
        reason: '  出荷  ',
        decisionRecordUrl: DECISION_URL,
        evidenceRefs: [commentRef],
      },
    });
    expect(releaseMinimal).toStrictEqual({
      ok: true,
      payload: {
        version: 1,
        requestId: 'r-rel-min',
        type: 'approve-release',
        expectedGeneration: ledger.state.generation,
        actor: OWNER_A,
        timestamp: '2026-12-18T11:10:00Z',
        prNumber: 76,
        baseSha: BASE_SHA_1,
        headSha: HEAD_SHA_1,
        mergeCandidateSha: CAND_SHA_1,
        confirmToken: 'rg1-ok',
        reason: '出荷',
        decisionRecordUrl: DECISION_URL,
        evidenceRefs: [commentRef],
      },
    });
  });

  it('evaluates every PR gate failure branch (SHA mismatch, evidence failure, closed/merged, unmergeable, hold/mode/generation) and revocation audits', () => {
    const ledger = createSimulatedLedger();
    releaseHold(ledger);
    const commentRef = makeValidCommentRef(['EV-76-07a']);
    const evidenceDigest = computeEvidenceRefsDigest([commentRef], hashText);
    const token = computeConfirmationToken({
      prNumber: 76,
      generation: ledger.state.generation,
      holdGeneration: ledger.state.globalHold.generation,
      baseSha: BASE_SHA_1,
      headSha: HEAD_SHA_1,
      mergeCandidateSha: CAND_SHA_1,
      evidenceDigest,
      hashText,
    });
    appendSignedCommand(
      ledger,
      {
        type: 'approve-release',
        requestId: 'req-eval-1',
        expectedGeneration: ledger.state.generation,
        actor: OWNER_A,
        timestamp: '2026-12-18T12:00:00Z',
        prNumber: 76,
        baseSha: BASE_SHA_1,
        headSha: HEAD_SHA_1,
        mergeCandidateSha: CAND_SHA_1,
        confirmToken: token,
        reason: '承認',
        decisionRecordUrl: DECISION_URL,
        evidenceRefs: [commentRef],
      },
      token,
    );

    expect(
      evaluatePrGate({
        state: null,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toMatchObject({
      allowed: false,
      commitState: 'failure',
      code: 'STATE_UNAVAILABLE',
      skipPublish: false,
      alreadyMerged: false,
    });

    expect(
      evaluatePrGate({
        state: ledger.state,
        pr: makePr({ merged: true, state: 'closed' }),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toEqual({
      allowed: false,
      commitState: 'failure',
      code: 'PR_ALREADY_MERGED_OR_CLOSED',
      description: 'PR_ALREADY_MERGED_OR_CLOSED: PR はマージ済みです',
      skipPublish: false,
      alreadyMerged: true,
    });

    expect(
      evaluatePrGate({
        state: ledger.state,
        pr: makePr({ merged: false, state: 'closed' }),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toEqual({
      allowed: false,
      commitState: 'failure',
      code: 'PR_ALREADY_MERGED_OR_CLOSED',
      description: 'PR_ALREADY_MERGED_OR_CLOSED: PR は open ではありません',
      skipPublish: false,
      alreadyMerged: false,
    });

    expect(
      evaluatePrGate({
        state: ledger.state,
        pr: null,
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toEqual({
      allowed: false,
      commitState: 'failure',
      code: 'PR_ALREADY_MERGED_OR_CLOSED',
      description: 'PR_ALREADY_MERGED_OR_CLOSED: PR は open ではありません',
      skipPublish: false,
      alreadyMerged: false,
    });

    expect(
      evaluatePrGate({
        state: ledger.state,
        pr: makePr({ merged: true, state: 'open' }),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toEqual({
      allowed: false,
      commitState: 'failure',
      code: 'PR_ALREADY_MERGED_OR_CLOSED',
      description: 'PR_ALREADY_MERGED_OR_CLOSED: PR はマージ済みです',
      skipPublish: false,
      alreadyMerged: true,
    });

    for (const badShaPr of [
      makePr({ baseSha: 'short' }),
      makePr({ headSha: 'short' }),
      makePr({ mergeCandidateSha: 'short' }),
      makePr({ mergeable: false }),
    ]) {
      expect(
        evaluatePrGate({
          state: ledger.state,
          pr: badShaPr,
          comments: [VALID_COMMENT],
          allowedEvidenceAuthors: [OWNER_A],
          hashText,
        }),
      ).toMatchObject({
        allowed: false,
        code: 'MERGE_CANDIDATE_UNAVAILABLE',
        description:
          'MERGE_CANDIDATE_UNAVAILABLE: base/head/mergeCandidate SHA または mergeable 状態が未確定です',
      });
    }

    expect(
      evaluatePrGate({
        state: ledger.state,
        pr: makePr({ number: 999 }),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toMatchObject({
      allowed: false,
      code: 'NO_ACTIVE_APPROVAL',
      description: 'NO_ACTIVE_APPROVAL: gen=3 PR #999 は未承認です',
    });

    expect(
      evaluatePrGate({
        state: ledger.state,
        pr: makePr({ baseSha: BASE_SHA_2 }),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toMatchObject({
      allowed: false,
      code: 'BASE_SHA_MISMATCH',
      description: 'BASE_SHA_MISMATCH: approved=1111111 live=2222222',
    });

    expect(
      evaluatePrGate({
        state: ledger.state,
        pr: makePr({ headSha: HEAD_SHA_2 }),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toMatchObject({
      allowed: false,
      code: 'HEAD_SHA_MISMATCH',
      description: 'HEAD_SHA_MISMATCH: approved=aaaaaaa live=bbbbbbb',
    });

    expect(
      evaluatePrGate({
        state: ledger.state,
        pr: makePr({ mergeCandidateSha: CAND_SHA_2 }),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toMatchObject({
      allowed: false,
      code: 'MERGE_CANDIDATE_MISMATCH',
      description: 'MERGE_CANDIDATE_MISMATCH: approved=ccccccc live=ddddddd',
    });

    expect(
      evaluatePrGate({
        state: ledger.state,
        pr: makePr(),
        comments: [
          {
            ...VALID_COMMENT,
            body: VALID_MATRIX_COMMENT_BODY.replace(
              '| 合格 | `EV-76-07a` |',
              '| 不合格 | `EV-76-07a` |',
            ),
          },
        ],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toMatchObject({
      allowed: false,
      commitState: 'failure',
      code: 'EVIDENCE_JUDGMENT_INVALID',
    });

    const prBodyApprovedState: GateState = {
      ...ledger.state,
      approvals: {
        '76': {
          ...ledger.state.approvals['76'],
          evidenceRefs: [makeValidPrBodyRef()],
        },
      },
    };
    expect(
      evaluatePrGate({
        state: prBodyApprovedState,
        pr: makePr({ body: null, author: null }),
        prBody: VALID_PR_MEMO_BODY,
        prAuthor: { login: OWNER_A, type: 'User' },
        comments: [],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toMatchObject({ allowed: true, code: 'APPROVED_RELEASE' });

    expect(
      evaluatePrGate({
        state: prBodyApprovedState,
        pr: makePr({ body: null, author: null }),
        comments: [],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toMatchObject({ allowed: false, code: 'EVIDENCE_MISSING' });

    expect(
      evaluatePrGate({
        state: prBodyApprovedState,
        pr: makePr({ author: { login: OTHER_USER, type: 'User' } }),
        comments: [],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toMatchObject({ allowed: false, code: 'EVIDENCE_UNAUTHORIZED_AUTHOR' });

    expect(
      evaluatePrGate({
        state: prBodyApprovedState,
        pr: makePr({ author: { login: OWNER_A, type: 'User' } }),
        prAuthor: { login: OTHER_USER, type: 'User' },
        comments: [],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toMatchObject({ allowed: false, code: 'EVIDENCE_UNAUTHORIZED_AUTHOR' });

    const staleHoldReleaseState: GateState = {
      ...ledger.state,
      approvals: {
        '76': {
          ...ledger.state.approvals['76'],
          holdGeneration: ledger.state.globalHold.generation - 1,
        },
      },
    };
    expect(
      evaluatePrGate({
        state: staleHoldReleaseState,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toMatchObject({
      allowed: false,
      code: 'STALE_HOLD_GENERATION',
      description: 'STALE_HOLD_GENERATION: approval=1 current=2',
    });

    const wrongModeReleasedState: GateState = {
      ...ledger.state,
      approvals: {
        '76': { ...ledger.state.approvals['76'], mode: 'early-merge' },
      },
    };
    expect(
      evaluatePrGate({
        state: wrongModeReleasedState,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toMatchObject({
      allowed: false,
      code: 'INVALID_APPROVAL_MODE',
      description:
        'INVALID_APPROVAL_MODE: 保留解除後は release 承認が必要です（mode=early-merge）',
    });

    const heldWithReleaseApproval: GateState = {
      ...ledger.state,
      globalHold: {
        ...ledger.state.globalHold,
        active: true,
        handoffRef: 'docs/handoff.md',
      },
    };
    expect(
      evaluatePrGate({
        state: heldWithReleaseApproval,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toMatchObject({
      allowed: false,
      code: 'BLOCKED_BY_GLOBAL_HOLD',
      description:
        'BLOCKED_BY_GLOBAL_HOLD: gen=3 公開保留中のため停止しています',
    });

    const heldWithStaleEarlyMerge: GateState = {
      ...heldWithReleaseApproval,
      approvals: {
        '76': {
          ...ledger.state.approvals['76'],
          mode: 'early-merge',
          holdGeneration: ledger.state.globalHold.generation - 1,
          acknowledgesDeployment: true,
          handoffRef: 'docs/handoff.md',
        },
      },
    };
    expect(
      evaluatePrGate({
        state: heldWithStaleEarlyMerge,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toMatchObject({
      allowed: false,
      code: 'STALE_HOLD_GENERATION',
      description: 'STALE_HOLD_GENERATION: approval=1 current=2',
    });

    const heldWithIncompleteEarlyMerge: GateState = {
      ...heldWithReleaseApproval,
      approvals: {
        '76': {
          ...ledger.state.approvals['76'],
          mode: 'early-merge',
          acknowledgesDeployment: false,
          handoffRef: 'docs/handoff.md',
        },
      },
    };
    expect(
      evaluatePrGate({
        state: heldWithIncompleteEarlyMerge,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toMatchObject({
      allowed: false,
      code: 'BLOCKED_BY_GLOBAL_HOLD',
      description:
        'BLOCKED_BY_GLOBAL_HOLD: 早期マージ承認の必須条件が不足しています',
    });

    const invalidatedState: GateState = {
      ...ledger.state,
      approvals: {
        '76': {
          ...ledger.state.approvals['76'],
          status: 'invalidated',
          revokedAt: '2026-12-18T12:10:00Z',
          revokedBy: OWNER_A,
          revocationReason: 'global-hold-started',
        },
      },
    };
    expect(
      evaluatePrGate({
        state: invalidatedState,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toMatchObject({
      allowed: false,
      code: 'APPROVAL_INVALIDATED',
      description: 'APPROVAL_INVALIDATED: gen=3 承認は失効しました',
    });

    const revokedState: GateState = {
      ...ledger.state,
      approvals: {
        '76': {
          ...ledger.state.approvals['76'],
          status: 'revoked',
          revokedAt: '2026-12-18T12:10:00Z',
          revokedBy: OWNER_A,
          revocationReason: '取り消し',
        },
      },
    };
    expect(
      evaluatePrGate({
        state: revokedState,
        pr: makePr(),
        comments: [VALID_COMMENT],
        allowedEvidenceAuthors: [OWNER_A],
        hashText,
      }),
    ).toMatchObject({
      allowed: false,
      code: 'APPROVAL_REVOKED',
      description: 'APPROVAL_REVOKED: gen=3 承認は取り消されました',
    });

    expect(
      buildRevocationAudit({
        pr: {
          number: 76,
          merged: true,
          mergeCommitSha: MERGE_COMMIT_SHA,
          mergedAt: '2026-12-18T12:10:00Z',
        },
        requestedAt: '2026-12-18T12:11:00Z',
        rejectedConfirmedAt: '2026-12-18T12:12:00Z',
        observedStatus: {
          state: 'success',
          statuses: [
            { context: 'other', state: 'failure' },
            { context: 'release-gate', state: 'success' },
          ],
        },
      }),
    ).toEqual({
      outcome: 'already-merged',
      prNumber: 76,
      requestedAt: '2026-12-18T12:11:00Z',
      rejectedConfirmedAt: null,
      alreadyMerged: true,
      mergeCommitSha: MERGE_COMMIT_SHA,
      mergedAt: '2026-12-18T12:10:00Z',
      postDeployFollowUpRequired: true,
      observedState: 'success',
    });

    expect(
      buildRevocationAudit({
        pr: { number: 76, merged: false },
        requestedAt: '2026-12-18T12:11:00Z',
        rejectedConfirmedAt: '2026-12-18T12:12:00Z',
        observedStatus: { context: 'release-gate', state: 'failure' },
      }),
    ).toEqual({
      outcome: 'rejected-confirmed',
      prNumber: 76,
      requestedAt: '2026-12-18T12:11:00Z',
      rejectedConfirmedAt: '2026-12-18T12:12:00Z',
      alreadyMerged: false,
      mergeCommitSha: null,
      mergedAt: null,
      postDeployFollowUpRequired: false,
      observedState: 'failure',
    });

    expect(
      buildRevocationAudit({
        pr: { number: 76, merged: false },
        requestedAt: '2026-12-18T12:11:00Z',
        rejectedConfirmedAt: '2026-12-18T12:12:00Z',
        observedStatus: { context: 'other-check', state: 'failure' },
      }),
    ).toEqual({
      outcome: 'rejection-unconfirmed',
      prNumber: 76,
      requestedAt: '2026-12-18T12:11:00Z',
      rejectedConfirmedAt: null,
      alreadyMerged: false,
      mergeCommitSha: null,
      mergedAt: null,
      postDeployFollowUpRequired: false,
      observedState: null,
    });

    expect(
      buildRevocationAudit({
        pr: { number: 76, merged: false },
        requestedAt: '2026-12-18T12:11:00Z',
        rejectedConfirmedAt: null,
        observedStatus: { state: 'failure' },
      }),
    ).toEqual({
      outcome: 'rejection-unconfirmed',
      prNumber: 76,
      requestedAt: '2026-12-18T12:11:00Z',
      rejectedConfirmedAt: null,
      alreadyMerged: false,
      mergeCommitSha: null,
      mergedAt: null,
      postDeployFollowUpRequired: false,
      observedState: 'failure',
    });

    expect(
      buildRevocationAudit({
        pr: { number: 76, merged: false },
        requestedAt: '2026-12-18T12:11:00Z',
        rejectedConfirmedAt: null,
        observedStatus: null,
      }),
    ).toEqual({
      outcome: 'rejection-unconfirmed',
      prNumber: 76,
      requestedAt: '2026-12-18T12:11:00Z',
      rejectedConfirmedAt: null,
      alreadyMerged: false,
      mergeCommitSha: null,
      mergedAt: null,
      postDeployFollowUpRequired: false,
      observedState: null,
    });

    expect(
      buildRevocationAudit({
        pr: { number: 76, merged: false },
        requestedAt: '2026-12-18T12:11:00Z',
        rejectedConfirmedAt: '2026-12-18T12:12:00Z',
        observedStatus: {
          state: 'pending',
          statuses: [{ context: 'release-gate' }],
        },
      }),
    ).toMatchObject({ outcome: 'rejection-unconfirmed', observedState: null });
  });
});
