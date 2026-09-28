// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/configs/tanstack-query.config.test.ts
import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { persistQueryClientRestore, persistQueryClientSave } from '@tanstack/react-query-persist-client';
import {
  QUERY_CACHE_BUSTER,
  createQueryPersistOptions,
  isPersistedQueryKey,
} from '@web/configs/tanstack-query.config';
import { contactsQueryKey } from '@web/modules/contacts/hooks/useContacts';
import { profileQueryKey } from '@web/modules/profile/hooks/useProfile';
import { createMemoryClientStorage } from '@web/shared/storage';

const searchKey = ['users', 'search', 'an'] as const;
const statisticsKey = ['statistics', 'dau', 30] as const;

describe('persisted TanStack Query (D-119, release #10 T4)', () => {
  it('persists profile, contacts and statistics, and never user search', () => {
    expect(isPersistedQueryKey(profileQueryKey)).toBe(true);
    expect(isPersistedQueryKey(contactsQueryKey)).toBe(true);
    expect(isPersistedQueryKey(statisticsKey)).toBe(true);
    expect(isPersistedQueryKey(searchKey)).toBe(false);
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
