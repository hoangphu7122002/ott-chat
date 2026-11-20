import type { AppError } from './errors.js';
import type { Clock } from './clock.js';
import type { Result } from './result.js';

/**
 * A small in-memory cache with a time-to-live, for a Lambda container (D-182).
 *
 * - **Only a success is kept.** A failed load is returned as it came and the next call
 *   tries again, so a blip is never cached for a minute.
 * - **Single flight.** Callers that arrive while a load is running share it: sixty people
 *   opening the friends screen in the same second cost one read, not sixty.
 * - **Bounded.** At `maxEntries` the expired entries go first, then the oldest; a container
 *   that lives for hours cannot grow without limit.
 * - Time comes from the injected `Clock`, so a test moves it instead of waiting.
 *
 * Per container, so two containers may each hold an answer up to `ttlMs` old. That is the
 * price of having no shared cache, and what each caller does with it is decided at the call site.
 */
export interface TtlCache<K, V> {
  get(key: K, load: () => Promise<Result<V, AppError>>): Promise<Result<V, AppError>>;
}

export interface TtlCacheOptions {
  readonly clock: Clock;
  readonly ttlMs: number;
  readonly maxEntries: number;
}

export const createTtlCache = <K, V>({ clock, ttlMs, maxEntries }: TtlCacheOptions): TtlCache<K, V> => {
  const entries = new Map<K, { readonly value: V; readonly expiresAt: number }>();
  const loading = new Map<K, Promise<Result<V, AppError>>>();

  const makeRoom = (now: number): void => {
    if (entries.size < maxEntries) return;
    for (const [key, entry] of entries) if (entry.expiresAt <= now) entries.delete(key);
    // Map keeps insertion order, so the first key is the oldest still held.
    while (entries.size >= maxEntries) {
      const oldest = entries.keys().next();
      if (oldest.done === true) break;
      entries.delete(oldest.value);
    }
  };

  return {
    async get(key, load) {
      const now = clock.now().getTime();
      const hit = entries.get(key);
      if (hit !== undefined && hit.expiresAt > now) return { ok: true, value: hit.value };

      const running = loading.get(key);
      if (running !== undefined) return running;

      const started = (async (): Promise<Result<V, AppError>> => {
        try {
          const result = await load();
          if (result.ok) {
            const stamp = clock.now().getTime();
            entries.delete(key);
            makeRoom(stamp);
            entries.set(key, { value: result.value, expiresAt: stamp + ttlMs });
          }
          return result;
        } finally {
          loading.delete(key);
        }
      })();
      loading.set(key, started);
      return started;
    },
  };
};
