/** Loopback-only integration. Uses no login, external ICE service or physical device. */
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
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
const fixture = process.argv.includes('--pixel-fixture');
const expire = process.argv.includes('--expire');

// Opt in only with a trusted local build and a verified synthetic MediaBridge sample.
// Nothing in this runner connects to a device or grants the viewer access to a file.
async function publishSample() {
  assert.ok(!fallback && !expire, 'Fault injection requires the synthetic canvas publisher');
  const base = process.env.IPHONE_FIXTURE_DIR;
  assert.ok(base && isAbsolute(base));
  const bytes = await readFile(join(base, 'encoded.bin'));
  assert.ok(bytes.length > 0 && bytes.length <= 2 * 1024 * 1024);
  const name = process.platform === 'win32' ? 'iphone-publish.exe' : 'iphone-publish';
  const child = spawn(join(base, name), [join(session, 'publish.json')], {
    windowsHide: true,
    timeout: 20000,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  let result = '';
  child.stdout.on('data', (chunk) => {
    result += chunk;
  });
  child.stdin.on('error', () => {});
  child.stdin.end(bytes);
  const [code] = await once(child, 'close');
  assert.equal(code, 0, 'The local H.264 publisher failed');
  const { frames, bytes: sent } = JSON.parse(result);
  assert.equal(frames, 60);
  assert.equal(sent + 12 * frames, bytes.length);
  console.log({ sent: frames, payloadBytes: sent });
}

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
        const { loseLease, ...tickets } = grant;
        window.previewGrant = tickets;
        if (!loseLease) return;
        let dropped = false;
        window.addEventListener(
          'expire-viewer',
          () => {
            dropped = true;
          },
          { once: true },
        );
        window.WebSocket = class extends WebSocket {
          constructor(...args) {
            super(...args);
            if (new URL(this.url).pathname === '/view') {
              this.addEventListener(
                'message',
                (event) => {
                  if (dropped && JSON.parse(event.data).type === 'lease')
                    event.stopImmediatePropagation();
                },
                true,
              );
            }
          }
        };
      },
      {
        viewer: ticket,
        publisher: fixture ? undefined : publisher,
        frameViewer,
        framePublisher,
        pauseMs: fallback ? 5500 : undefined,
        loseLease: expire,
      },
    );
    await page.goto(origin);
    const publication = fixture ? publishSample() : undefined;
    const viewer = page.getByTestId('rtc-viewer');
    const decoded = page.waitForFunction(
      () => Number(document.querySelector('[data-frames]')?.getAttribute('data-frames')) >= 24,
      null,
      { timeout: 16000 },
    );
    if (publication) await Promise.race([decoded, publication.then(() => decoded)]);
    else await decoded;
    assert.equal(await viewer.getAttribute('data-phase'), 'live');
    assert.equal(
      await page.locator('video').evaluate((v) => v.srcObject.getAudioTracks().length),
      0,
    );
    const frames = async () => Number(await viewer.getAttribute('data-frames'));
    const first = await frames();
    await page.screenshot({
      path: join(out, fixture ? 'rtc-pixel.png' : relay ? 'rtc-relay.png' : 'rtc-live.png'),
    });
    await page.getByTestId('rtc-shot').first().click();
    await delay(fixture ? 580 : 1000);
    assert.ok((await frames()) > first);
    await page.getByRole('button', { name: '返回实时' }).click();
    const route = await viewer.getAttribute('data-route');
    console.log({ decoded: await frames(), route });
    // The Pion peer may discover the browser's direct candidate during ICE checks.
    if (relay) assert.equal(route, 'relay');
    else assert.ok(route === 'host' || route === 'prflx');
    if (publication) {
      await publication;
      await page.waitForFunction(() => document.querySelector('video')?.srcObject === null);
      assert.equal(await page.getByTestId('rtc-shot').count(), 0);
    }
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
    if (expire) {
      await page.getByTestId('rtc-shot').first().click();
      await page.evaluate(() => window.dispatchEvent(new Event('expire-viewer')));
      await page.waitForFunction(
        () => document.querySelector('[data-phase]')?.getAttribute('data-phase') === 'lost',
        null,
        { timeout: 5700 },
      );
      assert.equal(await viewer.locator('img').count(), 0);
      console.log({ lease: 'lost', replay: 'cleared' });
    } else if (!publication) await page.getByRole('button', { name: '断开并清除画面' }).click();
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
