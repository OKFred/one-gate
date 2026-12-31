import { expect, test, type Page } from '@playwright/test';
import { fulfillOk } from '../../../../../__tests__/e2e/support/cloudflare-home-fixture';
import {
  createFixtureScenarioBundle,
  fixtureTaskIdentity,
  installMobileTaskRuntimeFixture,
  runtimePermissions,
} from '../../../../../__tests__/e2e/support/mobile-task-runtime-fixture';
import { readE2EEnvironment } from '../../../../../__tests__/e2e/support/test-environment';

const env = readE2EEnvironment();
test.skip(
  !env.mockAuth || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(env.baseUrl).hostname),
  'Requires isolated loopback mock-auth fixture.',
);
test.use({ storageState: { cookies: [], origins: [] } });

const clientId = 'fixture-device-one';
const checkId = 'acme.demo.check';
function bundle() {
  const sample = createFixtureScenarioBundle();
  const base = sample.manifest.scripts[0];
  sample.manifest.scripts = [
    {
      ...base,
      scriptId: checkId,
      title: 'Check readiness',
      paramsSchema: { type: 'object', properties: {} },
      control: { mode: 'remote', receipt: [{ path: 'count', label: 'Ready count' }] },
    },
    {
      ...base,
      control: {
        mode: 'remote',
        preflight: { scriptId: checkId, path: 'count', equals: 1 },
        requestIdField: 'requestId',
        confirm: 'Check the selected configuration.',
        timeoutMs: 44000,
        success: [{ path: 'verified', equals: true }],
        receipt: [
          { path: 'metric', label: 'Amount', format: 'minorUnits' },
          {
            path: 'rows',
            label: 'Details',
            format: 'rows',
            columns: [{ path: 'label', label: 'Field' }],
          },
          { path: 'diagnostics', label: 'Diagnostics' },
        ],
      },
      paramsSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['rows', 'requestId', 'metric'],
        properties: {
          requestId: { type: 'string' },
          metric: { type: 'integer', 'x-format': 'minorUnits', title: 'Amount', minimum: 1 },
          rows: {
            type: 'array',
            title: 'Steps',
            minItems: 1,
            maxItems: 3,
            items: {
              type: 'object',
              required: ['label', 'repeat'],
              properties: {
                label: { type: 'string', title: 'Label' },
                repeat: { type: 'integer', title: 'Repetitions', minimum: 1, default: 1 },
              },
            },
          },
          flag: { type: 'boolean', title: 'Flag' },
          other: { type: 'boolean', title: 'Other flag' },
        },
      },
    },
    { ...base, scriptId: 'acme.demo.local', title: 'Local workflow', control: { mode: 'local' } },
  ];
  return sample;
}
async function open(
  page: Page,
  { count = 1, readOnly = false, unsupported = false, verified = true } = {},
) {
  const sample = bundle();
  if (unsupported)
    sample.manifest.scripts[1].paramsSchema = {
      type: 'object',
      required: ['requestId'],
      properties: { requestId: { type: 'string' }, deep: { type: 'object' } },
    };
  const fixture = await installMobileTaskRuntimeFixture(page, {
    scenarioBundles: [sample],
    permissions: readOnly
      ? runtimePermissions.filter((p) => !p.endsWith(':dispatch'))
      : runtimePermissions,
  });
  const snapshot = fixture.runtime[clientId].snapshot;
  if (!snapshot) throw new Error('Missing synthetic snapshot');
  snapshot.queued = [];
  snapshot.running = null;
  function tasks() {
    return fixture.dispatchRequests.map((request, index) => ({
      ...fixtureTaskIdentity(index + 1),
      clientId,
      protocolVersion: 2,
      scriptId: request.scriptId,
      scriptVersion: 1,
      script: JSON.stringify({ scenario: request.scenario, sessionId: snapshot?.sessionId }),
      paramsJson: JSON.stringify(request.params),
      status: 'SUCCESS',
      finishedAtUtc: Date.now(),
      resultDataJson: JSON.stringify(
        request.scriptId === checkId
          ? { count }
          : {
              verified,
              metric: 1234,
              rows: [{ label: 'Synthetic result' }],
              diagnostics: 'secret=hidden',
              raw: 'unlisted-data',
            },
      ),
    }));
  }
  await page.route('**/api/v1/admin/mobile/async-task/get', (route) => {
    const { taskId } = route.request().postDataJSON() as { taskId: string };
    return route.fulfill(fulfillOk(tasks().find((t) => t.taskId === taskId)));
  });
  await page.route('**/api/v1/admin/mobile/async-task/list', (route) =>
    route.fulfill(fulfillOk({ list: tasks() })),
  );
  await page.goto('/#/admin/mobile/device');
  await page
    .getByRole('row')
    .filter({ hasText: clientId })
    .getByRole('button', { name: 'Device Status', exact: true })
    .click();
  await page.getByRole('tab', { name: 'Current task and queue', exact: true }).click();
  const panel = page.getByTestId('scenario-task-panel');
  const click = (name: string) => panel.getByRole('button', { name, exact: true }).click();
  await expect(panel.getByRole('button', { name: 'View recent receipts' })).toBeVisible();
  return { panel, fixture, click };
}

test('requires a verified preflight and submits only the reviewed typed values once', async ({
  page,
}) => {
  const { panel, fixture, click } = await open(page);
  await expect(panel).not.toContainText('Local workflow');
  await expect(panel.getByRole('button', { name: 'Review parameters' })).toBeDisabled();
  await click('Run preflight');
  await expect(panel).toContainText('Preflight passed');
  await panel.getByLabel('Amount').fill('12.34');
  await panel.getByLabel('Label').fill('Alpha');
  await click('Add row');
  await panel.getByLabel('Label').last().fill('Beta');
  await panel.getByLabel('Repetitions').last().fill('2');
  await panel.getByLabel('Flag', { exact: true }).check();
  await click('Review parameters');
  const review = panel.getByTestId('scenario-review');
  await expect(review).toContainText('Alpha');
  await expect(review).toContainText('Beta');
  await expect(review).toContainText('12.34');
  await expect(review).not.toContainText('requestId');
  await click('Back to edit');
  await panel.getByLabel('Label').first().fill('Edited');
  await click('Review parameters');
  await expect(review).toContainText('Edited');
  await expect(review).not.toContainText('Alpha');
  expect(fixture.dispatchRequests).toHaveLength(1);
  await click('Confirm and run');
  const receipt = panel.getByTestId('scenario-receipt');
  await expect(receipt).toContainText('Synthetic result');
  await expect(receipt).toContainText('Task success verified.');
  await expect(receipt).not.toContainText('secret=hidden');
  await expect(receipt).not.toContainText('unlisted-data');
  expect(fixture.dispatchRequests).toHaveLength(2);
  expect(fixture.dispatchRequests[1]).toEqual({
    clientId,
    scriptId: 'acme.demo.run',
    priority: 'LOW',
    preemptRunning: false,
    timeoutMs: 44000,
    scenario: { bundleId: 'acme-ops', bundleVersion: 'v1.0.0', artifactSha256: 'a'.repeat(64) },
    preflightTaskId: fixtureTaskIdentity(1).taskId,
    confirmed: true,
    params: {
      requestId: expect.stringMatching(/^[a-f0-9-]{36}$/u),
      metric: 1234,
      rows: [
        { label: 'Edited', repeat: 1 },
        { label: 'Beta', repeat: 2 },
      ],
      flag: true,
      other: false,
    },
  });
  await click('View recent receipts');
  const history = panel.getByTestId('scenario-history');
  await expect(history).toContainText('Synthetic result');
  await expect(history).toContainText('Ready count');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() => panel.evaluate((node) => node.scrollWidth - node.clientWidth))
    .toBeLessThanOrEqual(1);
});

test('lost acknowledgement is recovered only by looking up the original task', async ({ page }) => {
  const { panel, fixture, click } = await open(page);
  await click('Run preflight');
  await expect(panel).toContainText('Preflight passed');
  fixture.dispatchMode = 'unknown';
  await panel.getByLabel('Amount').fill('12.34');
  await panel.getByLabel('Label').fill('Alpha');
  await click('Review parameters');
  await click('Confirm and run');
  await expect(panel.getByRole('button', { name: 'Look up original task' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Confirm and run' })).toHaveCount(0);
  await click('Look up original task');
  await expect(panel).toContainText('Synthetic result');
  expect(fixture.dispatchRequests).toHaveLength(2);
});
test('ambiguous preflight blocks review', async ({ page }) => {
  const { panel, click, fixture } = await open(page, { count: 2 });
  await click('Run preflight');
  await expect(panel).toContainText('Preflight conditions not met');
  await expect(panel.getByRole('button', { name: 'Review parameters' })).toBeDisabled();
  expect(fixture.dispatchRequests).toHaveLength(1);
});
test('unsupported schemas cannot be bypassed using JSON', async ({ page }) => {
  const { panel, fixture } = await open(page, { unsupported: true });
  await expect(panel).toContainText('Dispatch is disabled.');
  await expect(panel.getByRole('textbox')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Run preflight' })).toHaveCount(0);
  expect(fixture.dispatchRequests).toHaveLength(0);
});
test('readers can review history but have no controls to dispatch', async ({ page }) => {
  const { panel, fixture, click } = await open(page, { readOnly: true });
  await expect(panel.getByRole('button', { name: 'Run preflight' })).toHaveCount(0);
  await click('View recent receipts');
  await expect(panel).toContainText('No matching scenario receipts');
  expect(fixture.dispatchRequests).toHaveLength(0);
});

test('expired preflight removes confirmation before execution', async ({ page }) => {
  await page.clock.install();
  const { panel, fixture, click } = await open(page);
  await click('Run preflight');
  await expect(panel).toContainText('Preflight passed');
  await panel.getByLabel('Amount').fill('12.34');
  await panel.getByLabel('Label').fill('Alpha');
  await click('Review parameters');
  await expect(panel.getByTestId('scenario-review')).toBeVisible();
  await page.clock.fastForward(121_000);
  await expect(panel.getByTestId('scenario-review')).toHaveCount(0);
  await expect(panel).toContainText('Preflight conditions not met');
  expect(fixture.dispatchRequests).toHaveLength(1);
});
test('reported success with mismatched receipt can only be looked up', async ({ page }) => {
  const { panel, fixture, click } = await open(page, { verified: false });
  await click('Run preflight');
  await expect(panel).toContainText('Preflight passed');
  await panel.getByLabel('Amount').fill('12.34');
  await panel.getByLabel('Label').fill('Alpha');
  await click('Review parameters');
  await click('Confirm and run');
  await expect(panel).toContainText('Task outcome unknown.');
  await expect(panel.getByRole('button', { name: 'Device checked · New task' })).toHaveCount(0);
  await click('Look up original task');
  await expect(panel).toContainText('Task outcome unknown.');
  expect(fixture.dispatchRequests).toHaveLength(2);
});
