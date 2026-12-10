import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = fileURLToPath(new URL('../../', import.meta.url));

// .DS_Store のように OS やエディタが置く隠しファイルはリポジトリに入らないので除く。
// Windows では区切りが `\` になるので、frontmatter の sourcePath と同じ `/` にそろえる。
function filesUnder(dir: string): string[] {
  const base = join(ROOT_DIR, dir);
  return readdirSync(base, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      relative(base, join(entry.parentPath, entry.name)).split(sep).join('/'),
    )
    .filter((path) => !path.split('/').some((part) => part.startsWith('.')));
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

// 章本文はコードブロックも、解答例はファイル全体も、そのままサイトの HTML に出る。
// src/ のうちテスト以外は、どこが HTML・<title>・UI コピーに届くかを区別せずに見る。
const SITE_SOURCES = [
  ...filesUnder('src')
    .filter((path) => !/\.test\.ts$|\.png$/.test(path))
    .map((path) => `src/${path}`),
  ...filesUnder('solutions').map((path) => `solutions/${path}`),
];

function sourcePathsOf(chapterSource: string): string[] {
  const frontmatter =
    chapterSource.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
  return [
    ...frontmatter.matchAll(/^[\s-]*sourcePath:\s*(["']?)(.*?)\1\s*$/gm),
  ].map((match) => match[2]);
}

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
      SITE_SOURCES.filter((path) => path.startsWith('solutions/')).length,
    ).toBeGreaterThan(0);

    expect(
      SITE_SOURCES.flatMap((path) =>
        forbiddenDashLines(read(path)).map((line) => `${path}:${line}`),
      ),
    ).toEqual([]);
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
