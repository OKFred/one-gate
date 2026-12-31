import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validate } from '../protocol.mjs';
import { dispatch, initialState } from '../scheduler.mjs';

const start = Date.parse('2026-12-31T15:59:00Z');
const local = { id: 'local', tier: 'local', device: 'gpu' };
const paid = { id: 'pay', tier: 'paid', limit: 20, reserve: 10 };
const fallback = { ...paid, id: 'fallback' };
const taskId = 'incident';
const submit = { op: 'submit', taskId, allowed: ['local'], reroute: true };

function scenario(models, defaults = {}) {
  let state = initialState();
  let serial = 0;
  function run(data, ms = 0) {
    const request = { id: ++serial, now: start + ms, ...data };
    validate(request);
    const draft = structuredClone(state);
    const result = dispatch(draft, request);
    state = draft;
    return result;
  }
  run({
    op: 'configure',
    profile: 'personal',
    mode: 'auto',
    models,
    projectLimit: 50,
    taskLimit: 20,
    ...defaults,
  });
  return run;
}

test('60s authorization replaces local scope once and a repeated stop never stops the replacement', () => {
  const run = scenario([local, paid, fallback]);
  assert.equal(run(submit).modelId, 'local');
  const stop = {
    id: 'upgrade',
    op: 'stop',
    taskId,
    allowExternal: true,
    allowed: ['pay', 'fallback'],
  };
  const upgraded = run(stop, 60000);
  assert.equal(upgraded.modelId, 'pay');
  assert.equal(upgraded.attempt, 2);
  assert.equal(upgraded.deadline, start + 300000);
  assert.deepEqual(run(stop, 60000), { ...upgraded, duplicate: true });
  assert.throws(() => run({ op: 'stop', taskId }, 60001), /ATTEMPT_REQUIRED/);
  assert.equal(run({ ...stop, attempt: 1 }, 60001).duplicate, true);
  assert.deepEqual(run({ op: 'tick' }, 60002).tasks, []);
  assert.deepEqual(run({ op: 'status', taskId }, 60003), upgraded);
  assert.equal(run({ op: 'ledger' }, 60004).project.reserved, 10);
});

test('a recovery during unknown cost prevents a later failure from rerouting', () => {
  const run = scenario([paid, fallback]);
  run({ ...submit, allowed: ['pay', 'fallback'], allowExternal: true });
  const receipt = { op: 'receipt', taskId, attempt: 1 };
  run({ ...receipt, outcome: 'unknown' });
  const cancel = { op: 'cancel', taskId, reason: 'recovered' };
  const pending = run(cancel);
  assert.equal(pending.cancelRequested, true);
  assert.equal(pending.state, 'unknown');
  assert.equal(pending.reserved, 10);
  assert.throws(() => run({ op: 'stop', taskId }), /UNKNOWN_PENDING/);
  const settled = run({ ...receipt, outcome: 'failed', actual: 4 });
  assert.equal(settled.state, 'cancelled');
  assert.equal(settled.attempt, 1);
  assert.deepEqual(run({ op: 'ledger' }).project, { limit: 50, spent: 4, reserved: 0 });
});

test('an out-of-order retry cannot restore revoked permission or extend the five minute window', () => {
  const run = scenario([{ ...local, busy: true }, paid]);
  const initial = run(submit);
  const retry = { op: 'retry', taskId };
  run({ ...retry, allowed: ['local'], allowExternal: false }, 61000);
  assert.throws(
    () => run({ ...retry, allowed: ['pay'], allowExternal: true }, 60000),
    /STALE_PERMISSION/,
  );
  assert.equal(run({ op: 'ledger' }, 62000).project.reserved, 0);
  const assigned = run({ ...retry, allowed: ['pay'], allowExternal: true }, 299999);
  assert.equal(assigned.attempt, 1);
  assert.equal(assigned.modelId, 'pay');
  assert.equal(assigned.deadline, initial.deadline);
  assert.deepEqual(run(retry, 300000), assigned);
  assert.deepEqual(run({ op: 'tick' }, 300001).tasks, []);
});

test('a new Beijing month never refreshes the incident cap even after raising configuration limits', () => {
  const models = [paid, fallback];
  const run = scenario(models);
  run({ ...submit, taskLimit: 15, allowed: ['pay', 'fallback'], allowExternal: true });
  run(
    {
      op: 'configure',
      profile: 'personal',
      mode: 'auto',
      models,
      projectLimit: 200,
      taskLimit: 100,
    },
    60000,
  );
  const ended = run(
    { op: 'stop', taskId, attempt: 1, actual: 6, allowed: ['fallback'], allowExternal: true },
    60001,
  );
  assert.equal(ended.state, 'budget_exhausted');
  assert.equal(ended.attempt, 1);
  const december = run({ op: 'ledger', month: '2026-12' }, 60002);
  assert.deepEqual(december.tasks.incident, { limit: 15, spent: 6, reserved: 0 });
  assert.equal(run({ op: 'ledger' }, 60003).project.reserved, 0);
  assert.equal(run({ ...submit, taskLimit: 100 }, 60004).state, 'budget_exhausted');
});

test('an unaffordable busy model is terminal and rejected settlement keeps the original hold', () => {
  const run = scenario([{ ...paid, busy: true }, fallback], { projectLimit: 10 });
  const request = { ...submit, allowed: ['pay'], allowExternal: true };
  assert.equal(run({ ...request, taskLimit: 9 }).state, 'budget_exhausted');
  run({ ...request, taskId: 'valid', allowed: ['fallback'] });
  assert.throws(
    () => run({ op: 'receipt', taskId: 'valid', attempt: 1, outcome: 'success', actual: 11 }),
    /OVER_RESERVATION/,
  );
  assert.deepEqual(run({ op: 'ledger' }).project, { limit: 10, reserved: 10, spent: 0 });
  const withoutLimits = scenario([paid], { projectLimit: 0 });
  assert.equal(withoutLimits(request).state, 'budget_exhausted');
});

test('unconfirmed GPU release cannot be cancelled, and only independent services survive game mode', () => {
  const independent = { id: 'sub', tier: 'subscription', device: 'gpu', independent: true };
  const coupled = { ...independent, independent: false, id: 'coupled' };
  const run = scenario([local, independent, coupled]);
  const station = { op: 'station', device: 'gpu' };
  const task = (target) =>
    run({ ...submit, taskId: target, allowed: [target], allowExternal: true });
  assert.equal(run({ ...station, action: 'wait', mode: 'game' }).phase, 'unconfirmed');
  assert.equal(run({ ...station, action: 'confirm', released: false }).phase, 'unconfirmed');
  assert.throws(() => run({ ...station, action: 'cancel' }), /RELEASE_UNCONFIRMED/);
  assert.equal(task('local').state, 'unavailable');
  assert.equal(run({ ...station, action: 'confirm', released: true }).mode, 'game');
  assert.equal(task('coupled').state, 'unavailable');
  assert.equal(task('sub').state, 'assigned');
  const draining = run({ ...station, action: 'wait', mode: 'paused' }, 15000);
  assert.equal(draining.phase, 'draining');
  assert.equal(draining.occupants[0].runningMs, 15000);
  assert.throws(
    () => run({ ...station, action: 'confirm', released: true }, 15001),
    /STATION_BUSY/,
  );
  assert.equal(run({ ...station, action: 'cancel' }, 15002).mode, 'game');
});

test('small mode and local admission remain independent from the Mac and enterprise profiles', () => {
  const models = [
    local,
    { ...local, small: true, id: 'tiny' },
    { ...local, id: 'mac', device: 'mac' },
    paid,
  ];
  const run = scenario(models, { mode: 'local' });
  run({ op: 'station', device: 'gpu', action: 'wait', mode: 'small', released: true });
  const request = { ...submit, allowExternal: true };
  assert.equal(run({ ...request, allowed: ['pay', 'local', 'tiny'] }).modelId, 'tiny');
  assert.equal(run({ ...request, taskId: 'mac', allowed: ['mac'] }).modelId, 'mac');
  assert.equal(run({ ...request, taskId: 'external', allowed: ['pay'] }).state, 'unavailable');
  const enterprise = scenario(models, { profile: 'enterprise' });
  assert.throws(() => enterprise({ op: 'ledger' }), /PROFILE_DISABLED/);
  assert.throws(
    () => enterprise({ op: 'configure', profile: 'personal', mode: 'auto', models }),
    /PROFILE_MISMATCH/,
  );
  assert.equal(enterprise(submit).state, 'disabled');
});

test('a later ledger read cannot discard a revocation or make same-millisecond retries replayable', () => {
  const run = scenario([
    { ...local, busy: true },
    { ...paid, busy: true },
  ]);
  run(submit);
  run({ op: 'ledger' }, 3000);
  const grant = {
    op: 'retry',
    id: 'grant',
    taskId,
    allowed: ['local', 'pay'],
    allowExternal: true,
  };
  run(grant, 1000);
  run({ ...grant, id: 'revoke', allowExternal: false }, 2000);
  assert.throws(() => run(grant, 1000), /STALE_PERMISSION/);
  run({ ...grant, id: 'fresh' }, 2000);
  run({ ...grant, id: 'last', allowExternal: false }, 2000);
  assert.equal(run({ ...grant, id: 'fresh' }, 2000).duplicate, true);
  const updated = run({ op: 'model', modelId: 'pay', busy: false }, 4000);
  assert.deepEqual(updated.tasks, []);
  assert.equal(run({ op: 'status', taskId }, 4001).state, 'queued');
  assert.equal(run({ op: 'ledger' }, 4002).project.reserved, 0);
});

test('legacy snapshots without configuredCommands reject same-ms config until newer now', () => {
  const state = initialState();
  const call = (request) => {
    validate(request);
    return dispatch(state, request);
  };
  const cfg = {
    id: 'cfg-0',
    op: 'configure',
    now: 0,
    profile: 'personal',
    mode: 'auto',
    models: [local, paid],
    projectLimit: 50,
    taskLimit: 20,
  };
  assert.deepEqual(call(cfg), { profile: 'personal', mode: 'auto' });
  assert.equal(call(cfg).duplicate, true);

  const enable = { id: 'm-on', op: 'model', now: start, modelId: 'local', enabled: true };
  call(enable);
  call({ ...submit, id: 'sub-1', now: start, allowed: ['pay'], allowExternal: true });
  call({ id: 'm-off', op: 'model', now: start, modelId: 'local', enabled: false });

  delete state.configuredCommands;
  const snapshot = structuredClone(state);
  const reconfig = { ...cfg, id: 'cfg-same', now: start };
  const station = {
    id: 'st-same',
    op: 'station',
    now: start,
    device: 'gpu',
    action: 'wait',
    mode: 'game',
  };
  assert.throws(() => call({ ...reconfig, project: 'other' }), /PROJECT_MISMATCH/);
  for (const stale of [enable, reconfig, station]) {
    assert.throws(() => call(stale), /STALE_CONFIGURATION/);
  }
  assert.deepEqual(state, snapshot);
  assert.equal(call({ id: 'led-1', op: 'ledger', now: start }).project.reserved, 10);
  const receipt = {
    id: 'rec-1',
    op: 'receipt',
    now: start,
    taskId,
    attempt: 1,
    outcome: 'success',
    actual: 3,
  };
  assert.equal(call(receipt).state, 'succeeded');

  const nextNow = start + 1;
  const reenable = { id: 'm2', op: 'model', now: nextNow, modelId: 'local', enabled: true };
  assert.equal(call(reenable).model.enabled, true);
  assert.equal(call(reenable).duplicate, true);
  const busy = { id: 'm3', op: 'model', now: nextNow, modelId: 'local', busy: true };
  assert.equal(call(busy).model.busy, true);
  assert.throws(() => call({ ...busy, busy: false }), /CONFIGURATION_CONFLICT/);
});

test('stop and cancel reject conflicting actuals without affecting replacements or late receipts', () => {
  const run = scenario([paid, fallback]);
  run({ ...submit, allowed: ['pay', 'fallback'], allowExternal: true });
  const stop = { id: 'stop-1', op: 'stop', taskId, actual: 3 };
  const rerouted = run(stop, 1000);
  assert.equal(rerouted.modelId, 'fallback');
  assert.equal(rerouted.attempt, 2);
  assert.deepEqual(run(stop, 1001), { ...rerouted, duplicate: true });
  assert.deepEqual(run({ op: 'stop', taskId, attempt: 1, actual: 3 }, 1002), {
    ...rerouted,
    duplicate: true,
  });
  assert.throws(() => run({ ...stop, actual: 5 }, 1003), /RECEIPT_CONFLICT/);
  assert.throws(() => run({ op: 'stop', taskId, attempt: 1, actual: 5 }, 1004), /RECEIPT_CONFLICT/);
  assert.deepEqual(
    run({ op: 'receipt', taskId, attempt: 1, outcome: 'success', actual: 8 }, 1005),
    { ...rerouted, duplicate: true },
  );
  assert.deepEqual(run({ op: 'status', taskId }, 1006), rerouted);
  assert.deepEqual(run({ op: 'ledger' }, 1007).project, { limit: 50, spent: 3, reserved: 10 });

  const cancelRun = scenario([paid]);
  cancelRun({ ...submit, allowed: ['pay'], allowExternal: true });
  const cancelled = cancelRun({ op: 'cancel', taskId, attempt: 1, actual: 4 }, 1000);
  assert.equal(cancelled.state, 'cancelled');
  assert.deepEqual(cancelRun({ op: 'cancel', taskId, attempt: 1, actual: 4 }, 1001), {
    ...cancelled,
    duplicate: true,
  });
  assert.deepEqual(cancelRun({ op: 'cancel', taskId, actual: 4 }, 1002), {
    ...cancelled,
    duplicate: true,
  });
  assert.throws(
    () => cancelRun({ op: 'cancel', taskId, attempt: 1, actual: 6 }, 1003),
    /RECEIPT_CONFLICT/,
  );
  assert.throws(() => cancelRun({ op: 'cancel', taskId, attempt: 1 }, 1004), /RECEIPT_CONFLICT/);
  assert.throws(() => cancelRun({ op: 'cancel', taskId, actual: 0 }, 1005), /RECEIPT_CONFLICT/);
  assert.deepEqual(cancelRun({ op: 'cancel', taskId, reason: 'recovered' }, 1006), {
    ...cancelled,
    duplicate: true,
  });
  assert.deepEqual(
    cancelRun({ op: 'receipt', taskId, attempt: 1, outcome: 'failed', actual: 9 }, 1007),
    { ...cancelled, duplicate: true },
  );
  assert.deepEqual(cancelRun({ op: 'ledger' }, 1008).project, { limit: 50, spent: 4, reserved: 0 });
});

test('configure(off) expires tasks at 300000ms before disabling newer queued tasks', () => {
  const busyLocal = { ...local, busy: true };
  const run = scenario([busyLocal]);
  assert.equal(run(submit, 0).state, 'queued');
  assert.equal(run({ ...submit, taskId: 'fresh' }, 1000).state, 'queued');
  run(
    {
      op: 'configure',
      profile: 'personal',
      mode: 'off',
      models: [busyLocal],
      projectLimit: 50,
      taskLimit: 20,
    },
    300000,
  );
  assert.equal(run({ op: 'status', taskId }, 300000).state, 'timed_out');
  assert.equal(run({ op: 'status', taskId: 'fresh' }, 300000).state, 'disabled');
  assert.deepEqual(run({ op: 'tick' }, 300001).tasks, []);
});
