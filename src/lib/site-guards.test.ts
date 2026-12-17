import { describe, expect, it } from 'vitest';
import {
  astroElementIds,
  astroHeadingSlug,
  astroPageRoute,
  collectTransitiveAstroIds,
  extractInternalLinks,
  findNode22Issues,
  markdownHeadingIds,
  parseNode22FloorVersion,
} from './site-guards';

describe('parseNode22FloorVersion and findNode22Issues', () => {
  it('extracts multi-digit 22.x floor versions from engines.node', () => {
    expect(parseNode22FloorVersion('^22.22.10 || >=24.8.0')).toBe('22.22.10');
    expect(parseNode22FloorVersion('>=24.8.0')).toBeUndefined();
  });

  it('qualifies Node.js 22 mentions within the same sentence across line wraps, and rejects unqualified, cross-sentence, or stale versions', () => {
    const source = [
      'Node.js 24.8 以上（または Node.js 22 系の 22.22.10 以上）',
      'Node.js  22 なら',
      '22.22.10 以上',
      'Node.js が ^22.22.10',
      'Node.js 24.8 以上（または 22.22.10 以上）',
      'Node.js 22.22.10 以上で動作します',
      'Node.js 22。22.22.10 以上です。',
      'Node.js 22. 22.22.10 or newer.',
      'Node.js 22 系の 22.22.10 のあとに 22.22.10 が続きます',
      'Node.js 22 系は 22.20.0 以上',
      'prefix 22 系',
      '      ',
      '22.22.10 以上',
      '  - Node.js 22 の項目',
      '  - 22.22.10 以上',
    ].join('\n');

    expect(findNode22Issues(source, '22.22.10')).toStrictEqual([
      { line: 5, kind: 'unqualified', version: '22.22.10' },
      { line: 6, kind: 'unqualified', version: '22.22.10' },
      { line: 7, kind: 'unqualified', version: '22.22.10' },
      { line: 8, kind: 'unqualified', version: '22.22.10' },
      { line: 9, kind: 'unqualified', version: '22.22.10' },
      { line: 10, kind: 'stale-version', version: '22.20.0' },
      { line: 13, kind: 'unqualified', version: '22.22.10' },
      { line: 15, kind: 'unqualified', version: '22.22.10' },
    ]);
  });
});

describe('astroHeadingSlug and markdownHeadingIds', () => {
  it('matches github-slugger rules for spaces around removed punctuation, inline links, trailing hashes, frontmatter, fences, and collisions', () => {
    expect(
      astroHeadingSlug('  4. `async` / `await`: 時間のかかる処理を待つ  '),
    ).toBe('4-async--await-時間のかかる処理を待つ');
    expect(
      astroHeadingSlug(
        'See [Docs](https://example.com) and ![Icon](a.png) **bold** *it* ~~del~~   ###  ',
      ),
    ).toBe('see-docs-and-icon-bold-it-del');
    expect(astroHeadingSlug('C #1 guide')).toBe('c-1-guide');

    const mdx = [
      '---',
      '# yaml comment inside frontmatter must not become a heading',
      'title: "Demo"',
      '---',
      '## foo-1',
      '##  foo',
      '## foo',
      '##not-a-heading',
      'inline # not-a-heading',
      '## 7. ステップ実行と一時停止（`--step` / `screen.pause()` / MCP アタッチ）',
      '  ````md',
      '## ignored inside 4-backtick fence',
      '```',
      '~~~~',
      '## still ignored after tildes',
      '```` trailing text does not close',
      '## still ignored',
      '  ````',
      '~~~~md',
      '## ignored inside 4-tilde fence',
      '~~~',
      '~~~~',
      'text ``` inline triple backticks ``` end',
      '## kept-after-inline-ticks',
      '<div id="custom-id"></div>',
    ].join('\n');

    expect(markdownHeadingIds(mdx)).toStrictEqual(
      new Set([
        'foo-1',
        'foo',
        'foo-2',
        '7-ステップ実行と一時停止--step--screenpause--mcp-アタッチ',
        'kept-after-inline-ticks',
        'custom-id',
      ]),
    );
    expect(
      markdownHeadingIds(['---', '---', '## kept', '---'].join('\n')),
    ).toStrictEqual(new Set(['kept']));
    expect(
      markdownHeadingIds(
        ['---', 'note: |', '---extra', '## inside-fm', '---', '## real'].join(
          '\n',
        ),
      ),
    ).toStrictEqual(new Set(['real']));
  });
});

describe('extractInternalLinks', () => {
  it('extracts both root-relative and same-page hash links with accurate line numbers while ignoring frontmatter, inline code spans, and fences', () => {
    const mdx = [
      '---',
      'note: "[ignored](/in-frontmatter/)"',
      '---',
      '[chapter](/chapters/01-setup-and-first-run/#%E3%81%BE%E3%81%A8%E3%82%81)',
      '[local](#agentact-を使う場合)',
      '<a href="/reference/#expect">ref</a>',
      '<a href="#local-html">html</a>',
      'inline `[ignored](/a)` and `[also-ignored](/b)` then [real](/real/)',
      '  ````text',
      '<a href="/todos">ignored in fence</a>',
      '```',
      '```` not-close',
      '<a href="/still-ignored">still ignored</a>',
      '  ````',
      '~~~~text',
      '[ignored](/tilde-fence)',
      '~~~',
      '~~~~',
      '[after-fences](/after/)',
    ].join('\n');

    expect(extractInternalLinks('mdx', mdx)).toStrictEqual([
      { line: 4, path: '/chapters/01-setup-and-first-run/', hash: 'まとめ' },
      { line: 5, path: '', hash: 'agentact-を使う場合' },
      { line: 6, path: '/reference/', hash: 'expect' },
      { line: 7, path: '', hash: 'local-html' },
      { line: 8, path: '/real/', hash: '' },
      { line: 19, path: '/after/', hash: '' },
    ]);

    expect(
      extractInternalLinks(
        'mdx',
        ['---', '---', '[after-empty-fm](/ok/)'].join('\n'),
      ),
    ).toStrictEqual([{ line: 3, path: '/ok/', hash: '' }]);

    expect(
      extractInternalLinks(
        'mdx',
        ['# Title', '---', '[between-rules](/kept/)', '---'].join('\n'),
      ),
    ).toStrictEqual([{ line: 3, path: '/kept/', hash: '' }]);
  });

  it('extracts root-relative and hash href links from astro templates while ignoring frontmatter and comments', () => {
    const astro = [
      '---',
      'const ignored = `<a href="/in-fm/">x</a>`;',
      '---',
      '{/*',
      '  <a href="/in-jsx-comment/">x</a>',
      '*/}',
      '<!-- <a href="/in-html-comment/">x</a> -->',
      '<a href="#main-content">skip</a>',
      '<a href="/reference/#cli">cli</a>',
      '<link rel="icon" href="/favicon.svg" />',
    ].join('\n');

    expect(extractInternalLinks('astro', astro)).toStrictEqual([
      { line: 8, path: '', hash: 'main-content' },
      { line: 9, path: '/reference/', hash: 'cli' },
      { line: 10, path: '/favicon.svg', hash: '' },
    ]);
  });
});

describe('astroElementIds, collectTransitiveAstroIds, and astroPageRoute', () => {
  it('collects static IDs across imported layouts and sibling components while ignoring comments and handling cycles and frontmatter-free files', () => {
    const sources = new Map<string, string>([
      [
        'src/pages/index.astro',
        [
          '---',
          "import BaseLayout from '../layouts/BaseLayout.astro';",
          "import Missing from '../components/Missing.astro';",
          'const ignored = `id="in-fm"`;',
          '---',
          '{/* <div id="in-jsx-comment" /> */}',
          '<!-- <div id="in-html-comment" /> -->',
          '<BaseLayout><section id="hero" /></BaseLayout>',
        ].join('\n'),
      ],
      [
        'src/layouts/BaseLayout.astro',
        [
          '---',
          "import Header from '../components/Header.astro';",
          'import  Footer  from  "../components/Footer.astro";',
          '---',
          '<Header /><main id="main-content" /><Footer />',
        ].join('\n'),
      ],
      [
        'src/components/Header.astro',
        [
          '---',
          "import BaseLayout from '../layouts/BaseLayout.astro';",
          "import NavBadge from './NavBadge.astro';",
          '---',
          '<nav id="mobile-nav-panel"><NavBadge /></nav>',
        ].join('\n'),
      ],
      ['src/components/NavBadge.astro', '<span id="nav-badge" />'],
      ['src/components/Footer.astro', '<footer id="site-footer" />'],
    ]);

    expect(astroElementIds('<div id="solo" />')).toStrictEqual(
      new Set(['solo']),
    );
    expect(
      collectTransitiveAstroIds('src/pages/index.astro', sources),
    ).toStrictEqual(
      new Set([
        'hero',
        'main-content',
        'mobile-nav-panel',
        'nav-badge',
        'site-footer',
      ]),
    );
  });

  it('maps static Astro page paths to trailing-slash routes and skips 404 and dynamic templates', () => {
    expect(astroPageRoute('index.astro')).toBe('/');
    expect(astroPageRoute('reference.astro')).toBe('/reference/');
    expect(astroPageRoute('docs/index.astro')).toBe('/docs/');
    expect(astroPageRoute('docs/setup.astro')).toBe('/docs/setup/');
    expect(astroPageRoute('404.astro')).toBeUndefined();
    expect(astroPageRoute('chapters/[slug].astro')).toBeUndefined();
    expect(astroPageRoute('robots.txt.ts')).toBeUndefined();
  });
});
