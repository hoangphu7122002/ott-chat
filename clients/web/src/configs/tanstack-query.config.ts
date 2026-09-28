import { QueryClient, defaultShouldDehydrateQuery } from '@tanstack/react-query';
import type { Query, QueryKey } from '@tanstack/react-query';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import type { PersistQueryClientOptions } from '@tanstack/react-query-persist-client';
import type { ClientStorage } from '@web/shared/storage';

/**
 * Server state only — things the app goes and asks for: the profile, the contact
 * list, a page of search results (ADR-007 §5).
 *
 * Conversations and messages are deliberately NOT here. Those arrive because the
 * server pushed them, and a stream has no query key: there is no request to
 * cache, only a list that keeps changing. They live in a Zustand store fed by one
 * pure merge function, so there is exactly one answer to "what is the message
 * list right now".
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // A profile or a contact list does not change while someone reads it, and
      // a refetch on every window focus is a request per tab switch for nothing.
      refetchOnWindowFocus: false,
      staleTime: 30_000,
      retry: 1,
      // A restored query must live at least as long as the persisted copy may
      // (`maxAge` below). With the default five minutes, a query nobody is
      // watching would be garbage-collected and then persisted as gone.
      gcTime: 24 * 60 * 60 * 1000,
    },
  },
});

/**
 * The first element of every query key that survives a reload (D-119):
 * `['profile', 'me']`, `['contacts']`, `['statistics', metric, param]`.
 *
 * User search (`['users', 'search', term]`) is left out on purpose: it is one
 * keystroke's answer, worthless tomorrow, and it would put other people's
 * names on disk for no screen that needs them first.
 */
const PERSISTED_QUERY_ROOTS: ReadonlySet<unknown> = new Set(['profile', 'contacts', 'statistics']);

export function isPersistedQueryKey(queryKey: QueryKey): boolean {
  return PERSISTED_QUERY_ROOTS.has(queryKey[0]);
}

/** Successful queries under a persisted root; never a pending or failed one. */
export function shouldPersistQuery(query: Query): boolean {
  return defaultShouldDehydrateQuery(query) && isPersistedQueryKey(query.queryKey);
}

/** A day old is old enough to throw away rather than show. */
export const QUERY_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Discards every persisted query when it changes. `clients/web/package.json`
 * says `0.0.0` and is never bumped, so its version would never bust anything;
 * this is the version of *what is persisted*. Bump it when the shape of a
 * persisted query's data changes (a DTO in `profile`, `contacts` or
 * `analytics`' contract), so a new build never renders an old shape.
 */
export const QUERY_CACHE_BUSTER = 'r10-1';

/**
 * Where TanStack Query keeps the persisted queries: the signed-in user's
 * `storage.query` (D-119). One storage per user, so the key needs no user id.
 *
 * `null` storage (signed out, or nothing opened) gives the library's no-op
 * persister: nothing is restored and nothing is written, which is exactly the
 * behaviour before D-119.
 */
export function createQueryPersistOptions(
  storage: ClientStorage | null,
): Omit<PersistQueryClientOptions, 'queryClient'> {
  return {
    persister: createAsyncStoragePersister({ storage: storage?.query ?? null, key: 'tanstack-query' }),
    maxAge: QUERY_CACHE_MAX_AGE_MS,
    buster: QUERY_CACHE_BUSTER,
    dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery },
  };
}
