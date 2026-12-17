export type LineRefKind = 'test-selector' | 'code-line';

export interface ChapterLineRef {
  readonly chapterSlug: string;
  readonly sourceLine: number;
  readonly filePath: string;
  readonly targetLine: number;
  readonly targetColumn?: number;
  readonly kind: LineRefKind;
  readonly expectedAction?: string;
}

export type LineRefIssueKind =
  | 'missing-file'
  | 'line-out-of-range'
  | 'blank-or-comment-line'
  | 'invalid-column'
  | 'not-a-test-declaration'
  | 'action-mismatch';

export interface LineRefIssue {
  readonly kind: LineRefIssueKind;
  readonly ref: ChapterLineRef;
  readonly detail: string;
}

const FILE_LINE_REF_PATTERN =
  /(?<![A-Za-z0-9._/-])((?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.(?:e2e\.)?m?ts):(\d+)(?::(\d+))?(?![A-Za-z0-9._/-])/g;

const TEST_DECLARATION_PATTERN =
  /^\s*test(?:\.(?:only|skip|fixme|fail|todo|setup))?\(/;

const COMMENT_OR_BLANK_PATTERN = /^\s*(?:$|\/\/|\/\*|\*)/;

const ACTION_NEEDLES: Readonly<Record<string, string>> = {
  'app.open': '.open(',
  'locator.fill': '.fill(',
  'locator.tap': '.tap(',
  'locator.waitFor': '.waitFor(',
  'expect.toBeVisible': '.toBeVisible(',
  'expect.toHaveText': '.toHaveText(',
};

const ACTION_TAG_PATTERN =
  /`(app\.open|locator\.fill|locator\.tap|locator\.waitFor|expect\.toBeVisible|expect\.toHaveText)`|\b(locator\.fill|locator\.tap|locator\.waitFor|app\.open)\b/;

function classifyRefKind(lineText: string, matchedText: string): LineRefKind {
  const escaped = matchedText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (
    new RegExp(`\\be2e\\s+run\\b[^\\n]*${escaped}`).test(lineText) ||
    new RegExp(`\\btest\\s*:\\s*["']${escaped}["']`).test(lineText) ||
    new RegExp(`\\bFailed\\b[^\\n]*${escaped}\\s*>`).test(lineText)
  ) {
    return 'test-selector';
  }
  return 'code-line';
}

function detectExpectedAction(
  lineText: string,
  refIndex: number,
  kind: LineRefKind,
): string | undefined {
  if (kind !== 'code-line') return undefined;
  const before = lineText.slice(0, refIndex);
  const match = before.match(ACTION_TAG_PATTERN);
  return match?.[1] ?? match?.[2];
}

export function extractChapterLineRefs(
  chapterSlug: string,
  source: string,
): ChapterLineRef[] {
  const refs: ChapterLineRef[] = [];
  const lines = source.split(/\r?\n/);

  for (const [index, lineText] of lines.entries()) {
    for (const match of lineText.matchAll(FILE_LINE_REF_PATTERN)) {
      const matchedText = match[0];
      const filePath = match[1];
      const targetLine = Number(match[2]);
      const targetColumn =
        match[3] !== undefined ? Number(match[3]) : undefined;
      const kind = classifyRefKind(lineText, matchedText);
      const expectedAction = detectExpectedAction(lineText, match.index, kind);

      refs.push({
        chapterSlug,
        sourceLine: index + 1,
        filePath,
        targetLine,
        ...(targetColumn !== undefined ? { targetColumn } : {}),
        kind,
        ...(expectedAction !== undefined ? { expectedAction } : {}),
      });
    }
  }

  return refs;
}

const FENCE_OPEN = /^(`{3,})(.*)/;
const FENCE_CLOSE = /^(`{3,})$/;

export function joinTitledAndUntitledTestBlocks(
  mdxSource: string,
  titledFilePath: string,
): string | undefined {
  const lines = mdxSource.split(/\r?\n/);
  const blocks: string[] = [];
  let openFence:
    | { readonly len: number; readonly info: string; readonly body: string[] }
    | undefined;
  let started = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!openFence) {
      const open = trimmed.match(FENCE_OPEN);
      if (!open) continue;
      openFence = {
        len: open[1].length,
        info: open[2].trim(),
        body: [],
      };
      continue;
    }

    const close = trimmed.match(FENCE_CLOSE);
    if (close && close[1].length >= openFence.len) {
      const code = openFence.body.join('\n');
      if (!started) {
        if (openFence.info.includes(`title="${titledFilePath}"`)) {
          blocks.push(code);
          started = true;
        }
      } else if (
        openFence.info === 'ts' &&
        TEST_DECLARATION_PATTERN.test(code)
      ) {
        blocks.push(code);
      }
      openFence = undefined;
      continue;
    }

    openFence.body.push(line);
  }

  return started ? blocks.join('\n\n') : undefined;
}

function resolveTargetCode(
  ref: ChapterLineRef,
  files: ReadonlyMap<string, string>,
): string | undefined {
  const direct = files.get(ref.filePath);
  if (direct !== undefined) return direct;
  if (ref.filePath.includes('/')) return undefined;

  const chapterMatch = files.get(`tests/${ref.chapterSlug}/${ref.filePath}`);
  if (chapterMatch !== undefined) return chapterMatch;

  const suffix = `/${ref.filePath}`;
  const matches = [...files.entries()].filter(([path]) =>
    path.endsWith(suffix),
  );
  return matches.length === 1 ? matches[0][1] : undefined;
}

export function verifyChapterLineRefs(
  refs: readonly ChapterLineRef[],
  files: ReadonlyMap<string, string>,
): LineRefIssue[] {
  const issues: LineRefIssue[] = [];

  for (const ref of refs) {
    const code = resolveTargetCode(ref, files);
    if (code === undefined) {
      issues.push({
        kind: 'missing-file',
        ref,
        detail: `target file "${ref.filePath}" was not found`,
      });
      continue;
    }

    const lines = code.split(/\r?\n/);
    if (ref.targetLine < 1 || ref.targetLine > lines.length) {
      issues.push({
        kind: 'line-out-of-range',
        ref,
        detail: `line ${ref.targetLine} is outside 1..${lines.length}`,
      });
      continue;
    }

    const lineText = lines[ref.targetLine - 1];
    if (COMMENT_OR_BLANK_PATTERN.test(lineText)) {
      issues.push({
        kind: 'blank-or-comment-line',
        ref,
        detail: `line ${ref.targetLine} is blank or comment-only: ${JSON.stringify(lineText)}`,
      });
      continue;
    }

    if (ref.targetColumn !== undefined) {
      if (
        ref.targetColumn < 1 ||
        ref.targetColumn > lineText.length ||
        lineText[ref.targetColumn - 1] === ' '
      ) {
        issues.push({
          kind: 'invalid-column',
          ref,
          detail: `column ${ref.targetColumn} on line ${ref.targetLine} is invalid: ${JSON.stringify(lineText)}`,
        });
        continue;
      }
    }

    if (
      ref.kind === 'test-selector' &&
      !TEST_DECLARATION_PATTERN.test(lineText)
    ) {
      issues.push({
        kind: 'not-a-test-declaration',
        ref,
        detail: `line ${ref.targetLine} is not a test(...) declaration: ${JSON.stringify(lineText)}`,
      });
      continue;
    }

    if (ref.expectedAction !== undefined) {
      const needle = ACTION_NEEDLES[ref.expectedAction];
      if (needle && !lineText.includes(needle)) {
        issues.push({
          kind: 'action-mismatch',
          ref,
          detail: `line ${ref.targetLine} does not match ${ref.expectedAction}: ${JSON.stringify(lineText)}`,
        });
      }
    }
  }

  return issues;
}
