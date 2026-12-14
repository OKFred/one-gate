import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from '@playwright/test';
import { authenticate, checkPages, allowedRequest } from './production.mjs';

const origin = 'https://app.example.test';
const system = '/api/v1/admin/system/';
const user = { SU_ACC: 'sample', SU_PASS: 'fixture-only', FAA: 'unused' };

const app = `
<body><script>
  const send = async (name) => (await fetch('/api/v1/admin/system/' + name, {method:'POST'})).json();
  const show = () => {
    document.body.innerHTML = '<main>Signed in</main>';
    if (location.hash === '#/me') {
      ['auth/gate/status', 'auth/check', 'menu/tree', 'auth/profile'].forEach(send);
    } else if (location.hash === '#/home') {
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
      if (!allowedRequest(origin, request.url(), request.method(), access.submission))
        return route.abort();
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
