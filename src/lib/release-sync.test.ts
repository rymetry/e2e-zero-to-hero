import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
}

const RELEASE_LOCK = readJson<Record<string, string>>(
  '../../tracking/release.lock.json',
);
const PACKAGE_JSON = readJson<{ devDependencies: Record<string, string> }>(
  '../../package.json',
);

// 解答例の型検査と同梱 docs の照合に使うパッケージ。教材が前提にする版（ロック）に固定する。
const PINNED_PACKAGES = ['e2e', '@e2e-dev/web', '@e2e-dev/core'];

describe('release-pinned devDependencies', () => {
  it.each(PINNED_PACKAGES)(
    'declares %s at the exact locked release',
    (name) => {
      expect(`${name}@${PACKAGE_JSON.devDependencies[name]}`).toBe(
        RELEASE_LOCK[name],
      );
    },
  );

  it.each(PINNED_PACKAGES)('installs %s at the locked release', (name) => {
    const installed = readJson<{ version: string }>(
      `../../node_modules/${name}/package.json`,
    );
    expect(`${name}@${installed.version}`).toBe(RELEASE_LOCK[name]);
  });
});
