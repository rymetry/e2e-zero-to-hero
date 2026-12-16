import { describe, expect, it } from 'vitest';
import { checkE2eIdioms } from './e2e-idiom-checks';

describe('checkE2eIdioms', () => {
  describe('unused-web-test-import', () => {
    it('flags test and describe imports from @e2e-dev/web when browser is not referenced', () => {
      const code = [
        "import { test } from '@e2e-dev/web';",
        "import { describe } from '@e2e-dev/web';",
        "import { expect } from 'e2e';",
        "import { browser } from './unrelated';",
        '',
        "describe('todos', () => {",
        "  test('checks heading', async ({ app, screen }) => {",
        "    const config = { target: { browser: 'chromium' } };",
        '    void config.target.browser;',
        "    await app.open('/todos');",
        "    await expect(screen.getByRole('heading', 'Todos')).toBeVisible();",
        '  });',
        '});',
      ].join('\n');

      expect(checkE2eIdioms('todos.e2e.ts', code)).toEqual([
        {
          rule: 'unused-web-test-import',
          file: 'todos.e2e.ts',
          line: 1,
          message:
            "Import test/describe from 'e2e' when the file does not use the browser fixture.",
        },
        {
          rule: 'unused-web-test-import',
          file: 'todos.e2e.ts',
          line: 2,
          message:
            "Import test/describe from 'e2e' when the file does not use the browser fixture.",
        },
      ]);
    });

    it('flags aliased and mixed test imports from @e2e-dev/web without browser', () => {
      const code = [
        "import { test as base, web } from '@e2e-dev/web';",
        'void web;',
        'export const test = base.extend({});',
      ].join('\n');

      expect(checkE2eIdioms('fixtures.ts', code)).toEqual([
        {
          rule: 'unused-web-test-import',
          file: 'fixtures.ts',
          line: 1,
          message:
            "Import test/describe from 'e2e' when the file does not use the browser fixture.",
        },
      ]);
    });

    it('allows @e2e-dev/web test imports when browser is referenced directly or as a property value, and ignores non-runner or type-only imports', () => {
      const withBrowserAccess = [
        "import { test } from '@e2e-dev/web';",
        "test('reads url', async () => { await browser.url(); });",
      ].join('\n');

      const withBrowserPropValue = [
        "import { test } from '@e2e-dev/web';",
        'const wrapper = { page: browser };',
        'void wrapper;',
      ].join('\n');

      const nonRunnerImports = [
        "import '@e2e-dev/web';",
        "import webDefault from '@e2e-dev/web';",
        "import * as webNs from '@e2e-dev/web';",
        "import type { test as TestType } from '@e2e-dev/web';",
        "import { type test as InlineType, web } from '@e2e-dev/web';",
        "import { test } from 'e2e';",
        'void webDefault; void webNs; void web;',
        "test('runs', async ({ app }) => { await app.open('/'); });",
      ].join('\n');

      expect(checkE2eIdioms('nav.e2e.ts', withBrowserAccess)).toEqual([]);
      expect(checkE2eIdioms('wrap.e2e.ts', withBrowserPropValue)).toEqual([]);
      expect(checkE2eIdioms('config.ts', nonRunnerImports)).toEqual([]);
    });
  });

  describe('missing-agent-tag', () => {
    it('flags tests acquiring agent without an agent tag on the test or enclosing describe', () => {
      const code = [
        "import { describe, test } from 'e2e';",
        '',
        "describe('tagged', { tags: ['agent'] }, () => {",
        "  test('inherits tag', async ({ agent }) => {",
        "    await agent.act('add a todo');",
        '  });',
        '});',
        '',
        "describe('untagged', () => {",
        "  test('missing tag inside describe', async ({ app, agent }) => {",
        "    await app.open('/todos');",
        "    await agent.act('add a todo');",
        '  });',
        '});',
        '',
        "test('renamed binding', { tags: ['smoke'] }, async ({ agent: ai }) => {",
        "  await ai.act('add a todo');",
        '});',
        '',
        "test('non-array tags', { tags: 'agent' }, async function ({ agent }) {",
        "  await agent.act('add a todo');",
        '});',
      ].join('\n');

      expect(checkE2eIdioms('agent.e2e.ts', code)).toEqual([
        {
          rule: 'missing-agent-tag',
          file: 'agent.e2e.ts',
          line: 10,
          message:
            "Tests that use the agent fixture must include 'agent' in tags.",
        },
        {
          rule: 'missing-agent-tag',
          file: 'agent.e2e.ts',
          line: 16,
          message:
            "Tests that use the agent fixture must include 'agent' in tags.",
        },
        {
          rule: 'missing-agent-tag',
          file: 'agent.e2e.ts',
          line: 20,
          message:
            "Tests that use the agent fixture must include 'agent' in tags.",
        },
      ]);
    });

    it('accepts agent tags on the test, nested describes, test.describe, and non-agent tests', () => {
      const code = [
        "import { describe, test } from 'e2e';",
        '',
        "test('direct tag', { tags: ['smoke', 'agent'] }, async ({ agent }) => {",
        "  await agent.act('do work');",
        '});',
        '',
        "test.describe('outer', { tags: ['agent'] }, () => {",
        "  describe('inner', () => {",
        "    test('nested inherits', async ({ agent }) => {",
        "      await agent.act('do work');",
        '    });',
        '  });',
        '});',
        '',
        "test('no agent', async ({ app, screen }) => {",
        "  await app.open('/');",
        '  void screen;',
        '});',
        "test('non-destructured', async (fixtures) => { void fixtures; });",
        "test('no params', async () => {});",
        "test('non-fn callback', runShared);",
        "test('too few args');",
      ].join('\n');

      expect(checkE2eIdioms('ok-agent.e2e.ts', code)).toEqual([]);
    });
  });

  describe('deprecated-requires-option', () => {
    it('flags requires on describe, test, and test.setup while ignoring non-runner calls', () => {
      const code = [
        "import { describe, test } from 'e2e';",
        '',
        "describe('suite', { requires: ['web'] }, () => {",
        "  test('case', { requires: ['web'] }, async ({ app }) => {",
        "    await app.open('/');",
        '  });',
        '});',
        '',
        "test.setup('auth', { requires: ['web'] }, async ({ app }) => {",
        "  await app.open('/login');",
        '});',
        '',
        "other('ok', { requires: ['web'] }, () => {});",
        "other.setup('ok', { requires: ['web'] }, () => {});",
        "test.other('ok', { requires: ['web'] }, () => {});",
        "getRunner().setup('ok', { requires: ['web'] }, () => {});",
        "other.run('ok', { requires: ['web'] }, () => {});",
        "getRunner()('ok', { requires: ['web'] }, () => {});",
        "test('two args object', { requires: ['web'] });",
        "test('with var opts', sharedOpts, async () => {});",
        "test('with shorthand', { platforms, ...rest }, async () => {});",
        "test('with platforms', { platforms: ['web'] }, async () => {});",
      ].join('\n');

      expect(checkE2eIdioms('requires.e2e.ts', code)).toEqual([
        {
          rule: 'deprecated-requires-option',
          file: 'requires.e2e.ts',
          line: 3,
          message: "Replace deprecated 'requires' option with 'platforms'.",
        },
        {
          rule: 'deprecated-requires-option',
          file: 'requires.e2e.ts',
          line: 4,
          message: "Replace deprecated 'requires' option with 'platforms'.",
        },
        {
          rule: 'deprecated-requires-option',
          file: 'requires.e2e.ts',
          line: 9,
          message: "Replace deprecated 'requires' option with 'platforms'.",
        },
      ]);
    });
  });

  describe('mid-test-expect', () => {
    it('flags expect and expect.poll statements before UI or agent actions, including inside try blocks', () => {
      const code = [
        "import { expect, test } from 'e2e';",
        '',
        "test('mid expects', { tags: ['agent'] }, async ({ app, screen, agent }) => {",
        "  await app.open('/todos');",
        "  await expect(screen.getByRole('status')).toHaveText('0 remaining');",
        '  await expect.poll(async () => 1).toBe(1);',
        "  await screen.getByLabel('New todo').fill('Milk');",
        "  await expect(screen.getByLabel('New todo')).toHaveValue('Milk');",
        "  await screen.getByRole('button', 'Add').tap();",
        "  await expect(screen.getByRole('status')).toHaveText('1 remaining');",
        '  try {',
        '    try {',
        "      await expect(screen.getByRole('list', 'Todos')).toBeVisible();",
        "      await peer.app.open('/todos');",
        '    } finally {',
        "      await peer.app.open('/cleanup');",
        '    }',
        '  } finally {',
        '    await host.close();',
        '  }',
        "  await expect(screen.getByRole('status')).toHaveText('1 remaining');",
        '});',
        '',
        "test('agent act after expect', { tags: ['agent'] }, async ({ app, screen, agent }) => {",
        "  await app.open('/todos');",
        "  await expect(screen.getByRole('status')).toBeVisible();",
        "  await agent.act('add a todo');",
        "  await expect(screen.getByRole('status')).toHaveText('1 remaining');",
        '});',
        '',
        "test('peer agent act after expect', async ({ app, screen }) => {",
        "  await app.open('/todos');",
        "  await expect(screen.getByRole('status')).toBeVisible();",
        "  await peer.agent.act('add a todo');",
        "  await expect(screen.getByRole('status')).toBeVisible();",
        '});',
      ].join('\n');

      expect(checkE2eIdioms('mid-expect.e2e.ts', code)).toEqual([
        {
          rule: 'mid-test-expect',
          file: 'mid-expect.e2e.ts',
          line: 5,
          message:
            'Wait for intermediate state with locator.waitFor() or browser.waitForURL() instead of calling expect() before later actions.',
        },
        {
          rule: 'mid-test-expect',
          file: 'mid-expect.e2e.ts',
          line: 6,
          message:
            'Wait for intermediate state with locator.waitFor() or browser.waitForURL() instead of calling expect() before later actions.',
        },
        {
          rule: 'mid-test-expect',
          file: 'mid-expect.e2e.ts',
          line: 8,
          message:
            'Wait for intermediate state with locator.waitFor() or browser.waitForURL() instead of calling expect() before later actions.',
        },
        {
          rule: 'mid-test-expect',
          file: 'mid-expect.e2e.ts',
          line: 10,
          message:
            'Wait for intermediate state with locator.waitFor() or browser.waitForURL() instead of calling expect() before later actions.',
        },
        {
          rule: 'mid-test-expect',
          file: 'mid-expect.e2e.ts',
          line: 13,
          message:
            'Wait for intermediate state with locator.waitFor() or browser.waitForURL() instead of calling expect() before later actions.',
        },
        {
          rule: 'mid-test-expect',
          file: 'mid-expect.e2e.ts',
          line: 26,
          message:
            'Wait for intermediate state with locator.waitFor() or browser.waitForURL() instead of calling expect() before later actions.',
        },
        {
          rule: 'mid-test-expect',
          file: 'mid-expect.e2e.ts',
          line: 33,
          message:
            'Wait for intermediate state with locator.waitFor() or browser.waitForURL() instead of calling expect() before later actions.',
        },
      ]);
    });

    it('detects every tracked UI action method after an expect', () => {
      const actions = [
        'await item.tap();',
        "await item.fill('a');",
        'await item.check();',
        'await item.uncheck();',
        "await item.selectOption('a');",
        "await item.press('Enter');",
        "await item.setInputFiles('a.txt');",
        "await browser.goto('/next');",
        'await browser.reload();',
        'await browser.goBack();',
        'await browser.goForward();',
        "await app.open('/next');",
      ];

      expect(actions.length).toBeGreaterThan(0);

      for (const action of actions) {
        const code = [
          "import { expect, test } from 'e2e';",
          "test('case', async ({ app, screen }) => {",
          "  await expect(screen.getByRole('status')).toBeVisible();",
          `  ${action}`,
          '});',
        ].join('\n');

        expect(checkE2eIdioms('action.e2e.ts', code)).toEqual([
          {
            rule: 'mid-test-expect',
            file: 'action.e2e.ts',
            line: 3,
            message:
              'Wait for intermediate state with locator.waitFor() or browser.waitForURL() instead of calling expect() before later actions.',
          },
        ]);
      }
    });

    it('allows trailing expects, test.setup expects before save, finally cleanup, non-app open/act, nested functions, and concise bodies', () => {
      const code = [
        "import { expect, test } from 'e2e';",
        '',
        "test.setup('sign in', { sessions: ['alice'] }, async ({ app, screen, session }) => {",
        "  await app.open('/login');",
        "  await expect(screen.getByText('Signed in as alice')).toBeVisible();",
        "  await session.save('alice');",
        "  await app.open('/logout');",
        '});',
        '',
        "test('clean AAA', async ({ app, screen }) => {",
        "  await app.open('/todos');",
        "  await screen.getByRole('status').waitFor();",
        '  try {',
        "    await screen.getByRole('button', 'Add').tap();",
        "    await expect(screen.getByRole('status')).toBeVisible();",
        '    helperCall();',
        '    await app.screenshot();',
        "    await other.open('/ignored');",
        "    await peer.other.open('/ignored');",
        "    await getTarget().open('/ignored');",
        "    await other.act('ignored');",
        '    const arrow = async () => { await screen.getByRole("button", "Add").tap(); };',
        '    const fnExpr = async function () { await screen.getByRole("button", "Add").tap(); };',
        '    async function fnDecl() { await screen.getByRole("button", "Add").tap(); }',
        '    void arrow; void fnExpr; void fnDecl;',
        '  } finally {',
        "    await app.open('/cleanup');",
        '  }',
        '});',
        '',
        "test('concise arrow', ({ app }) => app.open('/todos'));",
        "test('combined expect and action treated as action', async ({ screen }) => {",
        "  await expect(screen.getByRole('status')).toBeVisible();",
        "  expect(await screen.getByRole('button', 'Add').tap()).toBeUndefined();",
        '});',
      ].join('\n');

      // Note: the last test has an expect at line 33 BEFORE the combined action statement at line 34.
      expect(checkE2eIdioms('clean.e2e.ts', code)).toEqual([
        {
          rule: 'mid-test-expect',
          file: 'clean.e2e.ts',
          line: 33,
          message:
            'Wait for intermediate state with locator.waitFor() or browser.waitForURL() instead of calling expect() before later actions.',
        },
      ]);
    });
  });
});
