import { mkdir, readFile, readdir, writeFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  decryptSensitiveText,
  encryptSensitiveText,
} from '@hodor/admin/mobile/device/infrastructure/crypto.js';
import type { MediaEvent, MediaTimeline } from '@hodor/admin/mobile/async-task/media.js';

type Task = {
  taskId: string;
  clientId: string;
  traceId: string | null;
  finishedAtUtc: number | null;
  expiresAtUtc: number;
};
const safeId = /^[a-zA-Z0-9_-]{8,100}$/;
const maxEntries = 2000;
const maxPhotos = 180;
export const maxPhotoBytes = 256 * 1024;
const dayMs = 86400000;

export function decodePhoto(input: unknown) {
  if (typeof input !== 'string' || input.length > Math.ceil(maxPhotoBytes / 3) * 4)
    throw Error('MEDIA_FRAME');
  const bytes = Buffer.from(input, 'base64');
  if (bytes.length < 16 || bytes.length > maxPhotoBytes || bytes.toString('base64') !== input)
    throw Error('MEDIA_FRAME');
  if (bytes.readUInt16BE() === 0xffd8 && bytes.readUInt16BE(bytes.length - 2) === 0xffd9)
    return 'data:image/jpeg;base64,' + input;
  if (
    bytes.toString('latin1', 0, 4) === 'RIFF' &&
    bytes.toString('latin1', 8, 12) === 'WEBP' &&
    bytes.readUInt32LE(4) === bytes.length - 8
  )
    return 'data:image/webp;base64,' + input;
  throw Error('MEDIA_FRAME');
}

export function parseMediaEvent(raw: string) {
  const message: unknown = JSON.parse(raw);
  if (!message || typeof message !== 'object' || Array.isArray(message)) throw Error('MEDIA_EVENT');
  const { type, seq, elapsedMs, step, image } = message as Record<string, unknown>;
  if (
    (type !== 'step' && type !== 'frame' && type !== 'exception' && type !== 'missed') ||
    typeof seq !== 'number' ||
    !Number.isSafeInteger(seq) ||
    seq < 1 ||
    seq > 1_000_000 ||
    typeof elapsedMs !== 'number' ||
    !Number.isSafeInteger(elapsedMs) ||
    elapsedMs < 0 ||
    elapsedMs > 3600_000 ||
    typeof step !== 'string' ||
    !/^[a-zA-Z0-9._-]{1,64}$/.test(step) ||
    Object.keys(message).some((k) => !['seq', 'type', 'elapsedMs', 'step', 'image'].includes(k)) ||
    (type === 'frame' || type === 'exception') !== (image !== undefined)
  )
    throw Error('MEDIA_EVENT');
  return {
    event: { type, seq, elapsedMs, step } satisfies MediaEvent,
    image: image === undefined ? undefined : decodePhoto(image),
  };
}

/** One private volume per personal host. Only a task-bound controller can write images. */
export class TaskMediaStore {
  private readonly tail = new Map<string, Promise<void>>();
  constructor(
    private readonly root: string,
    private readonly days: number,
    private readonly now = Date.now,
  ) {
    if (!Number.isInteger(days) || days < 1 || days > 3650) throw Error('MEDIA_RETENTION');
  }
  private run<T>(id: string, operation: (dir: string) => Promise<T>): Promise<T> {
    if (!safeId.test(id)) throw Error('MEDIA_ID');
    const next = (this.tail.get(id) ?? Promise.resolve()).then(() =>
      operation(join(this.root, id)),
    );
    const done = next
      .then(
        () => {},
        () => {},
      )
      .finally(() => {
        if (this.tail.get(id) === done) this.tail.delete(id);
      });
    this.tail.set(id, done);
    return next;
  }
  private async events(dir: string, task: Task): Promise<MediaEvent[]> {
    const text = await readFile(join(dir, 'events'), 'utf8').catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return null;
      throw e;
    });
    if (text === null) return [];
    return JSON.parse(await decryptSensitiveText(text, this.aad(task, 'events'))) as MediaEvent[];
  }
  private aad(task: Task, key: string) {
    return JSON.stringify(['media-v1', task.clientId, task.taskId, task.traceId, key]);
  }
  private async write(dir: string, task: Task, key: string, value: string) {
    const path = join(dir, randomUUID() + '.tmp');
    try {
      await writeFile(path, await encryptSensitiveText(value, this.aad(task, key)), {
        mode: 0o600,
        flag: 'wx',
      });
      await rename(path, join(dir, key));
    } finally {
      await rm(path, { force: true });
    }
  }
  append(task: Task, event: MediaEvent, image?: string) {
    return this.run(task.taskId, async (dir) => {
      const terminal = event.type === 'exception' || event.type === 'missed';
      if (task.finishedAtUtc !== null || this.now() >= task.expiresAtUtc + (terminal ? 4000 : 0))
        throw Error('MEDIA_ENDED');
      const events = await this.events(dir, task);
      const last = events.at(-1);
      if (
        last &&
        (last.seq >= event.seq ||
          last.elapsedMs > event.elapsedMs ||
          last.type === 'exception' ||
          last.type === 'missed')
      )
        throw Error('MEDIA_SEQUENCE');
      if (
        !terminal &&
        (events.length >= maxEntries - 1 ||
          (image && events.filter((e) => e.type === 'frame').length >= maxPhotos))
      )
        return false;
      await mkdir(dir, { recursive: true, mode: 0o700 });
      if (image) await this.write(dir, task, String(event.seq), image);
      await this.write(dir, task, 'events', JSON.stringify([...events, event]));
      return true;
    });
  }
  private expiry(task: Task) {
    return (task.finishedAtUtc ?? task.expiresAtUtc) + this.days * dayMs;
  }
  replay(task: Task, seq?: number): Promise<MediaTimeline> {
    return this.run(task.taskId, async (dir) => {
      const expiresAt = this.expiry(task);
      if (this.now() >= expiresAt) return { events: [], expired: true, expiresAt };
      const events = await this.events(dir, task);
      let image: string | undefined;
      if (seq !== undefined) {
        if (!events.some((e) => e.seq === seq && (e.type === 'frame' || e.type === 'exception')))
          throw Error('MEDIA_MISSING');
        image = await decryptSensitiveText(
          await readFile(join(dir, String(seq)), 'utf8'),
          this.aad(task, String(seq)),
        );
      }
      if (this.now() >= expiresAt) return { events: [], expired: true, expiresAt };
      return {
        events,
        image,
        expired: false,
        expiresAt: task.finishedAtUtc === null ? null : expiresAt,
      };
    });
  }
  erase(taskId: string) {
    return this.run(taskId, async (dir) => {
      await rm(dir, { recursive: true, force: true });
      return true;
    });
  }
  async cleanup(find: (id: string) => Promise<Task | undefined>) {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    let incomplete = false;
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !safeId.test(entry.name)) continue;
      try {
        const task = await find(entry.name);
        if (!task || this.now() >= this.expiry(task)) await this.erase(entry.name);
      } catch {
        // The next sweep retries this directory. Other expired tasks can still be erased.
        incomplete = true;
      }
    }
    if (incomplete) throw Error('MEDIA_CLEANUP_INCOMPLETE');
  }
}
