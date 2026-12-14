import assert from 'node:assert/strict';
import { KVStorage } from '../../packages/core/middleware/cache/index';

async function benchmark() {
  const cache = new KVStorage();
  const iterations = 1_000;
  const ids = Array.from({ length: iterations }, (_, index) => index);
  async function timed<T>(label: string, execute: (id: number) => Promise<T>) {
    const start = performance.now();
    const result = await Promise.all(ids.map(execute));
    const milliseconds = performance.now() - start;
    console.log(
      JSON.stringify({
        label,
        iterations,
        milliseconds,
        averageMs: milliseconds / iterations,
        operationsPerSecond: Math.round((iterations * 1000) / milliseconds),
      }),
    );
    return result;
  }

  await timed('kv.write', (id) => cache.put('perf:' + id, 'value' + id));
  const values = await timed('kv.read', (id) => cache.get('perf:' + id));
  assert.deepEqual(
    values,
    ids.map((id) => 'value' + id),
  );

  const translations = ['zh-CN', 'en-US'].flatMap((lang) =>
    ['save', 'cancel', 'delete'].map((name) => 'i18n.translation:' + lang + '.common.' + name),
  );
  await Promise.all(translations.map((key) => cache.put(key, key)));
  const keys = ids.map((id) => translations[id % translations.length]);
  const results = await timed('i18n.read', (id) => cache.get(keys[id]));
  assert.deepEqual(results, keys);
}

void benchmark();
