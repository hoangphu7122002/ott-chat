// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/configs/tanstack-query.config.test.ts
import { describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import {
  persistQueryClientRestore,
  persistQueryClientSave,
  persistQueryClientSubscribe,
} from '@tanstack/react-query-persist-client';
import {
  QUERY_CACHE_BUSTER,
  QUERY_PERSIST_THROTTLE_MS,
  createQueryPersistOptions,
  isPersistedQueryKey,
  revalidatePersistedQueries,
} from '@web/configs/tanstack-query.config';
import { aiStatusQueryKey } from '@web/modules/chat/hooks/useAiStatus';
import { contactsQueryKey } from '@web/modules/contacts/hooks/useContacts';
import { profileQueryKey } from '@web/modules/profile/hooks/useProfile';
import { createMemoryClientStorage } from '@web/shared/storage';

const searchKey = ['users', 'search', 'an'] as const;
const statisticsKey = ['statistics', 'my-activity', 30] as const;
const aiStatusKey = aiStatusQueryKey('u1');

describe('persisted TanStack Query (D-119, release #10 T4)', () => {
  it('persists profile, contacts and statistics, and never user search or AI status', () => {
    expect(isPersistedQueryKey(profileQueryKey)).toBe(true);
    expect(isPersistedQueryKey(contactsQueryKey)).toBe(true);
    expect(isPersistedQueryKey(statisticsKey)).toBe(true);
    expect(isPersistedQueryKey(searchKey)).toBe(false);
    expect(isPersistedQueryKey(aiStatusKey)).toBe(false);
  });

  it('writes only the persisted queries to storage.query, and a new client restores them', async () => {
    const storage = createMemoryClientStorage();
    const before = new QueryClient();
    before.setQueryData(profileQueryKey, { displayName: 'An' });
    before.setQueryData(contactsQueryKey, [{ userId: 'u2' }]);
    before.setQueryData(searchKey, [{ userId: 'u3' }]);

    await persistQueryClientSave({ ...createQueryPersistOptions(storage), queryClient: before });

    const after = new QueryClient();
    await persistQueryClientRestore({ ...createQueryPersistOptions(storage), queryClient: after });
    expect(after.getQueryData(profileQueryKey)).toEqual({ displayName: 'An' });
    expect(after.getQueryData(contactsQueryKey)).toEqual([{ userId: 'u2' }]);
    expect(after.getQueryData(searchKey)).toBeUndefined();
  });

  it('a different buster throws the persisted copy away', async () => {
    const storage = createMemoryClientStorage();
    const before = new QueryClient();
    before.setQueryData(profileQueryKey, { displayName: 'An' });
    await persistQueryClientSave({ ...createQueryPersistOptions(storage), queryClient: before });

    const after = new QueryClient();
    await persistQueryClientRestore({
      ...createQueryPersistOptions(storage),
      buster: `${QUERY_CACHE_BUSTER}-next`,
      queryClient: after,
    });
    expect(after.getQueryData(profileQueryKey)).toBeUndefined();
  });

  it('with no storage, nothing is written and nothing is restored — the behaviour before D-119', async () => {
    const before = new QueryClient();
    before.setQueryData(profileQueryKey, { displayName: 'An' });
    await persistQueryClientSave({ ...createQueryPersistOptions(null), queryClient: before });

    const after = new QueryClient();
    await persistQueryClientRestore({ ...createQueryPersistOptions(null), queryClient: after });
    expect(after.getQueryData(profileQueryKey)).toBeUndefined();
  });

  it("one user's persisted queries are not restored from another user's storage", async () => {
    const first = createMemoryClientStorage();
    const second = createMemoryClientStorage();
    const client = new QueryClient();
    client.setQueryData(profileQueryKey, { displayName: 'An' });
    await persistQueryClientSave({ ...createQueryPersistOptions(first), queryClient: client });

    const next = new QueryClient();
    await persistQueryClientRestore({ ...createQueryPersistOptions(second), queryClient: next });
    expect(next.getQueryData(profileQueryKey)).toBeUndefined();
  });
});

/** The app's own defaults (`staleTime` 30 s), so "fresh" means what it means in the app. */
function appLikeClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } });
}

/** Last visit: a profile persisted moments ago, well inside `staleTime`. */
async function persistedProfile(displayName: string) {
  const storage = createMemoryClientStorage();
  const before = appLikeClient();
  before.setQueryData(profileQueryKey, { displayName });
  await persistQueryClientSave({ ...createQueryPersistOptions(storage), queryClient: before });
  return storage;
}

/** Mounts one observer for the profile, as the profile screen does; resolves with its queryFn. */
async function mountProfile(client: QueryClient, server: { displayName: string }) {
  const queryFn = vi.fn(async () => ({ ...server }));
  const observer = new QueryObserver(client, { queryKey: profileQueryKey, queryFn });
  const unsubscribe = observer.subscribe(() => {});
  await vi.waitFor(() => expect(observer.getCurrentResult().isFetching).toBe(false));
  unsubscribe();
  return queryFn;
}

describe('restored is not fresh (D-119, Q-5)', () => {
  it('without revalidating, a just-restored query is never asked for again (the bug)', async () => {
    const storage = await persistedProfile('before');
    const client = appLikeClient();
    await persistQueryClientRestore({ ...createQueryPersistOptions(storage), queryClient: client });

    const queryFn = await mountProfile(client, { displayName: 'after' });

    expect(queryFn).not.toHaveBeenCalled();
    expect(client.getQueryData(profileQueryKey)).toEqual({ displayName: 'before' });
  });

  it("after the restore, revalidating shows the cached copy first and then the server's", async () => {
    const storage = await persistedProfile('before');
    const client = appLikeClient();
    await persistQueryClientRestore({ ...createQueryPersistOptions(storage), queryClient: client });
    expect(client.getQueryData(profileQueryKey)).toEqual({ displayName: 'before' });

    // What PersistQueryClientProvider's onSuccess runs (App.tsx).
    await revalidatePersistedQueries(client);
    const queryFn = await mountProfile(client, { displayName: 'after' });

    expect(queryFn).toHaveBeenCalledOnce();
    expect(client.getQueryData(profileQueryKey)).toEqual({ displayName: 'after' });
  });

  it('revalidates only the persisted queries', async () => {
    const client = appLikeClient();
    client.setQueryData(profileQueryKey, { displayName: 'An' });
    client.setQueryData(searchKey, []);

    await revalidatePersistedQueries(client);

    expect(client.getQueryState(profileQueryKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(searchKey)?.isInvalidated).toBe(false);
  });
});

describe('a change reaches disk before a reload can lose it (Q-5)', () => {
  it(`a save's cache update is persisted within ${QUERY_PERSIST_THROTTLE_MS} ms, not the library's 1 s`, async () => {
    const storage = createMemoryClientStorage();
    const client = appLikeClient();
    const unsubscribe = persistQueryClientSubscribe({
      ...createQueryPersistOptions(storage),
      queryClient: client,
    });

    // Loaded, then saved straight after: the second write lands inside the throttle window.
    client.setQueryData(profileQueryKey, { displayName: 'An', avatarUrl: null });
    client.setQueryData(profileQueryKey, { displayName: 'An', avatarUrl: 'https://example.test/a.png' });
    await new Promise((resolve) => setTimeout(resolve, QUERY_PERSIST_THROTTLE_MS * 2));
    unsubscribe();

    const reloaded = appLikeClient();
    await persistQueryClientRestore({ ...createQueryPersistOptions(storage), queryClient: reloaded });
    expect(reloaded.getQueryData(profileQueryKey)).toEqual({
      displayName: 'An',
      avatarUrl: 'https://example.test/a.png',
    });
  });
});
