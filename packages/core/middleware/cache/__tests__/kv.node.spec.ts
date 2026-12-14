import { describe, expect, it, vi } from 'vitest';
import { KVStorage, getKV, getKVStorage } from '../index';

describe('Node KV', () => {
  it('reuses storage per binding and default TTL', () => {
    expect(getKV()).toBe(getKVStorage('KV'));
    expect(getKVStorage('one', 60)).toBe(getKVStorage('one', 60));
    expect(getKVStorage('one', 60)).not.toBe(getKVStorage('one', 30));
    expect(getKVStorage('one')).not.toBe(getKVStorage('two'));
  });

  it('round trips text and JSON and returns null for invalid JSON, missing and deleted keys', async () => {
    const cache = new KVStorage();
    const profile = { name: '示例', roles: ['editor', 'viewer'] };
    await cache.put('text', 'hello world', { expirationTtl: 60 });
    await cache.put('profile', profile, { expirationTtl: 60 });
    expect(await cache.get('text')).toBe('hello world');
    expect(await cache.get('text', 'json')).toBeNull();
    expect(await cache.get('profile', 'json')).toEqual(profile);
    expect(await cache.get('profile', { type: 'json' })).toEqual(profile);
    expect(await cache.get('missing')).toBeNull();
    await cache.delete('text');
    expect(await cache.get('text')).toBeNull();
  });

  it('expires relative and absolute TTLs without a real-time sleep', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(100_000);
      const cache = new KVStorage();
      await cache.put('ttl', 'value', { expirationTtl: 2 });
      await cache.put('until', 'value', { expiration: 102 });
      await cache.put('past', 'value', { expiration: 99 });
      expect(await cache.get('past')).toBeNull();
      vi.setSystemTime(101_999);
      expect(await cache.get('ttl')).toBe('value');
      expect(await cache.get('until')).toBe('value');
      vi.setSystemTime(102_001);
      expect(await cache.get('ttl')).toBeNull();
      expect(await cache.get('until')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('lists all keys, filters by prefix, respects the limit and clears only this storage', async () => {
    const cache = new KVStorage();
    const other = new KVStorage();
    const names = ['user:1', 'user:2', 'product:1', 'product:2'];
    await Promise.all(names.map((name) => cache.put(name, name)));
    await other.put('user:1', 'unrelated');
    expect((await cache.list()).keys.map(({ name }) => name).sort()).toEqual(names.toSorted());
    expect((await cache.list({ prefix: 'user:' })).keys.map(({ name }) => name).sort()).toEqual([
      'user:1',
      'user:2',
    ]);
    expect((await cache.list({ prefix: 'product:', limit: 1 })).keys).toHaveLength(1);
    await cache.clear();
    expect((await cache.list()).keys).toHaveLength(0);
    expect(await other.get('user:1')).toBe('unrelated');
  });
});
