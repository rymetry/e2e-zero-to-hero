import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { extractChapterTsSnippets } from './chapter-ts-snippets';
import {
  extractChapterLineRefs,
  joinTitledAndUntitledTestBlocks,
  verifyChapterLineRefs,
} from './curriculum-line-refs';

const CHAPTERS_DIR = fileURLToPath(
  new URL('../content/chapters/', import.meta.url),
);
const SOLUTIONS_DIR = fileURLToPath(
  new URL('../../solutions/', import.meta.url),
);

describe('extractChapterLineRefs', () => {
  it('classifies test-selector and code-line references with columns, actions, and plain .ts files', () => {
    const mdx = [
      'npx e2e run tests/01-demo/a.e2e.ts:3',
      '| `test` | `open_session { test: "tests/09-auth/billing.e2e.ts:29" }` |',
      'Failed  × |web| tests/01-demo/a.e2e.ts:3 > opens',
      '1. ✓ `app.open` `/` (100ms) - `tests/01-demo/a.e2e.ts:4`',
      '       ⏸ step 2  locator.fill "New todo"  tests/01-demo/a.e2e.ts:5',
      ' ❯ tests/01-demo/a.e2e.ts:6:3',
      'ここでは `a.e2e.ts:4`、`app.open` の行を見ます。',
      'npx e2e run --grep "app.open" tests/01-demo/a.e2e.ts:3',
      '参照: `tests/01-demo/fixtures.ts:2`',
      'npx e2e run tests/01-demo/aXe2eXts:3 vs tests/01-demo/a.e2e.ts:3',
    ].join('\n');

    expect(extractChapterLineRefs('01-demo', mdx)).toStrictEqual([
      {
        chapterSlug: '01-demo',
        sourceLine: 1,
        filePath: 'tests/01-demo/a.e2e.ts',
        targetLine: 3,
        kind: 'test-selector',
      },
      {
        chapterSlug: '01-demo',
        sourceLine: 2,
        filePath: 'tests/09-auth/billing.e2e.ts',
        targetLine: 29,
        kind: 'test-selector',
      },
      {
        chapterSlug: '01-demo',
        sourceLine: 3,
        filePath: 'tests/01-demo/a.e2e.ts',
        targetLine: 3,
        kind: 'test-selector',
      },
      {
        chapterSlug: '01-demo',
        sourceLine: 4,
        filePath: 'tests/01-demo/a.e2e.ts',
        targetLine: 4,
        kind: 'code-line',
        expectedAction: 'app.open',
      },
      {
        chapterSlug: '01-demo',
        sourceLine: 5,
        filePath: 'tests/01-demo/a.e2e.ts',
        targetLine: 5,
        kind: 'code-line',
        expectedAction: 'locator.fill',
      },
      {
        chapterSlug: '01-demo',
        sourceLine: 6,
        filePath: 'tests/01-demo/a.e2e.ts',
        targetLine: 6,
        targetColumn: 3,
        kind: 'code-line',
      },
      {
        chapterSlug: '01-demo',
        sourceLine: 7,
        filePath: 'a.e2e.ts',
        targetLine: 4,
        kind: 'code-line',
      },
      {
        chapterSlug: '01-demo',
        sourceLine: 8,
        filePath: 'tests/01-demo/a.e2e.ts',
        targetLine: 3,
        kind: 'test-selector',
      },
      {
        chapterSlug: '01-demo',
        sourceLine: 9,
        filePath: 'tests/01-demo/fixtures.ts',
        targetLine: 2,
        kind: 'code-line',
      },
      {
        chapterSlug: '01-demo',
        sourceLine: 10,
        filePath: 'tests/01-demo/a.e2e.ts',
        targetLine: 3,
        kind: 'test-selector',
      },
    ]);
  });

  it('escapes all dots when classifying test-selector references', () => {
    const mismatchLine =
      'open_session { test: "tests/a.e2eXts:3" } tests/a.e2e.ts:3';
    expect(extractChapterLineRefs('01-demo', mismatchLine)).toStrictEqual([
      {
        chapterSlug: '01-demo',
        sourceLine: 1,
        filePath: 'tests/a.e2e.ts',
        targetLine: 3,
        kind: 'code-line',
      },
    ]);
  });
});

describe('joinTitledAndUntitledTestBlocks', () => {
  it('concatenates the titled TS snippet and subsequent untitled test blocks while respecting fence lengths', () => {
    const skippedFirst = `${'test'}.skip('first', async () => {});`;
    const skippedSecond = `${'test'}.skip('second', async () => {});`;
    const mdx = [
      'inline ```not-a-fence``` text',
      '  ```ts title="tests/08-debugging/broken.e2e.ts"   ',
      "import { test } from 'e2e';",
      '// ends with ```',
      '```extra',
      skippedFirst,
      '  ```  ',
      '',
      '````ts',
      'test("second with inner fence", async () => {',
      '  const example = `',
      '```',
      '`;',
      '});',
      '````',
      '',
      '``` ts',
      skippedSecond,
      '```',
      '',
      '```ts',
      '```',
      '',
      '```ts title="tests/08-debugging/other.e2e.ts"',
      'test("titled later block ignored", async () => {});',
      '```',
      '',
      '```ts',
      'const notATest = 1;',
      '```',
    ].join('\n');

    expect(
      joinTitledAndUntitledTestBlocks(mdx, 'tests/08-debugging/broken.e2e.ts'),
    ).toBe(
      [
        "import { test } from 'e2e';",
        '// ends with ```',
        '```extra',
        skippedFirst,
        '',
        'test("second with inner fence", async () => {',
        '  const example = `',
        '```',
        '`;',
        '});',
        '',
        skippedSecond,
      ].join('\n'),
    );
    expect(
      joinTitledAndUntitledTestBlocks(mdx, 'tests/other.e2e.ts'),
    ).toBeUndefined();
  });
});

describe('verifyChapterLineRefs', () => {
  const sampleFile = [
    "import { expect, test } from 'e2e';",
    '   ',
    '  // indented comment',
    "test('opens', async ({ app, screen }) => {",
    "  await app.open('/todos');",
    "  await expect(screen.getByRole('status')).toHaveText('0 remaining');",
    '});',
  ].join('\n');

  const files = new Map<string, string>([
    ['tests/01-demo/demo.e2e.ts', sampleFile],
    ['tests/02-other/unique.e2e.ts', sampleFile],
  ]);

  it('passes valid references including first/last line, first/last column, and chapter-local disambiguation', () => {
    const disambigFiles = new Map<string, string>([
      ...files,
      ['tests/01-demo/dup.e2e.ts', sampleFile],
      ['tests/02-other/dup.e2e.ts', 'const onlyOneLine = 1;'],
    ]);

    const refs = extractChapterLineRefs(
      '01-demo',
      [
        '参照: `tests/01-demo/demo.e2e.ts:1:1`',
        'npx e2e run tests/01-demo/demo.e2e.ts:4',
        '1. ✓ `app.open` `/` - `tests/01-demo/demo.e2e.ts:5`',
        '2. ✓ `expect.toHaveText` - `demo.e2e.ts:6`',
        ' ❯ tests/01-demo/demo.e2e.ts:7:3',
        '参照: `unique.e2e.ts:5`',
        'npx e2e run dup.e2e.ts:4',
      ].join('\n'),
    );

    expect(verifyChapterLineRefs(refs, disambigFiles)).toStrictEqual([]);
  });

  it('reports every failure category with exact kinds and informative details', () => {
    const duplicateFiles = new Map<string, string>([
      [
        'tests/01-demo/dup.e2e.ts',
        [
          "import { expect, test } from 'e2e';",
          '   ',
          '  // comment',
          "test('opens', async ({ app }) => {",
          "  await app.open('/todos');",
          '  const note = "test(\'not a declaration\')";',
          '});',
        ].join('\n'),
      ],
      ['tests/02-other/dup.e2e.ts', sampleFile],
      ['tests/02-other/only-here.e2e.ts', sampleFile],
    ]);

    const refs = extractChapterLineRefs(
      '99-missing-chapter',
      [
        'npx e2e run 02-other/only-here.e2e.ts:4',
        '参照: `dup.e2e.ts:4`',
        'npx e2e run tests/01-demo/dup.e2e.ts:0',
        'npx e2e run tests/01-demo/dup.e2e.ts:8',
        '参照: `tests/01-demo/dup.e2e.ts:2`',
        '参照: `tests/01-demo/dup.e2e.ts:3`',
        ' ❯ tests/01-demo/dup.e2e.ts:5:0',
        ' ❯ tests/01-demo/dup.e2e.ts:5:1',
        ' ❯ tests/01-demo/dup.e2e.ts:5:99',
        'npx e2e run tests/01-demo/dup.e2e.ts:6',
        '1. ✓ `app.open` - `tests/01-demo/dup.e2e.ts:6`',
        '2. ✓ `locator.fill` - `tests/01-demo/dup.e2e.ts:5`',
        '3. ✓ `locator.tap` - `tests/01-demo/dup.e2e.ts:5`',
        '4. ✓ `locator.waitFor` - `tests/01-demo/dup.e2e.ts:5`',
        '5. ✓ `expect.toBeVisible` - `tests/01-demo/dup.e2e.ts:5`',
        '6. ✓ `expect.toHaveText` - `tests/01-demo/dup.e2e.ts:5`',
      ].join('\n'),
    );

    const issues = verifyChapterLineRefs(refs, duplicateFiles);
    expect(
      issues.map((issue) => ({
        line: issue.ref.sourceLine,
        kind: issue.kind,
      })),
    ).toStrictEqual([
      { line: 1, kind: 'missing-file' },
      { line: 2, kind: 'missing-file' },
      { line: 3, kind: 'line-out-of-range' },
      { line: 4, kind: 'line-out-of-range' },
      { line: 5, kind: 'blank-or-comment-line' },
      { line: 6, kind: 'blank-or-comment-line' },
      { line: 7, kind: 'invalid-column' },
      { line: 8, kind: 'invalid-column' },
      { line: 9, kind: 'invalid-column' },
      { line: 10, kind: 'not-a-test-declaration' },
      { line: 11, kind: 'action-mismatch' },
      { line: 12, kind: 'action-mismatch' },
      { line: 13, kind: 'action-mismatch' },
      { line: 14, kind: 'action-mismatch' },
      { line: 15, kind: 'action-mismatch' },
      { line: 16, kind: 'action-mismatch' },
    ]);
    for (const issue of issues) {
      expect(issue.detail.length).toBeGreaterThan(0);
    }
  });
});

describe('curriculum chapter :line references', () => {
  it('resolves every file:line reference across all chapters to the intended line', () => {
    const chapterFiles = readdirSync(CHAPTERS_DIR)
      .filter((file) => file.endsWith('.mdx'))
      .sort();
    expect(chapterFiles.length).toBeGreaterThan(0);

    const codeByPath = new Map<string, string>();
    const allRefs = [];

    for (const file of chapterFiles) {
      const slug = file.replace(/\.mdx$/, '');
      const source = readFileSync(join(CHAPTERS_DIR, file), 'utf8');
      const { snippets } = extractChapterTsSnippets(slug, source);
      for (const snippet of snippets) {
        codeByPath.set(snippet.normalizedPath, snippet.code);
      }

      if (slug === '08-debugging') {
        const assembled = joinTitledAndUntitledTestBlocks(
          source,
          'tests/08-debugging/broken.e2e.ts',
        );
        expect(assembled).toBeDefined();
        if (assembled !== undefined) {
          codeByPath.set('tests/08-debugging/broken.e2e.ts', assembled);
        }
      }

      allRefs.push(...extractChapterLineRefs(slug, source));
    }

    for (const entry of readdirSync(SOLUTIONS_DIR, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (!entry.isFile() || !entry.name.endsWith('.ts')) continue;
      const fullPath = join(entry.parentPath, entry.name);
      const rel = fullPath
        .slice(SOLUTIONS_DIR.length)
        .replaceAll('\\', '/')
        .replace(/^\/+/, '');
      const testPath = `tests/${rel}`;
      if (!codeByPath.has(testPath)) {
        codeByPath.set(testPath, readFileSync(fullPath, 'utf8'));
      }
    }

    expect(allRefs.length).toBeGreaterThanOrEqual(18);
    expect(
      allRefs.some(
        (ref) =>
          ref.chapterSlug === '14-coding-agents-mcp-bug-bash' &&
          ref.filePath === 'tests/09-authentication/billing.e2e.ts' &&
          ref.targetLine === 29 &&
          ref.kind === 'test-selector',
      ),
    ).toBe(true);
    expect(verifyChapterLineRefs(allRefs, codeByPath)).toStrictEqual([]);
  });
});
