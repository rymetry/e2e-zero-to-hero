import { describe, expect, it } from 'vitest';
import { hasReleaseTrackedDependency } from './release-tracked-dependency.mjs';

describe('hasReleaseTrackedDependency', () => {
  it('detects e2e inside a grouped update', () => {
    expect(hasReleaseTrackedDependency('astro, e2e, vitest')).toBe(true);
  });

  it('detects an @e2e-dev scoped package inside a grouped update', () => {
    expect(hasReleaseTrackedDependency('astro, @e2e-dev/web')).toBe(true);
  });

  it('detects a single tracked dependency', () => {
    expect(hasReleaseTrackedDependency('e2e')).toBe(true);
    expect(hasReleaseTrackedDependency('@e2e-dev/core')).toBe(true);
  });

  it('ignores whitespace around names', () => {
    expect(hasReleaseTrackedDependency('  astro ,  e2e  ')).toBe(true);
    expect(hasReleaseTrackedDependency('astro,\t@e2e-dev/mobile ')).toBe(true);
  });

  it.each([
    'e2e-utils',
    'playwright-e2e',
    '@e2e/foo',
    '@foo/e2e',
    '@e2e-devtools/x',
  ])('does not match %s, which only contains e2e in its name', (name) => {
    expect(hasReleaseTrackedDependency(name)).toBe(false);
  });

  it('does not match a group of only look-alike names', () => {
    expect(
      hasReleaseTrackedDependency(
        'e2e-utils, playwright-e2e, @e2e/foo, @foo/e2e, @e2e-devtools/x',
      ),
    ).toBe(false);
  });

  it('returns false for an empty list', () => {
    expect(hasReleaseTrackedDependency('')).toBe(false);
  });
});
