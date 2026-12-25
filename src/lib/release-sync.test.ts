import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { web } from '@e2e-dev/web';
import { list } from 'e2e/runner';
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
  'src/content/chapters/16-core-and-multi-session.mdx',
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

// 本文や MDX のコメントにあるコマンドは読者に表示されないので、`bash` のコードブロックの中だけを読む。
function bashBlocks(mdx: string): string[][] {
  const blocks: string[][] = [];
  let inBash = false;
  const lines = mdx.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').split('\n');
  for (const line of lines.map((text) => text.trim())) {
    // 閉じる囲みには言語名が付かないので、囲みの行のたびに bash の中かどうかを決め直せばよい。
    if (line.startsWith('```')) {
      inBash = line.startsWith('```bash');
      if (inBash) blocks.push([]);
    }
    // シェルは行頭か空白に続く `#` 以降を実行しないので、そこに書いた `--yes` などを引数として数えない。
    else if (inBash) {
      const command = line.replace(/(^|\s+)#.*/, '');
      if (command) blocks.at(-1)?.push(command);
    }
  }
  return blocks;
}

function bashCommands(mdx: string): string[] {
  return bashBlocks(mdx).flat();
}

describe('reader setup commands', () => {
  const commands = bashCommands(readText('../content/chapters/setup.mdx'));

  it('reads commands only from the bash code blocks a reader sees, without shell comments', () => {
    const mdx = [
      'npm install --save-dev in-prose',
      '```bash title="ターミナル"',
      'npx e2e@1.0.0 init',
      '',
      '# npm install --save-dev in-comment',
      'npx e2e@1.0.0 init --gateway none  # --yes',
      'open https://e2e.com/docs#top',
      '```',
      '```ts',
      "const command = 'npm install --save-dev in-typescript';",
      '```',
      '{/*',
      '```bash',
      'npm install --save-dev commented-out',
      '```',
      '*/}',
      '  ```bash',
      '  npm install',
      '  ```',
    ].join('\n');

    expect(bashCommands(mdx)).toEqual([
      'npx e2e@1.0.0 init',
      'npx e2e@1.0.0 init --gateway none',
      'open https://e2e.com/docs#top',
      'npm install',
    ]);
  });

  it('shows the interactive and the --yes init, both with the locked e2e release', () => {
    const locked = `npx ${RELEASE_LOCK.e2e} init`;
    const inits = commands.filter((line) => /^npx e2e\S* init\b/.test(line));

    expect(inits).toContain(locked);
    expect(inits).toContainEqual(expect.stringMatching(/ --yes( |$)/));
    expect(
      inits.filter((line) => line.split(' ').slice(0, 3).join(' ') !== locked),
    ).toEqual([]);
  });

  it('pins each pinned package at its locked release with --save-exact', () => {
    expect(commands).toContain(
      `npm install --save-dev --save-exact ${PINNED_PACKAGES.map((name) => RELEASE_LOCK[name]).join(' ')}`,
    );
  });
});

describe('reader step-run commands', () => {
  const STEP_COMMAND = /^npx e2e run --step (next|rest|stop)$/;
  const chapter = readText('../content/chapters/08-debugging.mdx');

  // 保持できる実行は 1 つだけで、`rest` と `stop` が終わらせる。
  // 起動し直さずに操作を続けたり、終わらせずに次を起動したりすると、終了コード 2 になる。
  it('shows finishing and stopping a held run in separate code blocks', () => {
    const blocks = bashBlocks(chapter).filter((block) =>
      block.some((line) => STEP_COMMAND.test(line)),
    );
    const steps = blocks.map((block) =>
      block.map((line) =>
        /^npx e2e run .* --step$/.test(line)
          ? 'start'
          : (line.match(STEP_COMMAND)?.[1] ?? line),
      ),
    );

    expect(steps).toEqual([
      ['start', 'next', 'rest'],
      ['start', 'stop'],
    ]);
  });

  it('starts only the first solution test with each step-run command', async () => {
    const START_COMMAND =
      /^npx e2e run tests\/(\S+) --grep "(.+)" --step(?: --headed)?$/;
    const commands = bashCommands(chapter).filter(
      (line) => / --step\b/.test(line) && !STEP_COMMAND.test(line),
    );
    const started: {
      command: string;
      tests: { file: string; title: string }[];
    }[] = [];
    // `list` は同時に 1 つしか呼べない。
    for (const command of commands) {
      expect(command).toMatch(START_COMMAND);
      const [, file, pattern] = command.match(START_COMMAND) ?? [];
      const { pairs } = await list({
        cwd: fileURLToPath(new URL('../../solutions/', import.meta.url)),
        config: {
          tests: ['08-debugging/*.e2e.ts'],
          targets: [{ engine: web(), app: { url: 'http://localhost:3000' } }],
        },
        files: [file],
        grep: [new RegExp(pattern)],
      });
      started.push({
        command,
        tests: pairs
          .filter(({ disposition }) => disposition === 'run')
          .map(({ file, title }) => ({ file, title })),
      });
    }

    const first = {
      file: '08-debugging/fixed.e2e.ts',
      title: '1. fixed: use the name on screen',
    };
    expect(started).toEqual(
      commands.map((command) => ({ command, tests: [first] })),
    );
  });
});
