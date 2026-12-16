import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { extractChapterTsSnippets } from './chapter-ts-snippets';
import {
  checkE2eIdioms,
  type E2eIdiomIssue,
  type E2eIdiomRule,
} from './e2e-idiom-checks';

const CHAPTERS_DIR = fileURLToPath(
  new URL('../content/chapters/', import.meta.url),
);
const SOLUTIONS_DIR = fileURLToPath(
  new URL('../../solutions/', import.meta.url),
);

// 第 08 章第 1 節の broken.e2e.ts はファイルの先頭断片で、後続の第 4 節（無題ブロック）で browser.route() を使う。
const EXPECTED_CHAPTER_EXEMPTIONS: readonly {
  readonly file: string;
  readonly rule: E2eIdiomRule;
}[] = [
  {
    file: '08-debugging:tests/08-debugging/broken.e2e.ts',
    rule: 'unused-web-test-import',
  },
];

function collectSolutionE2eFiles(dir: string, prefix = ''): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSolutionE2eFiles(full, relative));
    } else if (entry.name.endsWith('.e2e.ts') || entry.name === 'fixtures.ts') {
      results.push(relative);
    }
  }
  return results;
}

describe('e2e idiom checks on curriculum and solutions', () => {
  it('passes all titled e2e TypeScript snippets across curriculum chapters', () => {
    const chapterFiles = readdirSync(CHAPTERS_DIR)
      .filter((file) => file.endsWith('.mdx'))
      .sort();
    expect(chapterFiles.length).toBeGreaterThan(0);

    const checkedFiles: string[] = [];
    const issues: E2eIdiomIssue[] = [];

    for (const file of chapterFiles) {
      const slug = file.replace(/\.mdx$/, '');
      const source = readFileSync(join(CHAPTERS_DIR, file), 'utf8');
      const { snippets, issues: extractIssues } = extractChapterTsSnippets(
        slug,
        source,
      );
      expect(extractIssues).toEqual([]);

      for (const snippet of snippets) {
        if (
          snippet.normalizedPath.endsWith('.e2e.ts') ||
          snippet.normalizedPath.endsWith('/fixtures.ts') ||
          snippet.normalizedPath.endsWith('/signed-in-api.ts')
        ) {
          const label = `${slug}:${snippet.normalizedPath}`;
          checkedFiles.push(label);
          issues.push(...checkE2eIdioms(label, snippet.code));
        }
      }
    }

    expect(checkedFiles.length).toBeGreaterThan(0);
    expect(issues.map(({ file, rule }) => ({ file, rule }))).toEqual(
      EXPECTED_CHAPTER_EXEMPTIONS,
    );
  });

  it('passes all solution e2e test and fixture files', () => {
    const files = collectSolutionE2eFiles(SOLUTIONS_DIR);
    expect(files.length).toBeGreaterThan(0);

    const issues: E2eIdiomIssue[] = [];
    for (const relative of files) {
      const code = readFileSync(join(SOLUTIONS_DIR, relative), 'utf8');
      issues.push(...checkE2eIdioms(`solutions/${relative}`, code));
    }

    expect(issues).toEqual([]);
  });
});
