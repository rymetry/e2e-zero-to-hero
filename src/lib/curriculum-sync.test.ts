import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type ChapterPart,
  filterChapters,
  type ModelRequirement,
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
      slug: file.replace(/\.mdx$/, ''),
      order: Number(frontmatterValue(source, 'order')),
      part: frontmatterValue(source, 'part') as ChapterPart,
      chapterNumber: frontmatterValue(source, 'chapterNumber'),
      modelRequirement: frontmatterValue(
        source,
        'modelRequirement',
      ) as ModelRequirement,
      source,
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

describe('no-model learning path and filter consistency', () => {
  const CHAPTERS_BY_SLUG = new Map(CHAPTERS.map((ch) => [ch.slug, ch]));

  function extractSection(source: string, heading: string): string {
    const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = source.match(
      new RegExp(`^## ${escaped}\\r?\\n([\\s\\S]*?)(?=^## |$)`, 'm'),
    );
    return match?.[1] ?? '';
  }

  function extractChapterSlugs(text: string): string[] {
    return [...text.matchAll(/\/chapters\/([a-z0-9-]+)\//g)].map(
      (match) => match[1],
    );
  }

  it('classifies real chapters consistently across no-model and uses-model filters', () => {
    const sorted = sortChapters(CHAPTERS);
    const noModel = filterChapters(sorted, 'no-model', new Set());
    const usesModel = filterChapters(sorted, 'uses-model', new Set());

    expect(noModel.length).toBeGreaterThan(0);
    expect(usesModel.length).toBeGreaterThan(0);
    expect(noModel.map((ch) => ch.slug)).toEqual(
      sorted
        .filter(
          (ch) =>
            ch.modelRequirement === 'none' ||
            ch.modelRequirement === 'optional',
        )
        .map((ch) => ch.slug),
    );
    expect(usesModel.map((ch) => ch.slug)).toEqual(
      sorted
        .filter((ch) => ch.modelRequirement !== 'none')
        .map((ch) => ch.slug),
    );
    for (const ch of sorted.filter((c) => c.modelRequirement === 'optional')) {
      expect(noModel.map((c) => c.slug)).toContain(ch.slug);
      expect(usesModel.map((c) => c.slug)).toContain(ch.slug);
    }
    for (const ch of noModel) {
      expect(ch.modelRequirement).not.toBe('partial');
      expect(ch.modelRequirement).not.toBe('required');
    }
  });

  it('lists valid non-required chapters covering all none and optional chapters in the curriculum no-model guide', () => {
    const curriculumSource = readFileSync(
      new URL('../pages/curriculum.astro', import.meta.url),
      'utf8',
    );
    const guideSection = curriculumSource.match(
      /<section\b[^>]*\bdata-no-model-path\b[^>]*>([\s\S]*?)<\/section>/,
    )?.[1];

    expect(guideSection).toBeDefined();
    const linkedSlugs = extractChapterSlugs(guideSection ?? '');
    expect(linkedSlugs.length).toBeGreaterThan(0);

    for (const slug of linkedSlugs) {
      const chapter = CHAPTERS_BY_SLUG.get(slug);
      expect(
        chapter,
        `unknown chapter slug "${slug}" in no-model guide`,
      ).toBeDefined();
      expect(
        chapter?.modelRequirement,
        `required-model chapter "${slug}" must not appear in the no-model guide`,
      ).not.toBe('required');
    }

    const linkedSet = new Set(linkedSlugs);
    for (const ch of CHAPTERS) {
      if (
        ch.modelRequirement === 'none' ||
        ch.modelRequirement === 'optional'
      ) {
        expect(
          linkedSet.has(ch.slug),
          `chapter "${ch.slug}" (${ch.modelRequirement}) should be linked in the no-model guide`,
        ).toBe(true);
      }
    }
  });

  it('does not link model-required chapters in prerequisites of model-none chapters', () => {
    const noneChapters = CHAPTERS.filter(
      (ch) => ch.modelRequirement === 'none',
    );
    expect(noneChapters.length).toBeGreaterThan(0);

    for (const ch of noneChapters) {
      const prereqSection = extractSection(ch.source, '前提');
      for (const slug of extractChapterSlugs(prereqSection)) {
        const target = CHAPTERS_BY_SLUG.get(slug);
        expect(
          target?.modelRequirement,
          `model-none chapter "${ch.slug}" links model-required chapter "${slug}" in 前提`,
        ).not.toBe('required');
      }
    }
  });
});
