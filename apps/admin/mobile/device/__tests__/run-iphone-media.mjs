/** Loopback-only integration. Uses no login, external ICE service or physical device. */
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from '@playwright/test';
import { build } from 'vite';
import react from '@vitejs/plugin-react';

const root = fileURLToPath(new URL('../../../../../', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'iphone-lab-'));
const session = join(dir, 'session');
const html = join(dir, 'viewer.html');
const out = join(root, 'dist/iphone-demo');
const binary = join(dir, process.platform === 'win32' ? 'preview.exe' : 'preview');
const relay = process.argv.includes('--relay');
const fallback = process.argv.includes('--frames');

async function compile() {
  const bundle = await build({
    configFile: false,
    define: { 'process.env.NODE_ENV': '"production"' },
    publicDir: false,
    plugins: [react()],
    logLevel: 'error',
    build: {
      lib: {
        entry: fileURLToPath(new URL('./iphone-media.tsx', import.meta.url)),
        formats: ['iife'],
        name: 'IphoneMedia',
      },
      target: 'esnext',
      write: false,
    },
  });
  const { output } = Array.isArray(bundle) ? bundle[0] : bundle;
  assert.equal(output.length, 1);
  await writeFile(
    html,
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="icon" href="data:,"><style>body{background:#edf2f6;margin:0;padding:2vw}</style>
  <main></main><script>${output[0].code.replaceAll('</script', '<\\/script')}</script></html>`,
  );
  execFileSync('go', ['build', '-mod=readonly', '-o', binary, '.'], {
    cwd: join(root, 'tooling/iphone-preview'),
    windowsHide: true,
  });
  await mkdir(out, { recursive: true });
}

async function run() {
  await compile();
  const gateway = spawn(
    binary,
    [
      '-session',
      session,
      '-page',
      html,
      ...(relay ? ['-relay'] : []),
      ...(fallback ? ['-frames'] : []),
    ],
    {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  let browser;
  const issues = [];
  try {
    await Promise.race([
      once(gateway.stdout, 'data'),
      once(gateway, 'exit').then(() => {
        throw Error('Gateway exited early');
      }),
    ]);
    const read = async (name) => JSON.parse(await readFile(join(session, name + '.json'), 'utf8'));
    const { port, ticket, pin, frameTicket: frameViewer } = await read('view');
    const { ticket: publisher, frameTicket: framePublisher } = await read('publish');
    const origin = 'https://127.0.0.1:' + port;
    browser = await chromium.launch({
      channel: 'chrome',
      args: ['--ignore-certificate-errors-spki-list=' + pin],
    });
    const page = await browser.newPage({ viewport: { width: 1040, height: 870 } });
    page.on('pageerror', () => issues.push('page error'));
    page.on('console', (m) => {
      if (m.type() === 'error') issues.push('console error');
    });
    page.on('request', (request) => {
      if (!request.url().startsWith(origin + '/')) issues.push('unexpected request');
    });
    await page.addInitScript(
      (grant) => {
        window.previewGrant = grant;
      },
      {
        viewer: ticket,
        publisher,
        frameViewer,
        framePublisher,
        pauseMs: fallback ? 5500 : undefined,
      },
    );
    await page.goto(origin);
    const viewer = page.getByTestId('rtc-viewer');
    await page.waitForFunction(
      () => Number(document.querySelector('[data-frames]')?.getAttribute('data-frames')) >= 24,
      null,
      { timeout: 16000 },
    );
    assert.equal(await viewer.getAttribute('data-phase'), 'live');
    assert.equal(
      await page.locator('video').evaluate((v) => v.srcObject.getAudioTracks().length),
      0,
    );
    const frames = async () => Number(await viewer.getAttribute('data-frames'));
    const first = await frames();
    await page.screenshot({ path: join(out, relay ? 'rtc-relay.png' : 'rtc-live.png') });
    await page.getByTestId('rtc-shot').first().click();
    await delay(1000);
    assert.ok((await frames()) > first);
    await page.getByRole('button', { name: '返回实时' }).click();
    console.log({ decoded: await frames(), route: await viewer.getAttribute('data-route') });
    assert.equal(await viewer.getAttribute('data-route'), relay ? 'relay' : 'host');
    if (fallback) {
      const before = await frames();
      await page.evaluate(() => window.dispatchEvent(new Event('pause-synthetic-rtc')));
      const still = page.getByTestId('rtc-fallback');
      await still.waitFor({ state: 'visible', timeout: 5100 });
      assert.equal(await viewer.getAttribute('data-phase'), 'fallback');
      const firstWebP = Number(await viewer.getAttribute('data-webp'));
      await page.waitForFunction(
        (n) => Number(document.querySelector('[data-webp]')?.getAttribute('data-webp')) > n,
        firstWebP,
        { timeout: 2100 },
      );
      await page.screenshot({ path: join(out, 'rtc-fallback.png') });
      await still.waitFor({ state: 'detached', timeout: 7500 });
      assert.equal(await viewer.getAttribute('data-phase'), 'live');
      await delay(850);
      assert.ok((await frames()) > before);
      console.log({ fallback: 'WebP', recovered: await frames() });
    }
    await page.getByRole('button', { name: '断开并清除画面' }).click();
    await page.waitForFunction(() => document.querySelector('video')?.srcObject === null);
    assert.equal(await page.getByTestId('rtc-shot').count(), 0);
    assert.equal(await page.getByTestId('rtc-fallback').count(), 0);
    assert.deepEqual(issues, []);
  } finally {
    await browser?.close();
    if (gateway.exitCode === null) {
      gateway.kill();
      await once(gateway, 'exit').catch(() => {});
    }
  }
}
try {
  await run();
} finally {
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
}
