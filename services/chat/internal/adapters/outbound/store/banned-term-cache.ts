import { ok, type AppError, type Result } from '@ott/kernel';
import type { BannedTermRepository, BannedTermStore } from '@chat/application/ports.js';
import type { MatchableTerm } from '@chat/domain/banned-term.js';

/** D-187 — how long one Lambda instance trusts the list it read. A write on this instance drops it at once. */
export const BANNED_TERMS_CACHE_TTL_MS = 60_000;

/** After a failed read the instance does not ask again for this long, so a down database is not hit on every send. */
export const BANNED_TERMS_RETRY_AFTER_FAILURE_MS = 5_000;

export interface BannedTermCacheOptions {
  /** Epoch milliseconds. Injected so a test never waits a minute. */
  readonly nowMs: () => number;
  readonly ttlMs?: number;
  /** Called with each failed read. Default `console.warn`. */
  readonly warn?: (message: string, cause: AppError) => void;
}

/**
 * D-187 — the enforcement side of the banned-term list: `active()` is the repository's list, kept
 * in this instance's memory for 60 s, and **fails open**.
 *
 * - **Cache hit**: no query, so a send pays nothing for the feature.
 * - **Miss**: one `list()`. Concurrent misses share one in-flight read.
 * - **A failed read** is logged and answers the **last list that worked** (or none, on a cold
 *   instance) for five seconds — `active()` itself never returns an error that could block a send.
 *   An `err` from the source is still part of its contract (`BannedTermSource`), but this
 *   implementation does not use it.
 * - **A write through this wrapper** (`create`, `rename`, `remove`) drops the cache, so the admin
 *   who just added a term sees it enforced on this instance immediately. Another instance picks
 *   it up within the TTL: that window is the price of not reading on every send.
 *
 * `list()` is **not** cached: the admin screen reads the table.
 */
export const createCachedBannedTerms = (
  inner: BannedTermRepository,
  options: BannedTermCacheOptions,
): BannedTermStore => {
  const ttlMs = options.ttlMs ?? BANNED_TERMS_CACHE_TTL_MS;
  const warn = options.warn ?? ((message, cause) => console.warn(message, cause));

  let terms: readonly MatchableTerm[] = [];
  let validUntil = 0;
  let inFlight: Promise<void> | undefined;
  // A write while a read is in flight must not be undone by that read landing afterwards.
  let generation = 0;

  const refresh = (): Promise<void> => {
    const startedAt = generation;
    inFlight ??= inner
      .list()
      .then((result) => {
        if (result.ok) {
          terms = result.value.map(({ term, normalized }) => ({ term, normalized }));
          validUntil = startedAt === generation ? options.nowMs() + ttlMs : 0;
        } else {
          warn('banned terms: could not read the list; sending is not blocked', result.error);
          validUntil = options.nowMs() + BANNED_TERMS_RETRY_AFTER_FAILURE_MS;
        }
      })
      .catch((cause: unknown) => {
        warn('banned terms: could not read the list; sending is not blocked', {
          code: 'INTERNAL',
          message: cause instanceof Error ? cause.message : 'unknown error',
        });
        validUntil = options.nowMs() + BANNED_TERMS_RETRY_AFTER_FAILURE_MS;
      })
      .finally(() => {
        inFlight = undefined;
      });
    return inFlight;
  };

  const invalidate = <T>(result: Result<T, AppError>): Result<T, AppError> => {
    if (result.ok) {
      generation += 1;
      validUntil = 0;
    }
    return result;
  };

  return {
    async active() {
      if (options.nowMs() >= validUntil) await refresh();
      return ok(terms);
    },
    list: () => inner.list(),
    create: async (term) => invalidate(await inner.create(term)),
    rename: async (id, next, updatedBy, now) => invalidate(await inner.rename(id, next, updatedBy, now)),
    remove: async (id, removedBy, now) => invalidate(await inner.remove(id, removedBy, now)),
  };
};
