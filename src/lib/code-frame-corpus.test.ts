import { readdirSync, readFileSync } from 'node:fs';
import {
  createRenderer,
  type ExpressiveCodeBlockOptions,
  type RehypeExpressiveCodeOptions,
} from 'astro-expressive-code';
import { describe, expect, it } from 'vitest';
import ecConfig from '../../ec.config.mjs';
import { scanAstroCodeBlocks } from './astro-ts-snippets';
import { scanChapterCodeBlocks } from './chapter-ts-snippets';

const REPO_ROOT_URL = new URL('../../', import.meta.url);
const CHAPTERS_PATH = 'src/content/chapters/';
const REFERENCE_PATH = 'src/pages/reference.astro';

const readSource = (path: string) =>
  readFileSync(new URL(path, REPO_ROOT_URL), 'utf8');

type LocatedBlock = readonly [
  location: string,
  options: ExpressiveCodeBlockOptions,
];

async function collectViolations(
  blocks: readonly LocatedBlock[],
): Promise<string[]> {
  const { ec } = await createRenderer(ecConfig as RehypeExpressiveCodeOptions);
  const violations: string[] = [];
  for (const [location, options] of blocks) {
    try {
      await ec.render(options);
    } catch (error) {
      violations.push(`${location} ${(error as Error).message}`);
    }
  }
  return violations;
}

describe('code frames in site content', () => {
  it('renders every code block of every chapter without breaking the title and label rules', async () => {
    const blocks = readdirSync(new URL(CHAPTERS_PATH, REPO_ROOT_URL))
      .filter((name) => name.endsWith('.mdx'))
      .flatMap((name) =>
        scanChapterCodeBlocks(readSource(CHAPTERS_PATH + name)).map(
          ({ fenceLine, code, language, meta }): LocatedBlock => [
            `${CHAPTERS_PATH}${name}:${fenceLine}`,
            { code, language, meta },
          ],
        ),
      );
    expect(blocks.length).toBeGreaterThan(0);
    expect(await collectViolations(blocks)).toEqual([]);
  }, 20_000);

  it('renders every code block of the reference page without breaking the title and label rules', async () => {
    const blocks = scanAstroCodeBlocks(
      REFERENCE_PATH,
      readSource(REFERENCE_PATH),
    ).map(
      ({ line, language, title, meta }): LocatedBlock => [
        `${REFERENCE_PATH}:${line}`,
        { code: 'sample\n', language, meta, props: { title } },
      ],
    );
    expect(blocks.length).toBeGreaterThan(0);
    expect(await collectViolations(blocks)).toEqual([]);
  });
});
