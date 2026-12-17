import { posix } from 'node:path';

export interface Node22Issue {
  readonly line: number;
  readonly kind: 'unqualified' | 'stale-version';
  readonly version: string;
}

export interface InternalLinkRef {
  readonly line: number;
  readonly path: string;
  readonly hash: string;
}

const FRONTMATTER_BLOCK = /^---\r?\n((?:[\s\S]*?\r?\n)??)---(?=\r?\n|$)/;
const NODE_22_FLOOR_IN_ENGINES = /\b(22\.\d+\.\d+)\b/;
const NODE_22_VERSION_PATTERN = /(?<![\d.])(22\.\d+\.\d+)(?![\d.])/g;
const SENTENCE_BREAK_PATTERN =
  /。|\.\s|\r?\n[ \t]*\r?\n|\r?\n[ \t]*(?:[-*+|#]|\/\/)/g;
const NODE_22_QUALIFIER = /22 系|Node\.js\s+22(?![.\d])/;

const MARKDOWN_INTERNAL_LINK = /\]\(((?:\/|#)[^)\s]*)\)/g;
const HTML_INTERNAL_HREF = /<(?:a|link)\b[^>]*?\shref="((?:\/|#)[^"]*)"/g;
const HTML_ID_ATTR = /\bid="([^"]+)"/g;
const ASTRO_COMMENTS = /\{\/\*[\s\S]*?\*\/\}|<!--[\s\S]*?-->/g;
const ASTRO_RELATIVE_IMPORT = /\bfrom\s+['"](\.\.?\/[^'"]+\.astro)['"]/g;

function lineNumberAt(source: string, index: number): number {
  return source.slice(0, index).split('\n').length;
}

export function parseNode22FloorVersion(
  enginesNode: string,
): string | undefined {
  return NODE_22_FLOOR_IN_ENGINES.exec(enginesNode)?.[1];
}

function localSentencePrefix(source: string, from: number, to: number): string {
  const segment = source.slice(from, to);
  let start = 0;
  for (const match of segment.matchAll(SENTENCE_BREAK_PATTERN)) {
    start = match.index + match[0].length;
  }
  return segment.slice(start);
}

export function findNode22Issues(
  source: string,
  expectedFloor: string,
): Node22Issue[] {
  const issues: Node22Issue[] = [];
  let prevEnd = 0;
  for (const match of source.matchAll(NODE_22_VERSION_PATTERN)) {
    const version = match[1];
    const line = lineNumberAt(source, match.index);
    const matchEnd = match.index + match[0].length;
    if (version !== expectedFloor) {
      issues.push({ line, kind: 'stale-version', version });
      prevEnd = matchEnd;
      continue;
    }
    if (source[match.index - 1] === '^') {
      prevEnd = matchEnd;
      continue;
    }
    const prefix = localSentencePrefix(source, prevEnd, match.index);
    if (!NODE_22_QUALIFIER.test(prefix)) {
      issues.push({ line, kind: 'unqualified', version });
    }
    prevEnd = matchEnd;
  }
  return issues;
}

function stripFrontmatterPreservingLines(source: string): string {
  return source.replace(FRONTMATTER_BLOCK, (match) =>
    '\n'.repeat(match.split('\n').length - 1),
  );
}

function maskAstroComments(template: string): string {
  return template.replace(ASTRO_COMMENTS, (match) =>
    '\n'.repeat(match.split('\n').length - 1),
  );
}

function linesOutsideFences(mdx: string): string[] {
  const body = stripFrontmatterPreservingLines(mdx);
  const result: string[] = [];
  let fence: { readonly ch: string; readonly len: number } | undefined;

  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim();
    const marker = trimmed.match(/^(`{3,}|~{3,})/)?.[1];
    if (!fence) {
      if (marker !== undefined) {
        fence = { ch: marker[0], len: marker.length };
        result.push('');
      } else {
        result.push(line);
      }
    } else {
      if (
        marker !== undefined &&
        marker[0] === fence.ch &&
        marker.length >= fence.len &&
        trimmed.length === marker.length
      ) {
        fence = undefined;
      }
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

export function extractInternalLinks(
  kind: 'mdx' | 'astro',
  source: string,
): InternalLinkRef[] {
  const refs: InternalLinkRef[] = [];
  if (kind === 'mdx') {
    for (const [index, rawLine] of linesOutsideFences(source).entries()) {
      const line = rawLine.replace(/`[^`]*`/g, '');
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
  const bodyStartLine = lineNumberAt(source, templateStart);
  const template = maskAstroComments(source.slice(templateStart));
  for (const match of template.matchAll(HTML_INTERNAL_HREF)) {
    const line = bodyStartLine + lineNumberAt(template, match.index) - 1;
    refs.push({ line, ...splitPathAndHash(match[1]) });
  }
  return refs;
}

export function astroHeadingSlug(heading: string): string {
  return heading
    .trim()
    .replace(/\s+#+$/, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}_ -]/gu, '')
    .replace(/ /g, '-');
}

export function markdownHeadingIds(mdx: string): Set<string> {
  const ids = new Set<string>();
  const occurrences = new Map<string, number>();

  for (const line of linesOutsideFences(mdx)) {
    const heading = line.match(/^#{1,6}\s(.+)/)?.[1];
    if (heading !== undefined) {
      const originalSlug = astroHeadingSlug(heading);
      let result = originalSlug;
      while (occurrences.has(result)) {
        const next = (occurrences.get(originalSlug) ?? 0) + 1;
        occurrences.set(originalSlug, next);
        result = `${originalSlug}-${next}`;
      }
      occurrences.set(result, 0);
      ids.add(result);
    }

    for (const match of line.matchAll(HTML_ID_ATTR)) {
      ids.add(match[1]);
    }
  }

  return ids;
}

export function astroElementIds(astroSource: string): Set<string> {
  const fmMatch = astroSource.match(FRONTMATTER_BLOCK);
  const template = maskAstroComments(
    fmMatch ? astroSource.slice(fmMatch[0].length) : astroSource,
  );
  return new Set([...template.matchAll(HTML_ID_ATTR)].map((match) => match[1]));
}

export function collectTransitiveAstroIds(
  entryPath: string,
  astroSources: ReadonlyMap<string, string>,
): Set<string> {
  const ids = new Set<string>();
  const visited = new Set<string>();
  const queue = [entryPath];

  while (queue.length > 0) {
    const current = queue.pop();
    if (!current || visited.has(current)) continue;
    visited.add(current);

    const source = astroSources.get(current);
    if (source === undefined) continue;

    for (const id of astroElementIds(source)) {
      ids.add(id);
    }

    const frontmatter = source.match(FRONTMATTER_BLOCK)?.[1];
    if (!frontmatter) continue;

    for (const match of frontmatter.matchAll(ASTRO_RELATIVE_IMPORT)) {
      const resolved = posix.normalize(
        posix.join(posix.dirname(current), match[1]),
      );
      queue.push(resolved);
    }
  }

  return ids;
}

export function astroPageRoute(relativePagePath: string): string | undefined {
  if (!relativePagePath.endsWith('.astro')) return undefined;
  if (relativePagePath === '404.astro' || relativePagePath.includes('[')) {
    return undefined;
  }
  const withoutExt = relativePagePath.slice(0, -'.astro'.length);
  if (withoutExt === 'index') return '/';
  if (withoutExt.endsWith('/index')) {
    return `/${withoutExt.slice(0, -'/index'.length)}/`;
  }
  return `/${withoutExt}/`;
}
