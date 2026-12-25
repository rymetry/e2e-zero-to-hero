import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { runPageCommand } from '../.agents/skills/verify-e2e-zero-to-hero/scripts/site.mjs';

afterEach(() => vi.restoreAllMocks());

it.each([
  [4_999, true],
  [5_000, true],
  [5_001, false],
])(
  'checks the result at %i ms including connection time',
  async (elapsed, ok) => {
    const evidenceDir = mkdtempSync(join(tmpdir(), 'site-deadline-'));
    const viewport = { width: 390, height: 844 };
    const start = 20_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    const connect = async () => {
      clock.mockReturnValue(start + 1_000);
      return {
        on() {},
        setDefaultTimeout() {},
        evaluate: async () => viewport,
        url: () => 'http://localhost/',
        locator: () => ({
          filter: () => ({
            innerText: async () => {
              clock.mockReturnValue(start + elapsed);
              return 'done';
            },
          }),
        }),
      };
    };

    try {
      const command = runPageCommand(
        'expect',
        ['css=h1', 'done'],
        () => ({ viewport, evidenceDir }),
        connect,
      );
      const timeout = '5 秒以内に成り立ちませんでした。';
      if (ok) await expect(command).resolves.toBeUndefined();
      else await expect(command).rejects.toThrow(new Error(timeout));
      const entry = JSON.parse(
        readFileSync(join(evidenceDir, 'actions.jsonl'), 'utf8'),
      );
      expect(entry.ok).toBe(ok);
      expect(entry.result).toBe(ok ? 'done' : timeout);
    } finally {
      rmSync(evidenceDir, { recursive: true, force: true });
    }
  },
);
