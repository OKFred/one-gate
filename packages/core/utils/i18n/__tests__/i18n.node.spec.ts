import { describe, expect, it, vi } from 'vitest';
import { KVStorage, kv } from '../../../middleware/cache/index';
import { getTranslation } from '../shared';

const { lookup, postgres } = vi.hoisted(() => ({
  lookup: vi.fn(),
  postgres: vi.fn(() => false),
}));

vi.mock('../../../../admin/i18n/translation/repository', () => ({ findByKeyAndLang: lookup }));
vi.mock('../../../db/postgresql/runtime', () => ({ isPostgresBackend: postgres }));

const prefix = 'i18n.translation:';

describe('translation cache', () => {
  it('keeps translations grouped by their language and supports an explicit fallback lookup', async () => {
    const cache = new KVStorage();
    const languages = {
      'zh-CN': {
        'common.save': '保存',
        'common.cancel': '取消',
        'common.delete': '删除',
        'error.not_found': '未找到资源',
      },
      'en-US': {
        'common.save': 'Save',
        'common.cancel': 'Cancel',
        'common.delete': 'Delete',
        'error.not_found': 'Resource not found',
      },
      'ja-JP': { 'common.save': '保存', 'common.cancel': 'キャンセル' },
    };
    for (const [language, entries] of Object.entries(languages)) {
      const namespace = prefix + language + '.';
      await Promise.all(
        Object.entries(entries).map(([key, value]) => cache.put(namespace + key, value)),
      );
      expect((await cache.list({ prefix: namespace })).keys).toHaveLength(
        Object.keys(entries).length,
      );
    }
    const all = (await cache.list({ prefix })).keys;
    expect(all).toHaveLength(10);
    expect(new Set(all.map(({ name }) => name.slice(prefix.length).split('.')[0]))).toEqual(
      new Set(Object.keys(languages)),
    );
    expect(await cache.get(prefix + 'zh-CN.common.save')).toBe('保存');
    expect(await cache.get(prefix + 'en-US.common.save')).toBe('Save');
    expect(await cache.get(prefix + 'ja-JP.common.cancel')).toBe('キャンセル');
    // The original example explicitly selected English. The application uses the original key on a miss.
    expect(
      (await cache.get(prefix + 'ja-JP.common.delete')) ??
        (await cache.get(prefix + 'en-US.common.delete')),
    ).toBe('Delete');
  });

  it('fills from the repository once, interpolates per call and falls back to the original key', async () => {
    const key = 'fixture.greeting';
    const cacheKey = prefix + 'zh-CN.' + key;
    lookup.mockReset().mockResolvedValueOnce({ tValue: '你好 {name}' });
    try {
      expect(await getTranslation('zh-CN', key, { name: 'A' })).toBe('你好 A');
      expect(lookup).toHaveBeenCalledWith({ application: 'backend', tKey: key, langCode: 'zh-CN' });
      expect(await kv.get(cacheKey)).toBe('你好 {name}');
      expect(await getTranslation('zh-CN', key, { name: 'B' })).toBe('你好 B');
      expect(lookup).toHaveBeenCalledTimes(1);
      expect(await getTranslation('ja-JP', 'not.exist.key')).toBe('not.exist.key');
    } finally {
      await kv.delete(cacheKey);
    }
  });

  it('bypasses local values for PostgreSQL and never writes the shared result into local KV', async () => {
    const key = 'fixture.shared';
    const cacheKey = prefix + 'en-US.' + key;
    lookup.mockReset().mockResolvedValueOnce({ tValue: 'Current' });
    postgres.mockReturnValue(true);
    try {
      await kv.put(cacheKey, 'Stale');
      expect(await getTranslation('en-US', key)).toBe('Current');
      expect(lookup).toHaveBeenCalledTimes(1);
      expect(await kv.get(cacheKey)).toBe('Stale');
    } finally {
      postgres.mockReturnValue(false);
      await kv.delete(cacheKey);
    }
  });
});
