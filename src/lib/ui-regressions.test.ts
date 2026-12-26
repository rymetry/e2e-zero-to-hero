import { readFileSync } from 'node:fs';
import {
  createRenderer,
  type ExpressiveCodeBlockOptions,
  pluginFramesTexts,
  type RehypeExpressiveCodeOptions,
} from 'astro-expressive-code';
import { select, selectAll, toHtml, toText } from 'astro-expressive-code/hast';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import ecConfig, { JA_FRAME_TEXTS } from '../../ec.config.mjs';
import { extractAstroTsSnippets } from './astro-ts-snippets';
import * as chapterUtils from './chapter-utils';
import * as errorsModule from './errors';

const SOLUTION_REVEAL_SOURCE = readFileSync(
  new URL('../components/SolutionReveal.astro', import.meta.url),
  'utf8',
);
const REFERENCE_SOURCE = readFileSync(
  new URL('../pages/reference.astro', import.meta.url),
  'utf8',
);
const CURRICULUM_SOURCE = readFileSync(
  new URL('../pages/curriculum.astro', import.meta.url),
  'utf8',
);
const ERRORS_PAGE_SOURCE = readFileSync(
  new URL('../pages/errors.astro', import.meta.url),
  'utf8',
);
const INDEX_SOURCE = readFileSync(
  new URL('../pages/index.astro', import.meta.url),
  'utf8',
);
const GLOBAL_CSS_SOURCE = readFileSync(
  new URL('../styles/global.css', import.meta.url),
  'utf8',
);
const CHAPTER_PROGRESS_TOGGLE_SOURCE = readFileSync(
  new URL('../components/ChapterProgressToggle.astro', import.meta.url),
  'utf8',
);
const HEADER_SOURCE = readFileSync(
  new URL('../components/Header.astro', import.meta.url),
  'utf8',
);

interface FakeKeyEvent {
  key: string;
  defaultPrevented: boolean;
  isComposing?: boolean;
  preventDefault(): void;
}

type EventListenerFn = (event: FakeKeyEvent) => void;

class FakeElement {
  readonly dataset: Record<string, string | undefined>;
  readonly attributes = new Map<string, string>();
  readonly style = { width: '' };
  tabIndex: number;
  hidden: boolean;
  textContent = '';
  href = '';
  value = '';
  checked = false;
  private readonly listeners = new Map<string, EventListenerFn[]>();
  private readonly onFocus: (el: FakeElement) => void;
  private readonly queryMap = new Map<string, FakeElement[]>();
  private readonly idMap = new Map<string, FakeElement>();

  constructor(
    options: {
      dataset?: Record<string, string>;
      tabIndex?: number;
      hidden?: boolean;
      attributes?: Record<string, string>;
      onFocus?: (el: FakeElement) => void;
    } = {},
  ) {
    this.dataset = { ...options.dataset };
    this.tabIndex = options.tabIndex ?? 0;
    this.hidden = options.hidden ?? false;
    this.onFocus = options.onFocus ?? (() => {});
    for (const [key, value] of Object.entries(options.attributes ?? {})) {
      this.attributes.set(key, value);
    }
  }

  registerQuery(selector: string, elements: FakeElement[]) {
    this.queryMap.set(selector, elements);
  }

  registerId(id: string, element: FakeElement) {
    this.idMap.set(id, element);
  }

  getElementById(id: string): FakeElement | null {
    return this.idMap.get(id) ?? null;
  }

  querySelector(selector: string): FakeElement | null {
    return this.queryMap.get(selector)?.[0] ?? null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    return this.queryMap.get(selector) ?? [];
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  focus() {
    this.onFocus(this);
  }

  addEventListener(type: string, listener: EventListenerFn) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  dispatchClick() {
    const event: FakeKeyEvent = {
      key: '',
      defaultPrevented: false,
      preventDefault() {
        event.defaultPrevented = true;
      },
    };
    for (const listener of this.listeners.get('click') ?? []) {
      listener(event);
    }
  }

  dispatchInput(nextValue: string) {
    this.value = nextValue;
    const event: FakeKeyEvent = {
      key: '',
      defaultPrevented: false,
      preventDefault() {
        event.defaultPrevented = true;
      },
    };
    for (const listener of this.listeners.get('input') ?? []) {
      listener(event);
    }
  }

  dispatchKeydown(
    key: string,
    options: { defaultPrevented?: boolean; isComposing?: boolean } = {},
  ): FakeKeyEvent {
    const event: FakeKeyEvent = {
      key,
      defaultPrevented: options.defaultPrevented ?? false,
      isComposing: options.isComposing ?? false,
      preventDefault() {
        event.defaultPrevented = true;
      },
    };
    for (const listener of this.listeners.get('keydown') ?? []) {
      listener(event);
    }
    return event;
  }
}

function extractAstroScript(source: string): string {
  const match = source.match(/<script>([\s\S]*?)<\/script>/);
  if (!match) {
    throw new Error('Expected a <script> block in Astro component');
  }
  return match[1];
}

function runAstroScript(
  astroSource: string,
  env: {
    document: FakeElement;
    window?: {
      dispatchEvent: (event: unknown) => void;
      matchMedia?: (query: string) => { matches: boolean };
    };
    modules?: Record<string, unknown>;
  },
) {
  const scriptSource = extractAstroScript(astroSource);
  const transpiled = ts.transpileModule(scriptSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;

  const customRequire = (specifier: string) => {
    const mod = env.modules?.[specifier];
    if (!mod) {
      throw new Error(`Unexpected module import in Astro script: ${specifier}`);
    }
    return mod;
  };

  const runner = new Function(
    'document',
    'window',
    'CustomEvent',
    'require',
    'exports',
    transpiled,
  );
  runner(
    env.document,
    env.window ?? { dispatchEvent: () => {} },
    class FakeCustomEvent {
      readonly type: string;
      readonly detail: unknown;
      constructor(type: string, init?: { detail?: unknown }) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
    customRequire,
    {},
  );
}

describe('SolutionReveal keyboard navigation (V-B01)', () => {
  it('supports ArrowRight, ArrowLeft, Home, and End with roving tabindex and focus', () => {
    let focused: FakeElement | null = null;
    const onFocus = (el: FakeElement) => {
      focused = el;
    };

    const tabs = ['0', '1', '2'].map(
      (idx) =>
        new FakeElement({
          dataset: { solutionTab: idx },
          tabIndex: idx === '0' ? 0 : -1,
          attributes: { 'aria-selected': idx === '0' ? 'true' : 'false' },
          onFocus,
        }),
    );
    const panels = ['0', '1', '2'].map(
      (idx) =>
        new FakeElement({
          dataset: { solutionPanel: idx },
          hidden: idx !== '0',
        }),
    );

    const reveal = new FakeElement();
    reveal.registerQuery('[data-solution-tab]', tabs);
    reveal.registerQuery('[data-solution-panel]', panels);

    const doc = new FakeElement();
    doc.registerQuery('[data-solution-reveal]', [reveal]);

    runAstroScript(SOLUTION_REVEAL_SOURCE, { document: doc });

    const rightEvent = tabs[0].dispatchKeydown('ArrowRight');
    expect(rightEvent.defaultPrevented).toBe(true);
    expect(focused).toBe(tabs[1]);
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual([
      'false',
      'true',
      'false',
    ]);
    expect(tabs.map((t) => t.tabIndex)).toEqual([-1, 0, -1]);
    expect(panels.map((p) => p.hidden)).toEqual([true, false, true]);

    const endEvent = tabs[1].dispatchKeydown('End');
    expect(endEvent.defaultPrevented).toBe(true);
    expect(focused).toBe(tabs[2]);
    expect(tabs.map((t) => t.tabIndex)).toEqual([-1, -1, 0]);
    expect(panels.map((p) => p.hidden)).toEqual([true, true, false]);

    const wrapRightEvent = tabs[2].dispatchKeydown('ArrowRight');
    expect(wrapRightEvent.defaultPrevented).toBe(true);
    expect(focused).toBe(tabs[0]);
    expect(panels.map((p) => p.hidden)).toEqual([false, true, true]);

    const wrapLeftEvent = tabs[0].dispatchKeydown('ArrowLeft');
    expect(wrapLeftEvent.defaultPrevented).toBe(true);
    expect(focused).toBe(tabs[2]);
    expect(panels.map((p) => p.hidden)).toEqual([true, true, false]);

    const homeEvent = tabs[2].dispatchKeydown('Home');
    expect(homeEvent.defaultPrevented).toBe(true);
    expect(focused).toBe(tabs[0]);
    expect(panels.map((p) => p.hidden)).toEqual([false, true, true]);

    const ignoredEvent = tabs[0].dispatchKeydown('Tab');
    expect(ignoredEvent.defaultPrevented).toBe(false);
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
    ]);
  });
});

describe('curriculum radiogroup keyboard navigation and no-model UX (V-M12, V-M14, V-M16)', () => {
  const sampleChapters = [
    {
      slug: 'setup',
      order: -1,
      chapterNumber: '準備',
      part: 'setup',
      modelRequirement: 'none',
      estimatedMinutes: 10,
    },
    {
      slug: '01-setup-and-first-run',
      order: 1,
      chapterNumber: '01',
      part: 'part-1',
      modelRequirement: 'none',
      estimatedMinutes: 15,
    },
    {
      slug: '06-agent-steps',
      order: 6,
      chapterNumber: '06',
      part: 'part-1',
      modelRequirement: 'required',
      estimatedMinutes: 20,
    },
    {
      slug: '08-debugging',
      order: 8,
      chapterNumber: '08',
      part: 'part-1',
      modelRequirement: 'partial',
      estimatedMinutes: 25,
    },
    {
      slug: '12-ci-and-reporters',
      order: 12,
      chapterNumber: '12',
      part: 'part-1',
      modelRequirement: 'optional',
      estimatedMinutes: 30,
    },
  ];

  function setupCurriculumDom(completed: string[]) {
    let focused: FakeElement | null = null;
    const onFocus = (el: FakeElement) => {
      focused = el;
    };

    const root = new FakeElement({
      dataset: { chapters: JSON.stringify(sampleChapters) },
    });
    const countEl = new FakeElement();
    const remainingEl = new FakeElement();
    const barEl = new FakeElement();
    const fillEl = new FakeElement();
    const resumeLink = new FakeElement({ hidden: true });
    const resetTrigger = new FakeElement({ hidden: true });
    const resetConfirm = new FakeElement({ hidden: true });
    const resetYes = new FakeElement();
    const resetCancel = new FakeElement();
    const filterCountEl = new FakeElement();
    const noModelNoticeEl = new FakeElement({ hidden: true });
    const emptyEl = new FakeElement({ hidden: true });

    const filters = ['all', 'no-model', 'uses-model', 'incomplete'] as const;
    const filterRadios = filters.map(
      (filter, idx) =>
        new FakeElement({
          dataset: { filter },
          tabIndex: idx === 0 ? 0 : -1,
          attributes: { 'aria-checked': idx === 0 ? 'true' : 'false' },
          onFocus,
        }),
    );

    const rows = sampleChapters.map(
      (ch) => new FakeElement({ dataset: { chapterRow: ch.slug } }),
    );
    const checkboxes = sampleChapters.map(
      (ch) => new FakeElement({ dataset: { curriculumCheckbox: ch.slug } }),
    );

    const doc = new FakeElement();
    doc.registerQuery('[data-curriculum-root]', [root]);
    doc.registerQuery('[data-progress-count]', [countEl]);
    doc.registerQuery('[data-progress-remaining]', [remainingEl]);
    doc.registerQuery('[data-progress-bar]', [barEl]);
    doc.registerQuery('[data-progress-fill]', [fillEl]);
    doc.registerQuery('[data-resume-link]', [resumeLink]);
    doc.registerQuery('[data-reset-trigger]', [resetTrigger]);
    doc.registerQuery('[data-reset-confirm]', [resetConfirm]);
    doc.registerQuery('[data-reset-yes]', [resetYes]);
    doc.registerQuery('[data-reset-cancel]', [resetCancel]);
    doc.registerQuery('[data-filter-count]', [filterCountEl]);
    doc.registerQuery('[data-no-model-notice]', [noModelNoticeEl]);
    doc.registerQuery('[data-empty-message]', [emptyEl]);
    doc.registerQuery('[data-filter]', filterRadios);
    doc.registerQuery('[data-chapter-row]', rows);
    doc.registerQuery('[data-curriculum-checkbox]', checkboxes);

    const state = { completed: [...completed] };
    runAstroScript(CURRICULUM_SOURCE, {
      document: doc,
      modules: {
        '../lib/chapter-utils': chapterUtils,
        '../lib/progress-store': {
          loadProgress: () => ({
            version: 1,
            completed: [...state.completed],
            updatedAt: '',
          }),
          saveProgress: (next: { completed: string[] }) => {
            state.completed = [...next.completed];
          },
          resetProgress: () => {
            state.completed = [];
          },
          toggleChapterCompletion: (
            current: { version: 1; completed: string[]; updatedAt: string },
            slug: string,
          ) => ({
            ...current,
            completed: current.completed.includes(slug)
              ? current.completed.filter((s) => s !== slug)
              : [...current.completed, slug],
          }),
        },
      },
    });

    return {
      getFocused: () => focused,
      filterRadios,
      rows,
      filterCountEl,
      noModelNoticeEl,
      resumeLink,
    };
  }

  it('sets roving tabindex on filter radios in markup and navigates with arrow, Home, and End keys', () => {
    expect(CURRICULUM_SOURCE).toContain(
      'role="radio" aria-checked="true" tabindex="0" data-filter="all"',
    );
    expect(CURRICULUM_SOURCE).toContain(
      'role="radio" aria-checked="false" tabindex="-1" data-filter="no-model"',
    );

    const dom = setupCurriculumDom([]);
    expect(dom.noModelNoticeEl.hidden).toBe(true);

    const right = dom.filterRadios[0].dispatchKeydown('ArrowRight');
    expect(right.defaultPrevented).toBe(true);
    expect(dom.getFocused()).toBe(dom.filterRadios[1]);
    expect(dom.filterRadios.map((r) => r.getAttribute('aria-checked'))).toEqual(
      ['false', 'true', 'false', 'false'],
    );
    expect(dom.filterRadios.map((r) => r.tabIndex)).toEqual([-1, 0, -1, -1]);
    expect(dom.noModelNoticeEl.hidden).toBe(false);
    expect(dom.filterCountEl.textContent).toBe('3 / 5 章を表示中');

    const end = dom.filterRadios[1].dispatchKeydown('End');
    expect(end.defaultPrevented).toBe(true);
    expect(dom.getFocused()).toBe(dom.filterRadios[3]);
    expect(dom.noModelNoticeEl.hidden).toBe(true);

    const left = dom.filterRadios[3].dispatchKeydown('ArrowLeft');
    expect(left.defaultPrevented).toBe(true);
    expect(dom.getFocused()).toBe(dom.filterRadios[2]);

    const home = dom.filterRadios[2].dispatchKeydown('Home');
    expect(home.defaultPrevented).toBe(true);
    expect(dom.getFocused()).toBe(dom.filterRadios[0]);
    expect(dom.filterCountEl.textContent).toBe('5 / 5 章を表示中');
  });

  it('clarifies all-chapter scope on resume link when no-model filter hides the next chapter', () => {
    const dom = setupCurriculumDom(['setup', '01-setup-and-first-run']);

    expect(dom.resumeLink.hidden).toBe(false);
    expect(dom.resumeLink.href).toBe('/chapters/06-agent-steps/');
    expect(dom.resumeLink.textContent).toBe('続きから再開（第 06 章） →');

    dom.filterRadios[1].dispatchClick();
    expect(dom.noModelNoticeEl.hidden).toBe(false);
    expect(dom.resumeLink.href).toBe('/chapters/06-agent-steps/');
    expect(dom.resumeLink.textContent).toBe(
      '続きから再開（全章基準: 第 06 章） →',
    );

    dom.filterRadios[0].dispatchClick();
    expect(dom.noModelNoticeEl.hidden).toBe(true);
    expect(dom.resumeLink.textContent).toBe('続きから再開（第 06 章） →');
  });

  it('keeps standard resume label under no-model filter when the resume target is visible', () => {
    const dom = setupCurriculumDom(['setup']);

    dom.filterRadios[1].dispatchClick();
    expect(dom.resumeLink.href).toBe('/chapters/01-setup-and-first-run/');
    expect(dom.resumeLink.textContent).toBe('続きから再開（第 01 章） →');
  });

  it('explains chapter 14 and appendix A separation in the no-model path guide and links to the Playwright migration guide', () => {
    expect(CURRICULUM_SOURCE).toContain('data-no-model-notice');
    expect(CURRICULUM_SOURCE).toContain(
      '/chapters/14-coding-agents-mcp-bug-bash/',
    );
    expect(CURRICULUM_SOURCE).toContain(
      '/chapters/a1-appendix-tools-and-settings/',
    );
    expect(CURRICULUM_SOURCE).toContain('/reference/#from-playwright');
  });
});

describe('errors page radiogroup keyboard navigation (V-M14, V-M18)', () => {
  it('sets roving tabindex on category radios and navigates with arrow, Home, and End keys', () => {
    expect(ERRORS_PAGE_SOURCE).toContain("tabindex={idx === 0 ? '0' : '-1'}");

    let focused: FakeElement | null = null;
    const onFocus = (el: FakeElement) => {
      focused = el;
    };

    const categories = [
      'all',
      'setup',
      'locator',
      'agent',
      'runtime',
      'config',
    ];
    const categoryButtons = categories.map(
      (cat, idx) =>
        new FakeElement({
          dataset: { errorCategory: cat },
          tabIndex: idx === 0 ? 0 : -1,
          attributes: { 'aria-checked': idx === 0 ? 'true' : 'false' },
          onFocus,
        }),
    );

    const queryInput = new FakeElement();
    const rows = errorsModule.ERROR_ENTRIES.map(
      (entry) => new FakeElement({ dataset: { errorCode: entry.code } }),
    );
    const tbody = new FakeElement();
    tbody.registerQuery('tr[data-error-code]', rows);
    const countEl = new FakeElement();
    const emptyEl = new FakeElement({ hidden: true });

    const doc = new FakeElement();
    doc.registerQuery('[data-error-query]', [queryInput]);
    doc.registerQuery('[data-error-category]', categoryButtons);
    doc.registerQuery('[data-error-tbody]', [tbody]);
    doc.registerQuery('[data-error-count]', [countEl]);
    doc.registerQuery('[data-error-empty]', [emptyEl]);

    runAstroScript(ERRORS_PAGE_SOURCE, {
      document: doc,
      modules: { '../lib/errors': errorsModule },
    });

    const right = categoryButtons[0].dispatchKeydown('ArrowRight');
    expect(right.defaultPrevented).toBe(true);
    expect(focused).toBe(categoryButtons[1]);
    expect(categoryButtons.map((b) => b.getAttribute('aria-checked'))).toEqual([
      'false',
      'true',
      'false',
      'false',
      'false',
      'false',
    ]);
    expect(categoryButtons.map((b) => b.tabIndex)).toEqual([
      -1, 0, -1, -1, -1, -1,
    ]);

    const end = categoryButtons[1].dispatchKeydown('End');
    expect(end.defaultPrevented).toBe(true);
    expect(focused).toBe(categoryButtons[5]);
    expect(categoryButtons[5].tabIndex).toBe(0);

    const wrapRight = categoryButtons[5].dispatchKeydown('ArrowRight');
    expect(wrapRight.defaultPrevented).toBe(true);
    expect(focused).toBe(categoryButtons[0]);

    queryInput.dispatchInput('見つからない');
    const visibleCodes = rows
      .filter((row) => !row.hidden)
      .map((row) => row.dataset.errorCode);
    expect(visibleCodes).toEqual(
      expect.arrayContaining([
        'CONFIG_NOT_FOUND',
        'NO_TESTS',
        'LOCATOR_NOT_FOUND',
      ]),
    );
    expect(emptyEl.hidden).toBe(true);
  });
});

describe('reference and home Playwright migration & snippet regressions (V-B02, V-M19)', () => {
  it('waits for any remaining count before POST /api/reset in tests/fixtures.ts', () => {
    const { snippets, issues } = extractAstroTsSnippets(
      'src/pages/reference.astro',
      REFERENCE_SOURCE,
    );
    expect(issues).toEqual([]);

    const fixturesSnippet = snippets.find(
      (snippet) => snippet.normalizedPath === 'tests/fixtures.ts',
    );
    expect(fixturesSnippet).toBeDefined();
    expect(fixturesSnippet?.code).not.toContain('/^0 remaining$/');
    expect(fixturesSnippet?.code).toContain('/^\\d+ remaining$/');
  });

  it('links chapter 14 in CLI section and clarifies deprecated requires option', () => {
    expect(REFERENCE_SOURCE).toContain(
      '/chapters/14-coding-agents-mcp-bug-bash/',
    );
    expect(REFERENCE_SOURCE).toContain(
      '旧オプション <code>requires</code> は廃止',
    );
  });

  it('provides Playwright API difference & migration guide on /reference/ and links from /', () => {
    expect(REFERENCE_SOURCE).toContain('id="from-playwright"');
    expect(REFERENCE_SOURCE).toContain('exact: true');
    expect(REFERENCE_SOURCE).toContain('toBeOK()');
    expect(REFERENCE_SOURCE).toContain('expect(browser).toHaveClass');
    expect(REFERENCE_SOURCE).toContain('waitForPopup');
    expect(REFERENCE_SOURCE).toContain(
      '/chapters/a1-appendix-tools-and-settings/#5-runner-apie2erunner',
    );
    expect(REFERENCE_SOURCE).toContain(
      'https://e2e.com/docs/migrate/playwright',
    );
    expect(REFERENCE_SOURCE).toContain('https://e2e.com/docs/migrate');
    expect(INDEX_SOURCE).toContain('/reference/#from-playwright');
  });
});

describe('Expressive Code Japanese localization and always-visible copy button UI', () => {
  it('configures defaultLocale ja, registers Japanese frame texts, and wraps EC CSS in @layer base', async () => {
    expect(ecConfig.defaultLocale).toBe('ja');
    expect(ecConfig.cascadeLayer).toBe('base');
    expect(JA_FRAME_TEXTS).toStrictEqual({
      copyButtonTooltip: 'クリップボードにコピー',
      copyButtonCopied: 'コピーしました',
    });
    expect(pluginFramesTexts.get('ja')).toMatchObject(JA_FRAME_TEXTS);
    expect(pluginFramesTexts.get('ja-JP')).toMatchObject(JA_FRAME_TEXTS);

    const renderer = await createRenderer(
      ecConfig as RehypeExpressiveCodeOptions,
    );
    expect(renderer.baseStyles.startsWith('@layer base{')).toBe(true);
    expect(renderer.themeStyles.startsWith('@layer base{')).toBe(true);

    const cases = [
      {
        name: 'titled editor snippet',
        input: {
          code: "import { test } from 'e2e';\n",
          language: 'ts',
          meta: 'title="tests/example.e2e.ts"',
        },
        expectFrameClasses: ['frame', 'has-title'],
        expectFrameless: false,
      },
      {
        name: 'untitled terminal snippet',
        input: {
          code: 'npx e2e run tests/example.e2e.ts\n',
          language: 'bash',
        },
        expectFrameClasses: ['frame', 'is-terminal'],
        expectFrameless: false,
      },
      {
        name: 'untitled code excerpt',
        input: {
          code: "const label = 'excerpt';\n",
          language: 'ts',
        },
        expectFrameClasses: ['frame'],
        expectFrameless: false,
      },
      {
        name: 'frameless HeroStage snippet',
        input: {
          code: "const hero = 'preview';\n",
          language: 'ts',
          props: { frame: 'none' as const },
        },
        expectFrameClasses: ['frame', 'is-frameless'],
        expectFrameless: true,
      },
    ];

    expect(cases.length).toBeGreaterThan(0);

    for (const testCase of cases) {
      const { renderedGroupAst } = await renderer.ec.render(testCase.input);
      const html = toHtml(renderedGroupAst);

      expect(html, testCase.name).not.toContain('Copy to clipboard');
      expect(html, testCase.name).not.toContain('Copied!');
      expect(html, testCase.name).not.toContain('Terminal window');

      const figure = select('figure.frame', renderedGroupAst);
      expect(figure, testCase.name).toBeDefined();
      const classNames = Array.isArray(figure?.properties?.className)
        ? figure.properties.className
        : [];
      for (const expectedClass of testCase.expectFrameClasses) {
        expect(classNames, testCase.name).toContain(expectedClass);
      }
      expect(classNames.includes('is-frameless'), testCase.name).toBe(
        testCase.expectFrameless,
      );

      const copyButton = select('.copy button', renderedGroupAst);
      if (!copyButton) {
        throw new Error(`Expected .copy button (${testCase.name})`);
      }
      expect(copyButton.properties?.type, testCase.name).toBe('button');
      expect(copyButton.properties?.title, testCase.name).toBe(
        JA_FRAME_TEXTS.copyButtonTooltip,
      );
      expect(copyButton.properties?.['aria-label'], testCase.name).toBe(
        JA_FRAME_TEXTS.copyButtonTooltip,
      );
      expect(copyButton.properties?.dataCopied, testCase.name).toBe(
        JA_FRAME_TEXTS.copyButtonCopied,
      );
      const copyButtonHtml = toHtml(copyButton);
      expect(copyButtonHtml, testCase.name).toContain('type="button"');
      expect(copyButtonHtml, testCase.name).toContain(
        `title="${JA_FRAME_TEXTS.copyButtonTooltip}"`,
      );
      expect(copyButtonHtml, testCase.name).toContain(
        `aria-label="${JA_FRAME_TEXTS.copyButtonTooltip}"`,
      );
      expect(copyButtonHtml, testCase.name).toContain(
        `data-copied="${JA_FRAME_TEXTS.copyButtonCopied}"`,
      );

      const liveRegion = select('.copy [aria-live="polite"]', renderedGroupAst);
      expect(liveRegion, testCase.name).toBeDefined();
    }
  });

  async function renderBlock(input: ExpressiveCodeBlockOptions) {
    const renderer = await createRenderer(
      ecConfig as RehypeExpressiveCodeOptions,
    );
    const { renderedGroupAst } = await renderer.ec.render(input);
    const header = select('figcaption.header', renderedGroupAst);
    if (!header) {
      throw new Error('Expected figcaption.header');
    }
    return {
      headerText: toText(header),
      textHiddenFromSearch: selectAll('[data-pagefind-ignore]', header).map(
        (element) => toText(element),
      ),
      copiedCode: select('.copy button', renderedGroupAst)
        ?.properties?.dataCode?.toString()
        .replaceAll('\u007f', '\n'),
    };
  }

  it.each([
    { language: 'bash', label: 'ターミナル' },
    { language: 'ts', label: 'TypeScript（抜粋）' },
    { language: 'text', label: '出力例' },
    { language: 'json', label: 'JSON' },
    { language: 'yaml', label: 'YAML' },
    { language: 'js', label: 'JavaScript' },
    { language: 'md', label: 'Markdown' },
    { language: 'markdown', label: 'Markdown' },
  ])(
    'shows "$label" once on an untitled $language block, outside the search index',
    async ({ language, label }) => {
      const frame = await renderBlock({ code: 'sample\n', language });
      expect(frame.headerText).toBe(label);
      expect(frame.textHiddenFromSearch).toEqual([label]);
    },
  );

  it('replaces the automatic label with label= on a single block', async () => {
    const frame = await renderBlock({
      code: 'Bug bash the todo list.\n',
      language: 'text',
      meta: 'label="プロンプト"',
    });
    expect(frame.headerText).toBe('プロンプト');
    expect(frame.textHiddenFromSearch).toEqual(['プロンプト']);
  });

  it('shows only the searchable file name on a titled block and nothing on a frameless one', async () => {
    const titled = await renderBlock({
      code: "import { test } from 'e2e';\n",
      language: 'ts',
      meta: 'title="tests/example.e2e.ts"',
    });
    expect(titled.headerText).toBe('tests/example.e2e.ts');
    expect(titled.textHiddenFromSearch).toEqual([]);

    const frameless = await renderBlock({
      code: "const hero = 'preview';\n",
      language: 'ts',
      props: { frame: 'none' },
    });
    expect(frameless.headerText).toBe('');
  });

  it('keeps a leading file name comment in the code instead of turning it into a file tab', async () => {
    const code = '# .github/workflows/explore.yml\non: pull_request';
    const frame = await renderBlock({ code, language: 'yaml' });
    expect(frame.headerText).toBe('YAML');
    expect(frame.copiedCode).toBe(code);
  });

  it('rejects an untitled block in a language without a label, unless label= names it', async () => {
    const toml = { code: 'key = 1\n', language: 'toml' };
    await expect(renderBlock(toml)).rejects.toThrow(
      '言語「toml」のラベルが決まっていません。ec.config.mjs の FRAME_LABELS に足すか、コードブロックに label="..." を付けてください。',
    );

    const labeled = await renderBlock({ ...toml, meta: 'label="設定例"' });
    expect(labeled.headerText).toBe('設定例');
  });

  it.each(['txt', 'constructor'])(
    'rejects the language %s without a label even when the block has a file name title',
    async (language) => {
      await expect(
        renderBlock({
          code: 'sample\n',
          language,
          meta: 'title="output.txt"',
        }),
      ).rejects.toThrow(`言語「${language}」のラベルが決まっていません。`);
    },
  );

  it.each([
    { language: 'text', label: '' },
    { language: 'text', label: ' ' },
    { language: 'text', label: '\u3000' },
    { language: 'toml', label: ' ' },
  ])(
    'rejects the blank label="$label" on a $language block',
    async ({ language, label }) => {
      await expect(
        renderBlock({
          code: 'sample\n',
          language,
          meta: `label="${label}"`,
        }),
      ).rejects.toThrow('label= に空の値は指定できません。');
    },
  );

  it.each([
    { language: 'bash', title: 'ターミナル' },
    { language: 'bash', title: 'scripts/setup.sh' },
    { language: 'text', title: '期待される出力' },
    { language: 'text', title: 'output.txt' },
    { language: 'bash', title: 'ターミナル', frame: 'none' },
    { language: 'bash', title: '' },
    { language: 'text', title: '' },
  ])(
    'rejects title="$title" on a $language block',
    async ({ language, title, frame = 'auto' }) => {
      await expect(
        renderBlock({
          code: 'sample\n',
          language,
          meta: `title="${title}" frame="${frame}"`,
        }),
      ).rejects.toThrow(
        `${language} のコードブロックには title= を付けられません（title="${title}"）。種類のラベルは自動で付きます。bash の実行条件は先頭の # コメントに、別のラベルは label="..." に書いてください。`,
      );
    },
  );

  it.each([
    'trace.md（抜粋）',
    'my notes.md',
    'request フィクスチャと cookies()',
    'Markdown',
    '変更後のe2e.yml',
    '手順1.5',
    '',
  ])('rejects title="%s" because it is not a file name', async (title) => {
    await expect(
      renderBlock({
        code: 'sample\n',
        language: 'markdown',
        meta: `title="${title}"`,
      }),
    ).rejects.toThrow(
      `title= にはファイル名だけを書けます（title="${title}"）。説明は label="..." に書いてください。`,
    );
  });

  it.each([
    'tsconfig.json',
    '.mcp.json',
    'tests/x.e2e.ts',
    '.github/workflows/e2e.yml',
  ])('accepts the file name title="%s"', async (title) => {
    const frame = await renderBlock({
      code: 'sample\n',
      language: 'yaml',
      meta: `title="${title}"`,
    });
    expect(frame.headerText).toBe(title);
  });

  it('strips # comment lines from copied terminal commands only', async () => {
    const code = '# 初回だけ実行\nnpx e2e doctor\n';
    const terminal = await renderBlock({ code, language: 'bash' });
    expect(terminal.copiedCode).toBe('npx e2e doctor');
    const output = await renderBlock({ code, language: 'text' });
    expect(output.copiedCode).toBe('# 初回だけ実行\nnpx e2e doctor');
  });

  it('keeps the copy button always visible in the header row above the code, and shows the header of untitled frames', () => {
    const normalizeSelector = (selector: string) =>
      selector.replace(/\s+/g, ' ').trim();
    const cssWithoutComments = GLOBAL_CSS_SOURCE.replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    );
    const declarationsFor = (targetSelector: string): string => {
      const target = normalizeSelector(targetSelector);
      const bodies: string[] = [];
      for (const match of cssWithoutComments.matchAll(
        /([^{}@;]+)\{([^{}]*)\}/g,
      )) {
        const selectors = match[1].split(',').map(normalizeSelector);
        if (selectors.includes(target)) {
          bodies.push(match[2]);
        }
      }
      return bodies.join('\n');
    };

    const buttonCss = declarationsFor('.expressive-code .copy button');
    expect(buttonCss).toContain('opacity: 1;');

    const liveRegionCss = declarationsFor('.expressive-code .copy [aria-live]');
    expect(liveRegionCss).toContain('position: absolute;');

    const framed = '.expressive-code .frame:not(.is-frameless)';
    const layoutContract: Record<string, readonly string[]> = {
      [framed]: ['display: grid;', 'grid-template-rows: auto minmax(0, 1fr);'],
      [`${framed} > .header`]: [
        'grid-column: 1;',
        'grid-row: 1;',
        'min-height: 2.5rem;',
        // ラベルを右のコピーボタンから離す余白
        'padding-inline-end: 2.875rem;',
      ],
      [`${framed} > pre`]: ['grid-column: 1;', 'grid-row: 2;'],
      [`${framed} > .copy`]: [
        'grid-column: 1;',
        'grid-row: 1;',
        'position: relative;',
        'inset: auto;',
        'justify-self: end;',
      ],
      '.expressive-code .frame.is-terminal > .header': [
        'justify-content: flex-start;',
        // ラベルを左の 3 点ドットから離す余白
        'padding-inline-start: 3.75rem;',
      ],
      '.expressive-code .frame:not(.has-title):not(.is-terminal):not(.is-frameless) > .header':
        [
          // Expressive Code の既定では無題の枠のヘッダーが display: none になる
          'display: flex;',
          'border: var(--ec-brdWd) solid var(--border-hairline);',
          'background-color: var(--bg-surface);',
        ],
    };
    for (const [selector, declarations] of Object.entries(layoutContract)) {
      const css = declarationsFor(selector);
      for (const declaration of declarations) {
        expect(css, selector).toContain(declaration);
      }
    }
  });
});

describe('ChapterProgressToggle switch pointer interaction (A F-06)', () => {
  it('sets pointer-events: none on .switch-track so input[role="switch"] receives direct pointer clicks', () => {
    expect(CHAPTER_PROGRESS_TOGGLE_SOURCE).toContain('role="switch"');
    const styleMatch = CHAPTER_PROGRESS_TOGGLE_SOURCE.match(
      /<style>([\s\S]*?)<\/style>/,
    );
    if (!styleMatch) {
      throw new Error(
        'Expected a <style> block in ChapterProgressToggle.astro',
      );
    }
    const switchTrackBlock = styleMatch[1].match(
      /\.switch-track\s*\{([^}]*)\}/,
    )?.[1];
    expect(switchTrackBlock).toBeDefined();
    expect(switchTrackBlock).toContain('pointer-events: none;');
  });
});

describe('Header mobile menu toggle and Escape key handling', () => {
  function setupHeaderDom(
    options: {
      viewportWidth?: number;
      withMatchMedia?: boolean;
      withSearchModal?: boolean;
      searchModalHidden?: boolean;
    } = {},
  ) {
    let focused: FakeElement | null = null;
    let toggleFocusCount = 0;
    let viewportWidth = options.viewportWidth ?? 390;
    const queriedMedia: string[] = [];

    const menuToggle = new FakeElement({
      attributes: {
        'aria-expanded': 'false',
        'aria-controls': 'mobile-nav-panel',
        'aria-label': 'メニューを開く',
      },
      onFocus(el) {
        focused = el;
        toggleFocusCount += 1;
      },
    });
    const mobilePanel = new FakeElement({ hidden: true });
    const navLink = new FakeElement({
      onFocus(el) {
        focused = el;
      },
    });
    const searchModal =
      options.withSearchModal === false
        ? null
        : new FakeElement({ hidden: options.searchModalHidden ?? true });

    const doc = new FakeElement();
    doc.registerQuery('[data-mobile-menu-toggle]', [menuToggle]);
    doc.registerId('mobile-nav-panel', mobilePanel);
    if (searchModal) {
      doc.registerId('search-modal', searchModal);
    }

    const matchMedia =
      options.withMatchMedia === false
        ? undefined
        : (query: string) => {
            queriedMedia.push(query);
            const minMatch = query.match(/min-width:\s*(\d+)px/);
            return {
              matches: minMatch ? viewportWidth >= Number(minMatch[1]) : false,
            };
          };

    runAstroScript(HEADER_SOURCE, {
      document: doc,
      window: {
        dispatchEvent: () => {},
        matchMedia,
      },
    });

    return {
      doc,
      menuToggle,
      mobilePanel,
      navLink,
      searchModal,
      queriedMedia,
      getFocused: () => focused,
      getToggleFocusCount: () => toggleFocusCount,
      setViewportWidth(nextWidth: number) {
        viewportWidth = nextWidth;
      },
    };
  }

  it('toggles mobile menu open and closed with aria-expanded and aria-label updates', () => {
    expect(HEADER_SOURCE).toContain('aria-expanded="false"');
    expect(HEADER_SOURCE).toContain('aria-controls="mobile-nav-panel"');
    expect(HEADER_SOURCE).toContain('aria-label="メニューを開く"');
    expect(HEADER_SOURCE).toContain(
      'id="mobile-nav-panel" class="mobile-nav-panel" hidden',
    );

    const dom = setupHeaderDom();
    expect(dom.mobilePanel.hidden).toBe(true);
    expect(dom.menuToggle.getAttribute('aria-expanded')).toBe('false');
    expect(dom.menuToggle.getAttribute('aria-label')).toBe('メニューを開く');

    dom.menuToggle.dispatchClick();
    expect(dom.mobilePanel.hidden).toBe(false);
    expect(dom.menuToggle.getAttribute('aria-expanded')).toBe('true');
    expect(dom.menuToggle.getAttribute('aria-label')).toBe('メニューを閉じる');

    dom.menuToggle.dispatchClick();
    expect(dom.mobilePanel.hidden).toBe(true);
    expect(dom.menuToggle.getAttribute('aria-expanded')).toBe('false');
    expect(dom.menuToggle.getAttribute('aria-label')).toBe('メニューを開く');
  });

  it('closes the open mobile menu on Escape and returns focus to the toggle button at narrow widths', () => {
    const dom = setupHeaderDom({ viewportWidth: 819 });
    dom.menuToggle.dispatchClick();
    dom.navLink.focus();
    expect(dom.getFocused()).toBe(dom.navLink);
    expect(dom.getToggleFocusCount()).toBe(0);

    const escapeEvent = dom.doc.dispatchKeydown('Escape');
    expect(escapeEvent.defaultPrevented).toBe(true);
    expect(dom.mobilePanel.hidden).toBe(true);
    expect(dom.menuToggle.getAttribute('aria-expanded')).toBe('false');
    expect(dom.menuToggle.getAttribute('aria-label')).toBe('メニューを開く');
    expect(dom.getFocused()).toBe(dom.menuToggle);
    expect(dom.getToggleFocusCount()).toBe(1);
    expect(dom.queriedMedia).toContain('(min-width: 820px)');

    // トグルボタン上にフォーカスが残ったままでも Escape で閉じる
    dom.menuToggle.dispatchClick();
    const secondEscape = dom.doc.dispatchKeydown('Escape');
    expect(secondEscape.defaultPrevented).toBe(true);
    expect(dom.mobilePanel.hidden).toBe(true);
    expect(dom.menuToggle.getAttribute('aria-expanded')).toBe('false');
    expect(dom.menuToggle.getAttribute('aria-label')).toBe('メニューを開く');
    expect(dom.getToggleFocusCount()).toBe(2);
  });

  it('still handles Escape cleanly when matchMedia or #search-modal is absent', () => {
    const dom = setupHeaderDom({
      withMatchMedia: false,
      withSearchModal: false,
    });
    dom.menuToggle.dispatchClick();
    dom.navLink.focus();

    const escapeEvent = dom.doc.dispatchKeydown('Escape');
    expect(escapeEvent.defaultPrevented).toBe(true);
    expect(dom.mobilePanel.hidden).toBe(true);
    expect(dom.menuToggle.getAttribute('aria-expanded')).toBe('false');
    expect(dom.menuToggle.getAttribute('aria-label')).toBe('メニューを開く');
    expect(dom.getFocused()).toBe(dom.menuToggle);
  });

  it('ignores non-Escape keys, closed menu, IME composition, and already-handled Escape events', () => {
    const dom = setupHeaderDom({ viewportWidth: 390 });

    const closedEscape = dom.doc.dispatchKeydown('Escape');
    expect(closedEscape.defaultPrevented).toBe(false);
    expect(dom.mobilePanel.hidden).toBe(true);
    expect(dom.getToggleFocusCount()).toBe(0);

    dom.menuToggle.dispatchClick();
    dom.navLink.focus();

    for (const key of ['Tab', 'Enter', 'ArrowDown']) {
      const event = dom.doc.dispatchKeydown(key);
      expect(event.defaultPrevented, key).toBe(false);
      expect(dom.mobilePanel.hidden, key).toBe(false);
      expect(dom.getFocused(), key).toBe(dom.navLink);
      expect(dom.getToggleFocusCount(), key).toBe(0);
    }

    const composingEscape = dom.doc.dispatchKeydown('Escape', {
      isComposing: true,
    });
    expect(composingEscape.defaultPrevented).toBe(false);
    expect(dom.mobilePanel.hidden).toBe(false);
    expect(dom.getFocused()).toBe(dom.navLink);
    expect(dom.getToggleFocusCount()).toBe(0);

    const handledEscape = dom.doc.dispatchKeydown('Escape', {
      defaultPrevented: true,
    });
    expect(handledEscape.defaultPrevented).toBe(true);
    expect(dom.mobilePanel.hidden).toBe(false);
    expect(dom.getFocused()).toBe(dom.navLink);
    expect(dom.getToggleFocusCount()).toBe(0);
  });

  it('does not interfere with SearchModal when #search-modal is open, and resumes once it closes', () => {
    const dom = setupHeaderDom({
      viewportWidth: 390,
      searchModalHidden: false,
    });
    dom.menuToggle.dispatchClick();
    dom.navLink.focus();

    const escapeEvent = dom.doc.dispatchKeydown('Escape');
    expect(escapeEvent.defaultPrevented).toBe(false);
    expect(dom.mobilePanel.hidden).toBe(false);
    expect(dom.menuToggle.getAttribute('aria-expanded')).toBe('true');
    expect(dom.menuToggle.getAttribute('aria-label')).toBe('メニューを閉じる');
    expect(dom.getFocused()).toBe(dom.navLink);
    expect(dom.getToggleFocusCount()).toBe(0);

    if (!dom.searchModal) {
      throw new Error('Expected #search-modal fixture');
    }
    dom.searchModal.hidden = true;
    const secondEscape = dom.doc.dispatchKeydown('Escape');
    expect(secondEscape.defaultPrevented).toBe(true);
    expect(dom.mobilePanel.hidden).toBe(true);
    expect(dom.menuToggle.getAttribute('aria-expanded')).toBe('false');
    expect(dom.menuToggle.getAttribute('aria-label')).toBe('メニューを開く');
    expect(dom.getFocused()).toBe(dom.menuToggle);
    expect(dom.getToggleFocusCount()).toBe(1);
  });

  it('does not trigger Escape close on desktop viewports (>= 820px)', () => {
    const dom = setupHeaderDom({ viewportWidth: 820 });
    dom.menuToggle.dispatchClick();
    dom.navLink.focus();

    const escapeEvent = dom.doc.dispatchKeydown('Escape');
    expect(escapeEvent.defaultPrevented).toBe(false);
    expect(dom.mobilePanel.hidden).toBe(false);
    expect(dom.menuToggle.getAttribute('aria-expanded')).toBe('true');
    expect(dom.menuToggle.getAttribute('aria-label')).toBe('メニューを閉じる');
    expect(dom.getFocused()).toBe(dom.navLink);
    expect(dom.getToggleFocusCount()).toBe(0);
    expect(dom.queriedMedia).toContain('(min-width: 820px)');
  });
});
