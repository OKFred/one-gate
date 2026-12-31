import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildScenarioParams,
  createInitialScenarioFormValues,
  parseScenarioParamsSchema,
  reviewFields,
} from '../components/scenario-params.ts';
import {
  collectScenarioOptions,
  matchesTask,
  receiptValue,
  scenarioPhase,
} from '../components/scenario-task.ts';

const schema = {
  type: 'object',
  additionalProperties: false,
  required: ['requestId', 'mode', 'rows', 'metric'],
  properties: {
    requestId: { type: 'string' },
    mode: { type: 'string', enum: ['standard', 'strict'] },
    metric: { type: 'integer', title: '指标', 'x-format': 'minorUnits', default: 1234 },
    tags: { type: 'array', items: { type: 'string' } },
    flag: { type: 'boolean' },
    second: { type: 'boolean', default: true },
    rows: {
      type: 'array',
      minItems: 1,
      maxItems: 3,
      items: {
        type: 'object',
        required: ['label', 'repeat'],
        properties: {
          label: { type: 'string', title: '名称', minLength: 2 },
          variant: { type: 'string' },
          repeat: { type: 'integer', minimum: 1, maximum: 10, default: 1 },
        },
      },
    },
  },
};
function form() {
  const { fields, supported } = parseScenarioParamsSchema(schema, 'requestId');
  assert.equal(supported, true);
  const values = createInitialScenarioFormValues(fields);
  return { schema, fields, values, requestIdField: 'requestId' };
}
test('typed defaults, independent switches, exact decimals and one generated identifier per review', () => {
  const input = form();
  const { values, fields } = input;
  assert.equal(values.metric, '12.34');
  assert.equal(values.mode, '0');
  assert.equal(values.flag, false);
  assert.equal(values.second, true);
  assert.deepEqual(values.rows, [{ label: '', variant: '', repeat: '1' }]);
  const review = reviewFields(fields);
  assert.equal(
    review.some((c) => c.path === 'requestId'),
    false,
  );
  assert.equal(review.at(-1).columns[0].label, '名称');
  values.tags = ' alpha \n\n beta ';
  values.rows[0].label = 'First';
  values.rows.push({ label: 'Second', repeat: '3', variant: 'A' });
  values.mode = '1';
  values.metric = '0.29';
  const result = buildScenarioParams(input);
  assert.equal(result.ok, true);
  const { requestId, ...params } = result.params;
  assert.match(requestId, /^[a-f0-9-]{36}$/);
  assert.notEqual(requestId, buildScenarioParams(input).params.requestId);
  assert.deepEqual(params, {
    flag: false,
    second: true,
    mode: 'strict',
    tags: ['alpha', 'beta'],
    metric: 29,
    rows: [
      { label: 'First', repeat: 1 },
      { label: 'Second', repeat: 3, variant: 'A' },
    ],
  });
});
test('malformed and incomplete input is reported next to each field', () => {
  const input = form();
  input.values.metric = '1.234';
  input.values.rows[0].repeat = '-1';
  const result = buildScenarioParams(input);
  assert.equal(result.ok, false);
  assert.deepEqual(result.fieldErrors, {
    metric: 'mobile.scenario.amountInvalid',
    'rows.0.repeat': 'mobile.scenario.fieldInvalid',
    'rows.0.label': 'mobile.scenario.fieldRequired',
  });
  input.values.rows = [];
  assert.ok(buildScenarioParams(input).fieldErrors.rows);
});
test('unsupported and unsafe schema shapes block dispatch without JSON fallback', () => {
  for (const prop of [
    { type: 'object' },
    { type: 'array', items: { type: 'array' } },
    { type: 'array', items: { type: 'object', properties: { deep: schema.properties.rows } } },
    { type: 'array', items: { type: 'object', properties: { constructor: { type: 'string' } } } },
    { type: 'array', minItems: 999999, items: schema.properties.rows.items },
  ]) {
    const unsafe = { type: 'object', properties: { unsafe: prop } };
    assert.equal(parseScenarioParamsSchema(unsafe).supported, false);
    assert.equal(buildScenarioParams({ schema: unsafe, fields: [], values: {} }).ok, false);
  }
  assert.equal(parseScenarioParamsSchema(schema, 'missing').supported, false);
  assert.equal(parseScenarioParamsSchema().supported, true);
});

const binding = { bundleId: 'acme-ops', bundleVersion: 'v1.0.0', artifactSha256: 'a'.repeat(64) };
const script = {
  scriptId: 'acme.demo.run',
  version: 1,
  control: { mode: 'remote', success: [{ path: 'status.verified', equals: true }] },
};
const bundle = {
  ...binding,
  manifest: {
    ...binding,
    scripts: [
      script,
      { ...script, scriptId: 'acme.demo.private', control: { mode: 'local' } },
      { ...script, scriptId: 'acme.demo.legacy', control: undefined },
    ],
  },
};
const ad = { scriptId: script.scriptId, version: 1, scenario: binding };
const [option] = collectScenarioOptions([bundle], [ad]);
test('only an unambiguous, exact advertisement activates the matching remote control', () => {
  assert.equal(collectScenarioOptions([bundle], [ad]).length, 1);
  assert.equal(option.active, true);
  for (const ads of [
    [],
    [ad, ad],
    [{ ...ad, version: 2 }],
    [{ ...ad, scenario: undefined }],
    [{ ...ad, scenario: { ...binding, artifactSha256: 'f'.repeat(64) } }],
  ]) {
    assert.equal(collectScenarioOptions([bundle], ads)[0].active, false);
  }
  assert.equal(collectScenarioOptions([{ ...bundle, artifactSha256: 'bad' }], [ad]).length, 0);
});
const identity = { taskId: 'fixture-task', traceId: 'fixture-trace' };
const task = {
  ...identity,
  protocolVersion: 2,
  scriptId: script.scriptId,
  scriptVersion: 1,
  clientId: 'device-A',
  paramsJson: '{"flag":true}',
  script: JSON.stringify({ scenario: binding, sessionId: 'session-A' }),
  status: 'SUCCESS',
  finishedAtUtc: Date.now(),
  resultDataJson: '{"status":{"verified":true}}',
};
test('pending task must match device, session, version, binding, identifiers and reviewed values', () => {
  const pending = { identity, sessionId: 'session-A', params: { flag: true }, key: option.key };
  assert.equal(matchesTask(task, 'device-A', option, pending), true);
  for (const change of [
    { clientId: 'device-B' },
    { traceId: 'other-trace' },
    { scriptVersion: 2 },
    { script: '{}' },
    { script: JSON.stringify({ scenario: binding, sessionId: 'session-B' }) },
    { paramsJson: '{}' },
  ]) {
    assert.equal(matchesTask({ ...task, ...change }, 'device-A', option, pending), false);
  }
});
test('terminal status and all declared conditions must agree before success', () => {
  assert.equal(scenarioPhase(task, option), 'succeeded');
  assert.equal(scenarioPhase({ ...task, finishedAtUtc: null }, option), 'unknown');
  for (const resultDataJson of [
    '{}',
    '{',
    '{"status":{"verified":"true"}}',
    '{"status":{"verified":false}}',
  ]) {
    assert.equal(scenarioPhase({ ...task, resultDataJson }, option), 'unknown');
  }
  for (const [status, phase] of Object.entries({
    PENDING: 'accepted',
    RUNNING: 'running',
    FAILURE: 'failed',
    REJECTED: 'rejected',
    TIMEOUT: 'timeout',
    CANCELLED: 'cancelled',
    UNRECOGNIZED: 'unknown',
  })) {
    assert.equal(scenarioPhase({ ...task, status }, option), phase);
  }
});
test('bounded receipt rendering suppresses private strings and object dumps', () => {
  for (const value of [
    '123456789',
    'https://example.test',
    'secret=hidden',
    'test@example.test',
    'x'.repeat(129),
    ['foo'],
    { value: 'data' },
  ])
    assert.equal(receiptValue(value), '—');
  assert.equal(receiptValue('fixture'), 'fixture');
  assert.equal(receiptValue(341, true), '3.41');
});
