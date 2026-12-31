import { describe, expect, it } from 'vitest';
import {
  bindNodeServer,
  formatListenUrl,
  resolveNodeListenConfig,
} from '../../apps/api/src/node-listen.js';

describe('Node listen configuration', () => {
  it.each([
    ['1', undefined, { port: 1, hostname: '0.0.0.0' }],
    ['8787', undefined, { port: 8787, hostname: '0.0.0.0' }],
    ['65535', '', { port: 65535, hostname: '0.0.0.0' }],
    ['8787', '127.0.0.1', { port: 8787, hostname: '127.0.0.1' }],
    ['8787', '::1', { port: 8787, hostname: '::1' }],
    ['0', '127.0.0.1', { port: 0, hostname: '127.0.0.1' }],
    ['0', '::1', { port: 0, hostname: '::1' }],
  ])('accepts PORT=%j HOST=%j', (port, host, expected) => {
    expect(resolveNodeListenConfig({ port, host })).toEqual(expected);
  });

  it.each([undefined, '', '   '])('rejects missing or blank PORT=%j', (port) => {
    expect(() => resolveNodeListenConfig({ port, host: '127.0.0.1' })).toThrow(
      'Env:PORT is missing',
    );
  });

  it.each([
    '-1',
    '+8787',
    '8787.5',
    '0x2253',
    '1e3',
    '00',
    '08787',
    ' 8787 ',
    '8787px',
    '65536',
    '999999',
    'NaN',
  ])('rejects non-decimal or out-of-range PORT=%j', (port) => {
    expect(() => resolveNodeListenConfig({ port, host: '127.0.0.1' })).toThrow(/Env:PORT/);
  });

  it.each([undefined, '', '   ', '0.0.0.0', '::', 'localhost', '127.0.0.2', '[::1]', '192.0.2.10'])(
    'rejects PORT=0 when HOST=%j',
    (host) => {
      expect(() => resolveNodeListenConfig({ port: '0', host })).toThrow(
        'Env:PORT=0 requires HOST=127.0.0.1 or HOST=::1',
      );
    },
  );

  it('formats bound IPv4, IPv6 and wildcard URLs with actual port', () => {
    expect(formatListenUrl({ address: '0.0.0.0', family: 'IPv4', port: 8787 })).toBe(
      'http://localhost:8787',
    );
    expect(formatListenUrl({ address: '::', family: 'IPv6', port: 8787 })).toBe(
      'http://localhost:8787',
    );
    expect(formatListenUrl({ address: '127.0.0.1', family: 'IPv4', port: 41234 })).toBe(
      'http://127.0.0.1:41234',
    );
    expect(formatListenUrl({ address: '::1', family: 'IPv6', port: 41235 })).toBe(
      'http://[::1]:41235',
    );
  });
});

describe('same-host Node harnesses', () => {
  it('serves distinct instances and preserves a busy fixed port', async () => {
    const config = resolveNodeListenConfig({ port: '0', host: '127.0.0.1' });
    const first = await bindNodeServer(config, () => new Response('first'));
    try {
      const second = await bindNodeServer(config, () => new Response('second'));
      try {
        expect(first.url).toMatch(/^http:\/\/127\.0\.0\.1:[1-9]\d*$/);
        expect(second.url).not.toBe(first.url);
        expect(await (await fetch(second.url)).text()).toBe('second');
        const fixed = { ...config, port: Number(new URL(first.url).port) };
        await expect(bindNodeServer(fixed, () => new Response('busy'))).rejects.toMatchObject({
          code: 'EADDRINUSE',
        });
      } finally {
        await new Promise<void>((resolve) => second.server.close(() => resolve()));
      }
      expect(await (await fetch(first.url)).text()).toBe('first');
    } finally {
      await new Promise<void>((resolve) => first.server.close(() => resolve()));
    }
  });
});
