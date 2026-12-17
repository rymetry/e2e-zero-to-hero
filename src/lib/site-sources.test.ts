import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = fileURLToPath(new URL('../../', import.meta.url));

const IGNORED_LOCAL_DIRS = new Set(['.vscode', '.idea']);
const IGNORED_LOCAL_FILE = /^(?:\.DS_Store|Thumbs\.db)$|\.(?:swp|swo)$|~$/;

// .gitignore にある OS・エディタの一時ファイルだけを除き、
// .github/workflows/... や .env.example のようなドット始まりファイルは残す。
function isIgnoredLocalPath(path: string): boolean {
  const parts = path.split('/');
  const fileName = parts.at(-1) ?? '';
  return (
    parts.slice(0, -1).some((part) => IGNORED_LOCAL_DIRS.has(part)) ||
    IGNORED_LOCAL_FILE.test(fileName)
  );
}

// Windows では区切りが `\` になるので、frontmatter の sourcePath と同じ `/` にそろえる。
function filesUnder(dir: string): string[] {
  const base = join(ROOT_DIR, dir);
  return readdirSync(base, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      relative(base, join(entry.parentPath, entry.name)).split(sep).join('/'),
    )
    .filter((path) => !isIgnoredLocalPath(path));
}

function read(path: string): string {
  return readFileSync(join(ROOT_DIR, path), 'utf8');
}

// HTML では改行も空白として表示されるので、en ダッシュの前後の空白には改行も含める。
const FORBIDDEN_DASH = /\u2014|(?<=\s)\u2013(?=\s)/g;

function forbiddenDashLines(source: string): number[] {
  return [...source.matchAll(FORBIDDEN_DASH)].map(
    (match) => source.slice(0, match.index).split('\n').length,
  );
}

const NODE_22_FLOOR_PATTERN = /22\.22\.3/g;

function unqualifiedNode22Lines(source: string): number[] {
  const failing: number[] = [];
  for (const [index, line] of source.split(/\r?\n/).entries()) {
    for (const match of line.matchAll(NODE_22_FLOOR_PATTERN)) {
      const before = line.slice(0, match.index);
      const isQualified =
        before.endsWith('^') ||
        before.includes('22 系') ||
        /Node\.js\s+22\b/.test(before);
      if (!isQualified) {
        failing.push(index + 1);
        break;
      }
    }
  }
  return failing;
}

interface InternalLinkRef {
  readonly line: number;
  readonly path: string;
  readonly hash: string;
}

const MARKDOWN_INTERNAL_LINK = /\]\((\/[^)\s]*)\)/g;
const HTML_INTERNAL_HREF = /<(?:a|link)\b[^>]*?\shref="(\/[^"]*)"/g;
const HTML_ID_ATTR = /\bid="([^"]+)"/g;

function stripMarkdownFencesAndInlineCode(mdx: string): string[] {
  const result: string[] = [];
  let fenceLen: number | undefined;
  for (const line of mdx.split(/\r?\n/)) {
    const marker = line.trim().match(/^(`{3,}|~{3,})/)?.[1];
    if (fenceLen === undefined) {
      if (marker !== undefined) {
        fenceLen = marker.length;
        result.push('');
      } else {
        result.push(line.replace(/`[^`]*`/g, ''));
      }
    } else if (marker !== undefined && marker.length >= fenceLen) {
      fenceLen = undefined;
      result.push('');
    } else {
      result.push('');
    }
  }
  return result;
}

function splitPathAndHash(href: string): { path: string; hash: string } {
  const hashIndex = href.indexOf('#');
  if (hashIndex === -1) return { path: href, hash: '' };
  return {
    path: href.slice(0, hashIndex),
    hash: decodeURIComponent(href.slice(hashIndex + 1)),
  };
}

function extractInternalLinks(
  kind: 'mdx' | 'astro',
  source: string,
): InternalLinkRef[] {
  const refs: InternalLinkRef[] = [];
  if (kind === 'mdx') {
    const lines = stripMarkdownFencesAndInlineCode(source);
    for (const [index, line] of lines.entries()) {
      for (const match of line.matchAll(MARKDOWN_INTERNAL_LINK)) {
        refs.push({ line: index + 1, ...splitPathAndHash(match[1]) });
      }
      for (const match of line.matchAll(HTML_INTERNAL_HREF)) {
        refs.push({ line: index + 1, ...splitPathAndHash(match[1]) });
      }
    }
    return refs;
  }

  const fmMatch = source.match(FRONTMATTER_BLOCK);
  const templateStart = fmMatch ? fmMatch[0].length : 0;
  const template = source.slice(templateStart);
  for (const match of template.matchAll(HTML_INTERNAL_HREF)) {
    const line = source
      .slice(0, templateStart + match.index)
      .split('\n').length;
    refs.push({ line, ...splitPathAndHash(match[1]) });
  }
  return refs;
}

function astroHeadingSlug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\s-]/gu, '')
    .replace(/\s+/g, '-');
}

function markdownHeadingIds(mdx: string): Set<string> {
  const ids = new Set<string>();
  const counts = new Map<string, number>();
  let fenceLen: number | undefined;
  for (const line of mdx.split(/\r?\n/)) {
    const marker = line.trim().match(/^(`{3,}|~{3,})/)?.[1];
    if (fenceLen === undefined) {
      if (marker !== undefined) {
        fenceLen = marker.length;
        continue;
      }
    } else {
      if (marker !== undefined && marker.length >= fenceLen) {
        fenceLen = undefined;
      }
      continue;
    }

    const heading = line.match(/^#{1,6}\s+(.+)/)?.[1];
    if (heading !== undefined) {
      const base = astroHeadingSlug(heading);
      const count = counts.get(base) ?? 0;
      counts.set(base, count + 1);
      ids.add(count === 0 ? base : `${base}-${count}`);
    }
    for (const match of line.matchAll(HTML_ID_ATTR)) {
      ids.add(match[1]);
    }
  }
  return ids;
}

function astroElementIds(astroSource: string): Set<string> {
  const fmMatch = astroSource.match(FRONTMATTER_BLOCK);
  const template = fmMatch ? astroSource.slice(fmMatch[0].length) : astroSource;
  return new Set([...template.matchAll(HTML_ID_ATTR)].map((m) => m[1]));
}

// .svg は XML テキストとして検査対象に残し、ラスター画像とフォント等のバイナリだけを除く。
const BINARY_ASSET_EXTENSION =
  /\.(?:png|jpe?g|webp|avif|gif|ico|bmp|woff2?|ttf|otf)$/i;

// 章本文はコードブロックも、解答例はファイル全体も、そのままサイトの HTML に出る。
// src/ のうちテスト以外は、どこが HTML・<title>・UI コピーに届くかを区別せずに見る。
function isSiteTextSource(path: string): boolean {
  return (
    !BINARY_ASSET_EXTENSION.test(path) &&
    !(path.startsWith('src/') && path.endsWith('.test.ts'))
  );
}

const SITE_SOURCES = [
  ...filesUnder('src').map((path) => `src/${path}`),
  ...filesUnder('solutions').map((path) => `solutions/${path}`),
].filter(isSiteTextSource);

const FRONTMATTER_BLOCK = /^---\r?\n((?:[\s\S]*?\r?\n)??)---(?=\r?\n|$)/;
// ブロック形式の単一行 sourcePath（クォート有無・行末コメント付き）のみ対象とする。
// YAML の flow 形式（`{ sourcePath: ... }`）やクォート内エスケープは対象外。
const SOURCE_PATH_LINE =
  /^[ \t]*(?:-[ \t]+)?sourcePath:[ \t]*(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^"'#\s][^\r\n]*?))(?:[ \t]+#[^\r\n]*|[ \t]*)\r?$/gm;

function sourcePathsOf(chapterSource: string): string[] {
  const frontmatter = chapterSource.match(FRONTMATTER_BLOCK)?.[1] ?? '';
  return [...frontmatter.matchAll(SOURCE_PATH_LINE)].map(
    (match) => match[1] ?? match[2] ?? match[3] ?? '',
  );
}

describe('isIgnoredLocalPath', () => {
  it('excludes OS and editor temporary files matching .gitignore', () => {
    const ignored = [
      '.DS_Store',
      'nested/.DS_Store',
      'Thumbs.db',
      'nested/Thumbs.db',
      'notes.mdx.swp',
      '.notes.mdx.swo',
      'chapter.mdx~',
      '.vscode/settings.json',
      '01-setup/.vscode/extensions.json',
      '.idea/workspace.xml',
      '01-setup/.idea/misc.xml',
    ];
    expect(ignored.filter((path) => !isIgnoredLocalPath(path))).toEqual([]);
  });

  it('keeps legitimate dot-prefixed and similarly named files', () => {
    const kept = [
      '.github/workflows/e2e.yml',
      '.env.example',
      '09-authentication/.env.example',
      '.vscode-custom/settings.json',
      'not.DS_Store',
      'my-Thumbs.db',
      'notes.swp.ts',
      'backup~copy.ts',
    ];
    expect(kept.filter(isIgnoredLocalPath)).toEqual([]);
  });
});

describe('isSiteTextSource', () => {
  it('excludes raster images, binary assets, and src test files', () => {
    const excluded = [
      'src/assets/chapters/11/home.png',
      'src/assets/shot.PNG',
      'src/assets/photo.jpg',
      'src/assets/photo.JPEG',
      'src/assets/banner.webp',
      'src/assets/banner.avif',
      'src/assets/anim.gif',
      'src/assets/favicon.ico',
      'src/assets/legacy.bmp',
      'src/assets/font.woff',
      'src/assets/font.WOFF2',
      'src/assets/font.ttf',
      'src/assets/font.otf',
      'solutions/11-page-objects-and-visual/screen.png',
      'solutions/11-page-objects-and-visual/screen.WEBP',
      'src/lib/errors.test.ts',
    ];
    expect(excluded.filter(isSiteTextSource)).toEqual([]);
  });

  it('keeps SVG XML, text sources, and test-named files under solutions/', () => {
    const kept = [
      'src/assets/diagram.svg',
      'solutions/11-page-objects-and-visual/icon.SVG',
      'src/pages/index.astro',
      'src/lib/errors.ts',
      'src/content/chapters/01-setup-and-first-run.mdx',
      'src/assets/png-helper.png.ts',
      'solutions/01-setup-and-first-run/todos.e2e.ts',
      'solutions/01-setup-and-first-run/sample.test.ts',
    ];
    expect(kept.filter((path) => !isSiteTextSource(path))).toEqual([]);
  });
});

describe('sourcePathsOf', () => {
  it('extracts quoted, unquoted, list-item, and commented sourcePath entries only from frontmatter', () => {
    const chapter = [
      '---',
      'title: "Sample"',
      'solutionFiles:',
      '  - filename: "double.ts"',
      '    sourcePath: "01/double.ts"',
      '  - filename: "single.ts"',
      "    sourcePath: '02/single.ts'",
      '  - filename: "plain.ts"',
      '    sourcePath: 03/plain.ts',
      '  - sourcePath: "04/list-item.ts"',
      '    filename: "list-item.ts"',
      '  - sourcePath: "05/quoted-comment.ts" # trailing note',
      "  - sourcePath: '06/single-comment.ts' # trailing note",
      '  - sourcePath: 07/plain-comment.ts # trailing note',
      '  - sourcePath: "08/hash#in-quote.ts" # comment after hash',
      '  - sourcePath: 09/hash#in-plain.ts # comment after hash',
      '  - sourcePath: "99/bad-trailing.ts" extra',
      '  # sourcePath: "99/commented-out.ts"',
      '---',
      '',
      'Body text:',
      'sourcePath: "99/body-ignored.ts"',
    ].join('\n');

    expect(sourcePathsOf(chapter)).toEqual([
      '01/double.ts',
      '02/single.ts',
      '03/plain.ts',
      '04/list-item.ts',
      '05/quoted-comment.ts',
      '06/single-comment.ts',
      '07/plain-comment.ts',
      '08/hash#in-quote.ts',
      '09/hash#in-plain.ts',
    ]);
  });

  it('handles CRLF line endings and a closing delimiter at EOF', () => {
    const chapter = [
      '---',
      'solutionFiles:',
      '  - sourcePath: "01/crlf-quoted.ts" # note',
      '  - sourcePath: 02/crlf-plain.ts   ',
      '---',
    ].join('\r\n');

    expect(sourcePathsOf(chapter)).toEqual([
      '01/crlf-quoted.ts',
      '02/crlf-plain.ts',
    ]);
  });

  it('does not end frontmatter on lines starting with --- followed by more text', () => {
    const chapter = [
      '---',
      'summary: |',
      '---foo',
      '----',
      'solutionFiles:',
      '  - sourcePath: "01/after-dashes.ts"',
      '---',
      'sourcePath: "99/body.ts"',
    ].join('\n');

    expect(sourcePathsOf(chapter)).toEqual(['01/after-dashes.ts']);
  });

  it('returns empty for empty, missing, or unclosed frontmatter even with body rules', () => {
    const emptyLf = ['---', '---', 'sourcePath: "01/in-body.ts"', '---'].join(
      '\n',
    );
    const emptyCrlf = [
      '---',
      '---',
      'sourcePath: "02/in-body-crlf.ts"',
      '---',
    ].join('\r\n');
    const missing = [
      '# Heading',
      '---',
      'sourcePath: "03/no-frontmatter.ts"',
      '---',
    ].join('\n');
    const unclosed = ['---', 'sourcePath: "04/unclosed.ts"'].join('\n');

    expect(sourcePathsOf(emptyLf)).toEqual([]);
    expect(sourcePathsOf(emptyCrlf)).toEqual([]);
    expect(sourcePathsOf(missing)).toEqual([]);
    expect(sourcePathsOf(unclosed)).toEqual([]);
  });
});

describe('forbiddenDashLines', () => {
  it('reports the line of each em dash and each en dash with whitespace on both sides', () => {
    expect(
      forbiddenDashLines(
        'a\nb \u2014 c\nd\u2014e\nf \u2013 g\nh\n\u2013 i\nj \u2013\nk',
      ),
    ).toEqual([2, 3, 4, 6, 7]);
  });

  it('allows en dashes without whitespace on both sides and spaced hyphens', () => {
    expect(forbiddenDashLines('1\u20133\n2\u2013 4\n5 \u20136\na - b')).toEqual(
      [],
    );
  });
});

describe('site sources', () => {
  it('contain no em dash or spaced en dash in chapters, code blocks, UI copy, or solutions', () => {
    expect(
      SITE_SOURCES.filter((path) => path.startsWith('src/content/chapters/'))
        .length,
    ).toBeGreaterThan(0);
    expect(
      SITE_SOURCES.filter((path) => path.endsWith('.astro')).length,
    ).toBeGreaterThan(0);
    expect(
      SITE_SOURCES.filter((path) => path.startsWith('src/lib/')).length,
    ).toBeGreaterThan(0);
    expect(
      SITE_SOURCES.filter((path) => path.startsWith('solutions/')).length,
    ).toBeGreaterThan(0);

    expect(
      SITE_SOURCES.flatMap((path) =>
        forbiddenDashLines(read(path)).map((line) => `${path}:${line}`),
      ),
    ).toEqual([]);
  });

  it('qualifies every 22.22.3 version mention with Node.js 22 line or caret range', () => {
    expect(
      unqualifiedNode22Lines(
        [
          'Node.js 24.8 以上（または Node.js 22 系の 22.22.3 以上）',
          'Node.js 22 なら 22.22.3 以上',
          'Node.js が ^22.22.3',
          'Node.js 24.8 以上（または 22.22.3 以上）',
          'Node.js 22.22.3 以上で動作します',
        ].join('\n'),
      ),
    ).toEqual([4, 5]);

    const hits = SITE_SOURCES.flatMap((path) =>
      unqualifiedNode22Lines(read(path)).map((line) => `${path}:${line}`),
    );
    expect(hits).toEqual([]);
  });

  it('resolves every internal site link and hash anchor in chapters and Astro files', () => {
    const mdxLinks = extractInternalLinks(
      'mdx',
      [
        '[ok](/chapters/01-setup-and-first-run/#まとめ)',
        'inline `[ignored](/not-a-route)`',
        '```text',
        '<a href="/todos">ignored in fence</a>',
        '```',
      ].join('\n'),
    );
    expect(mdxLinks).toEqual([
      { line: 1, path: '/chapters/01-setup-and-first-run/', hash: 'まとめ' },
    ]);
    expect(
      markdownHeadingIds(
        [
          '## まとめ',
          '### 8. 失敗を溜めて最後に報告する: `expect.soft`',
          '## まとめ',
          '```md',
          '## ignored',
          '```',
        ].join('\n'),
      ),
    ).toEqual(
      new Set([
        'まとめ',
        '8-失敗を溜めて最後に報告する-expectsoft',
        'まとめ-1',
      ]),
    );
    expect(
      astroElementIds(
        '---\nconst x = `id="ignored"`;\n---\n<section id="expect" />',
      ),
    ).toEqual(new Set(['expect']));

    const chapterFiles = filesUnder('src/content/chapters').filter((file) =>
      file.endsWith('.mdx'),
    );
    const astroPageFiles = filesUnder('src/pages').filter(
      (file) =>
        !file.includes('/') && file.endsWith('.astro') && file !== '404.astro',
    );
    const publicFiles = filesUnder('public').filter(
      (file) => !file.startsWith('_'),
    );

    const routeAnchors = new Map<string, Set<string>>();
    for (const file of astroPageFiles) {
      const route =
        file === 'index.astro' ? '/' : `/${file.replace(/\.astro$/, '')}/`;
      routeAnchors.set(route, astroElementIds(read(`src/pages/${file}`)));
    }
    for (const file of chapterFiles) {
      const slug = file.replace(/\.mdx$/, '');
      routeAnchors.set(
        `/chapters/${slug}/`,
        markdownHeadingIds(read(`src/content/chapters/${file}`)),
      );
    }
    for (const file of publicFiles) {
      routeAnchors.set(`/${file}`, new Set());
    }

    const broken: string[] = [];
    let checkedLinks = 0;

    for (const file of chapterFiles) {
      const rel = `src/content/chapters/${file}`;
      for (const link of extractInternalLinks('mdx', read(rel))) {
        checkedLinks += 1;
        const anchors = routeAnchors.get(link.path);
        if (!anchors) {
          broken.push(`${rel}:${link.line} -> unknown route ${link.path}`);
        } else if (link.hash !== '' && !anchors.has(link.hash)) {
          broken.push(
            `${rel}:${link.line} -> missing anchor #${link.hash} on ${link.path}`,
          );
        }
      }
    }

    const astroFiles = filesUnder('src').filter((file) =>
      file.endsWith('.astro'),
    );
    for (const file of astroFiles) {
      const rel = `src/${file}`;
      for (const link of extractInternalLinks('astro', read(rel))) {
        checkedLinks += 1;
        const anchors = routeAnchors.get(link.path);
        if (!anchors) {
          broken.push(`${rel}:${link.line} -> unknown route ${link.path}`);
        } else if (link.hash !== '' && !anchors.has(link.hash)) {
          broken.push(
            `${rel}:${link.line} -> missing anchor #${link.hash} on ${link.path}`,
          );
        }
      }
    }

    expect(checkedLinks).toBeGreaterThan(100);
    expect(broken).toEqual([]);
  });
});

describe('solutionFiles in chapter frontmatter', () => {
  it('lists exactly the files under solutions/<slug>/ for each chapter', () => {
    const listed = Object.fromEntries(
      filesUnder('src/content/chapters')
        .filter((file) => file.endsWith('.mdx'))
        .map((file) => [
          file.replace(/\.mdx$/, ''),
          sourcePathsOf(read(`src/content/chapters/${file}`)).sort(),
        ])
        .filter(([, paths]) => paths.length > 0),
    );
    const present: Record<string, string[]> = {};
    for (const path of filesUnder('solutions').sort()) {
      const slug = path.split('/')[0];
      present[slug] = [...(present[slug] ?? []), path];
    }
    expect(Object.keys(present).length).toBeGreaterThan(0);

    expect(listed).toEqual(present);
  });
});
