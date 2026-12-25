#!/usr/bin/env node
// サイトの起動、ブラウザ操作、証跡の保存、後片付けを行う。使い方は ../SKILL.md を参照。
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../..',
);
const OUTPUT_DIR = path.join(ROOT, '.verify');
const STATE_FILE = path.join(OUTPUT_DIR, 'current.json');
const BUILD_INPUTS = [
  'src',
  'solutions',
  'public',
  'tracking',
  'astro.config.mjs',
  'ec.config.mjs',
  'wrangler.jsonc',
  'package.json',
  'pnpm-lock.yaml',
];
const ACTION_TIMEOUT_MS = 5_000;
const STARTUP_TIMEOUT_MS = 60_000;

class CheckError extends Error {}

function fail(message) {
  throw new CheckError(message);
}

function readState() {
  return fs.existsSync(STATE_FILE)
    ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
    : null;
}

function writeState(state) {
  fs.writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
}

function requireState() {
  return readState() ?? fail('起動していません。先に up を実行してください。');
}

function startedAt(pid) {
  const result = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
  });
  return result.stdout.trim();
}

function spawnOwned(command, args, logFile) {
  const log = fs.openSync(logFile, 'a');
  // 子プロセスごと止められるよう、独立したプロセスグループで起動する
  const child = spawn(command, args, {
    cwd: ROOT,
    detached: true,
    stdio: ['ignore', log, log],
  });
  child.on('error', () => {});
  child.unref();
  fs.closeSync(log);
  if (!child.pid) fail(`${command} を起動できません。`);
  return { pid: child.pid, startedAt: startedAt(child.pid) };
}

// PID は再利用されるため、開始時刻も一致するものだけを自分のプロセスとみなす
function isOwnedAlive(owned) {
  return Boolean(owned) && startedAt(owned.pid) === owned.startedAt;
}

function signalGroup(owned, signal) {
  try {
    process.kill(-owned.pid, signal);
    return true;
  } catch {
    return false;
  }
}

async function stopOwned(owned) {
  if (!owned) return;
  const current = startedAt(owned.pid);
  if (current && current !== owned.startedAt) return;
  signalGroup(owned, 'SIGTERM');
  for (let i = 0; i < 50; i += 1) {
    if (!signalGroup(owned, 0)) return;
    await sleep(100);
  }
  signalGroup(owned, 'SIGKILL');
}

async function teardown(state) {
  await stopOwned(state.browser);
  await stopOwned(state.preview);
  if (state.profileDir) {
    fs.rmSync(state.profileDir, { recursive: true, force: true });
  }
  fs.rmSync(STATE_FILE, { force: true });
}

function fingerprintBuildInputs() {
  const files = execFileSync(
    'git',
    ['ls-files', '-co', '--exclude-standard', '-z', '--', ...BUILD_INPUTS],
    { cwd: ROOT, encoding: 'utf8' },
  )
    .split('\0')
    .filter((file) => file && fs.existsSync(path.join(ROOT, file)))
    .sort();
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(`${file}\0`);
    hash.update(fs.readFileSync(path.join(ROOT, file)));
  }
  return hash.digest('hex');
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function waitFor(label, owned, logFile, probe) {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const value = await probe().catch(() => null);
    if (value) return value;
    if (!isOwnedAlive(owned)) break;
    await sleep(200);
  }
  return fail(`${label}が使える状態になりません。ログ: ${logFile}`);
}

async function fetchText(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(3_000) });
  return response.ok ? response.text() : null;
}

// 検索インデックスまで配信できて初めて、すべての機能を確かめられる
async function servesCurrentDist(baseUrl) {
  for (const [route, file] of [
    ['/', 'index.html'],
    ['/pagefind/pagefind-entry.json', 'pagefind/pagefind-entry.json'],
  ]) {
    const served = await fetchText(new URL(route, baseUrl));
    const built = fs.readFileSync(path.join(ROOT, 'dist', file), 'utf8');
    if (served !== built) return false;
  }
  return true;
}

function requirePlaywright(id) {
  // playwright-core は直接の依存ではなく、@e2e-dev/web が固定している版を使う
  const webPackage = path.join(ROOT, 'node_modules/@e2e-dev/web/package.json');
  if (!fs.existsSync(webPackage)) {
    fail('依存が入っていません。pnpm install を実行してください。');
  }
  return createRequire(fs.realpathSync(webPackage))(id);
}

async function up() {
  const previous = readState();
  if (previous) {
    if (isOwnedAlive(previous.preview) || isOwnedAlive(previous.browser)) {
      fail('この作業ツリーではすでに起動しています。doctor か down を実行してください。');
    }
    await teardown(previous);
  }

  // 通常の Chromium は、macOS でウィンドウの幅を 500 px より狭くできない
  const chromiumPath = requirePlaywright('playwright-core/lib/coreBundle')
    .registry.registry.findExecutable('chromium-headless-shell')
    .executablePath();
  if (!chromiumPath || !fs.existsSync(chromiumPath)) {
    fail(
      'Chromium がありません。pnpm exec e2e-web install chromium を実行してください。',
    );
  }

  const runId = new Date().toISOString().replace(/[:.]/g, '-');
  const evidenceDir = path.join(OUTPUT_DIR, runId);
  fs.mkdirSync(evidenceDir, { recursive: true });

  const buildLog = path.join(evidenceDir, 'build.log');
  const buildInputs = fingerprintBuildInputs();
  const build = spawnSync('pnpm', ['build'], { cwd: ROOT, encoding: 'utf8' });
  fs.writeFileSync(buildLog, `${build.stdout ?? ''}${build.stderr ?? ''}`);
  if (build.status !== 0) fail(`pnpm build が失敗しました。ログ: ${buildLog}`);

  const port = await findFreePort();
  const state = {
    runId,
    evidenceDir,
    baseUrl: `http://127.0.0.1:${port}`,
    commit: execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: ROOT,
      encoding: 'utf8',
    }).trim(),
    buildInputs,
    viewport: { width: 1440, height: 900 },
  };

  try {
    const previewLog = path.join(evidenceDir, 'preview.log');
    state.preview = spawnOwned(
      'pnpm',
      ['preview', '--ip', '127.0.0.1', '--port', String(port)],
      previewLog,
    );
    writeState(state);
    await waitFor('プレビュー', state.preview, previewLog, () =>
      servesCurrentDist(state.baseUrl),
    );

    const browserLog = path.join(evidenceDir, 'browser.log');
    state.profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-e2e-zero-to-hero-'));
    state.browser = spawnOwned(
      chromiumPath,
      [
        '--remote-debugging-port=0',
        `--user-data-dir=${state.profileDir}`,
        `--window-size=${state.viewport.width},${state.viewport.height}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--use-mock-keychain',
        '--password-store=basic',
        'about:blank',
      ],
      browserLog,
    );
    writeState(state);
    const portFile = path.join(state.profileDir, 'DevToolsActivePort');
    state.cdpUrl = await waitFor(
      'ブラウザ',
      state.browser,
      browserLog,
      async () => {
        const [cdpPort] = fs.readFileSync(portFile, 'utf8').split('\n');
        const url = `http://127.0.0.1:${cdpPort}`;
        return (await fetchText(`${url}/json/version`)) && url;
      },
    );
    writeState(state);
  } catch (error) {
    await teardown(state);
    throw error;
  }

  console.log(`起動しました: ${state.baseUrl}`);
  console.log(`証跡の保存先: ${path.relative(ROOT, evidenceDir)}`);
}

async function doctor() {
  const state = requireState();
  const checks = [
    ['プレビューのプロセスが動いている', () => isOwnedAlive(state.preview)],
    ['手元の dist を配信している', () => servesCurrentDist(state.baseUrl)],
    [
      'ビルド後にソースが変わっていない',
      () => fingerprintBuildInputs() === state.buildInputs,
    ],
    ['ブラウザのプロセスが動いている', () => isOwnedAlive(state.browser)],
    [
      'ブラウザに接続できる',
      async () => Boolean(await fetchText(`${state.cdpUrl}/json/version`)),
    ],
  ];
  let healthy = true;
  for (const [label, check] of checks) {
    const passed = await Promise.resolve()
      .then(check)
      .catch(() => false);
    healthy &&= passed;
    console.log(`${passed ? 'OK' : 'NG'} ${label}`);
  }
  console.log(`URL: ${state.baseUrl}`);
  console.log(`コミット: ${state.commit}`);
  console.log(`証跡の保存先: ${path.relative(ROOT, state.evidenceDir)}`);
  if (!healthy) fail('失敗した項目があります。down のあと up でやり直してください。');
}

async function down() {
  const state = requireState();
  await teardown(state);
  console.log(`停止しました。証跡: ${path.relative(ROOT, state.evidenceDir)}`);
}

async function poll(deadline, read, matches, describe) {
  while (true) {
    const value = await read();
    const matched = matches(value);
    if (Date.now() > deadline) {
      fail(
        matched
          ? `${ACTION_TIMEOUT_MS / 1000} 秒以内に成り立ちませんでした。`
          : describe(value),
      );
    }
    if (matched) return value;
    await sleep(100);
  }
}

// ページの応答が止まると、Playwright の評価処理は時間切れにならない。
// 条件が成り立たない理由を先に返せるように、期限より少し後で打ち切る
async function failIfUnresponsive(deadline, signal) {
  await sleep(deadline + 1_000 - Date.now(), undefined, { signal });
  fail('ブラウザが応答しません。');
}

// 残りが短くても、要素があれば読み取れるだけの時間は渡す
function timeLeft(deadline) {
  return { timeout: Math.max(500, deadline - Date.now()) };
}

// ページ内リンクはなめらかにスクロールするため、途中で撮ると表示が欠ける
async function waitForScrollEnd(page, deadline) {
  let previous;
  await poll(
    deadline,
    async () => {
      const current = await page.evaluate(() => `${scrollX},${scrollY}`);
      const settled = current === previous;
      previous = current;
      return settled;
    },
    (settled) => settled,
    () => 'スクロールが止まりません。',
  );
}

// setViewportSize の指定は接続を切ると消え、移動先のページが別の幅でスクロール位置を決めてしまう。
// ウィンドウの大きさは接続を切っても残る
async function resizeWindow(page, { width, height }, deadline) {
  const innerSize = () =>
    page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const matches = (inner) => inner.width === width && inner.height === height;

  const inner = await innerSize();
  if (!matches(inner)) {
    const session = await page.context().newCDPSession(page);
    const { windowId, bounds } = await session.send(
      'Browser.getWindowForTarget',
    );
    await session.send('Browser.setWindowBounds', {
      windowId,
      bounds: {
        width: width + bounds.width - inner.width,
        height: height + bounds.height - inner.height,
      },
    });
  }
  await poll(
    deadline,
    innerSize,
    matches,
    (actual) =>
      `表示領域が ${actual.width}x${actual.height} です（期待: ${width}x${height}）。`,
  );
}

const PAGE_COMMANDS = {
  goto: {
    usage: 'goto <パス> [期待するステータス]',
    arity: [1, 2],
    async run(page, [route, status = '200'], { state }) {
      const response = await page.goto(new URL(route, state.baseUrl).href);
      if (String(response?.status()) !== status) {
        fail(`ステータスが ${response?.status()} です（期待: ${status}）。`);
      }
      return `${status} ${await page.title()}`;
    },
  },
  click: {
    usage: 'click <ロケータ>',
    arity: [1, 1],
    async run(page, [selector]) {
      await page.locator(selector).click();
    },
  },
  fill: {
    usage: 'fill <ロケータ> <値>',
    arity: [2, 2],
    async run(page, [selector, value]) {
      await page.locator(selector).fill(value);
    },
  },
  press: {
    usage: 'press <キー>',
    arity: [1, 1],
    async run(page, [key]) {
      await page.keyboard.press(key);
    },
  },
  resize: {
    usage: 'resize <幅> <高さ>',
    arity: [2, 2],
    async run(page, size, { state, deadline }) {
      const [width, height] = size.map(Number);
      // 極端に大きくすると、その後のコマンドにもブラウザが応答しなくなる
      const max = 10_000;
      if (
        ![width, height].every(
          (px) => Number.isInteger(px) && px > 0 && px <= max,
        )
      ) {
        fail(`幅と高さは 1 以上 ${max} 以下の整数で指定してください。`);
      }
      state.viewport = { width, height };
      await resizeWindow(page, state.viewport, deadline);
      writeState(state);
      return page.evaluate(() => `${innerWidth}x${innerHeight}`);
    },
  },
  expect: {
    usage: 'expect <ロケータ> [含まれる文字列]',
    arity: [1, 2],
    async run(page, [selector, text = ''], { deadline }) {
      const target = page.locator(selector).filter({ visible: true });
      return poll(
        deadline,
        async () =>
          (await target.innerText(timeLeft(deadline)))
            .trim()
            .replace(/\s+/g, ' '),
        (actual) => actual.includes(text),
        (actual) => `「${text}」を含みません。実際: ${actual.slice(0, 200)}`,
      ).then((actual) => actual.slice(0, 200));
    },
  },
  'expect-in-view': {
    usage: 'expect-in-view <ロケータ>',
    arity: [1, 1],
    async run(page, [selector], { deadline }) {
      let previousPosition;
      return poll(
        deadline,
        async () => {
          const { position, ...view } = await page.locator(selector).evaluate(
            (element) =>
              new Promise((resolve) => {
                const observer = new IntersectionObserver(
                  ([entry]) => {
                    observer.disconnect();
                    const { x, y } = entry.boundingClientRect;
                    resolve({
                      // 要素の位置は内側の領域のスクロールで、ページの位置は追従する要素で必要になる
                      position: `${x},${y},${scrollX},${scrollY}`,
                      top: Math.round(y),
                      // isVisible は、ほかの要素に隠れていないと確かめられたときだけ true になる
                      inView: entry.intersectionRatio === 1 && entry.isVisible,
                    });
                  },
                  { trackVisibility: true, delay: 100 },
                );
                observer.observe(element);
              }),
            undefined,
            timeLeft(deadline),
          );
          const settled = position === previousPosition;
          previousPosition = position;
          return { ...view, settled };
        },
        ({ inView, settled }) => inView && settled,
        ({ top, settled }) =>
          settled
            ? `画面の上端から ${top} px にあり、全体が見えていません。`
            : 'スクロールが止まりません。',
      ).then(({ top }) => `上端から ${top} px`);
    },
  },
  'expect-count': {
    usage: 'expect-count <ロケータ> <見えている要素の数>',
    arity: [2, 2],
    async run(page, [selector, expected], { deadline }) {
      const visible = page.locator(selector).filter({ visible: true });
      return poll(
        deadline,
        () => visible.count(),
        (count) => count === Number(expected),
        (count) => `${count} 件見えています（期待: ${expected} 件）。`,
      ).then((count) => `${count} 件`);
    },
  },
  'expect-url': {
    usage: 'expect-url <パス>',
    arity: [1, 1],
    async run(page, [expected], { deadline }) {
      return poll(
        deadline,
        () => decodeURIComponent(page.url().replace(/^https?:\/\/[^/]+/, '')),
        (actual) => actual === expected,
        (actual) => `${actual} にいます（期待: ${expected}）。`,
      );
    },
  },
  capture: {
    usage: 'capture <機能 ID>/<名前>',
    arity: [1, 1],
    async run(page, [name], { state, deadline }) {
      if (!/^[a-z0-9-]+\/[a-z0-9-]+$/.test(name)) {
        fail('名前は <機能 ID>/<名前> の形で、英小文字・数字・ハイフンで書きます。');
      }
      const base = path.join(state.evidenceDir, name);
      fs.mkdirSync(path.dirname(base), { recursive: true });
      await waitForScrollEnd(page, deadline);
      const header = `url: ${page.url()}\ntitle: ${await page.title()}\n\n`;
      const snapshot = await page.locator('body').ariaSnapshot();
      fs.writeFileSync(`${base}.aria.txt`, `${header}${snapshot}\n`);
      await page.screenshot({ path: `${base}.png` });
      return `${path.relative(ROOT, base)}.{png,aria.txt}`;
    },
  },
};

async function connectPage(cdpUrl) {
  const { chromium } = requirePlaywright('playwright-core');
  const browser = await chromium.connectOverCDP(cdpUrl);
  return browser.contexts()[0].pages()[0];
}

export async function runPageCommand(
  name,
  args,
  loadState = requireState,
  connect = connectPage,
) {
  const deadline = Date.now() + ACTION_TIMEOUT_MS;
  const state = loadState();
  const { run } = PAGE_COMMANDS[name];
  let page;
  const execute = async () => {
    page = await connect(state.cdpUrl);
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    if (name !== 'resize') await resizeWindow(page, state.viewport, deadline);
    page.setDefaultTimeout(timeLeft(deadline).timeout);
    const outcome = await run(page, args, { state, deadline });
    if (pageErrors.length > 0) {
      fail(`ページで例外が発生しました: ${pageErrors.join(' / ')}`);
    }
    return outcome;
  };

  let outcome;
  let error;
  const timer = new AbortController();
  try {
    outcome = await Promise.race([
      execute(),
      failIfUnresponsive(deadline, timer.signal),
    ]);
  } catch (caught) {
    error = caught;
  } finally {
    timer.abort();
  }
  const entry = {
    at: new Date().toISOString(),
    command: [name, ...args],
    url: page?.url(),
    ok: !error,
    result: error ? error.message : (outcome ?? ''),
  };
  fs.appendFileSync(
    path.join(state.evidenceDir, 'actions.jsonl'),
    `${JSON.stringify(entry)}\n`,
  );
  if (error) throw error;
  console.log(`OK ${name}${outcome ? `: ${outcome}` : ''}`);
}

const LIFECYCLE_COMMANDS = { up, doctor, down };

function printUsage() {
  console.error(
    [
      '使い方: site.mjs <コマンド>',
      ...Object.keys(LIFECYCLE_COMMANDS),
      ...Object.values(PAGE_COMMANDS).map(({ usage }) => usage),
    ].join('\n  '),
  );
}

async function main([name, ...args]) {
  if (Object.hasOwn(LIFECYCLE_COMMANDS, name) && args.length === 0) {
    return LIFECYCLE_COMMANDS[name]();
  }
  if (Object.hasOwn(PAGE_COMMANDS, name)) {
    const [min, max] = PAGE_COMMANDS[name].arity;
    if (args.length >= min && args.length <= max) {
      return runPageCommand(name, args);
    }
  }
  printUsage();
  return fail('コマンドか引数の数が正しくありません。');
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2));
    // CDP の接続が残ると終了しないため、明示的に終える。ブラウザは動いたままになる
    process.exit(0);
  } catch (error) {
    console.error(`NG ${error instanceof CheckError ? error.message : error}`);
    process.exit(1);
  }
}
