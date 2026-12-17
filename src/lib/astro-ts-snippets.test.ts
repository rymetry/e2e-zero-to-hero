import { describe, expect, it } from 'vitest';
import { extractAstroTsSnippets } from './astro-ts-snippets';

describe('extractAstroTsSnippets', () => {
  it('extracts direct identifier TS Code blocks and preserves safe .ts/.mts titles', () => {
    const astro = [
      '---',
      "import { Code } from 'astro-expressive-code/components';",
      'const fixturesCode = `export const answer = 42;`;',
      "const plainLabelCode = 'export const label = 1;';",
      'const bashCode = `echo hi`;',
      '---',
      '<Code frame="none" other="ts" title=" tests/fixtures.ts " code={ fixturesCode } lang="ts" />',
      "<Code other={ignored} code={plainLabelCode} lang='mts' title='not-a-file.ts.bak' />",
      '<Code code={bashCode} lang="bash" title="terminal" />',
    ].join('\n');

    const result = extractAstroTsSnippets('reference.astro', astro);
    expect(result.issues).toStrictEqual([]);
    expect(result.snippets).toStrictEqual([
      {
        chapterSlug: 'reference.astro',
        rawTitle: ' tests/fixtures.ts ',
        normalizedPath: 'tests/fixtures.ts',
        bodyStartLine: 3,
        code: 'export const answer = 42;',
      },
      {
        chapterSlug: 'reference.astro',
        rawTitle: 'not-a-file.ts.bak',
        normalizedPath: 'astro/plainLabelCode.ts',
        bodyStartLine: 4,
        code: 'export const label = 1;',
      },
    ]);
  });

  it('extracts mapped array entries, resolves identifier code values, and deduplicates identical pairs', () => {
    const astro = [
      '---',
      'const shared = `export const x = 1;`;',
      'const modes = [',
      '  {',
      "    'filename': ' tests/a.e2e.ts ',",
      '    code: `export const a = 1;`,',
      '  },',
      '  {',
      "    filename: 'tests/shared.e2e.ts',",
      '    code: shared,',
      '  },',
      '  {',
      "    filename: 'tests/shared.e2e.ts',",
      '    code: shared,',
      '  },',
      '  {',
      "    filename: 'tests/shared.e2e.ts',",
      '    code: `export const different = 2;`,',
      '  },',
      '];',
      '---',
      '{modes.map(( mode ) => (',
      '  <Code code={ mode.code } lang="typescript" />',
      '))}',
    ].join('\n');

    const result = extractAstroTsSnippets('HeroStage.astro', astro);
    expect(result.issues).toStrictEqual([]);
    expect(result.snippets).toStrictEqual([
      {
        chapterSlug: 'HeroStage.astro',
        rawTitle: ' tests/a.e2e.ts ',
        normalizedPath: 'tests/a.e2e.ts',
        bodyStartLine: 6,
        code: 'export const a = 1;',
      },
      {
        chapterSlug: 'HeroStage.astro',
        rawTitle: 'tests/shared.e2e.ts',
        normalizedPath: 'tests/shared.e2e.ts',
        bodyStartLine: 10,
        code: 'export const x = 1;',
      },
      {
        chapterSlug: 'HeroStage.astro',
        rawTitle: 'tests/shared.e2e.ts',
        normalizedPath: 'tests/shared.e2e.ts',
        bodyStartLine: 18,
        code: 'export const different = 2;',
      },
    ]);
  });

  it('uses synthetic path when title attribute is omitted on identifier Code block', () => {
    const astro = [
      '---',
      'const sample = `export const ok = true;`;',
      '---',
      '<Code code={sample} lang="ts" />',
    ].join('\n');

    const result = extractAstroTsSnippets('Sample.astro', astro);
    expect(result.issues).toStrictEqual([]);
    expect(result.snippets).toStrictEqual([
      {
        chapterSlug: 'Sample.astro',
        rawTitle: 'astro/sample.ts',
        normalizedPath: 'astro/sample.ts',
        bodyStartLine: 2,
        code: 'export const ok = true;',
      },
    ]);
  });

  it('reports unresolved-code for missing bindings, empty mapped arrays, invalid member expressions, and calls', () => {
    const astro = [
      '---',
      'const dynamic = String(1 + 1);',
      'const emptyModes = [{ label: "no-code" }];',
      'const realModes = [{ filename: "tests/a.ts", code: `export const a = 1;` }];',
      '---',
      '<Code code={missing} lang="ts" />',
      '<Code code={dynamic} lang="ts" />',
      '<Code code={unknownItem.code} lang="ts" />',
      '{realModes.map((mode) => (',
      '  <>',
      '    <Code code={nested.mode.code} lang="ts" />',
      '    <Code code={mode.code.trim()} lang="ts" />',
      '  </>',
      '))}',
      '<Code code={getCode()} lang="ts" />',
      '{emptyModes.map((emptyItem) => <Code code={emptyItem.code} lang="ts" />)}',
    ].join('\n');

    const result = extractAstroTsSnippets('Broken.astro', astro);
    expect(result.snippets).toStrictEqual([]);
    expect(result.issues).toStrictEqual([
      {
        kind: 'unresolved-code',
        astroSlug: 'Broken.astro',
        expression: 'missing',
        line: 6,
      },
      {
        kind: 'unresolved-code',
        astroSlug: 'Broken.astro',
        expression: 'dynamic',
        line: 7,
      },
      {
        kind: 'unresolved-code',
        astroSlug: 'Broken.astro',
        expression: 'unknownItem.code',
        line: 8,
      },
      {
        kind: 'unresolved-code',
        astroSlug: 'Broken.astro',
        expression: 'nested.mode.code',
        line: 11,
      },
      {
        kind: 'unresolved-code',
        astroSlug: 'Broken.astro',
        expression: 'mode.code.trim()',
        line: 12,
      },
      {
        kind: 'unresolved-code',
        astroSlug: 'Broken.astro',
        expression: 'getCode()',
        line: 15,
      },
      {
        kind: 'unresolved-code',
        astroSlug: 'Broken.astro',
        expression: 'emptyItem.code',
        line: 16,
      },
    ]);
  });

  it('reports invalid-title for escaping, absolute, or backslash .ts paths', () => {
    const astro = [
      '---',
      'const ok = `export const v = 1;`;',
      'const items = [',
      '  { filename: "../bad.ts", code: ok },',
      '  { filename: "plain-label", code: ok },',
      '];',
      '---',
      '<Code code={ok} lang="ts" title="../escape.ts" />',
      '<Code code={ok} lang="ts" title="/abs/path.ts" />',
      '<Code code={ok} lang="ts" title="win\\\\path.ts" />',
      '{items.map((item) => <Code code={item.code} lang="ts" />)}',
    ].join('\n');

    const result = extractAstroTsSnippets('InvalidTitle.astro', astro);
    expect(result.snippets).toStrictEqual([]);
    expect(result.issues).toStrictEqual([
      {
        kind: 'invalid-title',
        astroSlug: 'InvalidTitle.astro',
        rawTitle: '../escape.ts',
        line: 8,
      },
      {
        kind: 'invalid-title',
        astroSlug: 'InvalidTitle.astro',
        rawTitle: '/abs/path.ts',
        line: 9,
      },
      {
        kind: 'invalid-title',
        astroSlug: 'InvalidTitle.astro',
        rawTitle: 'win\\\\path.ts',
        line: 10,
      },
      {
        kind: 'invalid-title',
        astroSlug: 'InvalidTitle.astro',
        rawTitle: '../bad.ts',
        line: 4,
      },
      {
        kind: 'invalid-title',
        astroSlug: 'InvalidTitle.astro',
        rawTitle: 'plain-label',
        line: 5,
      },
    ]);
  });

  it('requires valid top-of-file frontmatter fences and handles EOF closing fence', () => {
    expect(
      extractAstroTsSnippets('NoFm.astro', '<div>hello</div>'),
    ).toStrictEqual({
      snippets: [],
      issues: [],
    });
    expect(
      extractAstroTsSnippets(
        'NotAtStart.astro',
        '<div>prefix</div>\n---\nconst x = `1`;\n---\n<Code code={x} lang="ts" />',
      ),
    ).toStrictEqual({ snippets: [], issues: [] });
    expect(
      extractAstroTsSnippets(
        'ExtraOnOpen.astro',
        '---extra\nconst x = `1`;\n---\n<Code code={x} lang="ts" />',
      ),
    ).toStrictEqual({ snippets: [], issues: [] });
    expect(
      extractAstroTsSnippets(
        'ExtraOnClose.astro',
        '---\nconst x = `1`;\n---extra\n<Code code={x} lang="ts" />',
      ),
    ).toStrictEqual({ snippets: [], issues: [] });
    expect(
      extractAstroTsSnippets(
        'TrailingClose.astro',
        '---\nconst x = `1`;\n---<Code code={x} lang="ts" />',
      ),
    ).toStrictEqual({ snippets: [], issues: [] });
    expect(
      extractAstroTsSnippets('EofClose.astro', '---\nconst x = `1`;\n---'),
    ).toStrictEqual({ snippets: [], issues: [] });
    expect(
      extractAstroTsSnippets(
        'NoCodeAttr.astro',
        '---\nconst x = `1`;\n---\n<Code lang="ts" />',
      ),
    ).toStrictEqual({ snippets: [], issues: [] });
  });

  it('ignores non-object elements, non-property members, and incomplete objects inside mapped arrays', () => {
    const astro = [
      '---',
      'const partial = [',
      '  "not-an-object",',
      '  { ...{}, filename: "tests/valid.ts", code: `export const n = 1;`, extra: 1 },',
      '  { filename: "tests/no-code.ts" },',
      '  { [computed]: "x", filename: "tests/no-code-2.ts", code: unknownRef },',
      '];',
      'const nonArray = 123;',
      'const { destructured } = { destructured: "x" };',
      'export function helper() { return 1; }',
      '---',
      '{partial.map((entry) => <Code code={entry.code} lang="ts" />)}',
    ].join('\n');

    const result = extractAstroTsSnippets('Partial.astro', astro);
    expect(result.issues).toStrictEqual([]);
    expect(result.snippets).toStrictEqual([
      {
        chapterSlug: 'Partial.astro',
        rawTitle: 'tests/valid.ts',
        normalizedPath: 'tests/valid.ts',
        bodyStartLine: 4,
        code: 'export const n = 1;',
      },
    ]);
  });
});
