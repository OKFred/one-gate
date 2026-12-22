import { expect, test, type Locator, type Page } from '@playwright/test';
import { fulfillOk } from '../../../../../__tests__/e2e/support/cloudflare-home-fixture';
import {
  createFixtureScenarioBundle,
  fixtureTaskIdentity,
  installMobileTaskRuntimeFixture,
  runtimePermissions,
} from '../../../../../__tests__/e2e/support/mobile-task-runtime-fixture';
import { readE2EEnvironment } from '../../../../../__tests__/e2e/support/test-environment';

const environment = readE2EEnvironment();
test.skip(
  !environment.mockAuth ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(environment.baseUrl).hostname),
  'Requires isolated loopback mock-auth fixture.',
);
test.use({ storageState: { cookies: [], origins: [] } });

const clientId = 'fixture-device-one';
const preflight = 'iph-order.preflight';
const preview = 'iph-order.preview';
const dispatchDefaults = { clientId, priority: 'LOW', preemptRunning: false };
const button = (panel: Locator, name: string) => panel.getByRole('button', { name, exact: true });

async function openPreview(
  page: Page,
  permissions = runtimePermissions,
  langCode: 'en-US' | 'zh-CN' = 'en-US',
) {
  const zh = langCode === 'zh-CN';
  const bundle = createFixtureScenarioBundle();
  bundle.bundleId = bundle.manifest.bundleId = 'iph-order';
  bundle.manifest.scripts = [preflight, preview, 'iph-order.local'].map((scriptId) => ({
    scriptId,
    title: scriptId,
    kind: 'client',
    entryFile: 'dist/bundle-entry.js',
    version: 1,
    defaultTimeoutMs: scriptId === preflight ? 30_000 : 300_000,
    maxTimeoutMs: scriptId === preflight ? 30_000 : 300_000,
  }));
  const fixture = await installMobileTaskRuntimeFixture(page, {
    permissions,
    langCode,
    scenarioBundles: [bundle],
  });
  const snapshot = fixture.runtime[clientId].snapshot;
  if (!snapshot) throw new Error('Missing device snapshot');
  snapshot.running = null;
  snapshot.queued = [];
  fixture.runtime[clientId].cancellableTaskIds = [];

  const result = { readyCount: 1, paid: false, pending: false, mismatch: false };
  const detailReads: string[] = [];
  const listReads: unknown[] = [];
  function task(id: number) {
    const request = fixture.dispatchRequests[id - 1];
    const check = request.scriptId === preflight;
    const none = check && result.readyCount === 0;
    const pending = !check && result.pending;
    const overBudget = !check && Number(request.params.budgetFen) < 2345;
    const data = check
      ? {
          readyCount: result.readyCount,
          nodeVersion: 'v24.1.0',
          nodeSupported: true,
          wrapperStatus: 'executable',
        }
      : {
          submitted: false,
          paid: result.paid,
          ...(overBudget
            ? { mayHaveChangedCart: true }
            : { checkoutReached: true, itemCount: 2, totalFen: 2345 }),
          selectedItems: [
            { name: zh ? '茉莉奶茶' : 'Tea', quantity: 1, required: false, source: 'requested' },
            { name: zh ? '打包杯' : 'Cup', quantity: 2, required: true, source: 'automatic' },
            { name: zh ? '少冰' : 'Less ice', quantity: 1, required: true, source: 'preference' },
            { name: 'secret-12345678', quantity: 1, required: false, source: 'requested' },
          ],
        };
    const failureCode = none
      ? 'IPH_NO_READY_DEVICE'
      : overBudget
        ? 'IPH_PREVIEW_BUDGET_EXCEEDED'
        : null;
    return {
      ...fixtureTaskIdentity(id),
      ...(result.mismatch ? { traceId: fixtureTaskIdentity(9).traceId } : {}),
      ...dispatchDefaults,
      id,
      protocolVersion: 2,
      scriptId: request.scriptId,
      scriptVersion: 1,
      paramsJson: JSON.stringify(request.params),
      creatorId: 42,
      createTimeUtc: Date.now() - 3000,
      startedAtUtc: pending ? null : Date.now() - 2000,
      finishedAtUtc: pending ? null : Date.now(),
      status: pending ? 'PENDING' : failureCode ? 'FAILURE' : 'SUCCESS',
      resultCode: pending ? null : (failureCode ?? (check ? 'OK' : 'IPH_PREVIEW_CHECKOUT_READY')),
      resultMessage: 'private fixture log',
      resultDataJson: pending ? null : JSON.stringify(data),
    };
  }
  await page.route('**/api/v1/admin/mobile/async-task/get', (route) => {
    const { taskId } = route.request().postDataJSON() as { taskId: string };
    detailReads.push(taskId);
    const index = fixture.dispatchRequests.findIndex(
      (_, i) => fixtureTaskIdentity(i + 1).taskId === taskId,
    );
    return route.fulfill(fulfillOk(index < 0 ? null : task(index + 1)));
  });
  await page.route('**/api/v1/admin/mobile/async-task/list', (route) => {
    listReads.push(route.request().postDataJSON());
    const current = task(2);
    const unrelated = {
      ...current,
      ...fixtureTaskIdentity(3),
      paramsJson: JSON.stringify({
        ...fixture.dispatchRequests[1].params,
        previewId: fixtureTaskIdentity(4).taskId,
      }),
    };
    return route.fulfill(
      fulfillOk({
        list: [unrelated, current],
        total: 2,
        totalPage: 1,
        currentPage: 1,
        pageSize: 10,
      }),
    );
  });
  await page.goto('/#/admin/mobile/device');
  await page
    .getByRole('row')
    .filter({ hasText: clientId })
    .getByRole('button', { name: zh ? '设备状态' : 'Device Status', exact: true })
    .click();
  await page
    .getByRole('tab', { name: zh ? '当前任务与队列' : 'Current task and queue', exact: true })
    .click();
  return { fixture, panel: page.getByTestId('iphone-preview'), result, detailReads, listReads };
}

async function fillPreview(panel: Locator, budget = '25.10') {
  await button(panel, 'Check iPhones').click();
  await expect(panel).toContainText('Ready iPhones');
  await panel.locator('input[name="shop"]').fill('Tea shop');
  await panel.locator('textarea[name="items"]').fill('Tea\nCake');
  await panel.locator('input[name="pref"]').fill('Less ice');
  await panel.locator('input[name="budget"]').fill(budget);
}

test('checks pairing, validates the budget and confirms once before showing a sanitized receipt', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(String(response.status()));
  });
  const { fixture, panel, result, detailReads } = await openPreview(page);
  await expect(button(panel, 'Check iPhones')).toBeEnabled();
  expect(fixture.dispatchRequests).toHaveLength(0);
  await expect(
    button(page.getByTestId('scenario-task-panel'), 'Dispatch scenario task'),
  ).toHaveCount(0);
  expect(await panel.evaluate((el) => el.getRootNode() === document)).toBe(true);
  await panel.screenshot({ path: test.info().outputPath('iphone-form-desktop.png') });
  await page.setViewportSize({ width: 375, height: 812 });
  await fillPreview(panel, '500.01');
  const review = button(panel, 'Review preview');
  const start = button(panel, 'Start preview');
  await review.click();
  await expect(panel).toContainText('Enter ¥0.01 to ¥500.00');
  await expect(start).toBeHidden();
  await panel.locator('input[name="budget"]').fill('25.10');
  await review.click();
  await expect(panel).toContainText('Tea shop');
  await expect(panel).toContainText('25.10');
  await panel.screenshot({ path: test.info().outputPath('iphone-review-mobile.png') });
  await button(panel, 'Back to edit').click();
  expect(fixture.dispatchRequests).toEqual([
    { ...dispatchDefaults, scriptId: preflight, params: {}, timeoutMs: 30_000 },
  ]);
  await review.click();
  result.pending = true;
  await start.click();
  await expect(panel).toContainText('Task accepted');
  await expect(panel).not.toContainText('Checkout verified');
  await expect.poll(() => detailReads).toContain(fixtureTaskIdentity(2).taskId);
  result.pending = false;
  await expect(panel).toContainText('Checkout verified');
  for (const label of ['23.45', 'Cup', 'Required', 'Added automatically', 'By preference']) {
    await expect(panel).toContainText(label);
  }
  await expect(panel).not.toContainText(/secret-12345678|private fixture log/u);
  await expect(panel).toContainText('Started');
  await expect(panel).toContainText('Ended');
  expect(fixture.dispatchRequests).toHaveLength(2);
  expect(fixture.dispatchRequests[1]).toEqual({
    ...dispatchDefaults,
    scriptId: preview,
    timeoutMs: 300_000,
    params: {
      previewId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
      ),
      shop: 'Tea shop',
      items: ['Tea', 'Cake'],
      pref: 'Less ice',
      budgetFen: 2510,
    },
  });
  expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(errors).toEqual([]);
  await page.setViewportSize({ width: 375, height: 1100 });
  await panel.screenshot({ path: test.info().outputPath('iphone-receipt-mobile.png') });
});

test('an uncertain dispatch is recovered by matching the preview ID and reading the task, never resending', async ({
  page,
}) => {
  const { fixture, panel, detailReads, listReads } = await openPreview(page);
  await fillPreview(panel);
  fixture.dispatchMode = 'unknown';
  await button(panel, 'Review preview').click();
  await button(panel, 'Start preview').click();
  await expect(panel).toContainText('Outcome unknown');
  await page.getByRole('tab', { name: 'Overview', exact: true }).click();
  await expect(panel).toHaveCount(0);
  await page.getByRole('tab', { name: 'Current task and queue', exact: true }).click();
  await expect(panel).toContainText('Outcome unknown');
  await expect(button(panel, 'Start preview')).toHaveCount(0);
  await button(panel, 'Check result').click();
  await expect(panel).toContainText('Checkout verified');
  expect(listReads).toEqual([expect.objectContaining({ clientId })]);
  expect(detailReads).toEqual([fixtureTaskIdentity(1).taskId, fixtureTaskIdentity(2).taskId]);
  expect(fixture.dispatchRequests).toHaveLength(2);
});

test('zero, multiple and invalidated device checks cannot authorize a preview', async ({
  page,
}) => {
  const { panel, fixture, result } = await openPreview(page);
  for (const count of [0, 2]) {
    result.readyCount = count;
    await button(panel, 'Check iPhones').click();
    await expect(panel).toContainText('Ready iPhones · ' + count);
    await expect(button(panel, 'Review preview')).toBeDisabled();
  }
  result.readyCount = 1;
  await fillPreview(panel);
  await button(panel, 'Review preview').click();
  await expect(button(panel, 'Start preview')).toBeVisible();
  const snapshot = fixture.runtime[clientId].snapshot;
  if (!snapshot) throw new Error('Missing snapshot');
  snapshot.sessionId = 'restarted-runtime';
  await page.getByRole('button', { name: 'Refresh', exact: true }).last().click();
  await expect(panel).toContainText('Device state changed');
  await expect(button(panel, 'Start preview')).toHaveCount(0);
  await expect(button(panel, 'Review preview')).toBeDisabled();
  expect(fixture.dispatchRequests.every((task) => task.scriptId === preflight)).toBe(true);
});

test('a mismatched trace is never displayed and can be checked again without a new dispatch', async ({
  page,
}) => {
  const { panel, fixture, result } = await openPreview(page);
  await fillPreview(panel);
  result.mismatch = true;
  await button(panel, 'Review preview').click();
  await button(panel, 'Start preview').click();
  await expect(panel).toContainText('Could not verify the task result');
  await expect(panel).not.toContainText(/23\.45|Cup|Checkout verified/u);
  result.mismatch = false;
  await button(panel, 'Check result').click();
  await expect(panel).toContainText('Checkout verified');
  expect(fixture.dispatchRequests).toHaveLength(2);
});

test('unknown preflight and explicit rejection both require a separate operator action', async ({
  page,
}) => {
  const { panel, fixture } = await openPreview(page);
  fixture.dispatchMode = 'unknown';
  await button(panel, 'Check iPhones').click();
  await expect(panel).toContainText('Outcome unknown');
  await expect(button(panel, 'Check iPhones')).toBeDisabled();
  await button(panel, 'Log checked · Clear preflight').click();
  expect(fixture.dispatchRequests).toHaveLength(1);
  fixture.dispatchMode = 'rejected';
  await button(panel, 'Check iPhones').click();
  await expect(panel).toContainText('Request rejected');
  await expect(button(panel, 'Review preview')).toBeDisabled();
  expect(fixture.dispatchRequests).toHaveLength(2);
});

test('a SUCCESS receipt reporting payment cannot verify checkout', async ({ page }) => {
  const { panel, result } = await openPreview(page);
  result.paid = true;
  await fillPreview(panel);
  await button(panel, 'Review preview').click();
  await button(panel, 'Start preview').click();
  await expect(panel).toContainText('Preview failed');
  await expect(panel).not.toContainText(/Checkout verified|private fixture log/u);
});

test('task readers without dispatch permission cannot start iPhone tasks', async ({ page }) => {
  const { fixture, panel } = await openPreview(page, [
    'admin.mobile.device:read',
    'admin.mobile.async_task:read',
  ]);
  await expect(page.getByText('No queued tasks.', { exact: true })).toBeVisible();
  await expect(button(panel, 'Check iPhones')).toHaveCount(0);
  await expect(button(panel, 'Start preview')).toHaveCount(0);
  expect(fixture.dispatchRequests).toHaveLength(0);
});

test('Chinese preview shows the budget failure and required items without exposing raw device details', async ({
  page,
}) => {
  const { panel, fixture } = await openPreview(page, runtimePermissions, 'zh-CN');
  await page.setViewportSize({ width: 1100, height: 1024 });
  await button(panel, '检查 iPhone').click();
  await expect(panel).toContainText('就绪 iPhone 数量 · 1');
  await panel.locator('input[name="shop"]').fill('示例茶铺');
  await panel.locator('textarea[name="items"]').fill('茉莉奶茶\n红茶');
  await panel.locator('input[name="pref"]').fill('少冰');
  await panel.locator('input[name="budget"]').fill('20');
  await panel.screenshot({ path: test.info().outputPath('iphone-form-zh.png') });
  await button(panel, '核对预演内容').click();
  await expect(panel).toContainText('不提交订单、不付款');
  await expect(panel).toContainText('暂不支持 iPhone 实时画面');
  await panel.screenshot({ path: test.info().outputPath('iphone-review-zh.png') });
  await button(panel, '确认开始预演').click();
  await expect(panel).toContainText('结算金额超过了预算上限');
  await expect(panel).toContainText('购物车可能已变动');
  await expect(panel).toContainText('自动补选');
  await expect(panel).not.toContainText(/secret-|已核实到达结算页/u);
  await page.setViewportSize({ width: 375, height: 1100 });
  await panel.screenshot({ path: test.info().outputPath('iphone-failure-zh.png') });
  await button(panel, '已核对手机，准备新预演').click();
  await expect(button(panel, '核对预演内容')).toBeDisabled();
  expect(fixture.dispatchRequests).toHaveLength(2);
});

test('local iPhone demo follows live frames, replays checkpoints and stops capture before checkout', async ({
  page,
}) => {
  test.skip(process.env.HODOR_E2E_IPHONE_DEMO !== 'true', 'Requires the admin demo build.');
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(String(response.status()));
  });
  await page.clock.install();
  const { panel, fixture, detailReads, listReads } = await openPreview(
    page,
    runtimePermissions,
    'zh-CN',
  );
  const open = button(panel, '模拟演示');
  const demo = page.getByTestId('iphone-demo');
  const screen = demo.getByTestId('demo-screen');
  const frames = demo.getByTestId('demo-keyframe');
  const steps = demo.getByTestId('demo-step');
  await open.click();
  await expect(demo).toHaveAttribute('data-mode', 'live');
  // React schedules a lazy Suspense reveal on the page clock. Freeze after the dialog mounts.
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1000));
  await button(demo, '重新演示').click();
  await expect(screen).toBeVisible();
  await expect(frames).toHaveCount(6);
  await expect(frames.first()).toBeEnabled();
  await expect(frames.last()).toBeInViewport({ ratio: 0.95 });
  await expect(frames.nth(1)).toBeDisabled();
  await expect(steps.nth(1)).toBeDisabled();

  await page.clock.runFor(7000);
  await expect(demo).toHaveAttribute('data-frame', '14');
  await demo.screenshot({ path: test.info().outputPath('demo-live.png') });
  await button(demo, '暂停演示').click();
  await page.clock.runFor(3000);
  await expect(demo).toHaveAttribute('data-tick', '14');
  await expect(frames.nth(2)).toBeEnabled();
  await expect(frames.nth(3)).toBeDisabled();
  await button(demo, '继续演示').click();

  await steps.nth(1).click();
  await expect(demo).toHaveAttribute('data-mode', 'replay');
  await expect(demo).toHaveAttribute('data-frame', '6');
  // Compare the rendered scene, including SVG and touch state. Subpixel antialiasing at
  // the rounded bezel can differ between compositor passes for the same frame.
  await expect(screen).toContainText('购物车为空');
  const fromTimeline = await screen.innerHTML();
  await screen.screenshot({ path: test.info().outputPath('timeline-frame.png') });
  await page.clock.runFor(4000);
  await expect(demo).toHaveAttribute('data-tick', '22');
  await expect(demo).toHaveAttribute('data-frame', '6');
  await button(demo, '上一帧').click();
  await expect(demo).toHaveAttribute('data-frame', '0');
  await expect(button(demo, '上一帧')).toBeDisabled();
  await button(demo, '下一帧').click();
  await expect(demo).toHaveAttribute('data-frame', '6');
  await frames.nth(2).click();
  await expect(demo).toHaveAttribute('data-frame', '14');
  await expect(screen).toContainText('冰量');
  expect(await screen.innerHTML()).not.toBe(fromTimeline);
  await frames.nth(1).click();
  expect(await screen.innerHTML()).toBe(fromTimeline);
  await screen.screenshot({ path: test.info().outputPath('strip-frame.png') });
  await demo.screenshot({ path: test.info().outputPath('demo-replay.png') });
  await button(demo, '返回实时').click();
  await expect(demo).toHaveAttribute('data-mode', 'live');
  await expect(demo).toHaveAttribute('data-frame', '22');

  await page.setViewportSize({ width: 375, height: 812 });
  await page.clock.runFor(12_000);
  await expect(demo).toHaveAttribute('data-mode', 'stopped');
  await expect(screen).toBeHidden();
  await expect(demo).not.toContainText('模拟预演完成');
  await page.clock.runFor(2000);
  await expect(demo).toContainText('模拟预演完成');
  await expect(demo).toContainText('¥28.00');
  await expect(demo).toContainText('¥30.00');
  await button(demo, '播放关键帧').last().click();
  await page.clock.runFor(1800);
  await expect(demo).toHaveAttribute('data-frame', '6');
  await button(demo, '暂停回放').click();
  await page.clock.runFor(2000);
  await expect(demo).toHaveAttribute('data-frame', '6');
  await button(demo, '播放关键帧').click();
  await page.clock.runFor(7200);
  await expect(demo).toHaveAttribute('data-frame', '40');
  await expect(button(demo, '暂停回放')).toHaveCount(0);
  await button(demo, '返回结果').click();
  await expect(screen).toBeHidden();
  await frames.last().click();
  await expect(screen).toBeVisible();
  await expect(demo).toHaveAttribute('data-frame', '40');
  await expect(button(demo, '下一帧')).toBeDisabled();
  const restart = await button(demo, '重新演示').boundingBox();
  const close = await button(demo, '关闭演示').boundingBox();
  expect(restart!.y).toBeGreaterThanOrEqual(close!.y + close!.height);
  await page.screenshot({ path: test.info().outputPath('demo-mobile.png') });
  await steps.nth(2).click();
  await expect(screen).toBeInViewport({ ratio: 0.9 });
  const before = await screen.boundingBox();
  await button(demo, '放大画面').click();
  expect((await screen.boundingBox())!.width).toBeGreaterThan(before!.width);
  await button(demo, '还原大小').click();
  expect(
    await demo.evaluate((el) => el.scrollWidth <= el.clientWidth && el.clientWidth <= innerWidth),
  ).toBe(true);

  await button(demo, '重新演示').click();
  await expect(demo).toHaveAttribute('data-mode', 'live');
  await expect(frames.nth(1)).toBeDisabled();
  await page.clock.runFor(3000);
  await expect(frames.nth(1)).toBeEnabled();
  await button(demo, '关闭演示').click();
  await page.clock.runFor(500);
  await expect(demo).toBeHidden();
  await open.click();
  await expect(demo).toHaveAttribute('data-tick', '0');
  await expect(frames.nth(1)).toBeDisabled();
  await button(demo, '关闭演示').click();
  expect(fixture.dispatchRequests).toEqual([]);
  expect(fixture.cancelRequests).toEqual([]);
  expect(detailReads).toEqual([]);
  expect(listReads).toEqual([]);
  expect(errors).toEqual([]);
});
