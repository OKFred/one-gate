import assert from 'node:assert/strict';
import test from 'node:test';
import {
  checkoutResult,
  matchesPreview,
  preflightResult,
  validate,
} from '../components/iphone/rules.ts';

const fields = { shop: ' 茶铺 ', items: ' 红茶 \r\n 绿茶 ', pref: ' 少糖 ', budget: ' 19.90 ' };
const order = { shop: '茶铺', items: ['红茶', '绿茶'], pref: '少糖', budgetFen: 1990 };
const preview = { previewId: '30d8e6aa-8899-4402-b81b-3ea95a141111', ...order };

test('review normalizes text, preserves item order and converts exact decimal yuan to fen', () => {
  assert.deepEqual(validate(fields), { ok: true, value: order });
  for (const [budget, budgetFen] of [
    ['0.01', 1],
    ['1.1', 110],
    ['1.15', 115],
    ['500', 50000],
    ['500.00', 50000],
  ]) {
    assert.deepEqual(validate({ ...fields, budget, pref: ' ' }), {
      ok: true,
      value: { shop: order.shop, items: order.items, budgetFen },
    });
  }
  assert.equal(
    validate({
      ...fields,
      shop: '茶'.repeat(48),
      items: Array(8).fill('茶'.repeat(48)).join('\n'),
      pref: '少'.repeat(32),
    }).ok,
    true,
  );
});

test('review rejects empty, oversized and control-laden inputs, including hidden empty item rows', () => {
  for (const [key, invalid] of Object.entries({
    shop: [' ', 'a'.repeat(49), 'a\u0000b'],
    items: [' ', 'a\n\nb', Array(9).fill('a').join('\n'), 'a'.repeat(49), 'a\tb'],
    pref: ['a'.repeat(33), 'a\u202eb'],
    budget: ['', '00.01', '0', '0.00', '500.01', '1.000', '1.', '.1', '-1', '+1', '1e2', 'NaN'],
  })) {
    for (const value of invalid) {
      assert.deepEqual(validate({ ...fields, [key]: value }), {
        ok: false,
        errors: { [key]: true },
      });
    }
  }
});

test('a receipt must match the complete confirmed parameter set regardless of JSON key order', () => {
  assert.ok(matchesPreview(JSON.stringify({ ...order, previewId: preview.previewId }), preview));
  const withoutPreference = { ...preview, pref: undefined };
  assert.ok(matchesPreview(JSON.stringify(withoutPreference), withoutPreference));
  for (const patch of [
    { previewId: crypto.randomUUID() },
    { shop: '别家' },
    { items: ['绿茶', '红茶'] },
    { items: ['红茶'] },
    { pref: undefined },
    { pref: null },
    { budgetFen: 1991 },
    { budgetFen: '1990' },
    { submit: false },
  ]) {
    assert.equal(matchesPreview(JSON.stringify({ ...preview, ...patch }), preview), false);
  }
  const invalid = { ...preview, previewId: 'not-a-uuid' };
  assert.equal(matchesPreview(JSON.stringify(invalid), invalid), false);
  for (const raw of [null, '{', 'null', '[]', '{}'])
    assert.equal(matchesPreview(raw, preview), false);
});

function task(status, resultCode, data) {
  return { status, resultCode, resultDataJson: JSON.stringify(data) };
}
const environment = {
  nodeVersion: 'v22.1.0',
  nodeSupported: true,
  wrapperStatus: 'executable',
  readyCount: 1,
};

test('preflight distinguishes a single paired device, multiple devices, confirmed zero and unknown', () => {
  for (const readyCount of [1, 2, 128]) {
    const data = { ...environment, readyCount };
    assert.deepEqual(
      preflightResult(task('SUCCESS', 'OK', { ...data, deviceId: 'private' })),
      data,
    );
  }
  const zero = { ...environment, readyCount: 0 };
  assert.deepEqual(preflightResult(task('FAILURE', 'IPH_NO_READY_DEVICE', zero)), zero);
  for (const data of [
    { ...zero },
    { ...environment, nodeVersion: 'v21.9.0' },
    { ...environment, nodeSupported: false },
    { ...environment, wrapperStatus: 'unsafe' },
    { ...environment, wrapperStatus: 'private' },
    ...[null, undefined, '1', 1.1, -1, 129].map((readyCount) => ({ ...environment, readyCount })),
  ]) {
    assert.equal(preflightResult(task('SUCCESS', 'OK', data)).readyCount, null);
  }
  for (const [status, code] of [
    ['PENDING', null],
    ['RUNNING', 'OK'],
    ['SUCCESS', 'LOCAL_RELEASED'],
    ['FAILURE', 'IPH_NO_READY_DEVICE'],
  ]) {
    assert.equal(preflightResult(task(status, code, environment)).readyCount, null);
  }
  const unsupported = {
    ...environment,
    nodeVersion: 'v20.1.0',
    nodeSupported: false,
    wrapperStatus: 'not_checked',
  };
  assert.deepEqual(preflightResult(task('FAILURE', 'IPH_NODE_VERSION_UNSUPPORTED', unsupported)), {
    ...unsupported,
    readyCount: null,
  });
});

const selectedItems = [
  { name: '红茶', quantity: 1, required: false, source: 'requested' },
  { name: '少糖', quantity: 2, required: true, source: 'preference' },
  { name: '打包袋', quantity: 1, required: true, source: 'automatic' },
];
const success = {
  submitted: false,
  paid: false,
  checkoutReached: true,
  totalFen: order.budgetFen,
  itemCount: 2,
  selectedItems,
};
const checkout = 'IPH_PREVIEW_CHECKOUT_READY';
const unknown = { ready: false, totalFen: null, mayHaveChangedCart: null, selectedItems: [] };

test('only a verified checkout within the budget can succeed, with mandatory additions separate from itemCount', () => {
  for (const totalFen of [0, order.budgetFen]) {
    assert.deepEqual(checkoutResult(task('SUCCESS', checkout, { ...success, totalFen }), preview), {
      ready: true,
      totalFen,
      selectedItems,
      mayHaveChangedCart: null,
    });
  }
  for (const patch of [
    { submitted: true },
    { paid: true },
    { paid: 0 },
    { submitted: undefined },
    { checkoutReached: false },
    { itemCount: 3 },
    { totalFen: 1991 },
    { totalFen: '1' },
    { totalFen: -1 },
    { totalFen: 0.1 },
  ]) {
    assert.deepEqual(
      checkoutResult(task('SUCCESS', checkout, { ...success, ...patch }), preview),
      unknown,
    );
  }
  for (const [status, code] of [
    ['PENDING', null],
    ['RUNNING', checkout],
    ['SUCCESS', 'OK'],
    ['SUCCESS', 'LOCAL_RELEASED'],
    ['FAILURE', checkout],
  ]) {
    assert.deepEqual(checkoutResult(task(status, code, success), preview), unknown);
  }
  for (const resultDataJson of [null, 'null', '[]', '{}', 'invalid']) {
    assert.deepEqual(
      checkoutResult({ status: 'SUCCESS', resultCode: checkout, resultDataJson }, preview),
      unknown,
    );
  }
});

test('only recognized failures with explicit no-purchase evidence expose selections and cart risk', () => {
  const failure = { submitted: false, paid: false, mayHaveChangedCart: true, selectedItems };
  for (const [status, code] of [
    ['FAILURE', 'IPH_PREVIEW_BUDGET_EXCEEDED'],
    ['TIMEOUT', 'IPH_PREVIEW_TIMEOUT'],
    ['CANCELLED', 'IPH_PREVIEW_CANCELLED'],
  ]) {
    assert.deepEqual(checkoutResult(task(status, code, failure), preview), {
      ...unknown,
      mayHaveChangedCart: true,
      selectedItems,
    });
  }
  for (const patch of [{ paid: null }, { submitted: true }, { mayHaveChangedCart: undefined }]) {
    assert.deepEqual(
      checkoutResult(task('FAILURE', 'IPH_PREVIEW_FAILED', { ...failure, ...patch }), preview),
      unknown,
    );
  }
  assert.deepEqual(
    checkoutResult(task('FAILURE', 'IPH_PREVIEW_UNKNOWN', failure), preview),
    unknown,
  );
});

test('product labels are bounded and redacted, and a malformed row invalidates the entire selection list', () => {
  const row = selectedItems[0];
  const receipt = (rows) =>
    checkoutResult(task('SUCCESS', checkout, { ...success, selectedItems: rows }), preview)
      .selectedItems;
  for (const name of [
    '',
    '名称已隐藏',
    'x'.repeat(81),
    '联系人',
    '12345678',
    'SECRET',
    'https://example.test',
    'a\u200fb',
    'abc@abc',
  ]) {
    assert.deepEqual(receipt([{ ...row, name, debug: 'private' }]), [{ ...row, name: null }]);
  }
  assert.equal(receipt(Array(13).fill(row)).length, 13);
  assert.deepEqual(receipt(Array(14).fill(row)), []);
  for (const patch of [
    { quantity: 0 },
    { quantity: 100 },
    { quantity: 2.5 },
    { required: 'true' },
    { source: 'other' },
    { source: 'automatic' },
    { name: null },
  ]) {
    assert.deepEqual(receipt([row, { ...row, ...patch }]), []);
  }
  assert.deepEqual(receipt(undefined), []);
});
