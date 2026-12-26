import { readdirSync, readFileSync } from 'node:fs';
import {
  createRenderer,
  type ExpressiveCodeBlockOptions,
  type RehypeExpressiveCodeOptions,
} from 'astro-expressive-code';
import { describe, expect, it } from 'vitest';
import ecConfig from '../../ec.config.mjs';
import { scanChapterCodeBlocks } from './chapter-ts-snippets';

const CHAPTERS_URL = new URL('../content/chapters/', import.meta.url);
const REFERENCE_URL = new URL('../pages/reference.astro', import.meta.url);

type LocatedBlock = ExpressiveCodeBlockOptions & { readonly location: string };

async function collectViolations(
  blocks: readonly LocatedBlock[],
): Promise<string[]> {
  const { ec } = await createRenderer(ecConfig as RehypeExpressiveCodeOptions);
  const violations: string[] = [];
  for (const { code, language, meta, location } of blocks) {
    try {
      await ec.render({ code, language, meta });
    } catch (error) {
      violations.push(`${location} ${(error as Error).message}`);
    }
  }
  return violations;
}

function scanCodeTags(astroSource: string): LocatedBlock[] {
  return [...astroSource.matchAll(/<Code\s.*?\/>/gs)].map(
    ({ 0: tag, index }) => {
      const attribute = (name: string) =>
        new RegExp(`\\s${name}=(["'])(.*?)\\1`).exec(tag)?.[2];
      const title = attribute('title');
      return {
        code: 'sample\n',
        language: attribute('lang') ?? '',
        meta: title ? `title="${title}"` : attribute('meta'),
        location: `src/pages/reference.astro:${astroSource.slice(0, index).split('\n').length}`,
      };
    },
  );
}

describe('code frames in site content', () => {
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
    expect(await collectViolations(blocks)).toEqual([]);
  }, 20_000);

  it('renders every code block of the reference page without breaking the title and label rules', async () => {
    const blocks = scanCodeTags(readFileSync(REFERENCE_URL, 'utf8'));
    expect(blocks.length).toBeGreaterThan(0);
    expect(await collectViolations(blocks)).toEqual([]);
  });
});
