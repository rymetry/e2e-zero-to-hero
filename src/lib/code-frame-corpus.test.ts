import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import {
  createRenderer,
  type ExpressiveCodeBlockOptions,
  type RehypeExpressiveCodeOptions,
} from 'astro-expressive-code';
import { describe, expect, it } from 'vitest';
import ecConfig from '../../ec.config.mjs';
import { scanAstroCodeBlocks } from './astro-ts-snippets';

const REPO_ROOT_URL = new URL('../../', import.meta.url);
const CHAPTERS_PATH = 'src/content/chapters/';
const REFERENCE_PATH = 'src/pages/reference.astro';

const readSource = (path: string) =>
  readFileSync(new URL(path, REPO_ROOT_URL), 'utf8');

type LocatedBlock = readonly [
  location: string,
  options: ExpressiveCodeBlockOptions,
];

interface MdxCodeNode {
  readonly value: string;
  readonly lang?: string | null;
  readonly meta?: string | null;
  readonly position?: { readonly start: { readonly line: number } };
}

// 章の読み方をビルドとそろえるため、@astrojs/mdx が使うパーサーを依存関係をたどって読み込む。
// package.json に直接足すと、Astro が使う版とずれてもテストが気づけない。
const parserPath = [
  '@astrojs/mdx',
  '@astrojs/markdown-satteri',
  'satteri',
].reduce(
  (from, name) => createRequire(from).resolve(name),
  import.meta.filename,
);
const { mdxToMdast } = await import(pathToFileURL(parserPath).href);

function readMdxBlocks(path: string, mdxSource: string): LocatedBlock[] {
  const blocks: LocatedBlock[] = [];
  const collectCodeBlocks = {
    name: 'collect-code-blocks',
    options: { position: true },
    code({ value, lang, meta, position }: MdxCodeNode) {
      blocks.push([
        `${path}:${position?.start.line}`,
        { code: value, language: lang ?? '', meta: meta ?? '' },
      ]);
    },
  };
  try {
    mdxToMdast(mdxSource, { mdastPlugins: [collectCodeBlocks] });
  } catch (error) {
    throw new Error(`${path} を MDX として読めません。`, { cause: error });
  }
  return blocks;
}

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
        readMdxBlocks(CHAPTERS_PATH + name, readSource(CHAPTERS_PATH + name)),
      );
    expect(blocks.length).toBeGreaterThan(0);
    expect(await collectViolations(blocks)).toEqual([]);
  }, 20_000);

  it('reports each violating chapter block at its line, wherever the block is nested', async () => {
    const source = [
      '---',
      'title: 章',
      '---',
      '```bash title="説明"',
      '```',
      '> ```text title="説明"',
      '> ```',
      '> - ```text',
      '>   閉じ忘れ',
      '> - ```bash title="説明"',
      '>   ```',
      '1. 手順',
      '   ```yaml title="説明"',
      '   ```',
      '<Aside>',
      '```txt',
      '```',
      '</Aside>',
      '{/*',
      '```bash title="コメントの中"',
      '```',
      '*/}',
      '````markdown',
      '```bash title="コードの中"',
      '```',
      '````',
    ].join('\n');

    const violations = await collectViolations(readMdxBlocks('x.mdx', source));

    expect(violations.map((message) => message.split(' ')[0])).toEqual([
      'x.mdx:4',
      'x.mdx:6',
      'x.mdx:10',
      'x.mdx:13',
      'x.mdx:16',
    ]);
  });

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
