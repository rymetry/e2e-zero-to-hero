import { readdirSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  type ChapterTsSnippet,
  extractChapterTsSnippets,
  type FormattedSnippetDiagnostic,
  formatSnippetDiagnostics,
  planVirtualWorkspace,
  resolveSetupConfigFallback,
  type SnippetPlanIssue,
  type TypecheckDiagnosticInput,
} from './chapter-ts-snippets';

function toPosixPath(filePath: string): string {
  return filePath.replaceAll('\\', '/');
}

const ROOT_DIR = toPosixPath(
  fileURLToPath(new URL('../../', import.meta.url)),
).replace(/\/$/, '');
const CHAPTERS_DIR = new URL('../content/chapters/', import.meta.url);
const VIRTUAL_ROOT = posix.join(ROOT_DIR, '__chapter_ts_snippets__');
const SOLUTIONS_TSCONFIG_PATH = posix.join(ROOT_DIR, 'tsconfig.solutions.json');

// .ts として読み込むことで skipLibCheck: true でも上流の型名変更を検出する。
const VIRTUAL_MODULE_SHIMS = `declare module '@ai-sdk/google' {
  import type { ModelInstance } from '@e2e-dev/core/agent';
  export function google(modelId: string): ModelInstance;
}

declare module '@e2e-dev/github' {
  import type { Reporter } from 'e2e';
  export function github(options?: Record<string, unknown>): Reporter;
}
`;

interface ChapterSource {
  readonly slug: string;
  readonly source: string;
}

interface TypecheckResult {
  readonly snippets: readonly ChapterTsSnippet[];
  readonly issues: readonly SnippetPlanIssue[];
  readonly diagnostics: readonly FormattedSnippetDiagnostic[];
  readonly solutionsSourceFiles: readonly string[];
}

function loadSolutionsCompilerOptions(): ts.CompilerOptions {
  const readResult = ts.readConfigFile(
    SOLUTIONS_TSCONFIG_PATH,
    ts.sys.readFile,
  );
  if (readResult.error) {
    throw new Error(
      ts.flattenDiagnosticMessageText(readResult.error.messageText, '\n'),
    );
  }
  const parsed = ts.parseJsonConfigFileContent(
    { ...readResult.config, include: [], files: [] },
    ts.sys,
    ROOT_DIR,
    undefined,
    SOLUTIONS_TSCONFIG_PATH,
  );
  if (parsed.errors.length > 0) {
    throw new Error(
      parsed.errors
        .map((error) =>
          ts.flattenDiagnosticMessageText(error.messageText, '\n'),
        )
        .join('\n'),
    );
  }
  return parsed.options;
}

const COMPILER_OPTIONS = loadSolutionsCompilerOptions();
const EXTERNAL_SOURCE_FILES = new Map<string, ts.SourceFile>();

const REAL_CHAPTERS: readonly ChapterSource[] = readdirSync(CHAPTERS_DIR)
  .filter((file) => file.endsWith('.mdx'))
  .sort()
  .map((file) => ({
    slug: file.replace(/\.mdx$/, ''),
    source: readFileSync(new URL(file, CHAPTERS_DIR), 'utf8'),
  }));

function typecheckChapters(
  chapters: readonly ChapterSource[],
  shimCode = VIRTUAL_MODULE_SHIMS,
): TypecheckResult {
  const snippets: ChapterTsSnippet[] = [];
  const extractionIssues: SnippetPlanIssue[] = [];

  for (const chapter of chapters) {
    const extracted = extractChapterTsSnippets(chapter.slug, chapter.source);
    snippets.push(...extracted.snippets);
    extractionIssues.push(...extracted.issues);
  }

  const plan = planVirtualWorkspace(snippets, {
    virtualRoot: VIRTUAL_ROOT,
    shimCode,
  });

  const host = ts.createCompilerHost(COMPILER_OPTIONS, true);
  const originalFileExists = host.fileExists.bind(host);
  const originalReadFile = host.readFile.bind(host);
  const originalGetSourceFile = host.getSourceFile.bind(host);
  const originalDirectoryExists = host.directoryExists?.bind(host);
  const originalRealpath = host.realpath?.bind(host);
  const moduleResolutionCache = ts.createModuleResolutionCache(
    ROOT_DIR,
    (fileName) => host.getCanonicalFileName(fileName),
    COMPILER_OPTIONS,
  );

  const readVirtualCode = (filePath: string): string | undefined => {
    const entry = plan.files.get(toPosixPath(filePath));
    if (!entry) {
      return undefined;
    }
    return entry.kind === 'shim' ? entry.code : entry.snippet.code;
  };

  host.fileExists = (filePath) =>
    plan.files.has(toPosixPath(filePath)) || originalFileExists(filePath);

  host.readFile = (filePath) =>
    readVirtualCode(filePath) ?? originalReadFile(filePath);

  host.getSourceFile = (
    filePath,
    languageVersionOrOptions,
    onError,
    shouldCreateNewSourceFile,
  ) => {
    const normalizedPath = toPosixPath(filePath);
    const virtualCode = readVirtualCode(normalizedPath);
    if (virtualCode !== undefined) {
      return ts.createSourceFile(
        normalizedPath,
        virtualCode,
        languageVersionOrOptions,
        true,
      );
    }
    if (!shouldCreateNewSourceFile) {
      const cached = EXTERNAL_SOURCE_FILES.get(normalizedPath);
      if (cached) {
        return cached;
      }
    }
    const sourceFile = originalGetSourceFile(
      filePath,
      languageVersionOrOptions,
      onError,
      shouldCreateNewSourceFile,
    );
    if (sourceFile && !shouldCreateNewSourceFile) {
      EXTERNAL_SOURCE_FILES.set(normalizedPath, sourceFile);
    }
    return sourceFile;
  };

  host.directoryExists = (directoryPath) =>
    plan.directories.has(toPosixPath(directoryPath)) ||
    (originalDirectoryExists ? originalDirectoryExists(directoryPath) : false);

  if (originalRealpath) {
    host.realpath = (targetPath) => {
      const normalizedPath = toPosixPath(targetPath);
      if (
        plan.files.has(normalizedPath) ||
        plan.directories.has(normalizedPath)
      ) {
        return normalizedPath;
      }
      return originalRealpath(targetPath);
    };
  }

  host.resolveModuleNameLiterals = (
    moduleLiterals,
    containingFile,
    redirectedReference,
    options,
    containingSourceFile,
  ) => {
    const normalizedContaining = toPosixPath(containingFile);
    return moduleLiterals.map((literal) => {
      const resolved = ts.resolveModuleName(
        literal.text,
        normalizedContaining,
        options,
        host,
        moduleResolutionCache,
        redirectedReference,
        ts.getModeForUsageLocation(containingSourceFile, literal, options),
      );
      if (resolved.resolvedModule) {
        return resolved;
      }

      const fallbackPath = resolveSetupConfigFallback(
        normalizedContaining,
        literal.text,
        VIRTUAL_ROOT,
        plan.setupConfigPath,
      );
      if (!fallbackPath) {
        return resolved;
      }

      return {
        resolvedModule: {
          resolvedFileName: fallbackPath,
          extension: ts.Extension.Ts,
          isExternalLibraryImport: false,
        },
      };
    });
  };

  const program = ts.createProgram(plan.rootNames, COMPILER_OPTIONS, host);
  const solutionsPrefix = `${posix.join(ROOT_DIR, 'solutions')}/`;
  const solutionsSourceFiles = program
    .getSourceFiles()
    .map((sourceFile) => toPosixPath(sourceFile.fileName))
    .filter((filePath) => filePath.startsWith(solutionsPrefix));

  const diagnosticInputs: TypecheckDiagnosticInput[] = ts
    .getPreEmitDiagnostics(program)
    .map((diagnostic) => {
      const message = ts.flattenDiagnosticMessageText(
        diagnostic.messageText,
        '\n',
      );
      if (!diagnostic.file) {
        return { code: diagnostic.code, message };
      }
      const filePath = toPosixPath(diagnostic.file.fileName);
      if (diagnostic.start === undefined) {
        return { code: diagnostic.code, message, filePath };
      }
      const { line, character } = diagnostic.file.getLineAndCharacterOfPosition(
        diagnostic.start,
      );
      return { code: diagnostic.code, message, filePath, line, character };
    });

  return {
    snippets,
    issues: [...extractionIssues, ...plan.issues],
    diagnostics: formatSnippetDiagnostics(diagnosticInputs, plan.files),
    solutionsSourceFiles,
  };
}

function chapterBySlug(slug: string): ChapterSource {
  const found = REAL_CHAPTERS.find((chapter) => chapter.slug === slug);
  if (!found) {
    throw new Error(`Chapter not found: ${slug}`);
  }
  return found;
}

describe('chapter TypeScript snippet typechecking', () => {
  it('passes strict typechecking for all titled TypeScript snippets across curriculum chapters without loading solutions/', () => {
    const result = typecheckChapters(REAL_CHAPTERS);

    expect(result.snippets.length).toBeGreaterThan(0);
    expect(
      result.snippets.some(
        (snippet) =>
          snippet.chapterSlug === 'setup' &&
          snippet.normalizedPath === 'e2e.config.ts',
      ),
    ).toBe(true);
    expect(
      result.snippets.some(
        (snippet) =>
          snippet.chapterSlug === '16-core-and-multi-session' &&
          snippet.normalizedPath === 'scripts/core-agent.ts',
      ),
    ).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.solutionsSourceFiles).toEqual([]);
    expect(result.diagnostics).toEqual([]);
  });

  it.each([
    { label: 'LF', lineEnding: '\n' },
    { label: 'CRLF', lineEnding: '\r\n' },
  ])(
    'reports TS2339 with the exact MDX line number when injecting an invalid property into chapter 16 ($label)',
    ({ lineEnding }) => {
      const chapter16 = chapterBySlug('16-core-and-multi-session');
      const targetExpression = "step.cache?.mode === 'self-finalized'";
      expect(chapter16.source).toContain(targetExpression);

      const expectedLine =
        chapter16.source
          .split(/\r?\n/)
          .findIndex((line) => line.includes(targetExpression)) + 1;
      expect(expectedLine).toBeGreaterThan(0);

      const mutatedSource = chapter16.source
        .replace(targetExpression, 'step.cache?.replayed')
        .replace(/\r?\n/g, lineEnding);

      const result = typecheckChapters([
        { slug: chapter16.slug, source: mutatedSource },
      ]);

      expect(result.issues).toEqual([]);
      expect(result.diagnostics).toHaveLength(1);
      expect(result.diagnostics[0]).toMatchObject({
        code: 'TS2339',
        chapter: '16-core-and-multi-session',
        file: 'scripts/core-agent.ts',
        line: expectedLine,
      });
      expect(result.diagnostics[0].text).toContain(
        `16-core-and-multi-session (scripts/core-agent.ts:${expectedLine}:`,
      );
      expect(result.diagnostics[0].text).toContain('[TS2339]');
    },
  );

  it('catches call-site type mismatches against virtual module shims and upstream type renames inside __shims__.ts', () => {
    const callSiteResult = typecheckChapters([
      {
        slug: 'synthetic-shims',
        source: [
          '```ts title="bad-google.ts"',
          "import { google } from '@ai-sdk/google';",
          'export const model = google(12345);',
          '```',
          '',
          '```ts title="bad-github.ts"',
          "import { github } from '@e2e-dev/github';",
          'export const missing = github().nonExistent;',
          '```',
        ].join('\n'),
      },
    ]);

    expect(callSiteResult.issues).toEqual([]);
    expect(
      callSiteResult.diagnostics.map(({ code, chapter, file, line }) => ({
        code,
        chapter,
        file,
        line,
      })),
    ).toEqual([
      {
        code: 'TS2339',
        chapter: 'synthetic-shims',
        file: 'bad-github.ts',
        line: 8,
      },
      {
        code: 'TS2345',
        chapter: 'synthetic-shims',
        file: 'bad-google.ts',
        line: 3,
      },
    ]);

    const brokenShim = VIRTUAL_MODULE_SHIMS.replaceAll(
      'ModelInstance',
      'NonExistentModelType',
    ).replaceAll('Reporter', 'NonExistentReporterType');
    const shimRenameResult = typecheckChapters([], brokenShim);

    expect(shimRenameResult.issues).toEqual([]);
    expect(
      shimRenameResult.diagnostics.map(({ code, chapter, file, line }) => ({
        code,
        chapter,
        file,
        line,
      })),
    ).toEqual([
      {
        code: 'TS2305',
        chapter: '__shims__',
        file: '__shims__.ts',
        line: 2,
      },
      {
        code: 'TS2305',
        chapter: '__shims__',
        file: '__shims__.ts',
        line: 7,
      },
    ]);
  });

  it('resolves chapter 12 ./e2e.config via setup fallback while keeping chapter-local e2e.config.ts namespaces isolated', () => {
    const setupChapter = chapterBySlug('setup');
    const ciChapter = chapterBySlug('12-ci-and-reporters');

    const brokenSetupSource = setupChapter.source.replace(
      /export default defineConfig\(\{[\s\S]*?\n\}\);/,
      "export default { targets: 'invalid' as const };",
    );
    expect(brokenSetupSource).not.toBe(setupChapter.source);

    const fallbackFailure = typecheckChapters([
      { slug: setupChapter.slug, source: brokenSetupSource },
      ciChapter,
    ]);

    expect(fallbackFailure.issues).toEqual([]);
    expect(fallbackFailure.diagnostics).toHaveLength(1);
    expect(fallbackFailure.diagnostics[0]).toMatchObject({
      code: 'TS2345',
      chapter: '12-ci-and-reporters',
      file: 'my-e2e-hands-on/e2e.merge.config.ts',
    });

    const syntheticChapterValid: ChapterSource = {
      slug: '99-local-config',
      source: [
        '```ts title="e2e.config.ts"',
        "import { web } from '@e2e-dev/web';",
        "import { defineConfig } from 'e2e';",
        "export const marker = 'local' as const;",
        "export default defineConfig({ tests: ['tests/**/*.e2e.ts'], targets: [{ engine: web(), app: { url: 'http://localhost:3000' } }] });",
        '```',
        '',
        '```ts title="e2e.merge.config.ts"',
        "import { github } from '@e2e-dev/github';",
        "import { defineConfig } from 'e2e';",
        "import base, { marker } from './e2e.config';",
        "export const check: 'local' = marker;",
        'export default defineConfig({ ...base, reporters: [github()] });',
        '```',
      ].join('\n'),
    };

    const isolatedCoexistence = typecheckChapters([
      setupChapter,
      ciChapter,
      syntheticChapterValid,
    ]);
    expect(isolatedCoexistence.issues).toEqual([]);
    expect(isolatedCoexistence.diagnostics).toEqual([]);

    const syntheticChapterBroken: ChapterSource = {
      slug: '99-local-config',
      source: syntheticChapterValid.source.replace(
        "export const marker = 'local' as const;",
        'export const marker = 123 as const;',
      ),
    };

    const isolatedFailure = typecheckChapters([
      setupChapter,
      ciChapter,
      syntheticChapterBroken,
    ]);
    expect(isolatedFailure.issues).toEqual([]);
    expect(isolatedFailure.diagnostics).toHaveLength(1);
    expect(isolatedFailure.diagnostics[0]).toMatchObject({
      code: 'TS2322',
      chapter: '99-local-config',
      file: 'e2e.merge.config.ts',
      line: 12,
    });
  });
});
