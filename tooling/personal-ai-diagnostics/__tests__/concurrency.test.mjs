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
const now = Date.parse('2026-12-15T00:00:00Z');
const canary = 'synthetic-private-例';
const configure = {
  op: 'configure',
  profile: 'personal',
  mode: 'auto',
  projectLimit: 30,
  taskLimit: 10,
  models: [{ id: 'pay', tier: 'paid', limit: 100, reserve: 10 }],
};
const submit = (taskId) => ({ op: 'submit', taskId, allowed: ['pay'], allowExternal: true });
const ledger = { op: 'ledger' };

function sandbox(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'gate-p3-race-'));
  const clients = [];
  let serial = 0;
  t.after(async () => {
    try {
      await Promise.all(
        clients.map(({ child, closed }) => {
          child.stdin.end();
          return closed;
        }),
      );
      for (const client of clients) {
        if (!client.child.killed) assert.equal(client.child.exitCode, 0);
        assert.equal(client.stderr.includes(canary), false);
        assert.equal((await client.lines.next()).done, true, 'unexpected extra stdout');
      }
    } finally {
      rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
    }
  });
  return () => {
    const child = spawn(process.execPath, [entry], {
      cwd,
      env: { TZ: 'UTC' },
      windowsHide: true,
      timeout: 20000,
    });
    const closed = once(child, 'close');
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[
      Symbol.asyncIterator
    ]();
    const client = { child, closed, lines, stderr: '' };
    clients.push(client);
    child.stderr.setEncoding('utf8').on('data', (data) => (client.stderr += data));
    async function read() {
      const { value, done } = await lines.next();
      assert.equal(done, false, 'child exited without replying');
      assert.equal(value.includes(canary), false);
      return JSON.parse(value);
    }
    async function send(request) {
      const id = request.id ?? ++serial;
      child.stdin.write(JSON.stringify({ id, now, ...request }) + '\n');
      const reply = await read();
      assert.equal(reply.id, id);
      return reply;
    }
    async function run(request) {
      const reply = await send(request);
      assert.equal(reply.ok, true, reply.error);
      return reply.result;
    }
    return { child, closed, read, send, run };
  };
}

test('replaying configuration after restart cannot re-enable a model or re-emit assignments', async (t) => {
  const start = sandbox(t);
  const first = start();
  const config = { ...configure, id: 'cfg', models: [{ ...configure.models[0], busy: true }] };
  await first.run(config);
  assert.equal((await first.run(submit('t1'))).state, 'queued');
  const unblock = { id: 'enable', op: 'model', modelId: 'pay', busy: false, enabled: true };
  assert.equal((await first.run(unblock)).tasks[0].taskId, 't1');
  await first.run({ id: 'disable', op: 'model', modelId: 'pay', enabled: false });
  first.child.stdin.end();
  await first.closed;

  const restarted = start();
  const reordered = { ...config, models: [{ busy: true, ...configure.models[0] }] };
  assert.equal((await restarted.run(reordered)).duplicate, true);
  const replay = await restarted.run({ enabled: true, busy: false, ...unblock });
  assert.equal(replay.duplicate, true);
  assert.equal(replay.model.enabled, false);
  assert.deepEqual(replay.tasks, []);
  assert.equal((await restarted.run(submit('t2'))).state, 'unavailable');
  assert.equal((await restarted.run(ledger)).project.reserved, 10);
});

test('an old station confirmation cannot acknowledge a new switch at the same timestamp', async (t) => {
  const start = sandbox(t);
  const first = start();
  await first.run(configure);
  const station = { op: 'station', device: 'gpu' };
  const confirm = { ...station, id: 'confirm', action: 'confirm', released: true };
  await first.run({ ...station, action: 'wait', mode: 'game' });
  await first.run(confirm);
  await first.run({ ...station, action: 'wait', mode: 'paused' });
  const replay = await start().run(confirm);
  assert.deepEqual(replay, {
    device: 'gpu',
    mode: 'game',
    target: 'paused',
    phase: 'unconfirmed',
    occupants: [],
    tasks: [],
    duplicate: true,
  });
  assert.equal((await first.run({ ...confirm, id: 'new' })).mode, 'paused');
});

test('command IDs are typed, only successful writes count, and older timestamps stay stale', async (t) => {
  const client = sandbox(t)();
  await client.run({ ...configure, id: 'cfg' });
  const disable = { op: 'model', id: 1, modelId: 'pay', enabled: false };
  assert.equal((await client.send({ ...disable, modelId: 'missing' })).error, 'UNKNOWN_MODEL');
  assert.equal((await client.run(disable)).model.enabled, false);
  assert.equal((await client.send({ ...disable, enabled: true })).error, 'CONFIGURATION_CONFLICT');
  assert.equal((await client.run({ ...disable, id: '1', enabled: true })).model.enabled, true);
  assert.equal((await client.run({ ...disable, now: now + 1 })).model.enabled, false);
  assert.equal((await client.send(disable)).error, 'STALE_CONFIGURATION');
});

test('concurrent projects cannot claim the same unbound ledger', async (t) => {
  const start = sandbox(t);
  const peers = [start(), start()];
  await peers[0].run(configure);
  const projects = ['alpha', 'beta'];
  const replies = await Promise.all(
    peers.map(({ send }, i) => send({ ...submit('shared'), project: projects[i] })),
  );
  const winner = replies.findIndex((reply) => reply.ok);
  assert.notEqual(winner, -1);
  assert.equal(replies[winner].result.state, 'assigned');
  assert.equal(replies[1 - winner].error, 'PROJECT_MISMATCH');
  const book = await start().run({ ...ledger, project: projects[winner] });
  assert.equal(book.project.reserved, 10);
});

test('concurrent first writes, duplicate submits and competing receipts share one durable ledger', async (t) => {
  const start = sandbox(t);
  const peers = Array.from({ length: 6 }, start);
  const race = (fn) => Promise.all(peers.map(fn));
  // Wait for all stdin readers without creating the database before the race.
  await race(async ({ child, read }) => {
    child.stdin.write('{\n');
    assert.equal((await read()).ok, false);
  });
  await race(({ run }) => run(configure));
  const same = await race(({ run }) => run(submit('shared')));
  assert.equal(same.filter((job) => job.duplicate === true).length, peers.length - 1);
  for (const job of same) {
    assert.equal(job.state, 'assigned');
    assert.equal(job.attempt, 1);
  }

  const jobs = await race(({ run }, i) => run(submit('job-' + i)));
  assert.equal(jobs.filter((job) => job.state === 'assigned').length, 2);
  assert.equal(jobs.filter((job) => job.state === 'budget_exhausted').length, 4);
  const held = await peers[0].run(ledger);
  assert.deepEqual(held.project, { limit: 30, spent: 0, reserved: 30 });
  assert.equal(held.models.pay.reserved, 30);
  assert.equal(held.tasks.shared.reserved, 10);

  const receipt = { op: 'receipt', taskId: 'shared', attempt: 1, outcome: 'success' };
  const claims = peers.map((_, i) => (i % 2 ? 3 : 7));
  const replies = await race(({ send }, i) => send({ ...receipt, actual: claims[i] }));
  const spent = claims[replies.findIndex((reply) => reply.ok)];
  assert.ok(spent === 3 || spent === 7);
  for (const [i, reply] of replies.entries()) {
    if (claims[i] === spent) {
      assert.equal(reply.ok, true);
      assert.equal(reply.result.state, 'succeeded');
    } else {
      assert.equal(reply.ok, false);
      assert.equal(reply.error, 'RECEIPT_CONFLICT');
    }
  }
  const final = await start().run(ledger);
  assert.deepEqual(final.project, { limit: 30, spent, reserved: 20 });
  assert.deepEqual(final.models.pay, { limit: 100, spent, reserved: 20 });
  assert.deepEqual(final.tasks.shared, { limit: 10, spent, reserved: 0 });
});

test('malformed and oversized frames cannot consume a reservation or swallow the next request', async (t) => {
  const { child, read, run } = sandbox(t)();
  await run(configure);
  child.stdin.write('{"bad":"' + canary + '"\n');
  // Valid JSON beneath the padding would allocate a job if the parser retained only the suffix.
  child.stdin.write(' '.repeat(140000));
  child.stdin.write(JSON.stringify({ id: 'oversize', now, ...submit('discard') }) + '\n');
  child.stdin.write(JSON.stringify({ id: 'valid', now, ...submit('kept') }) + '\n');
  const malformed = await read();
  assert.equal(malformed.ok, false);
  assert.equal(malformed.error, 'INVALID_REQUEST');
  const oversized = await read();
  assert.equal(oversized.ok, false);
  assert.equal(oversized.error, 'LINE_TOO_LONG');
  const next = await read();
  assert.equal(next.id, 'valid');
  assert.equal(next.result.state, 'assigned');
  const book = await run(ledger);
  assert.equal(book.project.reserved, 10);
  assert.deepEqual(Object.keys(book.tasks), ['kept']);
});

test('a committed assignment survives a forced exit with stdin still open', async (t) => {
  const start = sandbox(t);
  const first = start();
  await first.run(configure);
  const job = submit('durable');
  const assigned = await first.run(job);
  assert.equal(assigned.state, 'assigned');
  assert.equal(first.child.kill('SIGKILL'), true);
  const [code, signal] = await first.closed;
  assert.ok(signal === 'SIGKILL' || (code !== null && code !== 0));

  const restarted = start();
  assert.deepEqual(await restarted.run({ op: 'status', taskId: job.taskId }), assigned);
  assert.deepEqual(await restarted.run(job), { ...assigned, duplicate: true });
  const book = await restarted.run(ledger);
  assert.deepEqual(book.project, { limit: 30, spent: 0, reserved: 10 });
  assert.equal(book.models.pay.reserved, 10);
  assert.equal(book.tasks.durable.reserved, 10);
});
