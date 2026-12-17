import { describe, expect, it } from 'vitest';
import { extractAstroTsSnippets } from './astro-ts-snippets';

describe('extractAstroTsSnippets', () => {
  it('extracts direct identifier and inline literal TS Code blocks while ignoring data-* attributes and comments', () => {
    const astro = [
      '---',
      "import { Code } from 'astro-expressive-code/components';",
      'const fixturesCode = `export const answer = 42;`;',
      "const plainLabelCode = 'export const label = 1;' as const;",
      'const aliasedCode = plainLabelCode;',
      'const tsLang = `MTS`;',
      'const bashCode = `echo hi`;',
      '---',
      '{/* <Code code={missingInJsxComment} lang="ts" /> */}',
      '<!-- <Code code={missingInHtmlComment} lang="ts" /> -->',
      '<Code data-title="../ignored.ts" frame="none" other="ts" title=" tests/fixtures.ts " code={ fixturesCode } lang="TS" />',
      "<Code other={ignored} code={aliasedCode} lang={tsLang} title='not-a-file.ts.bak' />",
      '<Code code="export const inlineStr = 1;" lang={\'ts\'} title="tests/inline.ts" />',
      '<Code code={`export const inlineExpr = 2;`} lang={"typescript"} />',
      '<Code code={"export const inlineDq = 3;"} lang="ts" />',
      '<Code code={\'export const inlineSq = 4;\'} lang="ts" />',
      '<Code code={bashCode} lang="bash" title="terminal" />',
    ].join('\n');

    const result = extractAstroTsSnippets('src/pages/reference.astro', astro);
    expect(result.issues).toStrictEqual([]);
    expect(result.snippets).toStrictEqual([
      {
        chapterSlug: 'src/pages/reference.astro',
        sourceFilePath: 'src/pages/reference.astro',
        rawTitle: ' tests/fixtures.ts ',
        normalizedPath: 'tests/fixtures.ts',
        bodyStartLine: 3,
        code: 'export const answer = 42;',
      },
      {
        chapterSlug: 'src/pages/reference.astro',
        sourceFilePath: 'src/pages/reference.astro',
        rawTitle: 'not-a-file.ts.bak',
        normalizedPath: 'astro/aliasedCode.ts',
        bodyStartLine: 5,
        code: 'export const label = 1;',
      },
      {
        chapterSlug: 'src/pages/reference.astro',
        sourceFilePath: 'src/pages/reference.astro',
        rawTitle: 'tests/inline.ts',
        normalizedPath: 'tests/inline.ts',
        bodyStartLine: 13,
        code: 'export const inlineStr = 1;',
      },
      {
        chapterSlug: 'src/pages/reference.astro',
        sourceFilePath: 'src/pages/reference.astro',
        rawTitle: 'astro/inline-14.ts',
        normalizedPath: 'astro/inline-14.ts',
        bodyStartLine: 14,
        code: 'export const inlineExpr = 2;',
      },
      {
        chapterSlug: 'src/pages/reference.astro',
        sourceFilePath: 'src/pages/reference.astro',
        rawTitle: 'astro/inline-15.ts',
        normalizedPath: 'astro/inline-15.ts',
        bodyStartLine: 15,
        code: 'export const inlineDq = 3;',
      },
      {
        chapterSlug: 'src/pages/reference.astro',
        sourceFilePath: 'src/pages/reference.astro',
        rawTitle: 'astro/inline-16.ts',
        normalizedPath: 'astro/inline-16.ts',
        bodyStartLine: 16,
        code: 'export const inlineSq = 4;',
      },
    ]);
  });

  it('extracts mapped array entries with as const, satisfies, shorthand props, paren-less map, and scoped aliases', () => {
    const astro = [
      '---',
      'const shared = `export const x = 1;`;',
      'const filename = "tests/shorthand.e2e.ts";',
      'const code = `export const s = 3;`;',
      'const extra = "ignored-shorthand";',
      'const modes = ([',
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
      '  { filename, code, extra },',
      '  { code: `export const noFilename = 4;` },',
      '] as const) satisfies readonly unknown[];',
      'const otherItems = [{ label: "not-code" }];',
      '---',
      '<Code code={x.code} lang="ts" />',
      '{otherItems.map( ( y , idx ) => (',
      '  <span>{y.label} {idx}</span>',
      '))}',
      '{modes.map( ( x , idx ) => (',
      '  <div data-dq="escaped \\" ) ) close" data-sq=\'single ) ) close\' data-bt={`tick ) ) close`} data-i={idx}>',
      '    <Code code={ x.code } lang="typescript" />',
      '  </div>',
      '))}',
      '{otherItems.map(y => <Code code={x.code} lang="ts" />)}',
      '<Code code={x.code} lang="ts" />',
      '{modes.map(item=><Code code={item.code} lang="ts" />)}',
    ].join('\n');

    const result = extractAstroTsSnippets(
      'src/components/HeroStage.astro',
      astro,
    );
    expect(result.issues).toStrictEqual([
      {
        kind: 'unresolved-code',
        astroSlug: 'src/components/HeroStage.astro',
        expression: 'x.code',
        line: 24,
      },
      {
        kind: 'unresolved-code',
        astroSlug: 'src/components/HeroStage.astro',
        expression: 'x.code',
        line: 33,
      },
      {
        kind: 'unresolved-code',
        astroSlug: 'src/components/HeroStage.astro',
        expression: 'x.code',
        line: 34,
      },
    ]);
    expect(result.snippets).toStrictEqual([
      {
        chapterSlug: 'src/components/HeroStage.astro',
        sourceFilePath: 'src/components/HeroStage.astro',
        rawTitle: ' tests/a.e2e.ts ',
        normalizedPath: 'tests/a.e2e.ts',
        bodyStartLine: 9,
        code: 'export const a = 1;',
      },
      {
        chapterSlug: 'src/components/HeroStage.astro',
        sourceFilePath: 'src/components/HeroStage.astro',
        rawTitle: 'tests/shared.e2e.ts',
        normalizedPath: 'tests/shared.e2e.ts',
        bodyStartLine: 13,
        code: 'export const x = 1;',
      },
      {
        chapterSlug: 'src/components/HeroStage.astro',
        sourceFilePath: 'src/components/HeroStage.astro',
        rawTitle: 'tests/shorthand.e2e.ts',
        normalizedPath: 'tests/shorthand.e2e.ts',
        bodyStartLine: 19,
        code: 'export const s = 3;',
      },
      {
        chapterSlug: 'src/components/HeroStage.astro',
        sourceFilePath: 'src/components/HeroStage.astro',
        rawTitle: 'astro/modes-4.ts',
        normalizedPath: 'astro/modes-4.ts',
        bodyStartLine: 20,
        code: 'export const noFilename = 4;',
      },
      {
        chapterSlug: 'src/components/HeroStage.astro',
        sourceFilePath: 'src/components/HeroStage.astro',
        rawTitle: ' tests/a.e2e.ts ',
        normalizedPath: 'tests/a.e2e.ts',
        bodyStartLine: 9,
        code: 'export const a = 1;',
      },
      {
        chapterSlug: 'src/components/HeroStage.astro',
        sourceFilePath: 'src/components/HeroStage.astro',
        rawTitle: 'tests/shared.e2e.ts',
        normalizedPath: 'tests/shared.e2e.ts',
        bodyStartLine: 13,
        code: 'export const x = 1;',
      },
      {
        chapterSlug: 'src/components/HeroStage.astro',
        sourceFilePath: 'src/components/HeroStage.astro',
        rawTitle: 'tests/shorthand.e2e.ts',
        normalizedPath: 'tests/shorthand.e2e.ts',
        bodyStartLine: 19,
        code: 'export const s = 3;',
      },
      {
        chapterSlug: 'src/components/HeroStage.astro',
        sourceFilePath: 'src/components/HeroStage.astro',
        rawTitle: 'astro/modes-4.ts',
        normalizedPath: 'astro/modes-4.ts',
        bodyStartLine: 20,
        code: 'export const noFilename = 4;',
      },
    ]);
  });

  it('uses the innermost enclosing map binding when nested maps reuse the same parameter name', () => {
    const astro = [
      '---',
      'const outer = [{ filename: "tests/outer.ts", code: `export const o = 1;` }];',
      'const inner = [{ filename: "tests/inner.ts", code: `export const i = 2;` }];',
      '---',
      '{outer.map((item) => (',
      '  <div>',
      '    {inner.map((item,idx)=><Code code={item.code} lang="ts" />)}',
      '    <Code code={item.code} lang="ts" />',
      '  </div>',
      '))}',
    ].join('\n');

    const result = extractAstroTsSnippets('Nested.astro', astro);
    expect(result.issues).toStrictEqual([]);
    expect(result.snippets.map((s) => s.normalizedPath)).toStrictEqual([
      'tests/inner.ts',
      'tests/outer.ts',
    ]);
  });

  it('does not split frontmatter on --- inside template literals, nested template expressions, or comments, nor on mid-line ---', () => {
    const astro = [
      '---',
      'let counter = 1;',
      '--counter;',
      'const obj = { a: 1 };',
      'const tag = "v1";',
      'const withDashes = `line 1',
      '---',
      `${'$'}{tag} mid`,
      '---',
      `${'$'}{(() => {`,
      '  const o = { inner: 1 };',
      '  return o.inner;',
      '})() // `',
      '}',
      '---',
      `${'$'}{(() => {`,
      `  const inner = \`nested ${'$'}{tag}\`;`,
      '  return inner;',
      '})() // `',
      '}',
      '---',
      'end`;',
      'const objAfter = { b: 2 };',
      'const midLine = 1; // ---',
      'const snippet = `export const after = 1;`;',
      '/* block',
      '---',
      '*/',
      'const tagInFm = `<Code code="export const leaked = 1;" lang="ts" />`;',
      '---',
      '<Code code={snippet} lang="ts" title="tests/after.ts" />',
      'const afterClose = `export const ignored = 1;`;',
      '<Code code={afterClose} lang="ts" />',
    ].join('\n');

    const result = extractAstroTsSnippets('Dashes.astro', astro);
    expect(result.issues).toStrictEqual([
      {
        kind: 'unresolved-code',
        astroSlug: 'Dashes.astro',
        expression: 'afterClose',
        line: 33,
      },
    ]);
    expect(result.snippets).toStrictEqual([
      {
        chapterSlug: 'Dashes.astro',
        sourceFilePath: 'Dashes.astro',
        rawTitle: 'tests/after.ts',
        normalizedPath: 'tests/after.ts',
        bodyStartLine: 25,
        code: 'export const after = 1;',
      },
    ]);
  });

  it('reports unresolved-code for missing bindings, unresolved mapped elements, concatenated expressions, invalid member expressions, and calls', () => {
    const astro = [
      '---',
      'const dynamic = String(1 + 1);',
      'const filename = String(2 + 2);',
      'const partial = [',
      '  "not-an-object",',
      '  { ...{}, filename: "tests/valid.ts", code: `export const n = 1;` },',
      '  {',
      '    filename: "tests/no-code.ts",',
      '  },',
      '  {',
      '    [computed]: "x",',
      '    filename: "tests/bad-code.ts",',
      '    code: unknownRef,',
      '  },',
      '  {',
      '    filename: unknownName,',
      '    code: `export const m = 2;`,',
      '  },',
      '  {',
      '    filename,',
      '    code: `export const p = 3;`,',
      '  },',
      '];',
      'const realModes = [{ filename: "tests/a.ts", code: `export const a = 1;` }];',
      '---',
      '<Code code={missing} lang="ts" />',
      '<Code code={dynamic} lang="ts" />',
      '<Code code={prefix + "x"} lang="ts" />',
      '<Code code={"x" + suffix} lang="ts" />',
      '<Code code={unknownItem.code} lang="ts" />',
      '{realModes.map((mode) => (',
      '  <>',
      '    <Code code={nested.mode.code} lang="ts" />',
      '    <Code code={mode.code.trim()} lang="ts" />',
      '  </>',
      '))}',
      '<Code code={getCode()} lang="ts" />',
      '{partial.map((entry) => <Code code={entry.code} lang="ts" />)}',
    ].join('\n');

    const result = extractAstroTsSnippets('Broken.astro', astro);
    expect(result.snippets).toStrictEqual([
      {
        chapterSlug: 'Broken.astro',
        sourceFilePath: 'Broken.astro',
        rawTitle: 'tests/valid.ts',
        normalizedPath: 'tests/valid.ts',
        bodyStartLine: 6,
        code: 'export const n = 1;',
      },
    ]);
    expect(result.issues).toStrictEqual([
      {
        kind: 'unresolved-code',
        astroSlug: 'Broken.astro',
        expression: 'missing',
        line: 26,
      },
      {
        kind: 'unresolved-code',
        astroSlug: 'Broken.astro',
        expression: 'dynamic',
        line: 27,
      },
      {
        kind: 'unresolved-code',
        astroSlug: 'Broken.astro',
        expression: 'prefix + "x"',
        line: 28,
      },
      {
        kind: 'unresolved-code',
        astroSlug: 'Broken.astro',
        expression: '"x" + suffix',
        line: 29,
      },
      {
        kind: 'unresolved-code',
        astroSlug: 'Broken.astro',
        expression: 'unknownItem.code',
        line: 30,
      },
      {
        kind: 'unresolved-code',
        astroSlug: 'Broken.astro',
        expression: 'nested.mode.code',
        line: 33,
      },
      {
        kind: 'unresolved-code',
        astroSlug: 'Broken.astro',
        expression: 'mode.code.trim()',
        line: 34,
      },
      {
        kind: 'unresolved-code',
        astroSlug: 'Broken.astro',
        expression: 'getCode()',
        line: 37,
      },
      {
        kind: 'unresolved-code',
        astroSlug: 'Broken.astro',
        expression: 'partial[0].code',
        line: 5,
      },
      {
        kind: 'unresolved-code',
        astroSlug: 'Broken.astro',
        expression: 'partial[2].code',
        line: 7,
      },
      {
        kind: 'unresolved-code',
        astroSlug: 'Broken.astro',
        expression: 'partial[3].code',
        line: 13,
      },
      {
        kind: 'unresolved-code',
        astroSlug: 'Broken.astro',
        expression: 'partial[4].filename',
        line: 16,
      },
      {
        kind: 'unresolved-code',
        astroSlug: 'Broken.astro',
        expression: 'partial[5].filename',
        line: 20,
      },
    ]);
  });

  it('reports invalid-title for escaping, nameless, absolute, or backslash .ts paths while allowing leading-dot filenames', () => {
    const astro = [
      '---',
      'const ok = `export const v = 1;`;',
      'const items = [',
      '  { filename: "../bad.ts", code: ok },',
      '  { filename: "plain-label", code: ok },',
      '  { filename: "tests/.ts", code: ok },',
      '  { filename: "..leading.ts", code: ok },',
      '];',
      '---',
      '<Code code={ok} lang="ts" title="../escape.ts" />',
      '<Code code={ok} lang="ts" title="/abs/path.ts" />',
      '<Code code={ok} lang="ts" title="win\\\\path.ts" />',
      '<Code code="export const z = 1;" lang="ts" title="../inline-bad.ts" />',
      '<Code code={ok} lang="ts" title="tests/.ts" />',
      '{items.map((item) => <Code code={item.code} lang="ts" />)}',
    ].join('\n');

    const result = extractAstroTsSnippets('InvalidTitle.astro', astro);
    expect(result.snippets).toStrictEqual([
      {
        chapterSlug: 'InvalidTitle.astro',
        sourceFilePath: 'InvalidTitle.astro',
        rawTitle: '..leading.ts',
        normalizedPath: '..leading.ts',
        bodyStartLine: 7,
        code: 'export const v = 1;',
      },
    ]);
    expect(result.issues).toStrictEqual([
      {
        kind: 'invalid-title',
        astroSlug: 'InvalidTitle.astro',
        rawTitle: '../escape.ts',
        line: 10,
      },
      {
        kind: 'invalid-title',
        astroSlug: 'InvalidTitle.astro',
        rawTitle: '/abs/path.ts',
        line: 11,
      },
      {
        kind: 'invalid-title',
        astroSlug: 'InvalidTitle.astro',
        rawTitle: 'win\\\\path.ts',
        line: 12,
      },
      {
        kind: 'invalid-title',
        astroSlug: 'InvalidTitle.astro',
        rawTitle: '../inline-bad.ts',
        line: 13,
      },
      {
        kind: 'invalid-title',
        astroSlug: 'InvalidTitle.astro',
        rawTitle: 'tests/.ts',
        line: 14,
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
      {
        kind: 'invalid-title',
        astroSlug: 'InvalidTitle.astro',
        rawTitle: 'tests/.ts',
        line: 6,
      },
    ]);
  });

  it('handles empty, missing, malformed, and unclosed frontmatter fences cleanly', () => {
    expect(
      extractAstroTsSnippets('NoFm.astro', '<div>hello</div>'),
    ).toStrictEqual({ snippets: [], issues: [] });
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
        'MidLineClose.astro',
        '---\nconst a = 1; ---\n<Code code="export const x = 1;" lang="ts" />',
      ),
    ).toStrictEqual({ snippets: [], issues: [] });
    expect(
      extractAstroTsSnippets(
        'EmptyFm.astro',
        '---\n---\n<Code code="export const e = 1;" lang="ts" />',
      ),
    ).toStrictEqual({
      snippets: [
        {
          chapterSlug: 'EmptyFm.astro',
          sourceFilePath: 'EmptyFm.astro',
          rawTitle: 'astro/inline-3.ts',
          normalizedPath: 'astro/inline-3.ts',
          bodyStartLine: 3,
          code: 'export const e = 1;',
        },
      ],
      issues: [],
    });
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
});
