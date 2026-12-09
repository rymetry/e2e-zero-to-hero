import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PINNED_PACKAGES } from './release-lock';

function readText(path: string): string {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

function readJson<T>(path: string): T {
  return JSON.parse(readText(path));
}

const RELEASE_LOCK = readJson<Record<string, string>>(
  '../../tracking/release.lock.json',
);
const PACKAGE_JSON = readJson<{ devDependencies: Record<string, string> }>(
  '../../package.json',
);

const VERSIONED_DOCUMENTS = [
  'README.md',
  'AGENTS.md',
  'src/content/chapters/setup.mdx',
  'src/content/chapters/01-setup-and-first-run.mdx',
  'src/content/chapters/a1-appendix-tools-and-settings.mdx',
];

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// `^` や `~` も版に含めて拾い、読者に固定させる版が範囲指定に戻ったことも検出する。
function versionMentions(
  text: string,
  name: string,
): { line: number; tag: string }[] {
  const pattern = new RegExp(
    `(?<![\\w@/-])${escapeRegExp(name)}(?:@|": "|_version":"| +v?| +--version +# +)([\\^~]?\\d+\\.\\d+\\.\\d+(?:-[\\w.]+)?)`,
    'g',
  );
  return text.split('\n').flatMap((content, index) =>
    [...content.matchAll(pattern)].map((match) => ({
      line: index + 1,
      tag: `${name}@${match[1]}`,
    })),
  );
}

describe('release-pinned devDependencies', () => {
  it.each(PINNED_PACKAGES)(
    'declares %s at the exact locked release',
    (name) => {
      expect(`${name}@${PACKAGE_JSON.devDependencies[name]}`).toBe(
        RELEASE_LOCK[name],
      );
    },
  );

  it.each(PINNED_PACKAGES)('installs %s at the locked release', (name) => {
    const installed = readJson<{ version: string }>(
      `../../node_modules/${name}/package.json`,
    );
    expect(`${name}@${installed.version}`).toBe(RELEASE_LOCK[name]);
  });
});

describe('versionMentions', () => {
  it('finds each way a document writes a pinned version', () => {
    const text = [
      'npx e2e@1.0.1 init',
      '"@e2e-dev/web": "^2.0.2",',
      ' RUN  e2e v1.0.3 /path',
      'npx e2e --version     # 1.0.4',
      '{"coding_agent":"x","e2e_version":"1.0.5"}',
      'e2e 1.0.6 / @e2e-dev/web 2.0.7-beta.1',
      '"e2e": "~1.0.8"',
    ].join('\n');

    expect(versionMentions(text, 'e2e')).toEqual([
      { line: 1, tag: 'e2e@1.0.1' },
      { line: 3, tag: 'e2e@1.0.3' },
      { line: 4, tag: 'e2e@1.0.4' },
      { line: 5, tag: 'e2e@1.0.5' },
      { line: 6, tag: 'e2e@1.0.6' },
      { line: 7, tag: 'e2e@~1.0.8' },
    ]);
    expect(versionMentions(text, '@e2e-dev/web')).toEqual([
      { line: 2, tag: '@e2e-dev/web@^2.0.2' },
      { line: 6, tag: '@e2e-dev/web@2.0.7-beta.1' },
    ]);
  });

  it('ignores other packages and names that only contain the package name', () => {
    const text = [
      '@e2e-dev/web@2.0.1 and e2e-inc/e2e@1.0.2',
      'e2e-zero-to-hero 1.0.3, my-e2e 1.0.4',
      'e2e@<版> and e2e 2 sessions',
    ].join('\n');

    expect(versionMentions(text, 'e2e')).toEqual([]);
  });
});

describe('release-pinned versions in documents', () => {
  it.each(VERSIONED_DOCUMENTS)(
    '%s mentions the pinned packages only at the locked releases',
    (path) => {
      const mentions = PINNED_PACKAGES.flatMap((name) =>
        versionMentions(readText(`../../${path}`), name).map((mention) => ({
          ...mention,
          locked: RELEASE_LOCK[name],
        })),
      );

      expect(mentions.length).toBeGreaterThan(0);
      expect(mentions.map(({ line, tag }) => ({ line, tag }))).toEqual(
        mentions.map(({ line, locked }) => ({ line, tag: locked })),
      );
    },
  );
});

describe('reader setup commands', () => {
  const commands = readText('../content/chapters/setup.mdx')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^(npx|npm) /.test(line));

  it('initializes the project with the locked e2e release', () => {
    const inits = commands.filter((line) => /^npx e2e\S* init\b/.test(line));

    expect(inits.length).toBeGreaterThan(0);
    expect(inits.map((line) => line.split(' ').slice(0, 3).join(' '))).toEqual(
      inits.map(() => `npx ${RELEASE_LOCK.e2e} init`),
    );
  });

  it('pins each pinned package at its locked release with --save-exact', () => {
    expect(commands).toContain(
      `npm install --save-dev --save-exact ${PINNED_PACKAGES.map((name) => RELEASE_LOCK[name]).join(' ')}`,
    );
  });
});
