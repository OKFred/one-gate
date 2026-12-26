import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { setEnv } from '@hodor/core/utils/env';
import { TaskMediaStore, parseMediaEvent } from '../../apps/api/src/mobile-media-store.js';

describe('private task media', () => {
  let root: string;
  let store: TaskMediaStore;
  let now: number;
  const task = {
    taskId: 'task-testing',
    clientId: 'demo',
    traceId: 'trace-testing',
    finishedAtUtc: null,
    expiresAtUtc: 20_000,
  };
  const event = { type: 'exception' as const, seq: 1, elapsedMs: 44, step: 'controlled_stop' };
  const image = 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA';
  beforeEach(async () => {
    setEnv({ MOBILE_SENSITIVE_DATA_KEY: Buffer.alloc(32, 1).toString('base64url') });
    root = await mkdtemp(join(tmpdir(), 'task-media-'));
    now = 1000;
    store = new TaskMediaStore(root, 7, () => now);
  });
  afterEach(async () => {
    await rm(root, { force: true, recursive: true });
  });

  it('binds an encrypted frame to one execution and reserves one terminal event', async () => {
    const parsed = parseMediaEvent(JSON.stringify({ ...event, image: image.split(',')[1] }));
    expect(parsed).toEqual({ event, image });
    await store.append(task, event, image);
    expect(await readFile(join(root, task.taskId, '1'), 'utf8')).not.toContain('data:image');
    await expect(store.append(task, { ...event, seq: 2 }, image)).rejects.toThrow();
    await expect(store.replay({ ...task, clientId: 'other' }, 1)).rejects.toThrow();
    expect(await store.replay(task, 1)).toMatchObject({ image, events: [event] });
    await store.erase(task.taskId);
    expect((await store.replay(task)).events).toEqual([]);
  });

  it('denies reads at expiry before the cleanup job runs', async () => {
    await store.append(task, event, image);
    const ended = { ...task, finishedAtUtc: now };
    now += 7 * 86400000;
    expect(await store.replay(ended, 1)).toEqual({ events: [], expired: true, expiresAt: now });
    await store.cleanup(async () => ended);
    await expect(readFile(join(root, task.taskId, '1'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects out-of-order events, extra content and path traversal', async () => {
    expect(() =>
      parseMediaEvent(JSON.stringify({ ...event, type: 'step', raw: 'secret' })),
    ).toThrow();
    expect(() => parseMediaEvent(JSON.stringify({ ...event, image: 'invalid' }))).toThrow();
    expect(() => store.erase('../outside')).toThrow();
    const step = { ...event, type: 'step' as const };
    const requests = await Promise.allSettled([store.append(task, step), store.append(task, step)]);
    expect(requests.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
  });
  it('allows only terminal evidence in the bounded handoff window', async () => {
    now = task.expiresAtUtc;
    await expect(store.append(task, { ...event, type: 'frame' }, image)).rejects.toThrow(
      'MEDIA_ENDED',
    );
    await expect(store.append(task, event, image)).resolves.toBe(true);
    now += 4000;
    await expect(store.append({ ...task, taskId: 'another-run' }, event, image)).rejects.toThrow(
      'MEDIA_ENDED',
    );
  });
  it('honors a shorter retention and retries only the failed cleanup', async () => {
    const custom = new TaskMediaStore(root, 1, () => now);
    const other = { ...task, taskId: 'zz-other-run' };
    await custom.append(task, event, image);
    await custom.append(other, event, image);
    const finishedAtUtc = now;
    now += 86400000;
    await expect(
      custom.cleanup(async (id) => {
        if (id === task.taskId) throw Error('busy');
        return { ...other, finishedAtUtc };
      }),
    ).rejects.toThrow('MEDIA_CLEANUP_INCOMPLETE');
    expect((await custom.replay({ ...task, finishedAtUtc }, 1)).expired).toBe(true);
    await expect(readFile(join(root, other.taskId, '1'))).rejects.toMatchObject({ code: 'ENOENT' });
    const retried: string[] = [];
    await custom.cleanup(async (id) => {
      retried.push(id);
      return { ...task, finishedAtUtc };
    });
    expect(retried).toEqual([task.taskId]);
  });
});
