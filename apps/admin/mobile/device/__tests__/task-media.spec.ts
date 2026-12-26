import { expect, test, type Page } from '@playwright/test';
import { readE2EEnvironment } from '../../../../../__tests__/e2e/support/test-environment';
import { finishedId, mediaFixture, runningId } from './task-media-fixture';

const env = readE2EEnvironment();
test.skip(
  !env.mockAuth || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(env.baseUrl).hostname),
  'Mock loopback only.',
);
test.use({ storageState: { cookies: [], origins: [] }, viewport: { width: 1366, height: 850 } });
const dialog = (page: Page) => page.getByTestId('task-media-dialog');
const active = (page: Page) => page.getByTestId('device-task-' + runningId);
const start = (page: Page) => active(page).getByRole('button', { name: '观看直播' }).click();
const close = (page: Page) => dialog(page).getByRole('button', { name: '关闭并清屏' }).click();
const image = (page: Page) => dialog(page).getByTestId('task-media-image');
const shotReady = async (page: Page) => {
  await expect(image(page)).toBeVisible();
  await expect
    .poll(() => image(page).evaluate((e) => (e as HTMLImageElement).naturalWidth))
    .toBe(420);
};
const history = async (page: Page) => {
  await page.getByRole('button', { name: '查看近期任务回执' }).click();
  return page.getByTestId('scenario-history');
};
const snap = async (page: Page, name: string) => {
  await expect
    .poll(() =>
      dialog(page)
        .getByRole('dialog')
        .evaluate((e) => e.scrollWidth - e.clientWidth),
    )
    .toBeLessThanOrEqual(1);
  await page.screenshot({ path: test.info().outputPath(name + '.png'), animations: 'disabled' });
};

test('video over local WebRTC, temporary review, fallback and manual disconnect', async ({
  page,
}) => {
  test.slow();
  const state = await mediaFixture(page, { rtc: true });
  expect(state.watch).toHaveLength(0);
  expect(state.reads).toHaveLength(0);
  await start(page);
  await expect(dialog(page).getByText('连续直播')).toBeVisible();
  await expect
    .poll(() =>
      dialog(page)
        .getByTestId('task-media-video')
        .evaluate((e) => (e as HTMLVideoElement).videoWidth),
    )
    .toBe(420);
  await expect(dialog(page).getByText(/^[1-9][0-9]* FPS$/u)).toBeVisible();
  await snap(page, 'live-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await snap(page, 'live-mobile');
  await page.setViewportSize({ width: 1366, height: 850 });
  await dialog(page).getByTestId('media-event-2').click();
  await shotReady(page);
  await expect(dialog(page).getByText('直播仍在接收画面。')).toBeVisible();
  expect(state.reads).toContainEqual({ taskId: runningId, seq: 2 });
  await dialog(page).getByRole('button', { name: '返回直播' }).click();
  await expect(dialog(page).getByText('连续直播')).toBeVisible();
  expect(state.watch).toEqual([runningId]);
  await page.evaluate(() => window.dispatchEvent(new Event('stop-fixture-stream')));
  await expect(dialog(page).getByText('仅关键帧')).toBeVisible();
  await shotReady(page);
  await snap(page, 'fallback-desktop');
  await close(page);
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => state.closes).toBe(1);
  expect(state.fixture.dispatchRequests).toHaveLength(0);
});

test('history opens without live capture, including the exception frame, and requires confirmed deletion', async ({
  page,
}) => {
  const state = await mediaFixture(page);
  const list = await history(page);
  await list.getByRole('button', { name: '关键帧回放' }).click();
  await shotReady(page);
  await expect(dialog(page).getByTestId('media-event-7')).toHaveAttribute('aria-pressed', 'true');
  await snap(page, 'replay-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await snap(page, 'replay-mobile');
  await dialog(page).getByTestId('media-event-4').click();
  await shotReady(page);
  await expect(dialog(page).getByTestId('media-event-4')).toHaveAttribute('aria-pressed', 'true');
  expect(state.reads).toContainEqual({ taskId: finishedId, seq: 4 });
  expect(state.watch).toHaveLength(0);
  await close(page);
  const erase = list.getByRole('button', { name: '删除回放' });
  await erase.click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '确认删除' })).toHaveCount(0);
  expect(state.erase).toHaveLength(0);
  await erase.click();
  await page.getByRole('button', { name: '确认删除' }).click();
  await expect(list.getByText('回放已删除。')).toBeVisible();
  expect(state.erase).toEqual([finishedId]);
  expect(state.fixture.dispatchRequests).toHaveLength(0);
});
test('frame-only mode supports narrow screens and clears when the document is hidden', async ({
  page,
}) => {
  const state = await mediaFixture(page, { access: ['watch'] });
  await expect(active(page).getByRole('button', { name: '关键帧回放' })).toHaveCount(0);
  await start(page);
  await shotReady(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await snap(page, 'frames-mobile');
  await expect(dialog(page).getByTestId('media-event-2')).toBeDisabled();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => state.closes).toBe(1);
  expect(state.reads).toHaveLength(0);
  expect(state.watch).toHaveLength(1);
});
test('history access is revalidated and a revoked replay is removed', async ({ page }) => {
  const state = await mediaFixture(page, { access: ['replay'] });
  const list = await history(page);
  await expect(list.getByRole('button', { name: '删除回放' })).toHaveCount(0);
  await expect(active(page).getByRole('button', { name: '观看直播' })).toHaveCount(0);
  await list.getByRole('button', { name: '关键帧回放' }).click();
  await shotReady(page);
  state.denied = true;
  await expect(dialog(page)).toHaveCount(0);
  await expect(list).toContainText('暂时无法查看');
  expect(state.reads.filter((r) => r.seq)).toHaveLength(1);
});
test('history expiry clears the frame without another request', async ({ page }) => {
  const state = await mediaFixture(page);
  const list = await history(page);
  state.expiresAt = Date.now() + 2000;
  await list.getByRole('button', { name: '关键帧回放' }).click();
  await shotReady(page);
  await expect(dialog(page)).toHaveCount(0);
  await expect(list).toContainText('回放已过期');
  expect(state.reads).toHaveLength(2);
});
test('a watch ticket for another task cannot open a socket', async ({ page }) => {
  const state = await mediaFixture(page);
  state.wrongGrant = true;
  await start(page);
  await expect(active(page)).toContainText('暂时无法查看');
  expect(state.socket).toBeUndefined();
  expect(state.watch).toHaveLength(1);
});
test('changing the active task drops the previous media session', async ({ page }) => {
  const state = await mediaFixture(page);
  await start(page);
  await shotReady(page);
  state.fixture.runtime['fixture-device-one'].snapshot!.running = null;
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => state.closes).toBe(1);
  expect(state.watch).toHaveLength(1);
});
