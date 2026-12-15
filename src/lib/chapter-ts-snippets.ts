import { posix } from 'node:path';

export interface ChapterTsSnippet {
  readonly chapterSlug: string;
  readonly rawTitle: string;
  readonly normalizedPath: string;
  readonly bodyStartLine: number;
  readonly code: string;
}

export type SnippetPlanIssue =
  | {
      readonly kind: 'invalid-title';
      readonly chapterSlug: string;
      readonly rawTitle: string;
      readonly fenceLine: number;
    }
  | {
      readonly kind: 'duplicate-file';
      readonly chapterSlug: string;
      readonly rawTitle: string;
      readonly normalizedPath: string;
      readonly firstLine: number;
      readonly duplicateLine: number;
    };

export interface ExtractChapterTsSnippetsResult {
  readonly snippets: readonly ChapterTsSnippet[];
  readonly issues: readonly SnippetPlanIssue[];
}

export type VirtualFileEntry =
  | { readonly kind: 'shim'; readonly code: string }
  | { readonly kind: 'snippet'; readonly snippet: ChapterTsSnippet };

export interface PlanVirtualWorkspaceOptions {
  readonly virtualRoot: string;
  readonly shimCode: string;
  readonly shimFileName?: string;
}

export interface VirtualWorkspacePlan {
  readonly rootNames: readonly string[];
  readonly files: ReadonlyMap<string, VirtualFileEntry>;
  readonly directories: ReadonlySet<string>;
  readonly setupConfigPath: string | undefined;
  readonly issues: readonly SnippetPlanIssue[];
}

export interface TypecheckDiagnosticInput {
  readonly code: number;
  readonly message: string;
  readonly filePath?: string;
  readonly line?: number;
  readonly character?: number;
}

export interface FormattedSnippetDiagnostic {
  readonly code: string;
  readonly chapter: string;
  readonly file: string;
  readonly line?: number;
  readonly column?: number;
  readonly message: string;
  readonly text: string;
}

type ScannerState =
  | { readonly kind: 'text' }
  | { readonly kind: 'comment' }
  | {
      readonly kind: 'fence';
      readonly char: '`' | '~';
      readonly length: number;
      readonly fenceLine: number;
      readonly info: string;
      readonly bodyLines: string[];
    };

const OPENING_FENCE = /^[ \t]*(`{3,}|~{3,})(.*)/;
const CLOSING_FENCE = /^[ \t]*(`{3,}|~{3,})[ \t]*$/;
const TS_LANGUAGES = new Set(['ts', 'typescript', 'mts']);
const FENCE_INFO_WITH_META = /(\S+)\s(.+)/;
const DELIMITED_META_OPTION =
  /(?:^|\s)(?:([^\s'"/{=]+)\s*=\s*)?(?:'((?:[^\\]|\\.)*?)'|"((?:[^\\]|\\.)*?)"|\/((?:[^\\]|\\.)*?)\/|\{((?:[^\\]|\\.)*?)\})(?=\s|$)/g;
const SIMPLE_META_OPTION = /([^\s=]+)\s*=\s*(\S+)/g;
const LEADING_PROJECT_PREFIX = 'my-e2e-hands-on/';
const VALID_TS_FILENAME = /.\.m?ts$/;
const DEFAULT_SHIM_FILE_NAME = '__shims__.ts';
const SETUP_CHAPTER_SLUG = 'setup';
const SETUP_CONFIG_FILE = 'e2e.config.ts';
const SETUP_CONFIG_TARGETS = new Set([
  'e2e.config',
  'e2e.config.ts',
  'e2e.config.mts',
]);

function parseOpeningFence(line: string):
  | {
      readonly char: '`' | '~';
      readonly length: number;
      readonly info: string;
    }
  | undefined {
  const match = OPENING_FENCE.exec(line);
  if (!match) {
    return undefined;
  }
  const marker = match[1];
  const info = match[2];
  const char = marker[0] as '`' | '~';
  // CommonMark 4.5: バッククォートフェンスの info string にはバッククォートを含められない。
  if (char === '`' && info.includes('`')) {
    return undefined;
  }
  return { char, length: marker.length, info };
}

function isClosingFence(
  line: string,
  openChar: '`' | '~',
  openLength: number,
): boolean {
  const match = CLOSING_FENCE.exec(line);
  if (!match) {
    return false;
  }
  const marker = match[1];
  return marker[0] === openChar && marker.length >= openLength;
}

function scanMdxCommentState(line: string, inComment: boolean): boolean {
  let active = inComment;
  let cursor = 0;

  while (true) {
    if (active) {
      const closeIndex = line.indexOf('*/}', cursor);
      if (closeIndex === -1) {
        return true;
      }
      cursor = closeIndex + 3;
      active = false;
    } else {
      const openIndex = line.indexOf('{/*', cursor);
      if (openIndex === -1) {
        return false;
      }
      cursor = openIndex + 3;
      active = true;
    }
  }
}

// Expressive Code の MetaOptions.getString('title') と同じ規則で最後の文字列値を取る。
function parseTitleOption(meta: string): string | undefined {
  const titleOptions: { readonly index: number; readonly value: string }[] = [];
  let remaining = meta;

  for (const match of meta.matchAll(DELIMITED_META_OPTION)) {
    const [fullMatch, key, singleQuoted, doubleQuoted] = match;
    const index = match.index;
    remaining =
      remaining.slice(0, index) +
      ' '.repeat(fullMatch.length) +
      remaining.slice(index + fullMatch.length);

    if (key?.toLowerCase() !== 'title') {
      continue;
    }
    if (singleQuoted !== undefined) {
      titleOptions.push({
        index,
        value: singleQuoted.replace(/\\(\\|')/g, '$1'),
      });
    } else if (doubleQuoted !== undefined) {
      titleOptions.push({
        index,
        value: doubleQuoted.replace(/\\(\\|")/g, '$1'),
      });
    }
  }

  for (const match of remaining.matchAll(SIMPLE_META_OPTION)) {
    const [, key, value] = match;
    if (
      key.toLowerCase() !== 'title' ||
      value === 'true' ||
      value === 'false'
    ) {
      continue;
    }
    titleOptions.push({ index: match.index, value });
  }

  titleOptions.sort((a, b) => a.index - b.index);
  return titleOptions.at(-1)?.value;
}

function normalizeSnippetPath(rawTitle: string): string | undefined {
  if (rawTitle.includes('\\')) {
    return undefined;
  }
  const segments = rawTitle.split('/');
  if (
    segments.some(
      (segment) =>
        segment === '' ||
        segment === '.' ||
        segment === '..' ||
        segment.trim() !== segment,
    )
  ) {
    return undefined;
  }
  const fileName = segments[segments.length - 1];
  if (!VALID_TS_FILENAME.test(fileName)) {
    return undefined;
  }
  return rawTitle.startsWith(LEADING_PROJECT_PREFIX)
    ? rawTitle.slice(LEADING_PROJECT_PREFIX.length)
    : rawTitle;
}

export function extractChapterTsSnippets(
  chapterSlug: string,
  mdxSource: string,
): ExtractChapterTsSnippetsResult {
  const snippets: ChapterTsSnippet[] = [];
  const issues: SnippetPlanIssue[] = [];
  const lines = mdxSource.split(/\r?\n/);
  let state: ScannerState = { kind: 'text' };

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex];
    const lineNumber = lineIndex + 1;

    if (state.kind === 'fence') {
      if (isClosingFence(line, state.char, state.length)) {
        const infoMatch = FENCE_INFO_WITH_META.exec(state.info);
        if (infoMatch && TS_LANGUAGES.has(infoMatch[1].toLowerCase())) {
          const rawTitle = parseTitleOption(infoMatch[2]);
          if (rawTitle !== undefined) {
            const normalizedPath = normalizeSnippetPath(rawTitle);
            if (normalizedPath === undefined) {
              issues.push({
                kind: 'invalid-title',
                chapterSlug,
                rawTitle,
                fenceLine: state.fenceLine,
              });
            } else {
              snippets.push({
                chapterSlug,
                rawTitle,
                normalizedPath,
                bodyStartLine: state.fenceLine + 1,
                code: state.bodyLines.join('\n'),
              });
            }
          }
        }
        state = { kind: 'text' };
      } else {
        state.bodyLines.push(line);
      }
      continue;
    }

    if (state.kind === 'comment') {
      if (!scanMdxCommentState(line, true)) {
        state = { kind: 'text' };
      }
      continue;
    }

    const openingFence = parseOpeningFence(line);
    if (openingFence) {
      state = {
        kind: 'fence',
        char: openingFence.char,
        length: openingFence.length,
        fenceLine: lineNumber,
        info: openingFence.info,
        bodyLines: [],
      };
      continue;
    }

    if (scanMdxCommentState(line, false)) {
      state = { kind: 'comment' };
    }
  }

  return { snippets, issues };
}

function normalizeVirtualRoot(virtualRoot: string): string {
  const normalized = posix.normalize(virtualRoot);
  return normalized.endsWith('/') ? normalized.slice(0, -1) : normalized;
}

function addVirtualDirectories(
  directories: Set<string>,
  filePath: string,
  virtualRoot: string,
): void {
  directories.add(virtualRoot);
  const prefix = `${virtualRoot}/`;
  for (
    let current = posix.dirname(filePath);
    current.startsWith(prefix);
    current = posix.dirname(current)
  ) {
    directories.add(current);
  }
}

export function planVirtualWorkspace(
  snippets: readonly ChapterTsSnippet[],
  options: PlanVirtualWorkspaceOptions,
): VirtualWorkspacePlan {
  const root = normalizeVirtualRoot(options.virtualRoot);
  const shimFileName = options.shimFileName ?? DEFAULT_SHIM_FILE_NAME;
  const shimPath = posix.join(root, shimFileName);
  const files = new Map<string, VirtualFileEntry>([
    [shimPath, { kind: 'shim', code: options.shimCode }],
  ]);
  const directories = new Set<string>();
  addVirtualDirectories(directories, shimPath, root);

  const rootNames: string[] = [shimPath];
  const issues: SnippetPlanIssue[] = [];
  let setupConfigPath: string | undefined;

  for (const snippet of snippets) {
    const virtualPath = posix.join(
      root,
      snippet.chapterSlug,
      snippet.normalizedPath,
    );
    const existing = files.get(virtualPath);
    if (existing?.kind === 'snippet') {
      issues.push({
        kind: 'duplicate-file',
        chapterSlug: snippet.chapterSlug,
        rawTitle: snippet.rawTitle,
        normalizedPath: snippet.normalizedPath,
        firstLine: existing.snippet.bodyStartLine,
        duplicateLine: snippet.bodyStartLine,
      });
      continue;
    }

    files.set(virtualPath, { kind: 'snippet', snippet });
    rootNames.push(virtualPath);
    addVirtualDirectories(directories, virtualPath, root);

    if (
      snippet.chapterSlug === SETUP_CHAPTER_SLUG &&
      snippet.normalizedPath === SETUP_CONFIG_FILE
    ) {
      setupConfigPath = virtualPath;
    }
  }

  return { rootNames, files, directories, setupConfigPath, issues };
}

export function resolveSetupConfigFallback(
  containingFile: string,
  specifier: string,
  virtualRoot: string,
  setupConfigPath: string | undefined,
): string | undefined {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
    return undefined;
  }

  const root = normalizeVirtualRoot(virtualRoot);
  const rootPrefix = `${root}/`;
  const normalizedContaining = posix.normalize(containingFile);
  if (!normalizedContaining.startsWith(rootPrefix)) {
    return undefined;
  }

  const relativeContaining = normalizedContaining.slice(rootPrefix.length);
  const slashIndex = relativeContaining.indexOf('/');
  if (slashIndex === -1) {
    return undefined;
  }

  const chapterSlug = relativeContaining.slice(0, slashIndex);
  if (chapterSlug === SETUP_CHAPTER_SLUG) {
    return undefined;
  }

  const chapterRoot = `${rootPrefix}${chapterSlug}/`;
  const resolvedTarget = posix.join(
    posix.dirname(normalizedContaining),
    specifier,
  );
  if (!resolvedTarget.startsWith(chapterRoot)) {
    return undefined;
  }

  const chapterRelativeTarget = resolvedTarget.slice(chapterRoot.length);
  return SETUP_CONFIG_TARGETS.has(chapterRelativeTarget)
    ? setupConfigPath
    : undefined;
}

function formatDiagnosticLocation(
  file: string,
  line: number | undefined,
  column: number | undefined,
): string {
  if (file === '') {
    return '';
  }
  if (line === undefined) {
    return file;
  }
  return column !== undefined ? `${file}:${line}:${column}` : `${file}:${line}`;
}

export function formatSnippetDiagnostics(
  diagnostics: readonly TypecheckDiagnosticInput[],
  files: ReadonlyMap<string, VirtualFileEntry>,
): FormattedSnippetDiagnostic[] {
  return diagnostics.map((input) => {
    const code = `TS${input.code}`;
    const column =
      input.character !== undefined ? input.character + 1 : undefined;

    let chapter: string;
    let file: string;
    let lineOffset = 1;

    if (input.filePath === undefined) {
      chapter = '<global>';
      file = '';
    } else {
      const entry = files.get(input.filePath);
      if (entry?.kind === 'snippet') {
        chapter = entry.snippet.chapterSlug;
        file = entry.snippet.rawTitle;
        lineOffset = entry.snippet.bodyStartLine;
      } else if (entry?.kind === 'shim') {
        chapter = '__shims__';
        file = posix.basename(input.filePath);
      } else {
        chapter = '<external>';
        file = input.filePath;
      }
    }

    const line = input.line !== undefined ? lineOffset + input.line : undefined;
    const location = formatDiagnosticLocation(file, line, column);
    const text =
      location !== ''
        ? `${chapter} (${location}) [${code}]: ${input.message}`
        : `${chapter} [${code}]: ${input.message}`;

    return {
      code,
      chapter,
      file,
      ...(line !== undefined ? { line } : {}),
      ...(column !== undefined ? { column } : {}),
      message: input.message,
      text,
    };
  });
}
