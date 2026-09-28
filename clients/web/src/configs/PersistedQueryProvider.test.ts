// @vitest-environment happy-dom
// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/configs/PersistedQueryProvider.test.ts
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { QueryClient } from '@tanstack/react-query';
import { persistQueryClientSave } from '@tanstack/react-query-persist-client';
import { PersistedQueryProvider } from '@web/configs/PersistedQueryProvider';
import { QUERY_PERSIST_THROTTLE_MS, createQueryPersistOptions } from '@web/configs/tanstack-query.config';
import { profileQueryKey } from '@web/modules/profile/hooks/useProfile';
import { createMemoryClientStorage } from '@web/shared/storage';
import type { ClientStorage } from '@web/shared/storage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounts = 0;
function Child() {
  useEffect(() => {
    mounts += 1;
  }, []);
  return null;
}

let container: HTMLElement;
let root: Root;
let client: QueryClient;

async function render(userId: string | null, storage: ClientStorage | null): Promise<void> {
  await act(async () => {
    root.render(
      createElement(PersistedQueryProvider, { userId, storage, client, children: createElement(Child) }),
    );
  });
}

/** Lets the restore's promises (and the persister's throttle) run out. */
async function settle(ms = 0): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function storageHolding(displayName: string): Promise<ClientStorage> {
  const storage = createMemoryClientStorage();
  const before = new QueryClient();
  before.setQueryData(profileQueryKey, { displayName });
  await persistQueryClientSave({ ...createQueryPersistOptions(storage), queryClient: before });
  return storage;
}

describe('PersistedQueryProvider (Q-11)', () => {
  beforeEach(() => {
    mounts = 0;
    client = new QueryClient();
    container = document.createElement('div');
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    client.clear();
  });

  it('a storage arriving late (null → storage) does not remount what is below', async () => {
    await render('u1', null);
    await settle();
    expect(mounts).toBe(1);

    await render('u1', createMemoryClientStorage());
    await settle();

    expect(mounts).toBe(1);
  });

  it('a storage arriving late is still restored, and then revalidated', async () => {
    await render('u1', null);
    await settle();
    expect(client.getQueryData(profileQueryKey)).toBeUndefined();

    await render('u1', await storageHolding('An'));
    await settle();

    expect(client.getQueryData(profileQueryKey)).toEqual({ displayName: 'An' });
    expect(client.getQueryState(profileQueryKey)?.isInvalidated).toBe(true);
  });

  it('a storage present at mount is restored and revalidated by the mount itself', async () => {
    await render('u1', await storageHolding('An'));
    await settle();

    expect(client.getQueryData(profileQueryKey)).toEqual({ displayName: 'An' });
    expect(client.getQueryState(profileQueryKey)?.isInvalidated).toBe(true);
  });

  it('once a late storage arrives, changes are written to it', async () => {
    const storage = createMemoryClientStorage();
    await render('u1', null);
    await render('u1', storage);
    await settle();

    await act(async () => {
      client.setQueryData(profileQueryKey, { displayName: 'Bình' });
    });
    await settle(QUERY_PERSIST_THROTTLE_MS * 3);

    expect(await storage.query.getItem('tanstack-query')).toContain('Bình');
  });

  it('a user switch still remounts', async () => {
    await render('u1', createMemoryClientStorage());
    await settle();
    await render('u2', createMemoryClientStorage());
    await settle();

    expect(mounts).toBe(2);
  });
});
