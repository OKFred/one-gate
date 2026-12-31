import { expect, test, type Page } from '@playwright/test';
import { consoleFixture } from '../support/browser.ts';

test('同一浏览器在同机不同端口分别登录与退出公司控制台', async ({ context }) => {
  const cleanup = new AsyncDisposableStack();
  async function login(project: string) {
    const fixture = await consoleFixture(project);
    cleanup.defer(fixture.close);
    const tab = await context.newPage();
    await tab.goto(fixture.origin);
    await tab.getByLabel('管理员密钥').fill(fixture.key);
    await tab.getByLabel('动态验证码').fill(fixture.code());
    await tab.getByRole('button', { name: '进入控制台' }).click();
    await expect(tab.getByTestId('project')).toHaveText(project);
    return tab;
  }
  try {
    const north = await login('north');
    const south = await login('south');
    const first = new URL(north.url());
    const second = new URL(south.url());
    expect(first.hostname).toBe('127.0.0.1');
    expect(second.hostname).toBe(first.hostname);
    expect(second.port).not.toBe(first.port);

    await Promise.all([north.reload(), south.reload()]);
    await expect(north.getByTestId('project')).toHaveText('north');
    await expect(south.getByTestId('project')).toHaveText('south');
    await north.getByRole('button', { name: '退出登录' }).click();
    await expect(north.getByRole('button', { name: '进入控制台' })).toBeVisible();

    await Promise.all([north.reload(), south.reload()]);
    await expect(north.getByRole('button', { name: '进入控制台' })).toBeVisible();
    await expect(south.getByTestId('project')).toHaveText('south');
    await south.getByRole('button', { name: '退出登录' }).click();
    await expect(south.getByRole('button', { name: '进入控制台' })).toBeVisible();
  } finally {
    await cleanup.disposeAsync();
  }
});

async function checkWidth(page: Page) {
  const overflow = await page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll('dialog[open]')].some(
      (element) => element.scrollWidth > element.clientWidth + 1,
    ),
  );
  expect(overflow).toBe(false);
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 375, height: 812 },
]) {
  test(`应用凭据、接口授权与会话 · ${viewport.width}px`, async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    const { origin, key, code, close } = await consoleFixture();
    const errors: string[] = [];
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const row = page.getByTestId('application');
    const dialog = page.getByRole('dialog');
    const secret = page.getByTestId('client-secret');
    const scope = (id: string) => page.locator(`input[name="scope"][value="${id}"]`);
    const name = '仓储服务';
    page.on('pageerror', (error) => errors.push(error.name));
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const url = message.location().url;
      // Chromium also reports the expected HTTP failures for first load and stale writes.
      if (url === origin + '/admin/state' && /status of 401/.test(message.text())) return;
      if (url === origin + '/admin/update' && /status of 409/.test(message.text())) return;
      errors.push('console.error');
    });
    try {
      await page.setViewportSize(viewport);
      await page.goto(origin);
      await expect(button('进入控制台')).toBeVisible();
      await checkWidth(page);
      await page.getByLabel('管理员密钥').fill(key);
      await page.getByLabel('动态验证码').fill(await code());
      await button('进入控制台').click();
      await expect(page.getByTestId('project')).toHaveText('demo');
      await expect(page.getByRole('heading', { name: '应用管理' })).toBeVisible();
      await expect(row).toHaveCount(0);
      await button('新建应用').click();
      await expect(scope('orders.list')).not.toBeChecked();
      await expect(scope('inventory.create')).not.toBeChecked();
      await page.getByLabel('应用名称').fill(name);
      await scope('orders.list').check();
      await checkWidth(page);
      await button('创建应用').click();
      await expect(secret).toBeVisible();
      const first = await secret.innerText();
      expect(first.length).toBeGreaterThan(20);
      await expect(dialog.getByTestId('client-id')).toBeVisible();
      await checkWidth(page);
      await button('已妥善保存').click();
      await expect(secret).toHaveCount(0);
      await expect(row).toContainText(name);
      await expect(row).toContainText('已启用');
      await expect(row).toContainText('1 个接口');
      await checkWidth(page);
      await page.getByLabel('搜索应用').fill('无匹配项');
      await expect(row).toHaveCount(0);
      await button('清除筛选').click();
      await expect(row).toHaveCount(1);

      await button('接口清单').click();
      const routes = page.getByTestId('route');
      await expect(routes).toHaveCount(2);
      await page.getByLabel('接口模块').selectOption('inventory');
      await expect(routes).toHaveCount(1);
      await expect(routes).toContainText('新增库存');
      await expect(routes).toContainText('/gateway/inventory.create');
      await checkWidth(page);
      await button('接入指南').click();
      await expect(dialog).toContainText('/oauth/token');
      await checkWidth(page);
      await button('关闭').click();

      await button('应用管理').click();
      await button('编辑授权').click();
      await expect(scope('orders.list')).toBeChecked();
      await scope('inventory.create').check();
      await button('保存更改').click();
      await expect(row).toContainText('2 个接口');
      await expect(button('刷新')).toBeEnabled();

      // Simulate a stale editor. The actual backend must reject the version.
      await page.route(
        '**/admin/update',
        async (route) => {
          const body: unknown = route.request().postDataJSON();
          if (!body || typeof body !== 'object') throw new Error('Missing update payload');
          await route.continue({ postData: JSON.stringify({ ...body, version: 1 }) });
        },
        { times: 1 },
      );
      await button('编辑授权').click();
      await scope('orders.list').uncheck();
      const conflict = page.waitForResponse((res) => res.url() === origin + '/admin/update');
      await button('保存更改').click();
      expect((await conflict).status()).toBe(409);
      await expect(page.getByRole('alert')).toContainText('信息已变更');
      await expect(button('刷新')).toBeEnabled();
      await expect(row).toContainText('2 个接口');

      await button('轮换密钥').click();
      await expect(dialog).toContainText('立即失效');
      await button('确认轮换').click();
      await expect(secret).toBeVisible();
      const second = await secret.innerText();
      expect(second.length > 20 && first !== second).toBe(true);
      await button('已妥善保存').click();
      await expect(secret).toHaveCount(0);
      await button('停用').click();
      await button('确认停用').click();
      await expect(row).toContainText('已停用');
      await button('启用').click();
      await button('确认启用').click();
      await expect(row).toContainText('已启用');
      await expect(button('刷新')).toBeEnabled();
      await checkWidth(page);
      const visible = await page.content();
      const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
      for (const value of [first, second, key]) {
        expect([visible, storage, page.url()].some((s) => s.includes(value))).toBe(false);
      }
      await page.screenshot({ path: testInfo.outputPath('console.png'), fullPage: true });
      await button('退出登录').click();
      await expect(button('进入控制台')).toBeVisible();
      await expect(row).toHaveCount(0);
      expect(errors).toEqual([]);
    } finally {
      await close();
    }
  });
}
