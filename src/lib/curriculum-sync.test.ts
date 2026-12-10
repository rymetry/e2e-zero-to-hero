import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type ChapterPart,
  PART_2_PREVIEW,
  sortChapters,
} from './chapter-utils';

const CHAPTERS_DIR = new URL('../content/chapters/', import.meta.url);

function frontmatterValue(source: string, key: string): string {
  const frontmatter = source.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
  const match = frontmatter.match(
    new RegExp(`^${key}:\\s*(["']?)(.*)\\1\\s*$`, 'm'),
  );
  if (!match) throw new Error(`frontmatter has no ${key}`);
  return match[2];
}

const CHAPTERS = readdirSync(CHAPTERS_DIR)
  .filter((file) => file.endsWith('.mdx'))
  .map((file) => {
    const source = readFileSync(new URL(file, CHAPTERS_DIR), 'utf8');
    return {
      order: Number(frontmatterValue(source, 'order')),
      part: frontmatterValue(source, 'part') as ChapterPart,
      chapterNumber: frontmatterValue(source, 'chapterNumber'),
    };
  });

const PART_1_NUMBERS = CHAPTERS.filter(({ part }) => part === 'part-1').map(
  ({ chapterNumber }) => Number(chapterNumber),
);

describe('chapter order', () => {
  it('gives every chapter its own order', () => {
    expect(CHAPTERS.length).toBeGreaterThan(0);
    const orders = CHAPTERS.map(({ order }) => order);
    expect(
      orders.filter((order, index) => orders.indexOf(order) !== index),
    ).toEqual([]);
  });

  it('leads from the setup page through Part 1 to the appendices', () => {
    const parts = sortChapters(CHAPTERS).map(({ part }) => part);
    const sections = parts.filter((part, index) => part !== parts[index - 1]);
    expect(sections).toEqual<ChapterPart[]>(['setup', 'part-1', 'appendix']);
  });

  it('walks Part 1 by chapter number from 00 without gaps', () => {
    const numbers = sortChapters(CHAPTERS)
      .filter(({ part }) => part === 'part-1')
      .map(({ chapterNumber }) => Number(chapterNumber));
    expect(numbers.length).toBeGreaterThan(0);
    expect(numbers).toEqual(numbers.map((_, index) => index));
  });
});

describe('PART_2_PREVIEW', () => {
  it('numbers each previewed chapter after the last published Part 1 chapter, once each in ascending order, with a title', () => {
    expect(PART_2_PREVIEW.length).toBeGreaterThan(0);
    expect(PART_1_NUMBERS.length).toBeGreaterThan(0);
    const lastPublished = Math.max(...PART_1_NUMBERS);
    const numbers = PART_2_PREVIEW.map(({ chapterNumber }) =>
      Number(chapterNumber),
    );

    expect(numbers.filter((number) => !(number > lastPublished))).toEqual([]);
    expect(numbers).toEqual([...new Set(numbers)].sort((a, b) => a - b));
    for (const { title } of PART_2_PREVIEW) {
      expect(title.trim()).not.toBe('');
    }
  });
});

describe('connection guidance', () => {
  const LOCAL_SANDBOX_NOTICE =
    '第 15 章の実習にはローカルの Testing Sandbox が必要です。';

  it.each([
    'src/content/chapters/setup.mdx',
    'src/pages/index.astro',
    'README.md',
  ])(
    'tells readers of %s that chapter 15 needs the local Testing Sandbox',
    (path) => {
      const text = readFileSync(
        new URL(`../../${path}`, import.meta.url),
        'utf8',
      );
      expect(text).toContain(LOCAL_SANDBOX_NOTICE);
    },
  );
});
