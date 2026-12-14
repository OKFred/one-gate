import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from '@playwright/test';
import { authenticate, checkPages, allowedRequest, localIcons } from './production.mjs';

const origin = 'https://app.example.test';
const system = '/api/v1/admin/system/';
const user = { SU_ACC: 'sample', SU_PASS: 'fixture-only', FAA: 'unused' };

const app = `
<body><script>
  const send = async (name) => (await fetch('/api/v1/admin/system/' + name, {method:'POST'})).json();
  const show = async () => {
    document.body.innerHTML = '<main>Signed in</main>';
    if (location.hash === '#/me') {
      ['auth/gate/status', 'auth/check', 'menu/tree', 'auth/profile'].forEach(send);
    } else if (location.hash === '#/home') {
      const response = await fetch('https://api.iconify.design/material-symbols.json?icons=home,person');
      const {icons} = await response.json();
      if (!icons.home.body || !icons.person.body) throw Error('Missing symbols');
      document.body.innerHTML = '<main><a href="#/calendar">Calendar</a></main>';
    } else {
      const page = location.hash.split('/').at(-1);
      const request = { menu:'menu/listAll', department:'department/listAll', role_permission:'role/listAll' }[page];
      document.body.innerHTML = '<main>Page</main>';
      send(request || page + '/list');
    }
  };
  window.onhashchange = show;
  if (localStorage.getItem('signed')) show();
  else {
    document.body.innerHTML = '<input type="text"><input type="password">';
    document.querySelector('input[type=password]').onkeydown = async (event) => {
      if (event.key !== 'Enter' || !(await send('auth/login')).ok) return;
      document.body.innerHTML = '<input autocomplete="one-time-code">';
      document.querySelector('input').onkeydown = async (event) => {
        if (event.key !== 'Enter' || !(await send('auth/gate/verify')).ok) return;
        localStorage.setItem('signed','1');
        show();
      };
    };
  }
</script></body>`;

// All responses are fixtures, even the HTML. Never contact a configured host or read credentials.
test('browser signs in once, reuses the session and checks all seven pages without business writes', async (t) => {
  const browser = await chromium.launch({ channel: 'chromium', headless: true });
  t.after(() => browser.close());
  async function setup(fail = '') {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    context.setDefaultTimeout(30000);
    const calls = [];
    const access = {};
    await context.route('**/*', async (route) => {
      const request = route.request();
      if (!allowedRequest(origin, request.url(), request.method(), access.submission)) {
        const icons = localIcons(request);
        if (icons)
          return route.fulfill({ json: icons, headers: { 'Access-Control-Allow-Origin': origin } });
        return route.abort();
      }
      if (request.method() === 'GET') return route.fulfill({ contentType: 'text/html', body: app });
      const name = request.url().slice((origin + system).length);
      calls.push(name);
      return route.fulfill({
        json: {
          ok: name !== fail,
          data: {
            verified: !(name === 'auth/gate/status' && fail === 'unverified'),
            userObj: { username: user.SU_ACC },
          },
        },
      });
    });
    return {
      context,
      calls,
      signIn: () => authenticate(context, origin, user, access, () => '000000'),
    };
  }
  const { context, calls, signIn } = await setup();
  await signIn();
  await signIn();
  await checkPages(context, origin, user.SU_ACC, 'system');
  assert.deepEqual(calls.slice(0, 2), ['auth/login', 'auth/gate/verify']);
  assert.deepEqual(
    calls.filter((name) => !name.startsWith('auth/')),
    [
      'menu/tree',
      'department/listAll',
      'menu/listAll',
      'user/list',
      'role/list',
      'permission/list',
      'role/listAll',
      'api-token/list',
    ],
  );
  assert.equal(calls.length, 13);
  await assert.rejects(checkPages(context, origin, 'other', 'auth'), /expected account/);
  await context.close();

  for (const failure of ['auth/login', 'auth/gate/verify', 'unverified', 'role/list']) {
    const attempt = await setup(failure);
    if (failure.startsWith('auth/')) {
      await assert.rejects(attempt.signIn(), /rejected/);
      assert.equal(attempt.calls.filter((call) => call === failure).length, 1);
    } else {
      await attempt.signIn();
      await assert.rejects(
        checkPages(attempt.context, origin, user.SU_ACC, 'system'),
        failure === 'unverified' ? /second factor/ : /System page failed: role/,
      );
    }
    await attempt.context.close();
  }
});

test('only exact Iconify fetches for bundled Material Symbols get a local response', () => {
  const url = 'https://api2.iconify.design/material-symbols.json?icons=home,expand-more';
  const lookup = (address, method = 'GET', type = 'fetch') =>
    localIcons({
      url: () => address,
      method: () => method,
      resourceType: () => type,
    });
  assert.equal(lookup(url).prefix, 'material-symbols');
  assert.ok(lookup(url).icons['expand-more'].body);
  assert.equal(allowedRequest(origin, url, 'GET'), false);
  assert.equal(lookup(url, 'POST'), undefined);
  assert.equal(lookup(url, 'GET', 'script'), undefined);
  for (const other of [
    url.replace('https:', 'http:'),
    url.replace('.design', '.design.example.test'),
    url.replace('material-symbols', 'other'),
    url.replace('home', '../home'),
    url.replace('home', 'missing-symbol-never-bundled'),
    url + '&icons=person',
    url + '&extra=1',
  ])
    assert.equal(lookup(other), undefined);
});
