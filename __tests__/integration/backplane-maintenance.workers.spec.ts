import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import backplane from '../../apps/api/src/backplane.js';
import { MobileOpsSession } from '../../apps/api/src/mobile-ops-session.js';

describe('cloud device ownership and realtime maintenance freeze', () => {
  it.each([
    { ONE_GATE_PROFILE: 'personal', PG_SCHEMA: 'one_gate_personal' },
    { ONE_GATE_PROFILE: 'business', PG_SCHEMA: 'one_gate_personal' },
    { ONE_GATE_DEVICE_IDS: 'private' },
    { ONE_GATE_PROFILE: 'business', ONE_GATE_DEVICE_IDS: '#' },
  ])('rejects invalid cloud bindings before processing any control body: %o', async (config) => {
    const bindings = {
      ...env,
      ...config,
      BACKPLANE_TOKEN: 'synthetic-maintenance-backplane-token',
      MOBILE_OPS_ALLOWED_ORIGINS: 'https://example.com' as const,
    };
    const control = new Request('https://backplane.example.com/internal/totp/verify', {
      method: 'POST',
      body: '{}',
      headers: { authorization: 'Bearer ' + bindings.BACKPLANE_TOKEN },
    });
    expect((await backplane.fetch(control, bindings)).status).toBe(503);
    expect(control.bodyUsed).toBe(false);
  });

  it('rejects all business phone controls for an empty list without disabling TOTP', async () => {
    const bindings = {
      ...env,
      ONE_GATE_PROFILE: 'business',
      ONE_GATE_DEVICE_IDS: '',
      BACKPLANE_TOKEN: 'synthetic-maintenance-backplane-token',
      MOBILE_OPS_ALLOWED_ORIGINS: 'https://example.com' as const,
    };
    const send = (path: string, body: object = {}) =>
      backplane.fetch(
        new Request('https://backplane.example.com' + path, {
          method: 'POST',
          body: JSON.stringify(body),
          headers: {
            authorization: 'Bearer ' + bindings.BACKPLANE_TOKEN,
            'content-type': 'application/json',
          },
        }),
        bindings,
      );
    for (const action of ['init', 'ticket', 'close']) {
      const response = await send('/internal/mobile/ops_fixture12345678/' + action);
      expect(response.status).toBe(403);
    }
    const attempt = {
      gateId: 'cloud-' + crypto.randomUUID(),
      clientKey: 'fixture',
      nowMs: 90_000,
      submittedCode: '123456',
      candidates: [{ step: 3, code: '123456' }],
      clientLimit: 5,
      globalLimit: 50,
      windowMs: 60_000,
    };
    const verify = () => send('/internal/totp/verify', attempt);
    expect(await (await verify()).json()).toMatchObject({ outcome: 'accepted' });
    expect(await (await verify()).json()).toMatchObject({ outcome: 'replayed' });
    const upgrade = new Request(
      'https://backplane.example.com/api/v1/admin/mobile/device-ops/ws/ops_fixture12345678',
      {
        headers: { upgrade: 'websocket' },
      },
    );
    expect((await backplane.fetch(upgrade, bindings)).status).toBe(403);
  });

  it.each([
    { ONE_GATE_PROFILE: 'business', ONE_GATE_DEVICE_IDS: '' },
    { ONE_GATE_PROFILE: 'personal', PG_SCHEMA: 'one_gate_personal' },
  ])('refuses stale sockets and alarms before connecting to storage: %o', async (config) => {
    const stub = env.MOBILE_OPS.getByName('blocked-' + crypto.randomUUID());
    await runInDurableObject(stub, async (_instance, state) => {
      const coordinator = new MobileOpsSession(state, {
        ...config,
        MOBILE_SENSITIVE_DATA_KEY: 'unused-fixture',
        DATABASE_BACKEND: 'postgresql',
        HYPERDRIVE: {
          get connectionString(): string {
            throw new Error('Retired session accessed database');
          },
        },
      });
      const request = new Request('https://mobile-ops.internal/init', {
        method: 'POST',
        body: '{}',
        headers: { 'x-ops-internal': '1' },
      });
      expect((await coordinator.fetch(request)).status).toBe(503);
      expect(request.bodyUsed).toBe(false);
      const pair = new WebSocketPair();
      state.acceptWebSocket(pair[1], ['operator']);
      pair[0].accept();
      const closed = new Promise<number>((resolve) =>
        pair[0].addEventListener('close', (event) => resolve(event.code), { once: true }),
      );
      await coordinator.webSocketMessage(pair[1], 'ignored');
      expect(await closed).toBe(1008);
      await coordinator.webSocketClose(pair[1], 1008, 'unavailable', true);
      await coordinator.alarm();
      expect(await state.storage.getAlarm()).toBeNull();
    });
  });

  it('rejects controls and upgrades before consuming bodies or opening PostgreSQL', async () => {
    const bindings = {
      ...env,
      BACKPLANE_TOKEN: 'synthetic-maintenance-backplane-token',
      MOBILE_OPS_ALLOWED_ORIGINS: 'https://example.com' as const,
      ONE_GATE_MAINTENANCE: '1',
    };
    const control = new Request('https://backplane.example.com/internal/totp/verify', {
      method: 'POST',
      body: '{}',
    });
    const response = await backplane.fetch(control, bindings);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      code: 'SERVICE_MAINTENANCE',
    });
    expect(control.bodyUsed).toBe(false);
    expect(
      (
        await backplane.fetch(
          new Request(
            'https://backplane.example.com/api/v1/admin/mobile/device-ops/ws/ops_fixture12345678',
            { headers: { upgrade: 'websocket' } },
          ),
          bindings,
        )
      ).status,
    ).toBe(503);
  });

  it('closes socket messages with 1013, preserves state and reschedules alarms without business persistence', async () => {
    const stub = env.MOBILE_OPS.getByName(`maintenance-${crypto.randomUUID()}`);
    await runInDurableObject(stub, async (_instance, state) => {
      const metadata = {
        sessionId: 'ops_maintenance12345678',
        clientId: 'fixture-phone',
        actorId: 1,
        expiresAt: Date.now() + 30000,
      };
      await state.storage.put({
        metadata,
        operatorTicketHash: 'retained-ticket-hash',
      });
      const coordinator = new MobileOpsSession(state, {
        MOBILE_SENSITIVE_DATA_KEY: 'unused-maintenance-fixture',
        DATABASE_BACKEND: 'postgresql',
        ONE_GATE_MAINTENANCE: '1',
        HYPERDRIVE: {
          get connectionString(): string {
            throw new Error('Maintenance must not read PostgreSQL configuration');
          },
        },
      });
      expect(
        (
          await coordinator.fetch(
            new Request('https://mobile-ops.internal/init', {
              method: 'POST',
              headers: { 'x-ops-internal': '1' },
              body: '{}',
            }),
          )
        ).status,
      ).toBe(503);
      const pair = new WebSocketPair();
      state.acceptWebSocket(pair[1], ['operator']);
      pair[0].accept();
      const closed = new Promise<number>((resolve) =>
        pair[0].addEventListener('close', (event) => resolve(event.code), {
          once: true,
        }),
      );
      await coordinator.webSocketMessage(pair[1], 'not parsed during maintenance');
      expect(await closed).toBe(1013);
      await coordinator.webSocketClose(pair[1], 1013, 'maintenance', true);
      const before = Date.now();
      await coordinator.alarm();
      expect(await state.storage.getAlarm()).toBeGreaterThanOrEqual(before + 60000);
      expect(await state.storage.get('metadata')).toEqual(metadata);
      expect(await state.storage.get('operatorTicketHash')).toBe('retained-ticket-hash');
    });
  });
});
