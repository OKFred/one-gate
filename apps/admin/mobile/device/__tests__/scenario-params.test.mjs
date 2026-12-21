import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildScenarioParams,
  createInitialScenarioFormValues,
  parseScenarioParamsSchema,
} from '../components/scenario-params.ts';

test('parses string, integer, number, boolean, enum, string array and json fallback fields', () => {
  const schema = {
    type: 'object',
    required: ['keyword', 'count', 'mode', 'tags'],
    additionalProperties: false,
    properties: {
      keyword: { type: 'string', title: 'Keyword', minLength: 2, maxLength: 20 },
      count: { type: 'integer', minimum: 1, maximum: 10, default: 3 },
      threshold: { type: 'number', minimum: 0, maximum: 1 },
      dryRun: { type: 'boolean', default: true },
      mode: { type: 'string', enum: ['fast', 'safe'] },
      tags: { type: 'array', items: { type: 'string' }, minItems: 1 },
      extra: { type: 'object', properties: { nested: { type: 'string' } } },
    },
  };

  const parsed = parseScenarioParamsSchema(schema);
  assert.equal(parsed.requiresRawJsonFallback, false);
  assert.deepEqual(
    parsed.fields.map((f) => [f.name, f.kind, f.required]),
    [
      ['keyword', 'string', true],
      ['count', 'integer', true],
      ['threshold', 'number', false],
      ['dryRun', 'boolean', false],
      ['mode', 'enum', true],
      ['tags', 'string-array', true],
      ['extra', 'json', false],
    ],
  );

  const initial = createInitialScenarioFormValues(parsed.fields);
  assert.equal(initial.count, '3');
  assert.equal(initial.dryRun, true);
  assert.equal(initial.mode, '0');

  const missingKeyword = buildScenarioParams({
    schema,
    fields: parsed.fields,
    values: { ...initial, keyword: '', tags: 'alpha\nbeta' },
    jsonMode: false,
    rawJson: '{}',
  });
  assert.equal(missingKeyword.ok, false);
  if (!missingKeyword.ok) {
    assert.equal(missingKeyword.fieldErrors.keyword, 'mobile.scenario.fieldRequired');
  }

  const valid = buildScenarioParams({
    schema,
    fields: parsed.fields,
    values: {
      ...initial,
      keyword: 'hello',
      threshold: '0.75',
      mode: '1',
      tags: ' alpha \n\n beta ',
      extra: '{"nested":"ok"}',
    },
    jsonMode: false,
    rawJson: '{}',
  });
  assert.deepEqual(valid, {
    ok: true,
    params: {
      keyword: 'hello',
      count: 3,
      threshold: 0.75,
      dryRun: true,
      mode: 'safe',
      tags: ['alpha', 'beta'],
      extra: { nested: 'ok' },
    },
  });
});

test('supports raw JSON editor fallback and validates against scenario schema', () => {
  const freeSchema = { type: 'object', additionalProperties: true };
  assert.equal(parseScenarioParamsSchema(freeSchema).requiresRawJsonFallback, true);

  const strictSchema = {
    type: 'object',
    required: ['target'],
    additionalProperties: false,
    properties: {
      target: { type: 'string', minLength: 3 },
    },
  };
  const invalidJson = buildScenarioParams({
    schema: strictSchema,
    fields: [],
    values: {},
    jsonMode: true,
    rawJson: 'not-json',
  });
  assert.equal(invalidJson.ok, false);
  if (!invalidJson.ok) {
    assert.equal(invalidJson.formErrorKey, 'mobile.scenario.invalidJsonObject');
  }

  const schemaMismatch = buildScenarioParams({
    schema: strictSchema,
    fields: [],
    values: {},
    jsonMode: true,
    rawJson: '{"target":"ab"}',
  });
  assert.equal(schemaMismatch.ok, false);
  if (!schemaMismatch.ok) {
    assert.match(schemaMismatch.schemaError ?? '', /params\.target/);
  }

  const okJson = buildScenarioParams({
    schema: strictSchema,
    fields: [],
    values: {},
    jsonMode: true,
    rawJson: '{"target":"abc"}',
  });
  assert.deepEqual(okJson, { ok: true, params: { target: 'abc' } });
});
