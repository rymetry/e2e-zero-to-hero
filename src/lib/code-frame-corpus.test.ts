import { readdirSync, readFileSync } from 'node:fs';
import {
  createRenderer,
  type RehypeExpressiveCodeOptions,
} from 'astro-expressive-code';
import { describe, expect, it } from 'vitest';
import ecConfig from '../../ec.config.mjs';
import { scanChapterCodeBlocks } from './chapter-ts-snippets';

const CHAPTERS_URL = new URL('../content/chapters/', import.meta.url);

describe('chapter code frames', () => {
  it('renders every code block of every chapter without breaking the title and label rules', async () => {
    const blocks = readdirSync(CHAPTERS_URL)
      .filter((name) => name.endsWith('.mdx'))
      .flatMap((name) =>
        scanChapterCodeBlocks(
          readFileSync(new URL(name, CHAPTERS_URL), 'utf8'),
        ).map((block) => ({
          ...block,
          location: `src/content/chapters/${name}:${block.fenceLine}`,
        })),
      );
    expect(blocks.length).toBeGreaterThan(0);

    const { ec } = await createRenderer(
      ecConfig as RehypeExpressiveCodeOptions,
    );
    const violations: string[] = [];
    for (const { code, language, meta, location } of blocks) {
      try {
        await ec.render({ code, language, meta });
      } catch (error) {
        violations.push(`${location} ${(error as Error).message}`);
      }
    }
    expect(violations).toEqual([]);
  }, 20_000);
});
