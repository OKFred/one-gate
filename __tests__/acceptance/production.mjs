import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { parseEnv } from 'node:util';
import { privatePath, requireRelease, ReleaseError } from '../../tooling/deploy/gate.mjs';

const system = '/api/v1/admin/system/';
const login = system + 'auth/login';
const verify = system + 'auth/gate/verify';
const status = system + 'auth/gate/status';
const profile = system + 'auth/profile';

export const pages = {
  department: 'department/listAll',
  menu: 'menu/listAll',
  user: 'user/list',
  role: 'role/list',
  permission: 'permission/list',
  role_permission: 'role/listAll',
  'api-token': 'api-token/list',
};

const reads = new Set([
  profile,
  status,
  system + 'auth/check',
  system + 'auth/getButtonPermission',
  system + 'auth/sso/binding/summary',
  system + 'menu/tree',
  system + 'department/tree',
  system + 'role_permission/getPermissionsByRole',
  system + 'permission/listAll',
  ...Object.values(pages).map((resource) => system + resource),
  '/api/v1/admin/maintenance/cloudflare-usage/overview',
  '/api/v1/admin/i18n/language/listAll',
  '/api/v1/admin/i18n/region/listAll',
  '/api/v1/admin/i18n/translation/listAll',
  '/api/v1/personal/calendar/due',
]);

// The dashboard requests Iconify JSON. Serve only installed symbols without contacting a CDN.
const ui = createRequire(new URL('../../packages/ui/package.json', import.meta.url));
const iconOrigins = new Set(['https://api.iconify.design', 'https://api2.iconify.design']);

export function localIcons(request) {
  if (request.method() !== 'GET' || request.resourceType() !== 'fetch') return;
  const url = new URL(request.url());
  if (
    !iconOrigins.has(url.origin) ||
    url.username ||
    url.password ||
    url.pathname !== '/material-symbols.json' ||
    url.searchParams.size !== 1
  )
    return;

  const names = url.searchParams.get('icons')?.split(',');
  if (
    !names?.length ||
    names.length > 150 ||
    names.some((name) => name.length > 100 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name))
  )
    return;
  try {
    const icons = Object.fromEntries(
      names.map((name) => [name, ui('@iconify-icons/material-symbols/' + name + '.js').default]),
    );
    return { prefix: 'material-symbols', icons };
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    // A missing local symbol still fails the request and the browser check.
    return undefined;
  }
}

export function allowedRequest(origin, url, method, submission) {
  const target = new URL(url);
  if (target.origin !== origin || target.username || target.password) return false;
  if (method === 'GET') return !target.pathname.startsWith('/api/');
  if (method !== 'POST') return false;
  return (
    reads.has(target.pathname) ||
    ([login, verify].includes(target.pathname) && target.pathname === submission && !target.search)
  );
}

export function sessionFor(state, origin, username) {
  const saved = state?.origins?.find((item) => item.origin === origin);
  const localStorage = saved?.localStorage?.filter((entry) =>
    ['userInfo', 'hodor:auth-session'].includes(entry.name),
  );
  const user = JSON.parse(
    localStorage?.find((entry) => entry.name === 'userInfo')?.value ?? 'null',
  );
  if (!user?.token || user.username !== username) return undefined;
  const cookies = state.cookies.filter(
    (item) =>
      item.name === '__Host-hodor-totp-gate' &&
      item.domain === new URL(origin).hostname &&
      item.path === '/' &&
      item.secure === true &&
      item.httpOnly === true,
  );
  return { cookies, origins: [{ origin, localStorage }] };
}

// Reuse the application's algorithm. Submit only the current step through the normal UI.
async function currentCode(seed) {
  const { tsImport } = await import('tsx/esm/api');
  const { WebCryptoTotpGateCryptography } = await tsImport(
    '../../packages/admin/system/auth/totp-gate/infrastructure/web-crypto.ts',
    import.meta.url,
  );
  const left = 30000 - (Date.now() % 30000);
  if (left < 5000) await wait(left + 100);
  const [candidate] = await new WebCryptoTotpGateCryptography().createCandidates(seed, Date.now());
  return candidate.code;
}

function successful(page, origin, path) {
  return page
    .waitForResponse(
      (response) => response.url() === origin + path && response.request().method() === 'POST',
    )
    .then(async (response) => {
      requireRelease(response.status() === 200, 'Expected successful HTTP response');
      const body = await response.json();
      requireRelease(body?.ok === true, 'Application rejected the request');
      return body.data;
    });
}

export async function authenticate(context, origin, credentials, access, code = currentCode) {
  const page = await context.newPage();
  await page.goto(origin + '/#/home', { waitUntil: 'domcontentloaded' });
  const password = page.locator('input[type=password]');
  const otp = page.locator('input[autocomplete=one-time-code]');
  const main = page.getByRole('main');
  await password.or(otp).or(main).first().waitFor({ state: 'visible' });
  const checkOrigin = () => {
    const url = new URL(page.url());
    requireRelease(
      url.origin === origin && url.pathname === '/' && !url.search,
      'Unexpected sign-in origin',
    );
  };
  const submit = async (field, endpoint, value) => {
    checkOrigin();
    access.submission = endpoint;
    try {
      await field.fill(value);
      const [data] = await Promise.all([successful(page, origin, endpoint), field.press('Enter')]);
      return data;
    } finally {
      access.submission = undefined;
    }
  };
  if (await password.isVisible()) {
    checkOrigin();
    await page.locator('input[type=text],input:not([type])').first().fill(credentials.SU_ACC);
    const result = await submit(password, login, credentials.SU_PASS);
    requireRelease(result?.userObj?.username === credentials.SU_ACC, 'Login identity mismatch');
    await otp.or(main).first().waitFor({ state: 'visible' });
  }
  if (await otp.isVisible()) {
    const result = await submit(otp, verify, await code(credentials.FAA));
    requireRelease(result?.verified === true, 'Second factor failed');
  }
  await main.waitFor({ state: 'visible' });
  await page.close();
}

export async function checkPages(context, origin, username, scope) {
  const page = await context.newPage();
  let broken = false;
  page.on('pageerror', () => {
    broken = true;
  });
  page.on('console', (message) => {
    if (message.type() === 'error') broken = true;
  });
  page.on('response', (response) => {
    if (response.status() >= 400) broken = true;
  });
  const [gate, identity] = await Promise.all([
    successful(page, origin, status),
    successful(page, origin, profile),
    successful(page, origin, system + 'auth/check'),
    successful(page, origin, system + 'menu/tree'),
    page.goto(origin + '/#/me', { waitUntil: 'domcontentloaded' }),
  ]);
  requireRelease(
    gate?.verified === true && identity?.userObj?.username === username,
    'Server did not confirm the expected account and second factor',
  );
  const main = page.getByRole('main');
  await main.waitFor({ state: 'visible' });
  if (scope !== 'auth') {
    await page.goto(origin + '/#/home');
    await main.locator('a[href$="/calendar"]').first().waitFor({ state: 'visible' });
    requireRelease(
      page.url() === origin + '/#/home' &&
        !/\b(?:home\.(?:shortcuts|usage)|calendar\.open|map\.open)\b/i.test(await main.innerText()),
      'Home did not render correctly',
    );
  }
  if (scope === 'system') {
    for (const [name, resource] of Object.entries(pages)) {
      const url = origin + '/#/admin/system/' + name;
      try {
        await Promise.all([successful(page, origin, system + resource), page.goto(url)]);
        await main.waitFor({ state: 'visible' });
        requireRelease(page.url() === url && (await main.innerText()).trim(), 'Unexpected page');
      } catch {
        throw new ReleaseError('System page failed: ' + name);
      }
    }
  }
  requireRelease(!broken, 'Browser reported an application error');
  await page.close();
}

export async function acceptance(config, scope, accessCookie) {
  const origin = config.ONEGATE_ORIGIN;
  const credentials = parseEnv(readFileSync(privatePath(config.ONEGATE_SECRET_FILE), 'utf8'));
  requireRelease(
    credentials.SU_ACC && credentials.SU_PASS && credentials.FAA,
    'Missing local sign-in credentials',
  );
  const key = createHash('sha256')
    .update(JSON.stringify([origin, credentials.SU_ACC]))
    .digest('hex');
  const file =
    config.ONEGATE_SESSION_DIR &&
    join(privatePath(config.ONEGATE_SESSION_DIR, true), key + '.json');
  const previousFile = file && existsSync(file) ? file : config.ONEGATE_SESSION_STATE;
  const bundle = previousFile && JSON.parse(readFileSync(privatePath(previousFile), 'utf8'));
  const previous = bundle && sessionFor(bundle.storageState ?? bundle, origin, credentials.SU_ACC);
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch({ headless: true, channel: 'chromium' });
  try {
    const context = await browser.newContext({
      storageState: previous,
      serviceWorkers: 'block',
      acceptDownloads: false,
    });
    if (accessCookie) await context.addCookies([accessCookie]);
    context.setDefaultTimeout(30000);
    const access = { submission: undefined };
    await context.routeWebSocket('**/*', (socket) => socket.close());
    await context.route('**/*', async (route) => {
      const request = route.request();
      if (!allowedRequest(origin, request.url(), request.method(), access.submission)) {
        const icons = localIcons(request);
        if (icons) {
          return route.fulfill({ json: icons, headers: { 'Access-Control-Allow-Origin': origin } });
        }
        return route.abort();
      }
      if (request.method() !== 'POST') return route.continue();
      if (new URL(request.url()).pathname === access.submission) access.submission = undefined;
      try {
        const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 });
        if (response.status() >= 300 && response.status() < 400) return route.abort();
        return route.fulfill({ response });
      } catch {
        return route.abort();
      }
    });
    await authenticate(context, origin, credentials, access);
    await checkPages(context, origin, credentials.SU_ACC, scope);
    if (file) {
      const state = sessionFor(await context.storageState(), origin, credentials.SU_ACC);
      requireRelease(state?.cookies.length === 1, 'Verified session unavailable for reuse');
      const temporary = file + '.' + randomUUID();
      writeFileSync(temporary, JSON.stringify(state), { flag: 'wx', mode: 0o600 });
      try {
        renameSync(temporary, file);
      } finally {
        rmSync(temporary, { force: true });
      }
    }
  } finally {
    await browser.close();
  }
}
