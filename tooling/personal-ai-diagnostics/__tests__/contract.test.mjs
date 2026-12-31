import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../gate.mjs', import.meta.url));
const start = Date.parse('2026-12-15T00:00:00Z');
const canary = 'synthetic-do-not-echo-例';

/** Each batch starts a fresh CLI in the same private directory, without inheriting app settings. */
function sandbox(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'gate-p3-contract-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true, maxRetries: 3 }));
  let serial = 0;
  let now = start;
  return async (...batch) => {
    const requests = batch.map((request) => {
      now = request.now ?? now;
      const id = ++serial;
      return { ...request, now, id: id % 2 ? String(id) : id };
    });
    const child = spawn(process.execPath, [entry], {
      cwd,
      env: { TZ: 'UTC' },
      windowsHide: true,
      timeout: 15000,
    });
    const closed = once(child, 'close');
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (data) => (stderr += data));
    const output = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const lines = [];
    const [first, ...rest] = requests.map((request) => JSON.stringify(request) + '\n');
    // Require a response before EOF, then pipeline every remaining request without waiting.
    child.stdin.write(first);
    for await (const line of output) {
      lines.push(line);
      if (lines.length === 1) child.stdin.end(rest.join(''));
    }
    const [code, signal] = await closed;
    assert.equal(
      [stderr, ...lines].some((line) => line.includes(canary)),
      false,
    );
    assert.equal(code, 0, signal ?? stderr);
    assert.equal(lines.length, requests.length, 'only one JSON response per request');
    const replies = new Map(
      lines.map((line) => {
        const reply = JSON.parse(line);
        assert.equal(typeof reply.ok, 'boolean');
        if (!reply.ok) assert.equal(typeof reply.error, 'string');
        return [reply.id, reply];
      }),
    );
    return requests.map(({ id }) => {
      assert.ok(replies.has(id), 'missing response ID ' + id);
      return replies.get(id);
    });
  };
}

const paid = (id) => ({ id, tier: 'paid', limit: 50, reserve: 10 });
const configure = (models, options = {}) => ({
  op: 'configure',
  profile: 'personal',
  mode: 'auto',
  projectLimit: 100,
  taskLimit: 20,
  models,
  ...options,
});
const submit = (taskId, allowed, options = {}) => ({
  op: 'submit',
  taskId,
  allowed,
  allowExternal: true,
  ...options,
});
const status = (taskId) => ({ op: 'status', taskId });
const ledger = { op: 'ledger' };

function result(reply) {
  assert.equal(reply.ok, true, reply.error);
  return reply.result;
}

test('a configured project survives restart and rejects foreign requests before ledger access', async (t) => {
  const run = sandbox(t);
  const models = [paid('pay')];
  const setup = configure(models, { project: 'alpha' });
  const job = submit('job', ['pay']);
  const receipt = { op: 'receipt', taskId: 'job', attempt: 1, outcome: 'success', actual: 5 };
  const [, assigned, before] = (await run(setup, job, ledger)).map(result);
  assert.equal(assigned.reserved, 10);

  const foreign = [configure(models, { projectLimit: 1 }), ledger, status('job'), job, receipt];
  const rejected = await run(...foreign.map((request) => ({ ...request, project: 'beta' })));
  for (const reply of rejected) assert.equal(reply.error, 'PROJECT_MISMATCH');
  const [after, settled, book] = (await run({ ...ledger, project: 'alpha' }, receipt, ledger)).map(
    result,
  );
  assert.deepEqual(after, before);
  assert.equal(settled.state, 'succeeded');
  assert.deepEqual(book.project, { limit: 100, reserved: 0, spent: 5 });
});

test('first submit binds a project or default and separate directories can reuse task IDs', async (t) => {
  const setup = configure([paid('pay')]);
  const job = submit('shared', ['pay']);
  for (const [project, other] of [
    ['alpha', 'default'],
    ['default', 'alpha'],
  ]) {
    const run = sandbox(t);
    const request = project === 'default' ? job : { ...job, project };
    const [, assigned] = (await run(setup, request)).map(result);
    assert.equal(assigned.state, 'assigned');
    assert.equal(assigned.duplicate, undefined);
    const [wrong, replay, book] = await run(
      { ...job, project: other },
      { ...job, project },
      ledger,
    );
    assert.equal(wrong.error, 'PROJECT_MISMATCH');
    assert.equal(result(replay).duplicate, true);
    assert.equal(result(book).project.reserved, 10);
  }
});

test('invalid identifiers cannot bind a directory or reserve its budget', async (t) => {
  const run = sandbox(t);
  const setup = configure([paid('pay')]);
  const job = submit('job', ['pay']);
  const [invalid, configured, blank, long, reserved, assigned] = await run(
    { ...setup, project: 'bad name' },
    setup,
    { ...job, project: '' },
    { ...job, project: 'a'.repeat(97) },
    { ...job, project: 'constructor' },
    { ...job, project: 'demo-1' },
  );
  for (const reply of [invalid, blank, long, reserved])
    assert.equal(reply.error, 'INVALID_REQUEST');
  result(configured);
  assert.equal(result(assigned).reserved, 10);
});

test('pipelined reservations cannot overspend a shared project and restart cannot charge twice', async (t) => {
  const run = sandbox(t);
  const models = Array.from({ length: 12 }, (_, i) => paid('m' + i));
  const requests = models.map(({ id }, i) => submit('t' + i, [id]));
  const [configured, ...batch] = await run(configure(models, { projectLimit: 10 }), ...requests);
  assert.equal(result(configured).profile, 'personal');
  const tasks = batch.map(result);
  const winners = tasks.filter((task) => task.state === 'assigned');
  assert.equal(winners.length, 1);
  assert.equal(tasks.filter((task) => task.state === 'budget_exhausted').length, 11);
  const [{ taskId, modelId, attempt }] = winners;
  const request = requests.find((item) => item.taskId === taskId);
  const receipt = { op: 'receipt', taskId, attempt, outcome: 'success', actual: 6 };

  const [duplicate, reserved, success] = (await run(request, ledger, receipt)).map(result);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.attempt, attempt);
  assert.deepEqual(reserved.project, { limit: 10, reserved: 10, spent: 0 });
  assert.equal(success.state, 'succeeded');

  const [replay, final, book] = (await run(receipt, request, ledger)).map(result);
  assert.equal(replay.state, 'succeeded');
  assert.equal(final.duplicate, true);
  assert.equal(final.state, 'succeeded');
  for (const account of [book.project, book.models[modelId], book.tasks[taskId]]) {
    assert.equal(account.spent, 6);
    assert.equal(account.reserved, 0);
  }
});

test('unknown outcomes keep the original Beijing month reserved until a definitive receipt', async (t) => {
  const run = sandbox(t);
  const midnight = Date.parse('2026-12-31T16:00:00Z');
  const taskId = 'year-end';
  const first = { op: 'receipt', taskId, attempt: 1 };
  const december = { ...ledger, month: '2026-12' };
  const [, assigned, unknown, held] = (
    await run(
      configure([paid('a'), paid('b')], { now: midnight - 1 }),
      submit(taskId, ['a', 'b'], { reroute: true }),
      { ...first, outcome: 'unknown', now: midnight },
      december,
    )
  ).map(result);
  assert.equal(assigned.reserved, 10);
  assert.equal(unknown.state, 'unknown');
  assert.equal(unknown.attempt, 1);
  assert.deepEqual(held.project, { limit: 100, reserved: 10, spent: 0 });

  const [state, before, success, after, january] = (
    await run(
      status(taskId),
      december,
      { ...first, outcome: 'success', actual: 7 },
      december,
      ledger,
    )
  ).map(result);
  assert.equal(state.state, 'unknown');
  assert.deepEqual(before.project, held.project);
  assert.equal(success.state, 'succeeded');
  assert.equal(after.month, '2026-12');
  for (const account of [after.project, after.models[assigned.modelId], after.tasks[taskId]]) {
    assert.equal(account.reserved, 0);
    assert.equal(account.spent, 7);
  }
  assert.equal(january.month, '2027-01');
  assert.deepEqual(january.project, { limit: 100, reserved: 0, spent: 0 });
});

test('a retry preserves the original five-minute deadline and recovery prevents future assignment', async (t) => {
  const run = sandbox(t);
  const model = { id: 'gpu', tier: 'local', device: 'gpu', busy: true };
  const [, queued, , cancelled, retried] = (
    await run(
      configure([model]),
      submit('slow', ['gpu']),
      submit('resolved', ['gpu']),
      { op: 'cancel', taskId: 'resolved', reason: 'recovered' },
      { op: 'retry', taskId: 'slow', allowed: ['gpu'], now: start + 60000 },
    )
  ).map(result);
  assert.equal(queued.state, 'queued');
  assert.equal(queued.deadline, start + 300000);
  assert.equal(cancelled.state, 'cancelled');
  assert.equal(retried.deadline, queued.deadline);

  const [before, , expired, , stillCancelled] = (
    await run(
      { ...status('slow'), now: start + 299999 },
      { op: 'tick', now: start + 300000 },
      status('slow'),
      { op: 'model', modelId: 'gpu', busy: false },
      status('resolved'),
    )
  ).map(result);
  assert.equal(before.state, 'queued');
  assert.equal(expired.state, 'timed_out');
  assert.equal(stillCancelled.state, 'cancelled');
  assert.equal(stillCancelled.attempt, 0);
});

test('draining a Mac keeps its current attempt and stop rechecks the new candidate list', async (t) => {
  const run = sandbox(t);
  const models = [
    paid('pay'),
    { id: 'sub', tier: 'subscription' },
    { id: 'cf', tier: 'free', provider: 'cloudflare', guaranteedFree: true },
    { id: 'gpu', tier: 'local', device: 'gpu', waitMs: 20 },
    { id: 'mac', tier: 'local', device: 'mac', waitMs: 5 },
  ];
  const stop = { op: 'stop', taskId: 'job' };
  const [, first, , drained, second, third, fourth] = (
    await run(
      configure(models),
      submit(
        'job',
        models.map((model) => model.id),
        { reroute: true },
      ),
      { op: 'model', modelId: 'mac', enabled: false },
      status('job'),
      { ...stop, attempt: 1, allowed: ['cf', 'sub', 'pay'] },
      { ...stop, attempt: 2 },
      { ...stop, attempt: 3 },
    )
  ).map(result);
  assert.equal(first.modelId, 'mac');
  assert.equal(drained.state, 'assigned');
  assert.equal(drained.modelId, 'mac');
  assert.deepEqual([second.modelId, third.modelId, fourth.modelId], ['cf', 'sub', 'pay']);
  assert.equal(fourth.attempt, 4);
  assert.equal(fourth.reserved, 10);
});

test('private fields, unrecognized tasks and invalid attempt numbers cannot mutate the ledger', async (t) => {
  const run = sandbox(t);
  const receipt = { op: 'receipt', taskId: 'valid', outcome: 'success', actual: 8, attempt: 1 };
  const [configured, body, credential, missing, valid, wrong, book] = await run(
    configure([paid('pay')]),
    submit('with-body', ['pay'], { prompt: canary }),
    submit('with-key', ['pay'], { token: canary }),
    { ...receipt, taskId: 'missing' },
    submit('valid', ['pay']),
    { ...receipt, attempt: 2 },
    ledger,
  );
  result(configured);
  for (const invalid of [body, credential, missing, wrong]) assert.equal(invalid.ok, false);
  assert.equal(result(valid).attempt, 1);
  assert.deepEqual(result(book).project, { limit: 100, reserved: 10, spent: 0 });
});

test('model and task caps independently block allocations even when project funds remain', async (t) => {
  const run = sandbox(t);
  const [, first, stopped, limited, other] = (
    await run(
      configure([{ ...paid('a'), limit: 10 }, paid('b')]),
      submit('first', ['a'], { reroute: true, taskLimit: 15 }),
      { op: 'stop', taskId: 'first', attempt: 1, allowed: ['b'], actual: 6 },
      submit('second', ['a']),
      submit('third', ['b']),
    )
  ).map(result);
  assert.equal(first.state, 'assigned');
  assert.equal(stopped.state, 'budget_exhausted');
  assert.equal(limited.state, 'budget_exhausted');
  assert.equal(other.state, 'assigned');
  const [book] = (await run(ledger)).map(result);
  assert.deepEqual(book.tasks.first, { limit: 15, reserved: 0, spent: 6 });
  assert.deepEqual(book.models.a, { limit: 10, reserved: 0, spent: 6 });
  assert.deepEqual(book.project, { limit: 100, reserved: 10, spent: 6 });
});

test('an external candidate cannot override profile, mode, task consent or a free-only provider', async (t) => {
  const cf = { id: 'cf', tier: 'free', provider: 'cloudflare', guaranteedFree: true };
  const options = [
    { profile: 'business' },
    { profile: 'enterprise' },
    { mode: 'off' },
    { mode: 'local' },
  ];
  for (const [index, option] of options.entries()) {
    const run = sandbox(t);
    const [configured, task] = (
      await run(configure([cf], option), submit('denied-' + index, ['cf']))
    ).map(result);
    assert.equal(configured.profile, option.profile ?? 'personal');
    assert.ok(['disabled', 'unavailable'].includes(task.state));
  }
  const run = sandbox(t);
  const [, noConsent, notFree, cloudPaid, eligible] = (
    await run(
      configure([
        cf,
        { ...cf, id: 'uncertain', guaranteedFree: false },
        { ...paid('bill'), provider: 'cloudflare' },
      ]),
      { op: 'submit', taskId: 'no-consent', allowed: ['cf'] },
      submit('no-guarantee', ['uncertain']),
      submit('no-paid-cloud', ['bill']),
      submit('permitted', ['cf']),
    )
  ).map(result);
  for (const task of [noConsent, notFree, cloudPaid]) {
    assert.ok(['disabled', 'unavailable'].includes(task.state));
  }
  assert.equal(eligible.state, 'assigned');
  assert.equal(eligible.modelId, 'cf');
});

test('GPU force waits for stop and release confirmation while Mac remains available', async (t) => {
  const run = sandbox(t);
  const station = { op: 'station', device: 'gpu' };
  const models = [
    { id: 'gpu', device: 'gpu', tier: 'local', waitMs: 1 },
    { id: 'mac', device: 'mac', tier: 'local', waitMs: 10 },
  ];
  const [, job, requested, current, next] = (
    await run(
      configure(models),
      submit('training', ['gpu']),
      { ...station, mode: 'game', action: 'force' },
      status('training'),
      submit('other', ['gpu', 'mac']),
    )
  ).map(result);
  assert.equal(job.modelId, 'gpu');
  assert.equal(requested.occupants.length, 1);
  assert.equal(requested.target, 'game');
  assert.equal(current.state, 'assigned');
  assert.equal(next.modelId, 'mac');

  const [stopped, released, unaffected] = (
    await run(
      { op: 'stop', taskId: 'training', attempt: job.attempt },
      { ...station, action: 'confirm', released: true },
      status('other'),
    )
  ).map(result);
  assert.equal(stopped.state, 'stopped');
  assert.equal(released.mode, 'game');
  assert.equal(released.occupants.length, 0);
  assert.equal(unaffected.state, 'assigned');
  assert.equal(unaffected.modelId, 'mac');
});

test('a restart, reconfiguration and replay cannot refill a consumed Cloudflare allowance', async (t) => {
  const run = sandbox(t);
  const cf = {
    id: 'cf',
    tier: 'free',
    provider: 'cloudflare',
    guaranteedFree: true,
    freeRemaining: 1,
  };
  const setup = configure([cf]);
  const job = submit('first', ['cf']);
  const [, first] = (await run(setup, job)).map(result);
  assert.equal(first.modelId, 'cf');
  const [, replay, second] = (await run(setup, job, submit('second', ['cf']))).map(result);
  assert.equal(replay.duplicate, true);
  assert.equal(second.state, 'unavailable');
  const renewal = { op: 'model', modelId: 'cf', freeRemaining: 1, quotaEpoch: 1 };
  const [updated, next, stale, repeated, blocked] = await run(
    renewal,
    submit('next', ['cf']),
    { ...renewal, quotaEpoch: 0 },
    renewal,
    submit('blocked', ['cf']),
  );
  assert.equal(result(updated).model.freeRemaining, 1);
  assert.equal(result(next).state, 'assigned');
  assert.equal(stale.error, 'STALE_QUOTA');
  assert.equal(result(repeated).model.freeRemaining, 0);
  assert.equal(result(blocked).state, 'unavailable');
});
