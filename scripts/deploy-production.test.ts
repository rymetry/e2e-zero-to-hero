import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createDeployProductionCli,
  parseTargetDeploymentId,
  verifyBundleManifest,
} from './deploy-production.mjs';
import {
  DEPLOY_RECORD_ENVIRONMENT,
  DEPLOY_RECORD_SCHEMA,
  formatSuccessStatusDescription,
  PHASE_CF_DISPATCH_STARTED,
  PHASE_PRE_FENCE,
} from './lib/deploy-gate.mjs';

const REPO = 'rymetry/e2e-zero-to-hero';
const SHA_LIVE = '1'.repeat(40);
const SHA_PREV = '2'.repeat(40);
const SHA_NEW = '3'.repeat(40);
const SHA_OTHER = '4'.repeat(40);
const CF_VER_LIVE = 'ver-live-111';
const CF_VER_PREV = 'ver-prev-222';
const CF_VER_NEW = 'ver-new-333';
const CF_DEP_LIVE = 'cfdep-live-111';
const CF_DEP_PREV = 'cfdep-prev-222';
const CF_DEP_NEW = 'cfdep-new-333';

/** @type {string[]} */
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeHoldIssueResponse(
  kind: 'OPEN' | 'RELEASED' | 'CLOSED_UNTRUSTED' | 'UNAVAILABLE',
  holdEventId = 'CE_HOLD_10',
) {
  if (kind === 'UNAVAILABLE') {
    return { data: { repository: { nameWithOwner: REPO, issue: null } } };
  }
  if (kind === 'OPEN') {
    return {
      data: {
        repository: {
          nameWithOwner: REPO,
          issue: {
            number: 99,
            state: 'OPEN',
            stateReason: null,
            author: { login: 'rymetry' },
            timelineItems: { nodes: [] },
          },
        },
      },
    };
  }
  if (kind === 'CLOSED_UNTRUSTED') {
    return {
      data: {
        repository: {
          nameWithOwner: REPO,
          issue: {
            number: 99,
            state: 'CLOSED',
            stateReason: 'NOT_PLANNED',
            author: { login: 'rymetry' },
            timelineItems: {
              nodes: [
                {
                  id: holdEventId,
                  createdAt: '2026-12-19T02:00:00Z',
                  actor: { login: 'rymetry' },
                  closer: null,
                },
              ],
            },
          },
        },
      },
    };
  }
  return {
    data: {
      repository: {
        nameWithOwner: REPO,
        issue: {
          number: 99,
          state: 'CLOSED',
          stateReason: 'COMPLETED',
          author: { login: 'rymetry' },
          timelineItems: {
            nodes: [
              {
                id: holdEventId,
                createdAt: '2026-12-19T02:00:00Z',
                actor: { login: 'rymetry' },
                closer: null,
              },
            ],
          },
        },
      },
    },
  };
}

function makeGraphqlDeploymentNode({
  databaseId,
  sha,
  payloadTargetSha = sha,
  deployMode = 'forward',
  deployRequestId = `fwd-${databaseId}`,
  latestState = 'SUCCESS',
  latestDescription = formatSuccessStatusDescription({
    cfDeployedAt: '2026-12-19T01:00:00Z',
    cfVersionId: CF_VER_LIVE,
    cfDeploymentId: CF_DEP_LIVE,
  }),
  claimedAt = '2026-12-19T00:59:00Z',
  sourceRunId = 500,
}: {
  databaseId: number;
  sha: string;
  payloadTargetSha?: string;
  deployMode?: string;
  deployRequestId?: string;
  latestState?: string | null;
  latestDescription?: string | null;
  claimedAt?: string;
  sourceRunId?: number;
}) {
  return {
    databaseId,
    environment: DEPLOY_RECORD_ENVIRONMENT,
    createdAt: claimedAt,
    payload: JSON.stringify({
      schema: DEPLOY_RECORD_SCHEMA,
      deployMode,
      deployRequestId,
      targetSha: payloadTargetSha,
      claimedAt,
      sourceRunId,
    }),
    commit: { oid: sha },
    latestStatus:
      latestState === null
        ? null
        : {
            state: latestState,
            description: latestDescription,
            createdAt: claimedAt,
          },
  };
}

function makeDeploymentsGraphqlResponse(
  nodes: ReturnType<typeof makeGraphqlDeploymentNode>[],
) {
  return {
    data: {
      repository: {
        deployments: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes,
        },
      },
    },
  };
}

function prepareBundleAndGateDirs({
  bundleSubdir = 'deploy-bundle',
  targetSha = SHA_NEW,
  deployMode = 'early-deploy',
  deployRequestId = 'early-700-1-333333333333',
  tamperAsset = false,
}: {
  bundleSubdir?: string;
  targetSha?: string;
  deployMode?: string;
  deployRequestId?: string;
  tamperAsset?: boolean;
} = {}) {
  const root = makeTempDir('deploy-prod-test-');
  const bundleDir = join(root, bundleSubdir);
  const distDir = join(bundleDir, 'dist');
  const gateDir = join(root, '.gate');
  mkdirSync(distDir, { recursive: true });
  mkdirSync(gateDir, { recursive: true });

  const indexHtml = '<!doctype html><html><body>ok</body></html>\n';
  writeFileSync(join(distDir, 'index.html'), indexHtml, 'utf8');

  const manifestObj = {
    schema: DEPLOY_RECORD_SCHEMA,
    targetSha,
    deployMode,
    deployRequestId,
    files: [
      {
        path: 'index.html',
        sha256: sha256Hex(indexHtml),
        size: Buffer.byteLength(indexHtml),
      },
    ],
  };
  const manifestRaw = `${JSON.stringify(manifestObj, null, 2)}\n`;
  writeFileSync(join(bundleDir, 'deploy-manifest.json'), manifestRaw, 'utf8');
  const manifestSha256 = sha256Hex(manifestRaw);

  if (tamperAsset) {
    writeFileSync(join(distDir, 'index.html'), 'tampered', 'utf8');
  }

  writeFileSync(
    join(gateDir, 'wrangler.jsonc'),
    JSON.stringify({
      name: 'e2e-zero-to-hero',
      assets: { directory: './dist' },
    }),
    'utf8',
  );

  return { root, bundleDir, distDir, gateDir, manifestSha256 };
}

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('parseTargetDeploymentId', () => {
  it('parses empty input as null and valid positive integers as numbers', () => {
    expect(parseTargetDeploymentId(undefined)).toBeNull();
    expect(parseTargetDeploymentId('')).toBeNull();
    expect(parseTargetDeploymentId('   ')).toBeNull();
    expect(parseTargetDeploymentId('1')).toBe(1);
    expect(parseTargetDeploymentId(' 4201 ')).toBe(4201);
  });

  it('rejects zero, negative, non-integer, and non-numeric values', () => {
    expect(() => parseTargetDeploymentId('0')).toThrow(/TARGET_DEPLOYMENT_ID/);
    expect(() => parseTargetDeploymentId('-12')).toThrow(
      /TARGET_DEPLOYMENT_ID/,
    );
    expect(() => parseTargetDeploymentId('12.5')).toThrow(
      /TARGET_DEPLOYMENT_ID/,
    );
    expect(() => parseTargetDeploymentId('abc')).toThrow(
      /TARGET_DEPLOYMENT_ID/,
    );
  });
});

describe('Finding 4: fetchCloudflareState validation', () => {
  it('parses valid Cloudflare deployments and versions lists', async () => {
    const cli = createDeployProductionCli({
      fetchImpl: async (url) => {
        const href = String(url);
        if (href.endsWith('/deployments')) {
          return makeJsonResponse({
            success: true,
            result: {
              deployments: [
                {
                  id: CF_DEP_NEW,
                  created_on: '2026-12-19T03:00:00Z',
                  annotations: {
                    'workers/message': 'deployRequestId=req-1',
                  },
                  versions: [{ version_id: CF_VER_NEW, percentage: 100 }],
                },
              ],
            },
          });
        }
        return makeJsonResponse({
          success: true,
          result: {
            items: [
              {
                id: CF_VER_NEW,
                annotations: { 'workers/tag': 'req-1' },
              },
            ],
          },
        });
      },
    });

    const state = await cli.fetchCloudflareState({
      accountId: 'acc-1',
      apiToken: 'tok-1',
      workerName: 'e2e-zero-to-hero',
    });

    expect(state.cfDeployments).toEqual([
      {
        id: CF_DEP_NEW,
        createdOn: '2026-12-19T03:00:00Z',
        message: 'deployRequestId=req-1',
        versions: [{ versionId: CF_VER_NEW, percentage: 100 }],
      },
    ]);
    expect(state.cfVersions).toEqual([{ id: CF_VER_NEW, tag: 'req-1' }]);
  });

  it('throws instead of falling back to empty array on unexpected Cloudflare response shapes', async () => {
    const badDepsCli = createDeployProductionCli({
      fetchImpl: async (url) => {
        if (String(url).endsWith('/deployments')) {
          return makeJsonResponse({
            success: true,
            result: { unexpected_key: [] },
          });
        }
        return makeJsonResponse({ success: true, result: { items: [] } });
      },
    });

    await expect(
      badDepsCli.fetchCloudflareState({
        accountId: 'acc-1',
        apiToken: 'tok-1',
        workerName: 'e2e-zero-to-hero',
      }),
    ).rejects.toThrow(/result\.deployments/);

    const badVersCli = createDeployProductionCli({
      fetchImpl: async (url) => {
        if (String(url).endsWith('/deployments')) {
          return makeJsonResponse({
            success: true,
            result: { deployments: [] },
          });
        }
        return makeJsonResponse({
          success: true,
          result: { wrong_items: [] },
        });
      },
    });

    await expect(
      badVersCli.fetchCloudflareState({
        accountId: 'acc-1',
        apiToken: 'tok-1',
        workerName: 'e2e-zero-to-hero',
      }),
    ).rejects.toThrow(/result\.items/);
  });
});

describe('Finding 4: cmdReconcile pagination, single-target override, and conflict protection', () => {
  it('paginates all status pages and refuses pre-dispatch clear when dispatch marker appears on page 2', async () => {
    const sent: Array<{ method: string; path: string; payload: unknown }> = [];
    const outputs: Record<string, string> = {};
    const summary: string[] = [];
    const queriedUrls: string[] = [];

    const cli = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        CLOUDFLARE_API_TOKEN: 'tok-1',
        GITHUB_RUN_ID: '900',
      },
      ghJson: (args) => {
        if (args[1] === 'graphql') {
          return makeDeploymentsGraphqlResponse([
            makeGraphqlDeploymentNode({
              databaseId: 201,
              sha: SHA_NEW,
              deployRequestId: 'fwd-500-1-333333333333',
              latestState: 'QUEUED',
              latestDescription: `v1 phase=${PHASE_PRE_FENCE}`,
              claimedAt: '2026-12-19T02:00:00Z',
              sourceRunId: 500,
            }),
          ]);
        }
        const url = args[1] ?? '';
        queriedUrls.push(url);
        if (
          url === `repos/${REPO}/deployments/201/statuses?per_page=100&page=1`
        ) {
          return Array.from({ length: 100 }, () => ({
            state: 'queued',
            description: `v1 phase=${PHASE_PRE_FENCE}`,
          }));
        }
        if (
          url === `repos/${REPO}/deployments/201/statuses?per_page=100&page=2`
        ) {
          return [
            {
              state: 'in_progress',
              description: `v1 phase=${PHASE_CF_DISPATCH_STARTED}`,
            },
          ];
        }
        if (url === `repos/${REPO}/actions/runs/500`) {
          return { status: 'completed' };
        }
        throw new Error(`Unexpected ghJson call: ${args.join(' ')}`);
      },
      ghSend: (method, path, payload) => {
        sent.push({ method, path, payload });
        return {};
      },
      fetchCloudflareState: async () => ({ cfDeployments: [], cfVersions: [] }),
      writeOutputs: (out) => Object.assign(outputs, out),
      appendSummary: (lines) => summary.push(...lines),
      errorLog: () => {},
    });

    await expect(cli.cmdReconcile()).rejects.toThrow(/1 件残っている/);
    expect(queriedUrls).toContain(
      `repos/${REPO}/deployments/201/statuses?per_page=100&page=1`,
    );
    expect(queriedUrls).toContain(
      `repos/${REPO}/deployments/201/statuses?per_page=100&page=2`,
    );
    expect(sent).toEqual([]);
    expect(outputs.outcome).toBe('indeterminate');
    expect(summary.join('\n')).toContain('DISPATCH_STARTED_OUTCOME_UNKNOWN');
  });

  it('clears pre-dispatch deployment when page 1 has 100 pre-fence statuses and page 2 is empty', async () => {
    const sent: Array<{ method: string; path: string; payload: unknown }> = [];
    const outputs: Record<string, string> = {};

    const cli = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        CLOUDFLARE_API_TOKEN: 'tok-1',
        GITHUB_RUN_ID: '901',
      },
      ghJson: (args) => {
        if (args[1] === 'graphql') {
          return makeDeploymentsGraphqlResponse([
            makeGraphqlDeploymentNode({
              databaseId: 202,
              sha: SHA_NEW,
              deployRequestId: 'fwd-501-1-333333333333',
              latestState: 'QUEUED',
              latestDescription: `v1 phase=${PHASE_PRE_FENCE}`,
              claimedAt: '2026-12-19T02:00:00Z',
              sourceRunId: 501,
            }),
          ]);
        }
        const url = args[1] ?? '';
        if (
          url === `repos/${REPO}/deployments/202/statuses?per_page=100&page=1`
        ) {
          return Array.from({ length: 100 }, () => ({
            state: 'queued',
            description: `v1 phase=${PHASE_PRE_FENCE}`,
          }));
        }
        if (
          url === `repos/${REPO}/deployments/202/statuses?per_page=100&page=2`
        ) {
          return [];
        }
        if (url === `repos/${REPO}/actions/runs/501`) {
          return { status: 'completed' };
        }
        throw new Error(`Unexpected ghJson call: ${args.join(' ')}`);
      },
      ghSend: (method, path, payload) => {
        sent.push({ method, path, payload });
        return {};
      },
      fetchCloudflareState: async () => ({ cfDeployments: [], cfVersions: [] }),
      writeOutputs: (out) => Object.assign(outputs, out),
      appendSummary: () => {},
    });

    await cli.cmdReconcile();
    expect(outputs.outcome).toBe('cleared');
    expect(sent).toEqual([
      {
        method: 'POST',
        path: `repos/${REPO}/deployments/202/statuses`,
        payload: {
          state: 'failure',
          auto_inactive: false,
          description: 'v1 reconciled=not-started-pre-dispatch run=901',
        },
      },
    ]);
  });

  it('passes statusHistoryFetchError when a deployment status page returns non-array or throws on page 2', async () => {
    const runStatusFailureCase = async (
      failMode: 'non-array' | 'page2-throw',
    ) => {
      const sent: Array<{ method: string; path: string; payload: unknown }> =
        [];
      const summary: string[] = [];

      const cli = createDeployProductionCli({
        env: {
          GH_REPO: REPO,
          CLOUDFLARE_ACCOUNT_ID: 'acc-1',
          CLOUDFLARE_API_TOKEN: 'tok-1',
          GITHUB_RUN_ID: '902',
        },
        ghJson: (args) => {
          if (args[1] === 'graphql') {
            return makeDeploymentsGraphqlResponse([
              makeGraphqlDeploymentNode({
                databaseId: 203,
                sha: SHA_NEW,
                deployRequestId: 'fwd-502-1-333333333333',
                latestState: 'QUEUED',
                latestDescription: `v1 phase=${PHASE_PRE_FENCE}`,
                claimedAt: '2026-12-19T02:00:00Z',
                sourceRunId: 502,
              }),
            ]);
          }
          const url = args[1] ?? '';
          if (
            url === `repos/${REPO}/deployments/203/statuses?per_page=100&page=1`
          ) {
            if (failMode === 'non-array') {
              return { message: 'unexpected non-array response' };
            }
            return Array.from({ length: 100 }, () => ({
              state: 'queued',
              description: `v1 phase=${PHASE_PRE_FENCE}`,
            }));
          }
          if (
            url === `repos/${REPO}/deployments/203/statuses?per_page=100&page=2`
          ) {
            throw new Error('HTTP 502 Bad Gateway');
          }
          if (url === `repos/${REPO}/actions/runs/502`) {
            return { status: 'completed' };
          }
          throw new Error(`Unexpected ghJson call: ${args.join(' ')}`);
        },
        ghSend: (method, path, payload) => {
          sent.push({ method, path, payload });
          return {};
        },
        fetchCloudflareState: async () => ({
          cfDeployments: [],
          cfVersions: [],
        }),
        writeOutputs: () => {},
        appendSummary: (lines) => summary.push(...lines),
        errorLog: () => {},
      });

      await expect(cli.cmdReconcile()).rejects.toThrow(/1 件残っている/);
      expect(sent).toEqual([]);
      expect(summary.join('\n')).toContain('STATUS_HISTORY_FETCH_ERROR');
    };

    await runStatusFailureCase('non-array');
    await runStatusFailureCase('page2-throw');
  });

  it('refuses manual override in cmdReconcile when Cloudflare API returns malformed response shape', async () => {
    const sent: Array<{ path: string; payload: unknown }> = [];
    const summary: string[] = [];

    const cli = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        CLOUDFLARE_API_TOKEN: 'tok-1',
        GITHUB_RUN_ID: '906',
        CONFIRM_NOT_DEPLOYED_ON_CLOUDFLARE: 'true',
        TARGET_DEPLOYMENT_ID: '204',
        DEPLOY_REASON: 'Trying override during CF schema drift',
      },
      ghJson: (args) => {
        if (args[1] === 'graphql') {
          return makeDeploymentsGraphqlResponse([
            makeGraphqlDeploymentNode({
              databaseId: 204,
              sha: SHA_NEW,
              deployRequestId: 'fwd-504-1-333333333333',
              latestState: 'IN_PROGRESS',
              latestDescription: `v1 phase=${PHASE_CF_DISPATCH_STARTED}`,
              claimedAt: '2026-12-19T02:00:00Z',
              sourceRunId: 504,
            }),
          ]);
        }
        const url = args[1] ?? '';
        if (url.includes('/statuses?per_page=100&page=1')) {
          return [
            {
              state: 'in_progress',
              description: `v1 phase=${PHASE_CF_DISPATCH_STARTED}`,
            },
          ];
        }
        if (url.includes('/actions/runs/504')) {
          return { status: 'completed' };
        }
        throw new Error(`Unexpected ghJson: ${url}`);
      },
      ghSend: (_m, path, payload) => {
        sent.push({ path, payload });
        return {};
      },
      fetchImpl: async () =>
        makeJsonResponse({ success: true, result: { broken: true } }),
      writeOutputs: () => {},
      appendSummary: (lines) => summary.push(...lines),
      errorLog: () => {},
    });

    await expect(cli.cmdReconcile()).rejects.toThrow(/1 件残っている/);
    expect(sent).toEqual([]);
    expect(summary.join('\n')).toContain('CF_API_ERROR');
  });

  it('refuses bulk manual override without TARGET_DEPLOYMENT_ID and clears only matching target when specified', async () => {
    const unresolvedNodes = [
      makeGraphqlDeploymentNode({
        databaseId: 301,
        sha: SHA_NEW,
        deployRequestId: 'fwd-601-1-333333333333',
        latestState: 'IN_PROGRESS',
        latestDescription: `v1 phase=${PHASE_CF_DISPATCH_STARTED}`,
        claimedAt: '2026-12-19T02:00:00Z',
        sourceRunId: 601,
      }),
      makeGraphqlDeploymentNode({
        databaseId: 302,
        sha: SHA_OTHER,
        deployRequestId: 'fwd-602-1-444444444444',
        latestState: 'IN_PROGRESS',
        latestDescription: `v1 phase=${PHASE_CF_DISPATCH_STARTED}`,
        claimedAt: '2026-12-19T02:05:00Z',
        sourceRunId: 602,
      }),
    ];

    const makeGhJson = () => (args: string[]) => {
      if (args[1] === 'graphql') {
        return makeDeploymentsGraphqlResponse(unresolvedNodes);
      }
      const url = args[1] ?? '';
      if (url.includes('/statuses?per_page=100&page=1')) {
        return [
          {
            state: 'in_progress',
            description: `v1 phase=${PHASE_CF_DISPATCH_STARTED}`,
          },
        ];
      }
      if (url.includes('/actions/runs/')) {
        return { status: 'completed' };
      }
      throw new Error(`Unexpected ghJson call: ${args.join(' ')}`);
    };

    // 1) TARGET_DEPLOYMENT_ID omitted -> refuses bulk clear
    const sentWithoutTarget: Array<{ path: string; payload: unknown }> = [];
    const summaryWithoutTarget: string[] = [];
    const cliNoTarget = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        CLOUDFLARE_API_TOKEN: 'tok-1',
        GITHUB_RUN_ID: '903',
        CONFIRM_NOT_DEPLOYED_ON_CLOUDFLARE: 'true',
        DEPLOY_REASON: 'Confirmed absent on CF',
      },
      ghJson: makeGhJson(),
      ghSend: (_m, path, payload) => {
        sentWithoutTarget.push({ path, payload });
        return {};
      },
      fetchCloudflareState: async () => ({ cfDeployments: [], cfVersions: [] }),
      writeOutputs: () => {},
      appendSummary: (lines) => summaryWithoutTarget.push(...lines),
    });

    await expect(cliNoTarget.cmdReconcile()).rejects.toThrow(/2 件残っている/);
    expect(sentWithoutTarget).toEqual([]);
    expect(summaryWithoutTarget.join('\n')).toContain(
      'TARGET_DEPLOYMENT_ID_MISMATCH',
    );

    // 2) TARGET_DEPLOYMENT_ID=301 -> clears ONLY #301, keeps #302 unresolved
    const sentWithTarget: Array<{ path: string; payload: unknown }> = [];
    const cliSingleTarget = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        CLOUDFLARE_API_TOKEN: 'tok-1',
        GITHUB_RUN_ID: '904',
        CONFIRM_NOT_DEPLOYED_ON_CLOUDFLARE: 'true',
        TARGET_DEPLOYMENT_ID: '301',
        DEPLOY_REASON: 'Confirmed #301 absent on CF',
      },
      ghJson: makeGhJson(),
      ghSend: (_m, path, payload) => {
        sentWithTarget.push({ path, payload });
        return {};
      },
      fetchCloudflareState: async () => ({ cfDeployments: [], cfVersions: [] }),
      writeOutputs: () => {},
      appendSummary: () => {},
    });

    await expect(cliSingleTarget.cmdReconcile()).rejects.toThrow(
      /1 件残っている/,
    );
    expect(sentWithTarget).toEqual([
      {
        path: `repos/${REPO}/deployments/301/statuses`,
        payload: {
          state: 'failure',
          auto_inactive: false,
          description: 'v1 reconciled=manual-not-deployed run=904',
        },
      },
    ]);
  });

  it('never clears CONFLICT_MULTIPLE_MATCHES even with confirm_not_deployed and matching TARGET_DEPLOYMENT_ID', async () => {
    const sent: Array<{ path: string; payload: unknown }> = [];
    const summary: string[] = [];
    const requestId = 'fwd-701-1-333333333333';

    const cli = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        CLOUDFLARE_API_TOKEN: 'tok-1',
        GITHUB_RUN_ID: '905',
        CONFIRM_NOT_DEPLOYED_ON_CLOUDFLARE: 'true',
        TARGET_DEPLOYMENT_ID: '401',
        DEPLOY_REASON: 'Trying to override conflict',
      },
      ghJson: (args) => {
        if (args[1] === 'graphql') {
          return makeDeploymentsGraphqlResponse([
            makeGraphqlDeploymentNode({
              databaseId: 401,
              sha: SHA_NEW,
              deployRequestId: requestId,
              latestState: 'IN_PROGRESS',
              latestDescription: `v1 phase=${PHASE_CF_DISPATCH_STARTED}`,
              claimedAt: '2026-12-19T02:00:00Z',
              sourceRunId: 701,
            }),
          ]);
        }
        const url = args[1] ?? '';
        if (url.includes('/statuses?per_page=100&page=1')) {
          return [
            {
              state: 'in_progress',
              description: `v1 phase=${PHASE_CF_DISPATCH_STARTED}`,
            },
          ];
        }
        if (url.includes('/actions/runs/701')) {
          return { status: 'completed' };
        }
        throw new Error(`Unexpected ghJson call: ${args.join(' ')}`);
      },
      ghSend: (_m, path, payload) => {
        sent.push({ path, payload });
        return {};
      },
      fetchCloudflareState: async () => ({
        cfDeployments: [
          {
            id: 'cf-dup-1',
            createdOn: '2026-12-19T02:01:00Z',
            message: `deployRequestId=${requestId} mode=forward targetSha=${SHA_NEW}`,
            versions: [{ versionId: CF_VER_NEW, percentage: 100 }],
          },
          {
            id: 'cf-dup-2',
            createdOn: '2026-12-19T02:02:00Z',
            message: `deployRequestId=${requestId} mode=forward targetSha=${SHA_NEW}`,
            versions: [{ versionId: CF_VER_NEW, percentage: 100 }],
          },
        ],
        cfVersions: [{ id: CF_VER_NEW, tag: requestId }],
      }),
      writeOutputs: () => {},
      appendSummary: (lines) => summary.push(...lines),
    });

    await expect(cli.cmdReconcile()).rejects.toThrow(/1 件残っている/);
    expect(sent).toEqual([]);
    expect(summary.join('\n')).toContain('CONFLICT_MULTIPLE_MATCHES');
    expect(summary.join('\n')).toContain('MULTIPLE_CF_MATCHES');
  });
});

describe('Finding 5 & Finding 1: early-deploy hold validation at all 3 checkpoints and BUNDLE_DIR', () => {
  it('cmdVerifyAndBuild allows early-deploy only when Hold Issue is OPEN and rejects RELEASED, CLOSED_UNTRUSTED, and UNAVAILABLE', async () => {
    const runManualVerify = async (
      holdKind: 'OPEN' | 'RELEASED' | 'CLOSED_UNTRUSTED' | 'UNAVAILABLE',
    ) => {
      const outputs: Record<string, string> = {};
      const cli = createDeployProductionCli({
        env: {
          GH_REPO: REPO,
          DEPLOY_MODE: 'early-deploy',
          TARGET_SHA: SHA_NEW,
          DEPLOY_REASON: 'Urgent doc fix during hold',
          RELEASE_HOLD_ISSUE_NUMBER: '99',
          RELEASE_OWNERS: 'rymetry',
          GITHUB_RUN_ID: '800',
          GITHUB_RUN_ATTEMPT: '1',
        },
        ghJson: (args) => {
          const query = args.join(' ');
          if (query.includes('issue(number:')) {
            return makeHoldIssueResponse(holdKind);
          }
          if (query.includes('deployments(')) {
            return makeDeploymentsGraphqlResponse([
              makeGraphqlDeploymentNode({ databaseId: 100, sha: SHA_LIVE }),
            ]);
          }
          throw new Error(`Unexpected ghJson: ${query}`);
        },
        git: () => SHA_NEW,
        checkIsAncestor: () => true,
        writeOutputs: (out) => Object.assign(outputs, out),
        appendSummary: () => {},
      });
      await cli.cmdVerifyAndBuild();
      return outputs;
    };

    const okOut = await runManualVerify('OPEN');
    expect(okOut.should_deploy).toBe('true');
    expect(okOut.deploy_mode).toBe('early-deploy');
    expect(okOut.pre_release_decision).toBe('公開保留');

    await expect(runManualVerify('RELEASED')).rejects.toThrow(
      /EARLY_DEPLOY_NOT_ON_HOLD/,
    );
    await expect(runManualVerify('CLOSED_UNTRUSTED')).rejects.toThrow(
      /HOLD_CLOSED_UNTRUSTED/,
    );
    await expect(runManualVerify('UNAVAILABLE')).rejects.toThrow(
      /HOLD_ISSUE_UNAVAILABLE/,
    );
  });

  it('cmdDeploy aborts early-deploy before Phase 1 when Hold Issue is not OPEN', async () => {
    const { bundleDir, gateDir, manifestSha256 } = prepareBundleAndGateDirs({
      bundleSubdir: 'custom-bundle',
      targetSha: SHA_NEW,
      deployMode: 'early-deploy',
      deployRequestId: 'early-801-1-333333333333',
    });
    const sent: Array<{ path: string; payload: unknown }> = [];
    const wranglerCalls: string[][] = [];
    const outputs: Record<string, string> = {};
    const summary: string[] = [];

    const cli = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        CLOUDFLARE_API_TOKEN: 'tok-1',
        RELEASE_HOLD_ISSUE_NUMBER: '99',
        RELEASE_OWNERS: 'rymetry',
        TARGET_SHA: SHA_NEW,
        DEPLOY_MODE: 'early-deploy',
        DEPLOY_REQUEST_ID: 'early-801-1-333333333333',
        BASE_DEPLOYED_SHA: SHA_LIVE,
        EXPECTED_MANIFEST_SHA256: manifestSha256,
        PRE_RELEASE_DECISION: '公開保留',
        GITHUB_RUN_ID: '801',
        SELF_JOB_NAME: 'deploy',
        BUNDLE_DIR: bundleDir,
        GATE_DIR: gateDir,
      },
      ghJson: (args) => {
        const query = args.join(' ');
        if (query.includes('issue(number:')) {
          return makeHoldIssueResponse('RELEASED');
        }
        if (query.includes('deployments(')) {
          return makeDeploymentsGraphqlResponse([
            makeGraphqlDeploymentNode({ databaseId: 100, sha: SHA_LIVE }),
          ]);
        }
        throw new Error(`Unexpected ghJson: ${query}`);
      },
      ghSend: (_m, path, payload) => {
        sent.push({ path, payload });
        return {};
      },
      git: () => SHA_NEW,
      checkIsAncestor: () => false,
      execWrangler: (args) => {
        wranglerCalls.push(args);
      },
      writeOutputs: (out) => Object.assign(outputs, out),
      appendSummary: (lines) => summary.push(...lines),
    });

    await cli.cmdDeploy();
    expect(outputs.outcome).toBe('aborted');
    expect(summary.join('\n')).toContain('EARLY_DEPLOY_NOT_ON_HOLD');
    expect(sent).toEqual([]);
    expect(wranglerCalls).toEqual([]);
  });

  it('cmdDeploy aborts early-deploy at Dekker fence with ABORTED_BY_HOLD_STATE_CHANGE before Phase 2 when hold state changes', async () => {
    const { bundleDir, gateDir, manifestSha256 } = prepareBundleAndGateDirs({
      bundleSubdir: 'deploy-bundle',
      targetSha: SHA_NEW,
      deployMode: 'early-deploy',
      deployRequestId: 'early-802-1-333333333333',
    });
    const sent: Array<{ path: string; payload: unknown }> = [];
    const wranglerCalls: string[][] = [];
    const outputs: Record<string, string> = {};
    let holdReads = 0;

    const cli = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        CLOUDFLARE_API_TOKEN: 'tok-1',
        RELEASE_HOLD_ISSUE_NUMBER: '99',
        RELEASE_OWNERS: 'rymetry',
        TARGET_SHA: SHA_NEW,
        DEPLOY_MODE: 'early-deploy',
        DEPLOY_REQUEST_ID: 'early-802-1-333333333333',
        BASE_DEPLOYED_SHA: SHA_LIVE,
        EXPECTED_MANIFEST_SHA256: manifestSha256,
        PRE_RELEASE_DECISION: '公開保留',
        GITHUB_RUN_ID: '802',
        SELF_JOB_NAME: 'deploy',
        BUNDLE_DIR: bundleDir,
        GATE_DIR: gateDir,
      },
      ghJson: (args) => {
        const query = args.join(' ');
        if (query.includes('issue(number:')) {
          holdReads += 1;
          return makeHoldIssueResponse(
            holdReads === 1 ? 'OPEN' : 'CLOSED_UNTRUSTED',
          );
        }
        if (query.includes('deployments(')) {
          return makeDeploymentsGraphqlResponse([
            makeGraphqlDeploymentNode({ databaseId: 100, sha: SHA_LIVE }),
          ]);
        }
        if (
          args[1] === `repos/${REPO}/actions/runs/802/jobs?per_page=100&page=1`
        ) {
          return {
            jobs: [{ id: 8021, name: 'deploy', status: 'in_progress' }],
          };
        }
        throw new Error(`Unexpected ghJson: ${query}`);
      },
      ghSend: (_m, path, payload) => {
        sent.push({ path, payload });
        if (path === `repos/${REPO}/deployments`) {
          return { id: 555, sha: SHA_NEW };
        }
        return {};
      },
      git: () => SHA_NEW,
      checkIsAncestor: () => false,
      execWrangler: (args) => {
        wranglerCalls.push(args);
      },
      writeOutputs: (out) => Object.assign(outputs, out),
      appendSummary: () => {},
      now: () => '2026-12-19T03:00:00Z',
    });

    await cli.cmdDeploy();
    expect(holdReads).toBe(2);
    expect(outputs.outcome).toBe('aborted');
    expect(wranglerCalls).toEqual([]);
    expect(sent.map((s) => s.path)).toEqual([
      `repos/${REPO}/deployments`,
      `repos/${REPO}/deployments/555/statuses`,
      `repos/${REPO}/deployments/555/statuses`,
    ]);
    expect(sent[1].payload).toEqual({
      state: 'queued',
      auto_inactive: false,
      description: `v1 phase=${PHASE_PRE_FENCE}`,
    });
    expect(sent[2].payload).toEqual({
      state: 'failure',
      auto_inactive: false,
      description: 'ABORTED_BY_HOLD_STATE_CHANGE',
    });
  });

  it('cmdDeploy uses BUNDLE_DIR/dist for wrangler deploy assets and defaults to non-hidden deploy-bundle when BUNDLE_DIR is unset', async () => {
    const requestId = 'early-803-1-333333333333';
    const { bundleDir, gateDir, manifestSha256 } = prepareBundleAndGateDirs({
      bundleSubdir: 'my-non-hidden-bundle',
      targetSha: SHA_NEW,
      deployMode: 'early-deploy',
      deployRequestId: requestId,
    });
    const wranglerCalls: string[][] = [];
    const outputs: Record<string, string> = {};

    const cli = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        CLOUDFLARE_API_TOKEN: 'tok-1',
        RELEASE_HOLD_ISSUE_NUMBER: '99',
        RELEASE_OWNERS: 'rymetry',
        TARGET_SHA: SHA_NEW,
        DEPLOY_MODE: 'early-deploy',
        DEPLOY_REQUEST_ID: requestId,
        BASE_DEPLOYED_SHA: SHA_LIVE,
        EXPECTED_MANIFEST_SHA256: manifestSha256,
        PRE_RELEASE_DECISION: '公開保留',
        GITHUB_RUN_ID: '803',
        SELF_JOB_NAME: 'deploy',
        BUNDLE_DIR: bundleDir,
        GATE_DIR: gateDir,
      },
      ghJson: (args) => {
        const query = args.join(' ');
        if (query.includes('issue(number:')) {
          return makeHoldIssueResponse('OPEN');
        }
        if (query.includes('deployments(')) {
          return makeDeploymentsGraphqlResponse([
            makeGraphqlDeploymentNode({ databaseId: 100, sha: SHA_LIVE }),
          ]);
        }
        if (
          args[1] === `repos/${REPO}/actions/runs/803/jobs?per_page=100&page=1`
        ) {
          return {
            jobs: [{ id: 8031, name: 'deploy', status: 'in_progress' }],
          };
        }
        throw new Error(`Unexpected ghJson: ${query}`);
      },
      ghSend: (_m, path) => {
        if (path === `repos/${REPO}/deployments`) {
          return { id: 556, sha: SHA_NEW };
        }
        return {};
      },
      git: () => SHA_NEW,
      checkIsAncestor: () => false,
      execWrangler: (args) => {
        wranglerCalls.push(args);
      },
      fetchCloudflareState: async () => ({
        cfDeployments: [
          {
            id: CF_DEP_NEW,
            createdOn: '2026-12-19T03:01:00Z',
            message: `deployRequestId=${requestId} mode=early-deploy targetSha=${SHA_NEW}`,
            versions: [{ versionId: CF_VER_NEW, percentage: 100 }],
          },
        ],
        cfVersions: [{ id: CF_VER_NEW, tag: requestId }],
      }),
      writeOutputs: (out) => Object.assign(outputs, out),
      appendSummary: () => {},
      now: () => '2026-12-19T03:00:00Z',
    });

    await cli.cmdDeploy();
    expect(outputs.outcome).toBe('success');
    expect(wranglerCalls).toHaveLength(1);
    expect(wranglerCalls[0]).toContain(join(bundleDir, 'dist'));
    expect(wranglerCalls[0].join(' ')).not.toContain('.bundle');

    // Verify unset BUNDLE_DIR attempts non-hidden deploy-bundle/deploy-manifest.json rather than .bundle
    const defaultCli = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        CLOUDFLARE_API_TOKEN: 'tok-1',
        TARGET_SHA: SHA_NEW,
        DEPLOY_MODE: 'early-deploy',
        DEPLOY_REQUEST_ID: requestId,
        EXPECTED_MANIFEST_SHA256: manifestSha256,
      },
    });
    await expect(defaultCli.cmdDeploy()).rejects.toThrow(
      /deploy-bundle\/deploy-manifest\.json/,
    );
  });
});

describe('Finding 6: cmdRollback pair verification, CF version check, and post-rollback live SHA observation', () => {
  const historyDeployments = [
    makeGraphqlDeploymentNode({
      databaseId: 101,
      sha: SHA_PREV,
      deployRequestId: 'fwd-101',
      latestState: 'SUCCESS',
      latestDescription: formatSuccessStatusDescription({
        cfDeployedAt: '2026-12-19T01:00:00Z',
        cfVersionId: CF_VER_PREV,
        cfDeploymentId: CF_DEP_PREV,
      }),
    }),
    makeGraphqlDeploymentNode({
      databaseId: 102,
      sha: SHA_LIVE,
      deployRequestId: 'fwd-102',
      latestState: 'SUCCESS',
      latestDescription: formatSuccessStatusDescription({
        cfDeployedAt: '2026-12-19T02:00:00Z',
        cfVersionId: CF_VER_LIVE,
        cfDeploymentId: CF_DEP_LIVE,
      }),
    }),
  ];

  function makeRollbackBaseGhJson() {
    return (args: string[]) => {
      const query = args.join(' ');
      if (query.includes('issue(number:')) {
        return makeHoldIssueResponse('OPEN');
      }
      if (query.includes('deployments(')) {
        return makeDeploymentsGraphqlResponse(historyDeployments);
      }
      if (
        args[1] ===
        `repos/${REPO}/actions/runs?status=in_progress&per_page=100&page=1`
      ) {
        return {
          workflow_runs: [
            {
              id: 850,
              path: '.github/workflows/deploy-production-manual.yml',
            },
          ],
        };
      }
      if (
        args[1] === `repos/${REPO}/actions/runs/850/jobs?per_page=100&page=1`
      ) {
        return {
          jobs: [{ id: 8501, name: 'rollback', status: 'in_progress' }],
        };
      }
      throw new Error(`Unexpected ghJson: ${query}`);
    };
  }

  it('rejects mismatched (targetSha, rollbackVersionId) pair before creating Deployment or running wrangler rollback', async () => {
    const sent: Array<{ path: string; payload: unknown }> = [];
    const wranglerCalls: string[][] = [];

    const cli = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        CLOUDFLARE_API_TOKEN: 'tok-1',
        RELEASE_HOLD_ISSUE_NUMBER: '99',
        RELEASE_OWNERS: 'rymetry',
        TARGET_SHA: SHA_PREV,
        ROLLBACK_VERSION_ID: CF_VER_LIVE, // belongs to SHA_LIVE, not SHA_PREV
        DEPLOY_REASON: 'Rollback test',
        GITHUB_RUN_ID: '850',
        SELF_JOB_NAME: 'rollback',
      },
      ghJson: makeRollbackBaseGhJson(),
      ghSend: (_m, path, payload) => {
        sent.push({ path, payload });
        return {};
      },
      execWrangler: (args) => {
        wranglerCalls.push(args);
      },
      fetchCloudflareState: async () => ({
        cfDeployments: [],
        cfVersions: [
          { id: CF_VER_PREV, tag: 'fwd-101' },
          { id: CF_VER_LIVE, tag: 'fwd-102' },
        ],
      }),
    });

    await expect(cli.cmdRollback()).rejects.toThrow(
      /ROLLBACK_TARGET_PAIR_NOT_IN_HISTORY/,
    );
    expect(sent).toEqual([]);
    expect(wranglerCalls).toEqual([]);
  });

  it('rejects rollback when rollbackVersionId is missing from Cloudflare Versions before creating Deployment', async () => {
    const sent: Array<{ path: string; payload: unknown }> = [];
    const wranglerCalls: string[][] = [];

    const cli = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        CLOUDFLARE_API_TOKEN: 'tok-1',
        RELEASE_HOLD_ISSUE_NUMBER: '99',
        RELEASE_OWNERS: 'rymetry',
        TARGET_SHA: SHA_PREV,
        ROLLBACK_VERSION_ID: CF_VER_PREV,
        DEPLOY_REASON: 'Rollback test',
        GITHUB_RUN_ID: '850',
        SELF_JOB_NAME: 'rollback',
      },
      ghJson: makeRollbackBaseGhJson(),
      ghSend: (_m, path, payload) => {
        sent.push({ path, payload });
        return {};
      },
      execWrangler: (args) => {
        wranglerCalls.push(args);
      },
      fetchCloudflareState: async () => ({
        cfDeployments: [],
        cfVersions: [{ id: CF_VER_LIVE, tag: 'fwd-102' }],
      }),
    });

    await expect(cli.cmdRollback()).rejects.toThrow(
      /ROLLBACK_VERSION_NOT_FOUND_ON_CLOUDFLARE/,
    );
    expect(sent).toEqual([]);
    expect(wranglerCalls).toEqual([]);
  });

  it('emits live_sha mismatch warning when post-rollback /build-info.json differs from targetSha, and clean match when equal', async () => {
    const runRollbackWithLiveSha = async (publicSha: string | null) => {
      const outputs: Record<string, string> = {};
      const summary: string[] = [];
      const wranglerCalls: string[][] = [];
      let cfCalls = 0;

      const cli = createDeployProductionCli({
        env: {
          GH_REPO: REPO,
          CLOUDFLARE_ACCOUNT_ID: 'acc-1',
          CLOUDFLARE_API_TOKEN: 'tok-1',
          RELEASE_HOLD_ISSUE_NUMBER: '99',
          RELEASE_OWNERS: 'rymetry',
          TARGET_SHA: SHA_PREV,
          ROLLBACK_VERSION_ID: CF_VER_PREV,
          DEPLOY_REASON: 'Rollback to known good version',
          GITHUB_RUN_ID: '850',
          GITHUB_RUN_ATTEMPT: '1',
          SELF_JOB_NAME: 'rollback',
          SITE_URL: 'https://example.test/',
        },
        ghJson: makeRollbackBaseGhJson(),
        ghSend: (_m, path) => {
          if (path === `repos/${REPO}/deployments`) {
            return { id: 600, sha: SHA_PREV };
          }
          return {};
        },
        execWrangler: (args) => {
          wranglerCalls.push(args);
        },
        fetchCloudflareState: async () => {
          cfCalls += 1;
          if (cfCalls === 1) {
            return {
              cfDeployments: [],
              cfVersions: [
                { id: CF_VER_PREV, tag: 'fwd-101' },
                { id: CF_VER_LIVE, tag: 'fwd-102' },
              ],
            };
          }
          return {
            cfDeployments: [
              {
                id: 'cfdep-rb-600',
                createdOn: '2026-12-19T03:05:00Z',
                message: `deployRequestId=rb-850-1-${SHA_PREV.slice(0, 12)} mode=rollback targetSha=${SHA_PREV} fromSha=${SHA_LIVE}`,
                versions: [{ versionId: CF_VER_PREV, percentage: 100 }],
              },
            ],
            cfVersions: [
              { id: CF_VER_PREV, tag: 'fwd-101' },
              { id: CF_VER_LIVE, tag: 'fwd-102' },
            ],
          };
        },
        fetchImpl: async () => {
          if (publicSha === null) {
            throw new Error('network error');
          }
          return makeJsonResponse({ sha: publicSha });
        },
        writeOutputs: (out) => Object.assign(outputs, out),
        appendSummary: (lines) => summary.push(...lines),
        now: () => '2026-12-19T03:04:00Z',
      });

      await cli.cmdRollback();
      return { outputs, summary: summary.join('\n'), wranglerCalls };
    };

    const mismatch = await runRollbackWithLiveSha(SHA_LIVE);
    expect(mismatch.wranglerCalls).toHaveLength(1);
    expect(mismatch.outputs.outcome).toBe('success');
    expect(mismatch.outputs.live_sha).toBe(SHA_LIVE);
    expect(mismatch.outputs.live_sha_matches_target).toBe('false');
    expect(mismatch.summary).toContain('警告');
    expect(mismatch.summary).toContain(SHA_LIVE);

    const matched = await runRollbackWithLiveSha(SHA_PREV);
    expect(matched.outputs.live_sha).toBe(SHA_PREV);
    expect(matched.outputs.live_sha_matches_target).toBe('true');
    expect(matched.summary).not.toContain('警告');

    const probeFailed = await runRollbackWithLiveSha(null);
    expect(probeFailed.outputs.outcome).toBe('success');
    expect(probeFailed.outputs.live_sha).toBe('');
    expect(probeFailed.outputs.live_sha_matches_target).toBe('unknown');
  });
});

describe('Finding 9: fetchActiveDeployJobs pagination and fail-closed cmdHoldStatus', () => {
  it('paginates both in_progress runs and jobs pages and throws on non-array responses', () => {
    const cli = createDeployProductionCli({
      ghJson: (args) => {
        const url = args[1] ?? '';
        if (
          url ===
          `repos/${REPO}/actions/runs?status=in_progress&per_page=100&page=1`
        ) {
          return {
            workflow_runs: Array.from({ length: 100 }, (_, i) => ({
              id: 1000 + i,
              path: '.github/workflows/ci.yml',
            })),
          };
        }
        if (
          url ===
          `repos/${REPO}/actions/runs?status=in_progress&per_page=100&page=2`
        ) {
          return {
            workflow_runs: [
              {
                id: 2001,
                path: '.github/workflows/deploy-production-manual.yml',
              },
            ],
          };
        }
        if (
          url === `repos/${REPO}/actions/runs/2001/jobs?per_page=100&page=1`
        ) {
          return {
            jobs: Array.from({ length: 100 }, (_, i) => ({
              id: 3000 + i,
              name: `verify-${i}`,
              status: 'completed',
            })),
          };
        }
        if (
          url === `repos/${REPO}/actions/runs/2001/jobs?per_page=100&page=2`
        ) {
          return {
            jobs: [{ id: 4001, name: 'rollback', status: 'in_progress' }],
          };
        }
        throw new Error(`Unexpected ghJson: ${url}`);
      },
    });

    const jobs = cli.fetchActiveDeployJobs(REPO);
    expect(jobs).toHaveLength(101);
    expect(jobs.at(-1)).toEqual({
      workflowPath: '.github/workflows/deploy-production-manual.yml',
      runId: 2001,
      jobId: 4001,
      jobName: 'rollback',
      status: 'in_progress',
    });

    const brokenRunsCli = createDeployProductionCli({
      ghJson: () => ({ workflow_runs: null }),
    });
    expect(() => brokenRunsCli.fetchActiveDeployJobs(REPO)).toThrow(
      /配列ではありません/,
    );

    const brokenJobsCli = createDeployProductionCli({
      ghJson: (args) => {
        const url = args[1] ?? '';
        if (url.includes('/actions/runs?status=in_progress')) {
          return {
            workflow_runs: [
              { id: 2002, path: '.github/workflows/deploy-production.yml' },
            ],
          };
        }
        return { jobs: 'invalid' };
      },
    });
    expect(() => brokenJobsCli.fetchActiveDeployJobs(REPO)).toThrow(
      /配列ではありません/,
    );
  });

  it('cmdHoldStatus posts STOP_INDETERMINATE on deployments or jobs fetch error, and STOP_PENDING_IN_FLIGHT for page-2 active job', () => {
    const postComments = (
      mode: 'jobs_error' | 'deployments_error' | 'page2_active_job',
    ) => {
      const comments: string[] = [];
      const cli = createDeployProductionCli({
        env: {
          GH_REPO: REPO,
          RELEASE_HOLD_ISSUE_NUMBER: '99',
          RELEASE_OWNERS: 'rymetry',
          ISSUE_EVENT_ACTION: 'reopened',
        },
        ghJson: (args) => {
          const query = args.join(' ');
          if (query.includes('issue(number:')) {
            return makeHoldIssueResponse('OPEN');
          }
          if (query.includes('deployments(')) {
            if (mode === 'deployments_error') {
              throw new Error('deployments API unavailable');
            }
            return makeDeploymentsGraphqlResponse([
              makeGraphqlDeploymentNode({ databaseId: 100, sha: SHA_LIVE }),
            ]);
          }
          if (mode === 'jobs_error') {
            return { workflow_runs: 'not-an-array' };
          }
          const url = args[1] ?? '';
          if (url.endsWith('status=in_progress&per_page=100&page=1')) {
            return {
              workflow_runs: Array.from({ length: 100 }, (_, i) => ({
                id: 1000 + i,
                path: '.github/workflows/ci.yml',
              })),
            };
          }
          if (url.endsWith('status=in_progress&per_page=100&page=2')) {
            return {
              workflow_runs: [
                {
                  id: 2100,
                  path: '.github/workflows/deploy-production-manual.yml',
                },
              ],
            };
          }
          if (
            url === `repos/${REPO}/actions/runs/2100/jobs?per_page=100&page=1`
          ) {
            return {
              jobs: [{ id: 2101, name: 'rollback', status: 'in_progress' }],
            };
          }
          throw new Error(`Unexpected ghJson: ${url}`);
        },
        ghSend: (_m, path, payload) => {
          expect(path).toBe(`repos/${REPO}/issues/99/comments`);
          comments.push(String((payload as { body: string }).body));
          return {};
        },
        now: () => '2026-12-19T03:10:00Z',
        errorLog: () => {},
      });
      cli.cmdHoldStatus();
      return comments;
    };

    const jobsErrComments = postComments('jobs_error');
    expect(jobsErrComments).toHaveLength(1);
    expect(jobsErrComments[0]).toContain('STOP_INDETERMINATE');
    expect(jobsErrComments[0]).toContain('STATE_FETCH_ERROR');

    const depsErrComments = postComments('deployments_error');
    expect(depsErrComments).toHaveLength(1);
    expect(depsErrComments[0]).toContain('STOP_INDETERMINATE');
    expect(depsErrComments[0]).toContain('STATE_FETCH_ERROR');

    const activeJobComments = postComments('page2_active_job');
    expect(activeJobComments).toHaveLength(1);
    expect(activeJobComments[0]).toContain('STOP_PENDING_IN_FLIGHT');
    expect(activeJobComments[0]).toContain('1 件');
  });

  it('cmdHoldStatus on workflow_run exits cleanly without commenting when RELEASED and comments when OPEN or invalid', () => {
    const runWorkflowTrigger = (
      holdKind: 'RELEASED' | 'OPEN' | 'UNAVAILABLE',
    ) => {
      const comments: string[] = [];
      const cli = createDeployProductionCli({
        env: {
          GH_REPO: REPO,
          RELEASE_HOLD_ISSUE_NUMBER: '99',
          RELEASE_OWNERS: 'rymetry',
          HOLD_STATUS_TRIGGER: 'workflow_run',
        },
        ghJson: (args) => {
          const query = args.join(' ');
          if (query.includes('issue(number:')) {
            return makeHoldIssueResponse(holdKind);
          }
          if (query.includes('deployments(')) {
            return makeDeploymentsGraphqlResponse([
              makeGraphqlDeploymentNode({ databaseId: 100, sha: SHA_LIVE }),
            ]);
          }
          if (query.includes('status=in_progress')) {
            return { workflow_runs: [] };
          }
          throw new Error(`Unexpected ghJson: ${query}`);
        },
        ghSend: (_m, path, payload) => {
          expect(path).toBe(`repos/${REPO}/issues/99/comments`);
          comments.push(String((payload as { body: string }).body));
          return {};
        },
        now: () => '2026-12-19T03:15:00Z',
        log: () => {},
      });
      cli.cmdHoldStatus();
      return comments;
    };

    expect(runWorkflowTrigger('RELEASED')).toEqual([]);

    const openComments = runWorkflowTrigger('OPEN');
    expect(openComments).toHaveLength(1);
    expect(openComments[0]).toContain('STOP_CONFIRMED');

    const invalidComments = runWorkflowTrigger('UNAVAILABLE');
    expect(invalidComments).toHaveLength(1);
    expect(invalidComments[0]).toContain('STOP_INDETERMINATE');
    expect(invalidComments[0]).toContain('HOLD_ISSUE_UNAVAILABLE');
  });

  it('cmdHoldStatus on workflow_run posts STOP_INDETERMINATE when Hold Issue is OPEN and active jobs fetch fails', () => {
    const comments: string[] = [];
    const cli = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        RELEASE_HOLD_ISSUE_NUMBER: '99',
        RELEASE_OWNERS: 'rymetry',
        HOLD_STATUS_TRIGGER: 'workflow_run',
      },
      ghJson: (args) => {
        const query = args.join(' ');
        if (query.includes('issue(number:')) {
          return makeHoldIssueResponse('OPEN');
        }
        if (query.includes('deployments(')) {
          return makeDeploymentsGraphqlResponse([
            makeGraphqlDeploymentNode({ databaseId: 100, sha: SHA_LIVE }),
          ]);
        }
        if (query.includes('status=in_progress')) {
          throw new Error('Actions API 500');
        }
        throw new Error(`Unexpected ghJson: ${query}`);
      },
      ghSend: (_m, path, payload) => {
        expect(path).toBe(`repos/${REPO}/issues/99/comments`);
        comments.push(String((payload as { body: string }).body));
        return {};
      },
      now: () => '2026-12-19T03:20:00Z',
      errorLog: () => {},
    });

    cli.cmdHoldStatus();
    expect(comments).toHaveLength(1);
    expect(comments[0]).toContain('STOP_INDETERMINATE');
    expect(comments[0]).toContain('STATE_FETCH_ERROR');
  });
});

describe('Self-Review Round 1: strict artifact manifest, hold-status, and cmdDeploy fail-closed guards', () => {
  function createUnixSocket(socketPath: string): Promise<() => Promise<void>> {
    return new Promise((resolvePromise, reject) => {
      const server = createServer();
      server.once('error', reject);
      server.listen(socketPath, () => {
        resolvePromise(
          () =>
            new Promise<void>((closeResolve) => {
              server.close(() => closeResolve());
            }),
        );
      });
    });
  }

  it('cmdDeploy rejects unmanifested extra files (e.g. _headers) and symlinks in bundle dist without side effects', async () => {
    const requestId = 'early-901-1-333333333333';
    const cases: Array<{
      label: string;
      mutateDist: (distDir: string) => void;
      expectedError: RegExp;
    }> = [
      {
        label: 'extra _headers file',
        mutateDist: (distDir) => {
          writeFileSync(
            join(distDir, '_headers'),
            '/*\n  X-Injected: 1\n',
            'utf8',
          );
        },
        expectedError: /余剰ファイル|_headers/,
      },
      {
        label: 'injected nested symlink',
        mutateDist: (distDir) => {
          const nested = join(distDir, 'assets');
          mkdirSync(nested, { recursive: true });
          symlinkSync(join(distDir, 'index.html'), join(nested, 'evil.html'));
        },
        expectedError: /シンボリックリンク/,
      },
    ];
    expect(cases.length).toBe(2);

    for (const testCase of cases) {
      const { bundleDir, distDir, gateDir, manifestSha256 } =
        prepareBundleAndGateDirs({
          bundleSubdir: 'deploy-bundle',
          targetSha: SHA_NEW,
          deployMode: 'early-deploy',
          deployRequestId: requestId,
        });
      testCase.mutateDist(distDir);

      const sent: Array<{ path: string; payload: unknown }> = [];
      const wranglerCalls: string[][] = [];
      const cli = createDeployProductionCli({
        env: {
          GH_REPO: REPO,
          CLOUDFLARE_ACCOUNT_ID: 'acc-1',
          CLOUDFLARE_API_TOKEN: 'tok-1',
          RELEASE_HOLD_ISSUE_NUMBER: '99',
          RELEASE_OWNERS: 'rymetry',
          TARGET_SHA: SHA_NEW,
          DEPLOY_MODE: 'early-deploy',
          DEPLOY_REQUEST_ID: requestId,
          BASE_DEPLOYED_SHA: SHA_LIVE,
          EXPECTED_MANIFEST_SHA256: manifestSha256,
          PRE_RELEASE_DECISION: '公開保留',
          GITHUB_RUN_ID: '901',
          SELF_JOB_NAME: 'deploy',
          BUNDLE_DIR: bundleDir,
          GATE_DIR: gateDir,
        },
        ghJson: () => {
          throw new Error('ghJson must not be called when manifest fails');
        },
        ghSend: (_m, path, payload) => {
          sent.push({ path, payload });
          return {};
        },
        execWrangler: (args) => {
          wranglerCalls.push(args);
        },
      });

      await expect(cli.cmdDeploy()).rejects.toThrow(testCase.expectedError);
      expect(sent).toEqual([]);
      expect(wranglerCalls).toEqual([]);
    }
  });

  it('cmdWriteArtifactManifest rejects symlinks and non-regular special files (unix socket) in DIST_DIR', async () => {
    const root = makeTempDir('manifest-special-');
    const distDir = join(root, 'dist');
    mkdirSync(distDir, { recursive: true });
    writeFileSync(join(distDir, 'index.html'), '<p>ok</p>', 'utf8');
    const wranglerPath = join(root, 'wrangler.jsonc');
    writeFileSync(
      wranglerPath,
      JSON.stringify({
        name: 'e2e-zero-to-hero',
        assets: { directory: './dist' },
      }),
      'utf8',
    );
    const outPath = join(root, 'deploy-manifest.json');

    const runWrite = () => {
      const cli = createDeployProductionCli({
        env: {
          DIST_DIR: distDir,
          MANIFEST_OUT: outPath,
          WRANGLER_CONFIG: wranglerPath,
          TARGET_SHA: SHA_NEW,
          DEPLOY_MODE: 'forward',
          DEPLOY_REQUEST_ID: 'fwd-1-1-333333333333',
        },
        writeOutputs: () => {},
        log: () => {},
      });
      cli.cmdWriteArtifactManifest();
    };

    // 1) symlink inside distDir
    const linkPath = join(distDir, 'link.html');
    symlinkSync(join(distDir, 'index.html'), linkPath);
    expect(() => runWrite()).toThrow(/シンボリックリンク/);
    rmSync(linkPath);

    // 2) special file (unix domain socket) inside distDir
    const sockPath = join(distDir, 'probe.sock');
    const closeSocket = await createUnixSocket(sockPath);
    try {
      expect(() => runWrite()).toThrow(/通常ファイル・ディレクトリ以外/);
    } finally {
      await closeSocket();
    }

    // 3) empty distDir rejected
    const emptyDist = join(root, 'empty-dist');
    mkdirSync(emptyDist, { recursive: true });
    const emptyCli = createDeployProductionCli({
      env: {
        DIST_DIR: emptyDist,
        MANIFEST_OUT: outPath,
        WRANGLER_CONFIG: wranglerPath,
        TARGET_SHA: SHA_NEW,
        DEPLOY_MODE: 'forward',
        DEPLOY_REQUEST_ID: 'fwd-1-1-333333333333',
      },
      writeOutputs: () => {},
      log: () => {},
    });
    expect(() => emptyCli.cmdWriteArtifactManifest()).toThrow(
      /ファイルが存在しません/,
    );

    // 4) valid nested distDir succeeds and passes verifyBundleManifest
    const nestedDir = join(distDir, 'assets');
    mkdirSync(nestedDir, { recursive: true });
    writeFileSync(join(nestedDir, 'app.js'), 'console.log(1);\n', 'utf8');
    const outputs: Record<string, string> = {};
    const okCli = createDeployProductionCli({
      env: {
        DIST_DIR: distDir,
        MANIFEST_OUT: outPath,
        WRANGLER_CONFIG: wranglerPath,
        TARGET_SHA: SHA_NEW,
        DEPLOY_MODE: 'forward',
        DEPLOY_REQUEST_ID: 'fwd-1-1-333333333333',
      },
      writeOutputs: (out) => Object.assign(outputs, out),
      log: () => {},
    });
    okCli.cmdWriteArtifactManifest();
    expect(outputs.manifest_sha256).toMatch(/^[0-9a-f]{64}$/);
    const writtenManifest = JSON.parse(readFileSync(outPath, 'utf8'));
    expect(() => verifyBundleManifest(distDir, writtenManifest)).not.toThrow();
  });

  it('verifyBundleManifest accepts exact multi-file nested match including 0-byte file and rejects every schema, path, mismatch, symlink, and special-file violation', async () => {
    const root = makeTempDir('verify-manifest-');
    const distDir = join(root, 'dist');
    const assetsDir = join(distDir, 'assets');
    mkdirSync(assetsDir, { recursive: true });

    const htmlBody = '<!doctype html><title>ok</title>\n';
    const jsBody = 'export const v = 1;\n';
    const emptyBody = '';
    writeFileSync(join(distDir, 'index.html'), htmlBody, 'utf8');
    writeFileSync(join(assetsDir, 'app.js'), jsBody, 'utf8');
    writeFileSync(join(distDir, 'empty.txt'), emptyBody, 'utf8');

    const validFiles = [
      {
        path: 'assets/app.js',
        sha256: sha256Hex(jsBody),
        size: Buffer.byteLength(jsBody),
      },
      {
        path: 'empty.txt',
        sha256: sha256Hex(emptyBody),
        size: 0,
      },
      {
        path: 'index.html',
        sha256: sha256Hex(htmlBody),
        size: Buffer.byteLength(htmlBody),
      },
    ];

    // Valid exact 1-to-1 match (including 0-byte boundary file)
    expect(() =>
      verifyBundleManifest(distDir, { files: validFiles }),
    ).not.toThrow();

    // Missing / empty / non-array files
    expect(() => verifyBundleManifest(distDir, null)).toThrow(/空または配列/);
    expect(() => verifyBundleManifest(distDir, {})).toThrow(/空または配列/);
    expect(() => verifyBundleManifest(distDir, { files: [] })).toThrow(
      /空または配列/,
    );
    expect(() =>
      verifyBundleManifest(distDir, { files: 'invalid' as unknown }),
    ).toThrow(/空または配列/);

    // Invalid paths (traversal, absolute, backslash, NUL, dot, empty segment)
    const badPaths = [
      '',
      '/index.html',
      '../escape.html',
      'assets/../index.html',
      './index.html',
      'assets/./app.js',
      'assets\\app.js',
      'index.html\0.txt',
      'assets//app.js',
      'assets/',
    ];
    expect(badPaths.length).toBe(10);
    for (const badPath of badPaths) {
      expect(() =>
        verifyBundleManifest(distDir, {
          files: [{ path: badPath, sha256: sha256Hex(htmlBody), size: 1 }],
        }),
      ).toThrow(/path/);
    }

    // Duplicate path
    expect(() =>
      verifyBundleManifest(distDir, {
        files: [validFiles[2], validFiles[2]],
      }),
    ).toThrow(/重複/);

    // Invalid sha256 formats (uppercase, 63 chars, 65 chars, non-hex)
    const badHashes = [
      'A'.repeat(64),
      'a'.repeat(63),
      'a'.repeat(65),
      `g${'a'.repeat(63)}`,
      123 as unknown as string,
    ];
    expect(badHashes.length).toBe(5);
    for (const badHash of badHashes) {
      expect(() =>
        verifyBundleManifest(distDir, {
          files: [{ path: 'index.html', sha256: badHash, size: 1 }],
        }),
      ).toThrow(/sha256/);
    }

    // Invalid sizes (negative boundary -1, float, NaN, Infinity, string)
    const badSizes: unknown[] = [
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '10',
    ];
    expect(badSizes.length).toBe(5);
    for (const badSize of badSizes) {
      expect(() =>
        verifyBundleManifest(distDir, {
          files: [
            {
              path: 'index.html',
              sha256: sha256Hex(htmlBody),
              size: badSize,
            },
          ],
        }),
      ).toThrow(/size/);
    }

    // Extra unmanifested file (_redirects)
    writeFileSync(join(distDir, '_redirects'), '/* /evil 302\n', 'utf8');
    expect(() => verifyBundleManifest(distDir, { files: validFiles })).toThrow(
      /余剰ファイル検知: _redirects/,
    );
    rmSync(join(distDir, '_redirects'));

    // Missing manifested file
    expect(() =>
      verifyBundleManifest(distDir, {
        files: [
          ...validFiles,
          {
            path: 'missing.html',
            sha256: sha256Hex('missing'),
            size: 7,
          },
        ],
      }),
    ).toThrow(/欠落検知: missing\.html/);

    // Size mismatch (same path, different byte length)
    expect(() =>
      verifyBundleManifest(distDir, {
        files: [
          validFiles[0],
          validFiles[1],
          { ...validFiles[2], size: validFiles[2].size + 1 },
        ],
      }),
    ).toThrow(/サイズ不一致: index\.html/);

    // SHA-256 mismatch with identical byte length (1 character flipped)
    const flippedHtml = htmlBody.replace('ok', 'no');
    expect(Buffer.byteLength(flippedHtml)).toBe(Buffer.byteLength(htmlBody));
    expect(() =>
      verifyBundleManifest(distDir, {
        files: [
          validFiles[0],
          validFiles[1],
          {
            path: 'index.html',
            sha256: sha256Hex(flippedHtml),
            size: Buffer.byteLength(flippedHtml),
          },
        ],
      }),
    ).toThrow(/改ざん検知: index\.html/);

    // Symlink to directory inside distDir
    const outsideDir = join(root, 'outside');
    mkdirSync(outsideDir, { recursive: true });
    const dirLink = join(distDir, 'linked-dir');
    symlinkSync(outsideDir, dirLink);
    expect(() => verifyBundleManifest(distDir, { files: validFiles })).toThrow(
      /シンボリックリンク/,
    );
    rmSync(dirLink);

    // Symlink as bundleDistDir root itself
    const rootLink = join(root, 'dist-symlink');
    symlinkSync(distDir, rootLink);
    expect(() => verifyBundleManifest(rootLink, { files: validFiles })).toThrow(
      /シンボリックリンク/,
    );
    rmSync(rootLink);

    // Special file (unix domain socket) inside distDir
    const sockPath = join(distDir, 'nested.sock');
    const closeSocket = await createUnixSocket(sockPath);
    try {
      expect(() =>
        verifyBundleManifest(distDir, { files: validFiles }),
      ).toThrow(/通常ファイル・ディレクトリ以外/);
    } finally {
      await closeSocket();
    }
  });

  it('cmdHoldStatus on workflow_dispatch reports all 4 stop.status values accurately including NOT_ON_HOLD', () => {
    const runDispatch = (
      mode: 'confirmed' | 'pending' | 'not_on_hold' | 'indeterminate',
    ) => {
      const comments: string[] = [];
      const cli = createDeployProductionCli({
        env: {
          GH_REPO: REPO,
          RELEASE_HOLD_ISSUE_NUMBER: '99',
          RELEASE_OWNERS: 'rymetry',
          HOLD_STATUS_TRIGGER: 'workflow_dispatch',
          ISSUE_EVENT_ACTION: '',
        },
        ghJson: (args) => {
          const query = args.join(' ');
          if (query.includes('issue(number:')) {
            if (mode === 'not_on_hold')
              return makeHoldIssueResponse('RELEASED');
            if (mode === 'indeterminate') {
              return makeHoldIssueResponse('CLOSED_UNTRUSTED');
            }
            return makeHoldIssueResponse('OPEN');
          }
          if (query.includes('deployments(')) {
            if (mode === 'pending') {
              return makeDeploymentsGraphqlResponse([
                makeGraphqlDeploymentNode({
                  databaseId: 777,
                  sha: SHA_NEW,
                  latestState: 'IN_PROGRESS',
                  latestDescription: `v1 phase=${PHASE_CF_DISPATCH_STARTED}`,
                }),
              ]);
            }
            return makeDeploymentsGraphqlResponse([
              makeGraphqlDeploymentNode({ databaseId: 100, sha: SHA_LIVE }),
            ]);
          }
          if (query.includes('status=in_progress')) {
            return { workflow_runs: [] };
          }
          throw new Error(`Unexpected ghJson: ${query}`);
        },
        ghSend: (_m, path, payload) => {
          expect(path).toBe(`repos/${REPO}/issues/99/comments`);
          comments.push(String((payload as { body: string }).body));
          return {};
        },
        now: () => '2026-12-19T04:00:00Z',
        log: () => {},
      });
      cli.cmdHoldStatus();
      return comments;
    };

    const confirmed = runDispatch('confirmed');
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0]).toContain('### 停止確認済み (STOP_CONFIRMED)');

    const pending = runDispatch('pending');
    expect(pending).toHaveLength(1);
    expect(pending[0]).toContain('### 停止確認待機中 (STOP_PENDING_IN_FLIGHT)');
    expect(pending[0]).toContain('#777');

    const notOnHold = runDispatch('not_on_hold');
    expect(notOnHold).toHaveLength(1);
    expect(notOnHold[0]).toContain('### 公開可能状態 (NOT_ON_HOLD)');
    expect(notOnHold[0]).not.toContain('STOP_INDETERMINATE');
    expect(notOnHold[0]).toContain('CE_HOLD_10');
    expect(notOnHold[0]).toContain(SHA_LIVE);

    const indeterminate = runDispatch('indeterminate');
    expect(indeterminate).toHaveLength(1);
    expect(indeterminate[0]).toContain(
      '### 停止確認未確定 (STOP_INDETERMINATE)',
    );
    expect(indeterminate[0]).toContain('HOLD_CLOSED_UNTRUSTED');
  });

  it('cmdHoldStatus on reopened reports NOT_ON_HOLD instead of STOP_INDETERMINATE when hold issue is already closed', () => {
    const comments: string[] = [];
    const cli = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        RELEASE_HOLD_ISSUE_NUMBER: '99',
        RELEASE_OWNERS: 'rymetry',
        HOLD_STATUS_TRIGGER: 'issues',
        ISSUE_EVENT_ACTION: 'reopened',
      },
      ghJson: (args) => {
        const query = args.join(' ');
        if (query.includes('issue(number:')) {
          return makeHoldIssueResponse('RELEASED');
        }
        if (query.includes('deployments(')) {
          return makeDeploymentsGraphqlResponse([
            makeGraphqlDeploymentNode({ databaseId: 100, sha: SHA_LIVE }),
          ]);
        }
        if (query.includes('status=in_progress')) {
          return { workflow_runs: [] };
        }
        throw new Error(`Unexpected ghJson: ${query}`);
      },
      ghSend: (_m, _path, payload) => {
        comments.push(String((payload as { body: string }).body));
        return {};
      },
      now: () => '2026-12-19T04:01:00Z',
    });

    cli.cmdHoldStatus();
    expect(comments).toHaveLength(1);
    expect(comments[0]).toContain('### 公開可能状態 (NOT_ON_HOLD)');
    expect(comments[0]).not.toContain('STOP_INDETERMINATE');
  });

  it('cmdHoldStatus on workflow_run skips comment spam when triggering run had no non-skipped deploy/rollback job, and posts when one ran or job lookup fails', () => {
    const runWorkflowRunCase = (
      mode:
        | 'cron_deploy_skipped'
        | 'cron_no_deploy_job'
        | 'rollback_skipped'
        | 'deploy_ran_success'
        | 'rollback_ran_page2'
        | 'trigger_jobs_error'
        | 'released_skips_jobs_lookup',
    ) => {
      const comments: string[] = [];
      const logs: string[] = [];
      const errors: string[] = [];
      const queriedUrls: string[] = [];

      const cli = createDeployProductionCli({
        env: {
          GH_REPO: REPO,
          RELEASE_HOLD_ISSUE_NUMBER: '99',
          RELEASE_OWNERS: 'rymetry',
          HOLD_STATUS_TRIGGER: 'workflow_run',
          TRIGGER_WORKFLOW_RUN_ID: '55500',
        },
        ghJson: (args) => {
          const query = args.join(' ');
          const url = args[1] ?? '';
          queriedUrls.push(url);

          if (query.includes('issue(number:')) {
            return makeHoldIssueResponse(
              mode === 'released_skips_jobs_lookup' ? 'RELEASED' : 'OPEN',
            );
          }
          if (
            url === `repos/${REPO}/actions/runs/55500/jobs?per_page=100&page=1`
          ) {
            if (mode === 'trigger_jobs_error') {
              throw new Error('Actions jobs API 503');
            }
            if (mode === 'cron_deploy_skipped') {
              return {
                jobs: [
                  {
                    id: 1,
                    name: 'verify-and-build',
                    status: 'completed',
                    conclusion: 'success',
                  },
                  {
                    id: 2,
                    name: 'deploy',
                    status: 'completed',
                    conclusion: 'skipped',
                  },
                  {
                    id: 3,
                    name: 'readonly-reconcile',
                    status: 'completed',
                    conclusion: 'success',
                  },
                ],
              };
            }
            if (mode === 'cron_no_deploy_job') {
              return {
                jobs: [
                  {
                    id: 1,
                    name: 'verify-and-build',
                    status: 'completed',
                    conclusion: 'success',
                  },
                ],
              };
            }
            if (mode === 'rollback_skipped') {
              return {
                jobs: [
                  {
                    id: 1,
                    name: 'rollback',
                    status: 'completed',
                    conclusion: 'skipped',
                  },
                ],
              };
            }
            if (mode === 'deploy_ran_success') {
              return {
                jobs: [
                  {
                    id: 1,
                    name: 'verify-and-build',
                    status: 'completed',
                    conclusion: 'success',
                  },
                  {
                    id: 2,
                    name: 'deploy',
                    status: 'completed',
                    conclusion: 'success',
                  },
                ],
              };
            }
            if (mode === 'rollback_ran_page2') {
              return {
                jobs: Array.from({ length: 100 }, (_, i) => ({
                  id: 100 + i,
                  name: `step-${i}`,
                  status: 'completed',
                  conclusion: 'success',
                })),
              };
            }
          }
          if (
            url ===
              `repos/${REPO}/actions/runs/55500/jobs?per_page=100&page=2` &&
            mode === 'rollback_ran_page2'
          ) {
            return {
              jobs: [
                {
                  id: 201,
                  name: 'rollback',
                  status: 'completed',
                  conclusion: 'failure',
                },
              ],
            };
          }
          if (query.includes('deployments(')) {
            return makeDeploymentsGraphqlResponse([
              makeGraphqlDeploymentNode({ databaseId: 100, sha: SHA_LIVE }),
            ]);
          }
          if (query.includes('status=in_progress')) {
            return { workflow_runs: [] };
          }
          throw new Error(`Unexpected ghJson: ${query}`);
        },
        ghSend: (_m, _path, payload) => {
          comments.push(String((payload as { body: string }).body));
          return {};
        },
        now: () => '2026-12-19T04:05:00Z',
        log: (msg) => logs.push(String(msg)),
        errorLog: (msg) => errors.push(String(msg)),
      });

      cli.cmdHoldStatus();
      return { comments, logs, errors, queriedUrls };
    };

    const skippedCron = runWorkflowRunCase('cron_deploy_skipped');
    expect(skippedCron.comments).toEqual([]);
    expect(skippedCron.logs.join('\n')).toContain('55500');

    const noDeployJob = runWorkflowRunCase('cron_no_deploy_job');
    expect(noDeployJob.comments).toEqual([]);

    const skippedRollback = runWorkflowRunCase('rollback_skipped');
    expect(skippedRollback.comments).toEqual([]);

    const releasedRun = runWorkflowRunCase('released_skips_jobs_lookup');
    expect(releasedRun.comments).toEqual([]);
    expect(
      releasedRun.queriedUrls.some((u) => u.includes('/actions/runs/55500')),
    ).toBe(false);

    const deployRan = runWorkflowRunCase('deploy_ran_success');
    expect(deployRan.comments).toHaveLength(1);
    expect(deployRan.comments[0]).toContain(
      '### 停止確認済み (STOP_CONFIRMED)',
    );

    const rollbackPage2 = runWorkflowRunCase('rollback_ran_page2');
    expect(rollbackPage2.comments).toHaveLength(1);
    expect(rollbackPage2.comments[0]).toContain(
      '### 停止確認済み (STOP_CONFIRMED)',
    );

    const jobsLookupFailed = runWorkflowRunCase('trigger_jobs_error');
    expect(jobsLookupFailed.comments).toHaveLength(1);
    expect(jobsLookupFailed.comments[0]).toContain(
      '### 停止確認済み (STOP_CONFIRMED)',
    );
    expect(jobsLookupFailed.errors.join('\n')).toContain('55500');

    // Non-positive / invalid TRIGGER_WORKFLOW_RUN_ID proceeds conservatively without querying run jobs
    for (const invalidRunId of ['0', '-5', 'abc']) {
      const comments: string[] = [];
      const queried: string[] = [];
      const cli = createDeployProductionCli({
        env: {
          GH_REPO: REPO,
          RELEASE_HOLD_ISSUE_NUMBER: '99',
          RELEASE_OWNERS: 'rymetry',
          HOLD_STATUS_TRIGGER: 'workflow_run',
          TRIGGER_WORKFLOW_RUN_ID: invalidRunId,
        },
        ghJson: (args) => {
          const query = args.join(' ');
          queried.push(args[1] ?? '');
          if (query.includes('issue(number:')) {
            return makeHoldIssueResponse('OPEN');
          }
          if (query.includes('deployments(')) {
            return makeDeploymentsGraphqlResponse([
              makeGraphqlDeploymentNode({ databaseId: 100, sha: SHA_LIVE }),
            ]);
          }
          if (query.includes('status=in_progress')) {
            return { workflow_runs: [] };
          }
          throw new Error(`Unexpected ghJson: ${query}`);
        },
        ghSend: (_m, _path, payload) => {
          comments.push(String((payload as { body: string }).body));
          return {};
        },
        now: () => '2026-12-19T04:06:00Z',
      });
      cli.cmdHoldStatus();
      expect(comments).toHaveLength(1);
      expect(comments[0]).toContain('### 停止確認済み (STOP_CONFIRMED)');
      expect(queried.some((u) => u.includes('/jobs'))).toBe(false);
    }
  });

  it('cmdDeploy checks all 10 gate-watched paths when targetSha differs from gate HEAD', async () => {
    const requestId = 'early-902-1-333333333333';
    const { bundleDir, gateDir, manifestSha256 } = prepareBundleAndGateDirs({
      bundleSubdir: 'deploy-bundle',
      targetSha: SHA_NEW,
      deployMode: 'early-deploy',
      deployRequestId: requestId,
    });
    const gitCalls: string[][] = [];
    const sent: Array<{ path: string; payload: unknown }> = [];
    const wranglerCalls: string[][] = [];

    const cli = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        CLOUDFLARE_API_TOKEN: 'tok-1',
        RELEASE_HOLD_ISSUE_NUMBER: '99',
        RELEASE_OWNERS: 'rymetry',
        TARGET_SHA: SHA_NEW,
        DEPLOY_MODE: 'early-deploy',
        DEPLOY_REQUEST_ID: requestId,
        BASE_DEPLOYED_SHA: SHA_LIVE,
        EXPECTED_MANIFEST_SHA256: manifestSha256,
        PRE_RELEASE_DECISION: '公開保留',
        GITHUB_RUN_ID: '902',
        SELF_JOB_NAME: 'deploy',
        BUNDLE_DIR: bundleDir,
        GATE_DIR: gateDir,
      },
      git: (args) => {
        gitCalls.push(args);
        if (args[0] === 'rev-parse') return SHA_OTHER;
        if (args[0] === 'diff') {
          throw new Error('diff found');
        }
        throw new Error(`Unexpected git args: ${args.join(' ')}`);
      },
      ghSend: (_m, path, payload) => {
        sent.push({ path, payload });
        return {};
      },
      execWrangler: (args) => {
        wranglerCalls.push(args);
      },
    });

    await expect(cli.cmdDeploy()).rejects.toThrow(/配信設定\/スクリプト変更/);
    expect(sent).toEqual([]);
    expect(wranglerCalls).toEqual([]);

    const diffCall = gitCalls.find((args) => args[0] === 'diff');
    expect(diffCall).toEqual([
      'diff',
      '--quiet',
      `${SHA_NEW}..HEAD`,
      '--',
      'wrangler.jsonc',
      'scripts/deploy-production.mjs',
      'scripts/lib/deploy-gate.mjs',
      'scripts/lib/release-shared.mjs',
      'scripts/lib/dependabot-policy.mjs',
      'scripts/dependabot-fetch.mjs',
      'scripts/yaml-safe.mjs',
      'scripts/lib/skill-sync-manifest.mjs',
      'scripts/lib/skill-sync-manifest.json',
      '.github/wrangler',
    ]);
  });

  it('cmdDeploy fails closed with GIT_HISTORY_UNAVAILABLE when checkIsAncestor returns null', async () => {
    const requestId = 'early-903-1-333333333333';
    const { bundleDir, gateDir, manifestSha256 } = prepareBundleAndGateDirs({
      bundleSubdir: 'deploy-bundle',
      targetSha: SHA_NEW,
      deployMode: 'early-deploy',
      deployRequestId: requestId,
    });
    const sent: Array<{ path: string; payload: unknown }> = [];
    const wranglerCalls: string[][] = [];
    const outputs: Record<string, string> = {};

    const cli = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        CLOUDFLARE_API_TOKEN: 'tok-1',
        RELEASE_HOLD_ISSUE_NUMBER: '99',
        RELEASE_OWNERS: 'rymetry',
        TARGET_SHA: SHA_NEW,
        DEPLOY_MODE: 'early-deploy',
        DEPLOY_REQUEST_ID: requestId,
        BASE_DEPLOYED_SHA: SHA_LIVE,
        EXPECTED_MANIFEST_SHA256: manifestSha256,
        PRE_RELEASE_DECISION: '公開保留',
        GITHUB_RUN_ID: '903',
        SELF_JOB_NAME: 'deploy',
        BUNDLE_DIR: bundleDir,
        GATE_DIR: gateDir,
      },
      ghJson: (args) => {
        const query = args.join(' ');
        if (query.includes('deployments(')) {
          return makeDeploymentsGraphqlResponse([
            makeGraphqlDeploymentNode({ databaseId: 100, sha: SHA_LIVE }),
          ]);
        }
        throw new Error(`Unexpected ghJson: ${query}`);
      },
      ghSend: (_m, path, payload) => {
        sent.push({ path, payload });
        return {};
      },
      git: () => SHA_NEW,
      checkIsAncestor: () => null,
      execWrangler: (args) => {
        wranglerCalls.push(args);
      },
      writeOutputs: (out) => Object.assign(outputs, out),
    });

    await expect(cli.cmdDeploy()).rejects.toThrow(/GIT_HISTORY_UNAVAILABLE/);
    expect(outputs).toEqual({});
    expect(sent).toEqual([]);
    expect(wranglerCalls).toEqual([]);
  });

  it('cmdDeploy fails closed for forward normal-pr when PR_NUMBER is missing, zero, negative, float, or non-numeric', async () => {
    const requestId = 'fwd-904-1-333333333333';
    const invalidValues = [undefined, '', '0', '-1', '1.5', 'abc'];
    expect(invalidValues.length).toBe(6);

    for (const rawPrNumber of invalidValues) {
      const { bundleDir, gateDir, manifestSha256 } = prepareBundleAndGateDirs({
        bundleSubdir: 'deploy-bundle',
        targetSha: SHA_NEW,
        deployMode: 'forward',
        deployRequestId: requestId,
      });
      const sent: Array<{ path: string; payload: unknown }> = [];
      const wranglerCalls: string[][] = [];

      const cli = createDeployProductionCli({
        env: {
          GH_REPO: REPO,
          CLOUDFLARE_ACCOUNT_ID: 'acc-1',
          CLOUDFLARE_API_TOKEN: 'tok-1',
          RELEASE_HOLD_ISSUE_NUMBER: '99',
          RELEASE_OWNERS: 'rymetry',
          TARGET_SHA: SHA_NEW,
          DEPLOY_MODE: 'forward',
          DEPLOY_REQUEST_ID: requestId,
          BASE_DEPLOYED_SHA: SHA_LIVE,
          CANDIDATE_KIND: 'normal-pr',
          PR_NUMBER: rawPrNumber,
          EXPECTED_HOLD_EVENT_ID: 'CE_HOLD_10',
          EXPECTED_MANIFEST_SHA256: manifestSha256,
          PRE_RELEASE_DECISION: '公開可能',
          GITHUB_RUN_ID: '904',
          SELF_JOB_NAME: 'deploy',
          BUNDLE_DIR: bundleDir,
          GATE_DIR: gateDir,
        },
        ghJson: (args) => {
          const query = args.join(' ');
          if (query.includes('issue(number:')) {
            return makeHoldIssueResponse('RELEASED', 'CE_HOLD_10');
          }
          if (query.includes('deployments(')) {
            return makeDeploymentsGraphqlResponse([
              makeGraphqlDeploymentNode({ databaseId: 100, sha: SHA_LIVE }),
            ]);
          }
          throw new Error(`Unexpected ghJson: ${query}`);
        },
        ghSend: (_m, path, payload) => {
          sent.push({ path, payload });
          return {};
        },
        git: () => SHA_NEW,
        checkIsAncestor: () => false,
        execWrangler: (args) => {
          wranglerCalls.push(args);
        },
      });

      await expect(cli.cmdDeploy()).rejects.toThrow(/PR_NUMBER/);
      expect(sent).toEqual([]);
      expect(wranglerCalls).toEqual([]);
    }

    // Positive pairing: valid positive PR_NUMBER enters live PR re-verification and detects body tamper
    const { bundleDir, gateDir, manifestSha256 } = prepareBundleAndGateDirs({
      bundleSubdir: 'deploy-bundle',
      targetSha: SHA_NEW,
      deployMode: 'forward',
      deployRequestId: requestId,
    });
    const queriedQueries: string[] = [];
    const cliValidPr = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        CLOUDFLARE_API_TOKEN: 'tok-1',
        RELEASE_HOLD_ISSUE_NUMBER: '99',
        RELEASE_OWNERS: 'rymetry',
        TARGET_SHA: SHA_NEW,
        DEPLOY_MODE: 'forward',
        DEPLOY_REQUEST_ID: requestId,
        BASE_DEPLOYED_SHA: SHA_LIVE,
        CANDIDATE_KIND: 'normal-pr',
        PR_NUMBER: '42',
        EXPECTED_HOLD_EVENT_ID: 'CE_HOLD_10',
        EXPECTED_PR_BODY_SHA256: sha256Hex('original body'),
        EXPECTED_MANIFEST_SHA256: manifestSha256,
        PRE_RELEASE_DECISION: '公開可能',
        GITHUB_RUN_ID: '904',
        SELF_JOB_NAME: 'deploy',
        BUNDLE_DIR: bundleDir,
        GATE_DIR: gateDir,
      },
      ghJson: (args) => {
        const query = args.join(' ');
        queriedQueries.push(query);
        if (query.includes('issue(number:')) {
          return makeHoldIssueResponse('RELEASED', 'CE_HOLD_10');
        }
        if (query.includes('deployments(')) {
          return makeDeploymentsGraphqlResponse([
            makeGraphqlDeploymentNode({ databaseId: 100, sha: SHA_LIVE }),
          ]);
        }
        if (query.includes('pullRequest(number:')) {
          return {
            data: {
              repository: {
                pullRequest: {
                  number: 42,
                  body: 'mutated body after verify-and-build',
                  createdAt: '2026-12-19T02:30:00Z',
                  lastEditedAt: '2026-12-19T02:35:00Z',
                  mergedAt: '2026-12-19T02:40:00Z',
                  mergedBy: { login: 'rymetry' },
                  baseRefOid: SHA_LIVE,
                  headRefOid: SHA_NEW,
                  mergeCommit: { oid: SHA_NEW },
                  author: { login: 'rymetry' },
                  editor: { login: 'rymetry' },
                  userContentEdits: { totalCount: 0, nodes: [] },
                },
              },
            },
          };
        }
        if (query.includes('/git/commits/')) {
          return { tree: { sha: 'a'.repeat(40) } };
        }
        if (query.includes('/check-runs')) {
          return { check_runs: [] };
        }
        throw new Error(`Unexpected ghJson: ${query}`);
      },
      git: () => SHA_NEW,
      checkIsAncestor: () => false,
    });

    await expect(cliValidPr.cmdDeploy()).rejects.toThrow(
      /PR #42 本文が verify-and-build 後から変化/,
    );
    expect(queriedQueries.some((q) => q.includes('pr=42'))).toBe(true);
  });

  it('cmdDeploy marks outcome superseded when checkIsAncestor returns true and allows clean gate diff when targetSha differs from gate HEAD', async () => {
    const requestId = 'early-905-1-333333333333';
    const { bundleDir, gateDir, manifestSha256 } = prepareBundleAndGateDirs({
      bundleSubdir: 'deploy-bundle',
      targetSha: SHA_NEW,
      deployMode: 'early-deploy',
      deployRequestId: requestId,
    });
    const outputs: Record<string, string> = {};
    const sent: Array<{ path: string; payload: unknown }> = [];
    const wranglerCalls: string[][] = [];

    const cli = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        CLOUDFLARE_API_TOKEN: 'tok-1',
        RELEASE_HOLD_ISSUE_NUMBER: '99',
        RELEASE_OWNERS: 'rymetry',
        TARGET_SHA: SHA_NEW,
        DEPLOY_MODE: 'early-deploy',
        DEPLOY_REQUEST_ID: requestId,
        BASE_DEPLOYED_SHA: SHA_LIVE,
        EXPECTED_MANIFEST_SHA256: manifestSha256,
        PRE_RELEASE_DECISION: '公開保留',
        GITHUB_RUN_ID: '905',
        SELF_JOB_NAME: 'deploy',
        BUNDLE_DIR: bundleDir,
        GATE_DIR: gateDir,
      },
      ghJson: (args) => {
        const query = args.join(' ');
        if (query.includes('deployments(')) {
          return makeDeploymentsGraphqlResponse([
            makeGraphqlDeploymentNode({ databaseId: 100, sha: SHA_LIVE }),
          ]);
        }
        throw new Error(`Unexpected ghJson: ${query}`);
      },
      ghSend: (_m, path, payload) => {
        sent.push({ path, payload });
        return {};
      },
      git: (args) => {
        if (args[0] === 'rev-parse') return SHA_OTHER;
        if (args[0] === 'diff') return '';
        throw new Error(`Unexpected git args: ${args.join(' ')}`);
      },
      checkIsAncestor: () => true,
      execWrangler: (args) => {
        wranglerCalls.push(args);
      },
      writeOutputs: (out) => Object.assign(outputs, out),
      appendSummary: () => {},
    });

    await cli.cmdDeploy();
    expect(outputs).toEqual({ outcome: 'superseded' });
    expect(sent).toEqual([]);
    expect(wranglerCalls).toEqual([]);
  });
});

describe('corrupt SUCCESS deployment record handling in cmdReconcile and cmdReadonlyReconcile', () => {
  it('cmdReconcile fails closed with outcome indeterminate when corrupt SUCCESS exists with 0 unresolved deployments, and returns noop when healthy', async () => {
    const corruptCases = [
      {
        reason: 'MISSING_OR_INVALID_CF_DEPLOYED_AT',
        node: makeGraphqlDeploymentNode({
          databaseId: 200,
          sha: SHA_LIVE,
          latestState: 'SUCCESS',
          latestDescription: 'corrupt description without cfDeployedAt',
        }),
      },
      {
        reason: 'INVALID_SUCCESS_DEPLOYMENT_SHA',
        node: makeGraphqlDeploymentNode({
          databaseId: 201,
          sha: SHA_LIVE,
          payloadTargetSha: SHA_OTHER,
          latestState: 'SUCCESS',
        }),
      },
    ];
    expect(corruptCases.length).toBe(2);

    for (const tc of corruptCases) {
      const sent: Array<{ path: string; payload: unknown }> = [];
      const outputs: Record<string, string> = {};
      const summary: string[] = [];
      let cfFetchCalls = 0;

      const cli = createDeployProductionCli({
        env: {
          GH_REPO: REPO,
          CLOUDFLARE_ACCOUNT_ID: 'acc-1',
          CLOUDFLARE_API_TOKEN: 'tok-1',
          GITHUB_RUN_ID: '910',
        },
        ghJson: (args) => {
          if (args[1] === 'graphql') {
            return makeDeploymentsGraphqlResponse([tc.node]);
          }
          throw new Error(`Unexpected ghJson call: ${args.join(' ')}`);
        },
        ghSend: (_m, path, payload) => {
          sent.push({ path, payload });
          return {};
        },
        fetchCloudflareState: async () => {
          cfFetchCalls += 1;
          return { cfDeployments: [], cfVersions: [] };
        },
        writeOutputs: (out) => Object.assign(outputs, out),
        appendSummary: (lines) => summary.push(...lines),
      });

      await expect(cli.cmdReconcile()).rejects.toThrow(new RegExp(tc.reason));
      expect(outputs).toEqual({ outcome: 'indeterminate' });
      expect(summary.join('\n')).toContain(tc.reason);
      expect(summary.join('\n')).not.toContain('未確定の配信はありません');
      expect(sent).toEqual([]);
      expect(cfFetchCalls).toBe(0);
    }

    // Healthy pairing: valid SUCCESS with 0 unresolved exits cleanly with noop
    const healthyOutputs: Record<string, string> = {};
    const healthySummary: string[] = [];
    const healthySent: Array<{ path: string; payload: unknown }> = [];
    const healthyCli = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        GITHUB_RUN_ID: '910',
      },
      ghJson: (args) => {
        if (args[1] === 'graphql') {
          return makeDeploymentsGraphqlResponse([
            makeGraphqlDeploymentNode({ databaseId: 202, sha: SHA_LIVE }),
          ]);
        }
        throw new Error(`Unexpected ghJson call: ${args.join(' ')}`);
      },
      ghSend: (_m, path, payload) => {
        healthySent.push({ path, payload });
        return {};
      },
      writeOutputs: (out) => Object.assign(healthyOutputs, out),
      appendSummary: (lines) => healthySummary.push(...lines),
    });

    await healthyCli.cmdReconcile();
    expect(healthyOutputs).toEqual({ outcome: 'noop' });
    expect(healthySummary.join('\n')).toContain(
      '### Reconcile: 未確定の配信はありません',
    );
    expect(healthySent).toEqual([]);
  });

  it('cmdReconcile still processes older IN_PROGRESS deployment behind a newer corrupt SUCCESS and fails closed reporting corrupt SUCCESS reason', async () => {
    // Subcase A: older #199 is backfilled via Cloudflare, but newer corrupt #200 still fails closed with outcome indeterminate
    const backfillReqId = 'fwd-199-1-333333333333';
    const backfillSent: Array<{
      method: string;
      path: string;
      payload: unknown;
    }> = [];
    const backfillOutputs: Record<string, string> = {};
    const backfillSummary: string[] = [];

    const cliBackfill = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        CLOUDFLARE_API_TOKEN: 'tok-1',
        GITHUB_RUN_ID: '911',
      },
      ghJson: (args) => {
        if (args[1] === 'graphql') {
          return makeDeploymentsGraphqlResponse([
            makeGraphqlDeploymentNode({
              databaseId: 200,
              sha: SHA_LIVE,
              latestState: 'SUCCESS',
              latestDescription: 'corrupt-without-cf-meta',
              claimedAt: '2026-12-19T03:00:00Z',
            }),
            makeGraphqlDeploymentNode({
              databaseId: 199,
              sha: SHA_NEW,
              deployRequestId: backfillReqId,
              latestState: 'IN_PROGRESS',
              latestDescription: `v1 phase=${PHASE_CF_DISPATCH_STARTED}`,
              claimedAt: '2026-12-19T02:00:00Z',
              sourceRunId: 599,
            }),
          ]);
        }
        const url = args[1] ?? '';
        if (
          url === `repos/${REPO}/deployments/199/statuses?per_page=100&page=1`
        ) {
          return [
            {
              state: 'in_progress',
              description: `v1 phase=${PHASE_CF_DISPATCH_STARTED}`,
            },
          ];
        }
        if (url === `repos/${REPO}/actions/runs/599`) {
          return { status: 'completed' };
        }
        throw new Error(`Unexpected ghJson call: ${args.join(' ')}`);
      },
      ghSend: (method, path, payload) => {
        backfillSent.push({ method, path, payload });
        return {};
      },
      fetchCloudflareState: async () => ({
        cfDeployments: [
          {
            id: CF_DEP_NEW,
            createdOn: '2026-12-19T02:01:00Z',
            message: `deployRequestId=${backfillReqId} mode=forward targetSha=${SHA_NEW}`,
            versions: [{ versionId: CF_VER_NEW, percentage: 100 }],
          },
        ],
        cfVersions: [{ id: CF_VER_NEW, tag: backfillReqId }],
      }),
      writeOutputs: (out) => Object.assign(backfillOutputs, out),
      appendSummary: (lines) => backfillSummary.push(...lines),
    });

    await expect(cliBackfill.cmdReconcile()).rejects.toThrow(
      /MISSING_OR_INVALID_CF_DEPLOYED_AT/,
    );
    expect(backfillSent).toEqual([
      {
        method: 'POST',
        path: `repos/${REPO}/deployments/199/statuses`,
        payload: {
          state: 'success',
          auto_inactive: false,
          description: formatSuccessStatusDescription({
            cfDeployedAt: '2026-12-19T02:01:00Z',
            cfVersionId: CF_VER_NEW,
            cfDeploymentId: CF_DEP_NEW,
          }),
        },
      },
    ]);
    expect(backfillOutputs).toEqual({ outcome: 'indeterminate' });
    expect(backfillSummary.join('\n')).toContain('#199');
    expect(backfillSummary.join('\n')).toContain(
      'MISSING_OR_INVALID_CF_DEPLOYED_AT',
    );

    // Subcase B: older #199 remains unresolved (0 CF matches) AND newer corrupt #200 (INVALID_SUCCESS_DEPLOYMENT_SHA) is also reported
    const unresolvedReqId = 'fwd-199-2-333333333333';
    const unresolvedSent: Array<{ path: string; payload: unknown }> = [];
    const unresolvedOutputs: Record<string, string> = {};
    const unresolvedSummary: string[] = [];
    const queriedUrls: string[] = [];

    const cliUnresolved = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        CLOUDFLARE_API_TOKEN: 'tok-1',
        GITHUB_RUN_ID: '912',
      },
      ghJson: (args) => {
        if (args[1] === 'graphql') {
          return makeDeploymentsGraphqlResponse([
            makeGraphqlDeploymentNode({
              databaseId: 200,
              sha: SHA_LIVE,
              payloadTargetSha: SHA_OTHER,
              latestState: 'SUCCESS',
              claimedAt: '2026-12-19T03:00:00Z',
            }),
            makeGraphqlDeploymentNode({
              databaseId: 199,
              sha: SHA_NEW,
              deployRequestId: unresolvedReqId,
              latestState: 'IN_PROGRESS',
              latestDescription: `v1 phase=${PHASE_CF_DISPATCH_STARTED}`,
              claimedAt: '2026-12-19T02:00:00Z',
              sourceRunId: 598,
            }),
          ]);
        }
        const url = args[1] ?? '';
        queriedUrls.push(url);
        if (
          url === `repos/${REPO}/deployments/199/statuses?per_page=100&page=1`
        ) {
          return [
            {
              state: 'in_progress',
              description: `v1 phase=${PHASE_CF_DISPATCH_STARTED}`,
            },
          ];
        }
        if (url === `repos/${REPO}/actions/runs/598`) {
          return { status: 'completed' };
        }
        throw new Error(`Unexpected ghJson call: ${args.join(' ')}`);
      },
      ghSend: (_m, path, payload) => {
        unresolvedSent.push({ path, payload });
        return {};
      },
      fetchCloudflareState: async () => ({ cfDeployments: [], cfVersions: [] }),
      writeOutputs: (out) => Object.assign(unresolvedOutputs, out),
      appendSummary: (lines) => unresolvedSummary.push(...lines),
    });

    await expect(cliUnresolved.cmdReconcile()).rejects.toThrow(
      /1 件.*INVALID_SUCCESS_DEPLOYMENT_SHA|INVALID_SUCCESS_DEPLOYMENT_SHA.*1 件/,
    );
    expect(queriedUrls).toContain(
      `repos/${REPO}/deployments/199/statuses?per_page=100&page=1`,
    );
    expect(unresolvedSent).toEqual([]);
    expect(unresolvedOutputs).toEqual({ outcome: 'indeterminate' });
    expect(unresolvedSummary.join('\n')).toContain('#199');
    expect(unresolvedSummary.join('\n')).toContain(
      'DISPATCH_STARTED_OUTCOME_UNKNOWN',
    );
    expect(unresolvedSummary.join('\n')).toContain(
      'INVALID_SUCCESS_DEPLOYMENT_SHA',
    );

    // Subcase C: older #199 is cleared pre-dispatch, but newer corrupt #200 still fails closed with outcome indeterminate (NOT cleared)
    const clearedSent: Array<{
      method: string;
      path: string;
      payload: unknown;
    }> = [];
    const clearedOutputs: Record<string, string> = {};
    const clearedSummary: string[] = [];

    const cliCleared = createDeployProductionCli({
      env: {
        GH_REPO: REPO,
        CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        CLOUDFLARE_API_TOKEN: 'tok-1',
        GITHUB_RUN_ID: '913',
      },
      ghJson: (args) => {
        if (args[1] === 'graphql') {
          return makeDeploymentsGraphqlResponse([
            makeGraphqlDeploymentNode({
              databaseId: 200,
              sha: SHA_LIVE,
              latestState: 'SUCCESS',
              latestDescription: 'corrupt-without-cf-meta',
              claimedAt: '2026-12-19T03:00:00Z',
            }),
            makeGraphqlDeploymentNode({
              databaseId: 199,
              sha: SHA_NEW,
              deployRequestId: 'fwd-199-3-333333333333',
              latestState: 'QUEUED',
              latestDescription: `v1 phase=${PHASE_PRE_FENCE}`,
              claimedAt: '2026-12-19T02:00:00Z',
              sourceRunId: 597,
            }),
          ]);
        }
        const url = args[1] ?? '';
        if (
          url === `repos/${REPO}/deployments/199/statuses?per_page=100&page=1`
        ) {
          return [
            {
              state: 'queued',
              description: `v1 phase=${PHASE_PRE_FENCE}`,
            },
          ];
        }
        if (url === `repos/${REPO}/actions/runs/597`) {
          return { status: 'completed' };
        }
        throw new Error(`Unexpected ghJson call: ${args.join(' ')}`);
      },
      ghSend: (method, path, payload) => {
        clearedSent.push({ method, path, payload });
        return {};
      },
      fetchCloudflareState: async () => ({ cfDeployments: [], cfVersions: [] }),
      writeOutputs: (out) => Object.assign(clearedOutputs, out),
      appendSummary: (lines) => clearedSummary.push(...lines),
    });

    await expect(cliCleared.cmdReconcile()).rejects.toThrow(
      /MISSING_OR_INVALID_CF_DEPLOYED_AT/,
    );
    expect(clearedSent).toEqual([
      {
        method: 'POST',
        path: `repos/${REPO}/deployments/199/statuses`,
        payload: {
          state: 'failure',
          auto_inactive: false,
          description: 'v1 reconciled=not-started-pre-dispatch run=913',
        },
      },
    ]);
    expect(clearedOutputs).toEqual({ outcome: 'indeterminate' });
    expect(clearedSummary.join('\n')).toContain('#199');
    expect(clearedSummary.join('\n')).toContain(
      'MISSING_OR_INVALID_CF_DEPLOYED_AT',
    );
  });

  it('cmdReadonlyReconcile emits corrupt SUCCESS warning with reason in summary and log instead of silently reporting unregistered SHA', async () => {
    const runReadonly = async (
      nodes: ReturnType<typeof makeGraphqlDeploymentNode>[],
    ) => {
      const summary: string[] = [];
      const logs: string[] = [];
      const cli = createDeployProductionCli({
        env: {
          GH_REPO: REPO,
          RELEASE_HOLD_ISSUE_NUMBER: '99',
          RELEASE_OWNERS: 'rymetry',
          SITE_URL: 'https://example.test',
        },
        ghJson: (args) => {
          const query = args.join(' ');
          if (query.includes('issue(number:')) {
            return makeHoldIssueResponse('OPEN');
          }
          if (query.includes('deployments(')) {
            return makeDeploymentsGraphqlResponse(nodes);
          }
          throw new Error(`Unexpected ghJson: ${query}`);
        },
        fetchImpl: async () => makeJsonResponse({ sha: SHA_LIVE }),
        appendSummary: (lines) => summary.push(...lines),
        log: (...args) => logs.push(args.map(String).join(' ')),
      });
      await cli.cmdReadonlyReconcile();
      return { summaryText: summary.join('\n'), logText: logs.join('\n') };
    };

    // Corrupt SUCCESS (MISSING_OR_INVALID_CF_DEPLOYED_AT) + older unresolved #199
    const corruptWithUnresolved = await runReadonly([
      makeGraphqlDeploymentNode({
        databaseId: 200,
        sha: SHA_LIVE,
        latestState: 'SUCCESS',
        latestDescription: 'corrupt-without-cf-meta',
      }),
      makeGraphqlDeploymentNode({
        databaseId: 199,
        sha: SHA_NEW,
        latestState: 'IN_PROGRESS',
        latestDescription: `v1 phase=${PHASE_CF_DISPATCH_STARTED}`,
      }),
    ]);
    for (const text of [
      corruptWithUnresolved.summaryText,
      corruptWithUnresolved.logText,
    ]) {
      expect(text).toContain('MISSING_OR_INVALID_CF_DEPLOYED_AT');
      expect(text).toContain('不正な SUCCESS レコード');
      expect(text).toContain('#199');
      expect(text).not.toContain('GitHub 記録の最新稼働 SHA: `未登録`');
    }

    // Corrupt SUCCESS (INVALID_SUCCESS_DEPLOYMENT_SHA) with 0 unresolved
    const corruptSha = await runReadonly([
      makeGraphqlDeploymentNode({
        databaseId: 201,
        sha: SHA_LIVE,
        payloadTargetSha: SHA_OTHER,
        latestState: 'SUCCESS',
      }),
    ]);
    for (const text of [corruptSha.summaryText, corruptSha.logText]) {
      expect(text).toContain('INVALID_SUCCESS_DEPLOYMENT_SHA');
      expect(text).toContain('不正な SUCCESS レコード');
      expect(text).not.toContain('GitHub 記録の最新稼働 SHA: `未登録`');
    }

    // Healthy unseeded baseline -> reports 未登録 without corrupt warning
    const unseeded = await runReadonly([]);
    for (const text of [unseeded.summaryText, unseeded.logText]) {
      expect(text).toContain('GitHub 記録の最新稼働 SHA: `未登録`');
      expect(text).not.toContain('不正な SUCCESS レコード');
    }

    // Healthy live SUCCESS -> reports live SHA without corrupt warning
    const healthy = await runReadonly([
      makeGraphqlDeploymentNode({ databaseId: 202, sha: SHA_LIVE }),
    ]);
    for (const text of [healthy.summaryText, healthy.logText]) {
      expect(text).toContain(`GitHub 記録の最新稼働 SHA: \`${SHA_LIVE}\``);
      expect(text).not.toContain('不正な SUCCESS レコード');
    }
  });
});
