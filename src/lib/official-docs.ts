const ERROR_CODE = /`([A-Z][A-Z0-9_]*)`/g;

export function errorCodesInTables(mdx: string): string[] {
  const codes = new Set<string>();
  let table: 'code' | 'other' | undefined;
  for (const line of mdx.split('\n')) {
    const row = line.trim();
    if (!row.startsWith('|')) {
      table = undefined;
      continue;
    }
    const firstCell = row.split('|')[1].trim();
    if (table === undefined) {
      table = firstCell === 'Code' ? 'code' : 'other';
      continue;
    }
    if (table === 'other') continue;
    for (const match of firstCell.matchAll(ERROR_CODE)) codes.add(match[1]);
  }
  return [...codes];
}

/** 同梱 docs のパス（`docs/reference/cli.mdx` のように `docs/` から始まる）と本文。snippets も含む。 */
export type BundledDocs = ReadonlyMap<string, string>;

const DOCS_ROOT_URL = 'https://e2e.com/docs';
const OFFICIAL_DOCS_URL = /https:\/\/e2e\.com\/docs(?:\/[\w/-]*)?(?:#[\w-]*)?/g;
const REFERENCE_SECTION = '## 参考ドキュメント';

export function officialDocsUrls(source: string): string[] {
  return [...new Set(source.match(OFFICIAL_DOCS_URL))];
}

export function referenceDocsUrls(chapterMdx: string): string[] {
  const lines = chapterMdx.split('\n');
  const start = lines.indexOf(REFERENCE_SECTION);
  if (start === -1) return [];
  const section = lines.slice(start + 1);
  const end = section.findIndex((line) => line.startsWith('## '));
  return officialDocsUrls(
    section.slice(0, end === -1 ? section.length : end).join('\n'),
  );
}

export function docsFileOf(url: string, docs: BundledDocs): string | undefined {
  const page = `docs${url.split('#')[0].slice(DOCS_ROOT_URL.length)}`;
  return [`${page}.mdx`, `${page}/index.mdx`].find((path) => docs.has(path));
}

export function anchorsOf(mdx: string): string[] {
  const anchors: string[] = [];
  const counts = new Map<string, number>();
  for (const line of linesOutsideCodeBlocks(mdx)) {
    // 公式サイト（Mintlify）は h5 以下の見出しにアンカーを付けない。
    const heading = line.match(/^#{1,4}\s(.*)/)?.[1];
    if (heading !== undefined) {
      const slug = slugOf(heading);
      const count = (counts.get(slug) ?? 0) + 1;
      counts.set(slug, count);
      anchors.push(count === 1 ? slug : `${slug}-${count}`);
    }
    for (const match of line.matchAll(/\sid="([^"]+)"/g)) {
      anchors.push(match[1]);
    }
  }
  return anchors;
}

export function unresolvedDocsUrls(
  urls: readonly string[],
  docs: BundledDocs,
): string[] {
  return urls.filter((url) => {
    const file = docsFileOf(url, docs);
    if (file === undefined) return true;
    const anchor = url.split('#')[1];
    return anchor !== undefined && !pageAnchors(file, docs).includes(anchor);
  });
}

function pageAnchors(file: string, docs: BundledDocs): string[] {
  const mdx = docs.get(file) ?? '';
  const imports = linesOutsideCodeBlocks(mdx)
    .join('\n')
    .matchAll(/^import .+ from '(\.[^']+)'/gm);
  const imported = [...imports].map(([, specifier]) =>
    new URL(specifier, `file:///${file}`).pathname.slice(1),
  );
  return [mdx, ...imported.map((path) => docs.get(path) ?? '')].flatMap(
    anchorsOf,
  );
}

function slugOf(heading: string): string {
  return heading
    .toLowerCase()
    .replaceAll("'", '')
    .replace(/[^\p{L}\p{N}_]+/gu, '-')
    .replace(/^-|-$/g, '');
}

// コード例の `# コメント` や `import` を、見出しやページの import と取り違えないため。
function linesOutsideCodeBlocks(mdx: string): string[] {
  const lines: string[] = [];
  // 閉じる囲みは、開いた囲み以上の長さが要る（CommonMark の規則）。
  let fence: string | undefined;
  for (const line of mdx.split('\n')) {
    const marker = line.trim().match(/^`{3,}/)?.[0];
    if (fence === undefined) {
      if (marker === undefined) lines.push(line);
      else fence = marker;
    } else if (marker !== undefined && marker.length >= fence.length) {
      fence = undefined;
    }
  }
  return lines;
}
