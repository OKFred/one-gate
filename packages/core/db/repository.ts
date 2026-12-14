import { isPostgresBackend } from './postgresql/runtime';

// Selection belongs to the caller's scope, never to module initialization.
export function selectAdapter<T>(sqlite: T, postgres: NoInfer<T>): T {
  return isPostgresBackend() ? postgres : sqlite;
}

type MethodName<R> = {
  [K in keyof R]: R[K] extends (...args: never[]) => unknown ? K : never;
}[keyof R];

/**
 * Publish only the named methods. Both adapters implement that public contract.
 * A caller can capture a method before the request, so resolve on each invocation
 * and preserve the adapter as receiver for calls to its other methods.
 */
export function defineRepository<R extends object, K extends MethodName<R>>(
  sqlite: R,
  postgres: () => NoInfer<Pick<R, K>>,
  methods: readonly K[],
): Pick<R, K> {
  return Object.fromEntries(
    methods.map((name) => [
      name,
      (...args: unknown[]) => {
        // Read the live export after the provider graph has initialized.
        const adapter: Pick<R, K> = isPostgresBackend() ? postgres() : sqlite;
        const method = adapter[name];
        if (typeof method !== 'function') throw new TypeError('Invalid repository method');
        return Reflect.apply(method, adapter, args);
      },
    ]),
  ) as Pick<R, K>;
}
