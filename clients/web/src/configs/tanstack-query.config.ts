import { QueryClient, defaultShouldDehydrateQuery } from '@tanstack/react-query';
import type { Query, QueryKey } from '@tanstack/react-query';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { persistQueryClientRestore } from '@tanstack/react-query-persist-client';
import type { PersistQueryClientOptions } from '@tanstack/react-query-persist-client';
import type { AsyncKeyValue, ClientStorage } from '@web/shared/storage';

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
 * BUG-004, interim: what a screen showing *other people's* state (a friend list,
 * a request inbox, a profile's friendship) asks for until the server can push
 * "your friendship changed" (`FriendshipChanged`, not built). Without it a tab
 * kept the old state indefinitely: the app-wide defaults are `staleTime: 30 s`
 * and no refetch on focus.
 *
 * - back on the tab: refetch (a short `staleTime`, or focus would find the data
 *   "fresh" and send nothing);
 * - while the tab is visible: poll every `LIVE_QUERY_POLL_MS`. TanStack pauses
 *   an interval in a hidden tab (`refetchIntervalInBackground` stays false), so a
 *   backgrounded tab costs nothing.
 *
 * This hides the symptom; it is not realtime. Apply it to the `['people']` and
 * `['contacts']` queries only.
 */
export const LIVE_QUERY_POLL_MS = 20_000;
export const LIVE_QUERY_OPTIONS = {
  refetchOnWindowFocus: true,
  refetchInterval: LIVE_QUERY_POLL_MS,
  refetchIntervalInBackground: false,
  staleTime: 5_000,
} as const;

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
 *
 * A function instead of a storage is read on every restore and write (Q-11):
 * one persister for a user whose storage opens late, writing nowhere while it
 * returns `null` and into the storage once it does.
 */
export function createQueryPersistOptions(
  storage: ClientStorage | null | (() => ClientStorage | null),
): Omit<PersistQueryClientOptions, 'queryClient'> {
  return {
    persister: createAsyncStoragePersister({
      storage: typeof storage === 'function' ? currentQueryStorage(storage) : (storage?.query ?? null),
      key: 'tanstack-query',
      throttleTime: QUERY_PERSIST_THROTTLE_MS,
    }),
    maxAge: QUERY_CACHE_MAX_AGE_MS,
    buster: QUERY_CACHE_BUSTER,
    dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery },
  };
}

/** `storage.query` of whatever storage `current` returns at the moment of each call. */
function currentQueryStorage(current: () => ClientStorage | null): AsyncKeyValue {
  return {
    getItem: async (key) => (await current()?.query.getItem(key)) ?? null,
    setItem: async (key, value) => {
      await current()?.query.setItem(key, value);
    },
    removeItem: async (key) => {
      await current()?.query.removeItem(key);
    },
  };
}

/**
 * Restores the persisted queries into `client` once more, outside the
 * provider's own mount restore: a storage that arrived after it (Q-11).
 */
export function restorePersistedQueries(
  client: QueryClient,
  options: Omit<PersistQueryClientOptions, 'queryClient'>,
): Promise<void> {
  return persistQueryClientRestore({ ...options, queryClient: client });
}

/**
 * How long a change may wait before it reaches disk (Q-5). The library's
 * default is a second, and a reload inside that second restored the snapshot
 * from *before* a save: the avatar just set was gone again. The snapshot is a
 * profile, a contact list and a few statistics series, so writing it at most
 * ten times a second costs nothing, and a reload faster than that is not a
 * person's. Chosen over persisting on each mutation's success: that would
 * need every mutation to remember, and this covers any change to the cache,
 * a mutation's or a refetch's.
 */
export const QUERY_PERSIST_THROTTLE_MS = 100;

/**
 * Restored is not fresh (D-119, Q-5). What the persister restores is last
 * visit's copy, and its `dataUpdatedAt` can be seconds old — inside
 * `staleTime` — so without this it would render and never be asked for again.
 * Called once the restore finishes: every persisted query is marked stale, so
 * each screen shows the cached copy first and then the server's answer, the
 * same "cache first, then revalidate" as the chat stores. Mounted observers
 * refetch now; the rest refetch when they mount.
 */
export function revalidatePersistedQueries(client: Pick<QueryClient, 'invalidateQueries'>): Promise<void> {
  return client.invalidateQueries({ predicate: (query) => isPersistedQueryKey(query.queryKey) });
}
