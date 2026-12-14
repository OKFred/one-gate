import { afterEach, describe, expect, it, vi } from 'vitest';
import { getEnv, setEnv } from '../../utils/env';
import { defineRepository } from '../repository';
import { type PostgresDatabase, withPostgresDatabase } from '../postgresql/runtime';

describe('repository selection', () => {
  const original = getEnv('DATABASE_BACKEND');
  afterEach(() => setEnv({ DATABASE_BACKEND: original }));

  class Adapter {
    constructor(private readonly backend: string) {}
    read(id: number) {
      return this.backend + id;
    }
    internal() {}
  }

  it('dispatches captured methods per call and preserves the adapter receiver', async () => {
    const repository = defineRepository(new Adapter('sqlite'), () => new Adapter('pg'), ['read']);
    const { read } = repository;
    expect(Object.keys(repository)).toEqual(['read']);
    setEnv({ DATABASE_BACKEND: 'd1' });
    const scoped = withPostgresDatabase({} as PostgresDatabase, 'one_gate_test', async () => {
      await Promise.resolve();
      return read(1);
    });
    expect(read(2)).toBe('sqlite2');
    expect(await scoped).toBe('pg1');
    setEnv({ DATABASE_BACKEND: 'postgresql' });
    expect(read(3)).toBe('pg3');
    setEnv({ DATABASE_BACKEND: 'sqlite' });
    expect(read(4)).toBe('sqlite4');
  });

  it('reads the live adapter only after a cyclic import has finished initializing', () => {
    let provider: Adapter;
    const readAdapter = vi.fn(() => provider);
    const facade = defineRepository(new Adapter('sqlite'), readAdapter, ['read']);
    expect(readAdapter).not.toHaveBeenCalled();
    provider = new Adapter('pg');
    setEnv({ DATABASE_BACKEND: 'postgresql' });
    expect(facade.read(42)).toBe('pg42');
    expect(readAdapter).toHaveBeenCalledOnce();
  });

  it('does not retry failed writes on another backend or accept an unknown backend', async () => {
    const sqlite = { save: vi.fn(async () => 1) };
    const postgres = {
      save: vi.fn(async () => {
        throw new Error('unknown commit');
      }),
    };
    const repository = defineRepository(sqlite, () => postgres, ['save']);
    setEnv({ DATABASE_BACKEND: 'postgresql' });
    await expect(repository.save()).rejects.toThrow('unknown commit');
    setEnv({ DATABASE_BACKEND: 'unknown' });
    expect(() => repository.save()).toThrow('Unsupported DATABASE_BACKEND');
    expect(postgres.save).toHaveBeenCalledTimes(1);
    expect(sqlite.save).not.toHaveBeenCalled();
  });
});
