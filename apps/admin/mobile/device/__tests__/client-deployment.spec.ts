import { expect, test } from '@playwright/test';
import { installMobileTaskRuntimeFixture } from '../../../../../__tests__/e2e/support/mobile-task-runtime-fixture';
import { readE2EEnvironment } from '../../../../../__tests__/e2e/support/test-environment';

const environment = readE2EEnvironment();
test.skip(
  !environment.mockAuth ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(environment.baseUrl).hostname),
  'Requires isolated loopback mock-auth fixture.',
);
test.use({ storageState: { cookies: [], origins: [] } });

function deferred() {
  let release = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

test('loads deployment options independently and does not overlap status polls', async ({
  page,
}) => {
  await page.clock.install();
  await installMobileTaskRuntimeFixture(page, {
    permissions: ['admin.mobile.device:read', 'admin.mobile.client_deployment:dispatch'],
  });
  const releases = deferred();
  const history = deferred();
  let releaseRequests = 0;
  let environmentRequests = 0;
  let historyRequests = 0;
  const ok = (data: unknown) => ({ json: { ok: true, data, message: 'OK' } });
  await page.route('**/api/v1/admin/mobile/client-release/list', async (route) => {
    releaseRequests++;
    await releases.promise;
    await route.fulfill(
      ok({
        list: [
          {
            id: 1,
            releaseVersion: '2.1.0',
            artifactSha256: 'a'.repeat(64),
            status: 'PUBLISHED',
          },
        ],
      }),
    );
  });
  await page.route('**/api/v1/admin/mobile/client-environment/list', async (route) => {
    environmentRequests++;
    await route.fulfill(
      ok([
        {
          id: 2,
          name: 'staging',
          revision: 4,
          isEnabled: true,
          requiredSecretKeys: [],
        },
      ]),
    );
  });
  await page.route('**/api/v1/admin/mobile/client-deployment/list', async (route) => {
    historyRequests++;
    await history.promise;
    await route.fulfill(ok({ list: [] }));
  });

  try {
    await page.goto('/#/admin/mobile/device');
    await page
      .getByRole('row')
      .filter({ hasText: 'fixture-device-one' })
      .getByRole('button', { name: 'Device Status', exact: true })
      .click();
    await page.getByRole('tab', { name: 'Client Deployment', exact: true }).click();
    await expect(page.getByText(/staging \/ r4 \//u)).toBeVisible();
    await expect
      .poll(() => [releaseRequests, environmentRequests, historyRequests])
      .toEqual([1, 1, 1]);

    await page.clock.fastForward(12_000);
    expect([releaseRequests, environmentRequests, historyRequests]).toEqual([1, 1, 1]);
    releases.release();
    await expect(page.getByRole('option', { name: '2.1.0', exact: true })).toHaveCount(1);
    const deploy = page.getByRole('button', { name: 'Deploy', exact: true });
    await expect(deploy).toBeDisabled();
    history.release();
    await expect(deploy).toBeEnabled();
    await page.clock.fastForward(7_000);
    await expect.poll(() => historyRequests).toBeGreaterThan(1);
    expect([releaseRequests, environmentRequests]).toEqual([1, 1]);
  } finally {
    releases.release();
    history.release();
  }
});
