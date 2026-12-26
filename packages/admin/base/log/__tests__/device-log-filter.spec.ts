import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import db from '@hodor/core/db';
import { setupTestDb } from '@hodor/core/db/__tests__/testHelper';
import bizDdl from '@hodor/core/db/sql/admin/base_biz_log.sql?raw';
import { setEnv } from '@hodor/core/utils/env';
import { baseBizLogTable } from '../model.js';
import { findBizLogById, findBizLogPage, findTimelineChunkBiz } from '../repository.js';

describe('scoped MQTT business logs', () => {
  beforeAll(async () => {
    await setupTestDb(db, [bizDdl]);
    await db.insert(baseBizLogTable).values(
      [
        { id: 1, namespace: 'mqtt', logValue: { topic: 'old', payload: 'legacy private task' } },
        { id: 2, namespace: 'mqtt', logValue: { deviceProfile: 'personal', clientId: 'private' } },
        { id: 3, namespace: 'mqtt', logValue: { deviceProfile: 'business', clientId: 'retired' } },
        { id: 4, namespace: 'mqtt', logValue: { deviceProfile: 'business', clientId: 'work' } },
        { id: 5, namespace: 'mqtt', logValue: { deviceProfile: 'business', topic: 'sensors' } },
        { id: 6, namespace: 'another', logValue: { topic: 'unrelated' } },
      ].map((row) => ({ ...row, creatorId: 42, payloadType: 'json' })),
    );
  });
  afterEach(() => setEnv({ ONE_GATE_PROFILE: undefined, ONE_GATE_DEVICE_IDS: undefined }));

  it('filters list, count, details and combined timeline without deleting legacy rows', async () => {
    setEnv({ ONE_GATE_PROFILE: 'business', ONE_GATE_DEVICE_IDS: 'work' });
    const page = await findBizLogPage({ namespace: 'mqtt', pageNo: 1, pageSize: 10 });
    expect(page.total).toBe(2);
    expect(page.list.map(({ id }) => id)).toEqual([5, 4]);
    for (const id of [1, 2, 3]) expect(await findBizLogById(id)).toBeNull();
    expect(await findBizLogById(4)).toMatchObject({ id: 4 });
    const timeline = await findTimelineChunkBiz({ limit: 10 });
    expect(timeline.map(({ id }) => id)).toEqual([6, 5, 4]);
    setEnv({ ONE_GATE_DEVICE_IDS: '' });
    expect((await findBizLogPage({ pageNo: 1, pageSize: 10 })).total).toBe(2);
    expect(await db.select().from(baseBizLogTable)).toHaveLength(6);
  });
});
