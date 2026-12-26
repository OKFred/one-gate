/** Viewer on loopback. LAN mode waits for a separately started, paired publisher. */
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
const calculator = process.argv.includes('--calculator');
const sampled = process.argv.includes('--sampled');
const lan = calculator || process.argv.includes('--lan-fixture');
const session = lan ? process.env.IPHONE_GRANT_DIR : join(dir, 'session');
const html = join(dir, 'viewer.html');
const out = join(root, 'dist/iphone-demo');
const binary = join(dir, process.platform === 'win32' ? 'preview.exe' : 'preview');
const relay = lan || sampled || process.argv.includes('--relay');
const fallback = process.argv.includes('--frames');
const fixture = process.argv.includes('--pixel-fixture');
const expire = process.argv.includes('--expire');
const measure = process.argv.includes('--timecode');
if (measure) assert.ok(!lan && !sampled && !fallback && !expire);

function reportPlayback(samples, route, capabilityMs) {
  const p95 = (values) => values.toSorted((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1];
  const distinct = samples.filter((s, i) => !i || s.sequence !== samples[i - 1].sequence);
  const gaps = distinct.slice(1).map((s, i) => s.time - distinct[i].time);
  const first = distinct[0];
  const last = distinct.at(-1);
  assert.ok(distinct.length >= 20, 'No continuous decoded timecode sequence');
  assert.ok(distinct.every((s, i) => !i || s.sequence > distinct[i - 1].sequence));
  if (fixture) assert.ok(last.sequence < 60);
  const latency = fixture ? undefined : p95(distinct.map((s) => s.latency));
  console.log(
    JSON.stringify({
      source: fixture ? 'encoded' : 'canvas',
      route,
      received: samples.length,
      distinct: distinct.length,
      missed: last.sequence - first.sequence + 1 - distinct.length,
      coldFirstMs: Math.round(first.time + capabilityMs),
      afterProbeFirstMs: Math.round(first.time),
      fps: Math.round((10000 * gaps.length) / (last.time - first.time)) / 10,
      gapP95Ms: Math.round(p95(gaps)),
      maxGapMs: Math.round(Math.max(...gaps)),
      latencyP95Ms: latency === undefined ? undefined : Math.round(latency),
    }),
  );
  assert.ok(p95(gaps) < 250, 'Presentation is too sparse for continuous playback');
  if (!fixture)
    assert.ok(latency >= 0 && latency <= 600, 'Canvas presentation latency above target');
}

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

// Only the calculator crop is permitted in this explicit evidence mode.
async function observeCalculator(page, viewer, issues) {
  const shots = page.getByTestId('rtc-shot');
  const waitShot = async (index) => {
    await page.waitForFunction(
      (i) =>
        document.querySelectorAll('[data-testid="rtc-shot"]').length > i ||
        ['lost', 'ended'].includes(
          document.querySelector('[data-phase]')?.getAttribute('data-phase'),
        ),
      index,
      { timeout: index ? 24000 : 50000 },
    );
    assert.ok((await shots.count()) > index, 'Session ended before expected frame');
  };
  const capture = async (suffix) =>
    calculator && page.screenshot({ path: join(out, 'device-' + suffix + '.png') });
  await waitShot(0);
  const video = page.locator('video');
  assert.deepEqual(
    await video.evaluate((v) => [v.videoWidth, v.videoHeight, v.srcObject.getAudioTracks().length]),
    [480, 656, 0],
  );
  console.log(calculator ? 'Calculator image decoded' : 'Synthetic sample decoded');
  await waitShot(2);
  assert.equal(await viewer.getAttribute('data-route'), 'relay');
  await capture('live');
  await shots.nth(1).click();
  await waitShot(3);
  assert.equal(await shots.nth(1).getAttribute('aria-pressed'), 'true');
  await capture('replay');
  if (calculator) await delay(1200);
  await page.getByRole('button', { name: '返回实时' }).click();
  await waitShot(4);
  await delay(200);
  await capture('digits');
  await waitShot(5);
  await capture('clear');
  const samples = await shots.evaluateAll((list) => list.map((el) => el.querySelector('img')?.src));
  assert.ok(new Set(samples).size >= 5, 'Expected distinct device frames');
  console.log({ frames: await shots.count(), route: await viewer.getAttribute('data-route') });
  if (sampled) await page.getByRole('button', { name: '断开并清除画面' }).click();
  await page.waitForFunction(() => document.querySelector('video')?.srcObject === null, null, {
    timeout: 20000,
  });
  await shots.first().waitFor({ state: 'detached' });
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="rtc-viewer"] img').length === 0,
  );
  await delay(550);
  assert.deepEqual(issues, []);
  if (calculator) {
    const recording = page.video();
    await page.close();
    await recording.saveAs(join(out, 'device.webm'));
  }
}

async function run() {
  if (sampled) assert.ok(!lan && !fixture && !fallback && !expire);
  if (lan) {
    assert.ok(
      session && isAbsolute(session) && process.env.PREVIEW_HOST && process.env.PREVIEW_PEER,
    );
    assert.ok(!fixture && !fallback && !expire);
  }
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
      ...(lan ? ['-lan', process.env.PREVIEW_HOST, '-peer', process.env.PREVIEW_PEER] : []),
    ],
    {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  let browser;
  let grantedSession = false;
  const issues = [];
  try {
    await Promise.race([
      once(gateway.stdout, 'data'),
      once(gateway, 'exit').then(() => {
        throw Error('Gateway exited early');
      }),
    ]);
    grantedSession = true;
    const read = async (name) => JSON.parse(await readFile(join(session, name + '.json'), 'utf8'));
    const { port, ticket, pin, frameTicket: frameViewer } = await read('view');
    const { ticket: publisher, frameTicket: framePublisher } = await read('publish');
    const origin = 'https://127.0.0.1:' + port;
    browser = await chromium.launch({
      channel: 'chrome',
      args: ['--ignore-certificate-errors-spki-list=' + pin],
    });
    const viewport = { width: 1040, height: 900 };
    const page = await browser.newPage({
      viewport,
      ...(calculator ? { recordVideo: { dir, size: viewport } } : {}),
    });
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
        if (grant.clock) {
          const start = performance.now();
          window.milestones = {};
          const mark = (step) =>
            (window.milestones[step] ??= Math.round(performance.now() - start));
          window.WebSocket = class extends WebSocket {
            constructor(...args) {
              super(...args);
              const role = new URL(this.url).pathname;
              mark(role + '.join');
              this.addEventListener('message', (e) => {
                const { type } = JSON.parse(e.data);
                if (['ready', 'offer', 'answer'].includes(type)) mark(role + '.' + type);
              });
            }
            send(message) {
              mark(new URL(this.url).pathname + '.send');
              super.send(message);
            }
          };
        }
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
        publisher: fixture || lan ? undefined : publisher,
        calculator,
        sampled,
        frameViewer,
        framePublisher,
        pauseMs: fallback ? 5500 : undefined,
        clock: measure ? (fixture ? 'fixture' : 'canvas') : undefined,
        loseLease: expire,
      },
    );
    await page.goto(origin);
    const publication = fixture ? publishSample() : undefined;
    const viewer = page.getByTestId('rtc-viewer');
    if (calculator || sampled) {
      await observeCalculator(page, viewer, issues);
      return;
    }
    const decoded = page.waitForFunction(
      () => Number(document.querySelector('[data-frames]')?.getAttribute('data-frames')) >= 24,
      null,
      { timeout: lan ? 36000 : 16000 },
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
      path: join(
        out,
        lan ? 'rtc-lan.png' : fixture ? 'rtc-pixel.png' : relay ? 'rtc-relay.png' : 'rtc-live.png',
      ),
    });
    await page.getByTestId('rtc-shot').first().click();
    await delay(fixture || lan ? 580 : 1000);
    assert.ok((await frames()) > first);
    await page.getByRole('button', { name: '返回实时' }).click();
    const route = await viewer.getAttribute('data-route');
    console.log({ decoded: await frames(), route });
    // The Pion peer may discover the browser's direct candidate during ICE checks.
    if (relay) assert.equal(route, 'relay');
    else assert.ok(route === 'host' || route === 'prflx');
    if (publication || lan) {
      await publication;
      await page.waitForFunction(() => document.querySelector('video')?.srcObject === null);
      assert.equal(await page.getByTestId('rtc-shot').count(), 0);
    }
    if (measure) {
      console.log(
        await page.evaluate(() => ({ capabilityMs: window.capabilityMs, ...window.milestones })),
      );
      const { samples, capabilityMs } = await page.evaluate(() => ({
        samples: window.samples,
        capabilityMs: window.capabilityMs,
      }));
      reportPlayback(samples, route, capabilityMs);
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
    } else if (!publication && !lan)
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
    if (lan) {
      // This is a directory we asked the gateway to create exclusively. Do not
      // remove any pre-existing path when setup was rejected.
      if (grantedSession) {
        await rm(join(session, 'view.json'), { force: true });
        await rm(join(session, 'publish.json'), { force: true });
      }
    }
  }
}
try {
  await run();
} finally {
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
}
