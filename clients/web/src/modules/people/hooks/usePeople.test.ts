// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIVE_QUERY_OPTIONS } from '@web/configs/tanstack-query.config';

/**
 * BUG-004 / BUG-005, through the real hooks against a fake `peopleService`:
 * a failed answer to a friend request re-reads the lists, and the screens that
 * show other people's state ask again by themselves.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const refusal = {
  ok: false as const,
  error: { code: 'CONFLICT', status: 409, message: 'friend request is no longer pending' },
};
const service = {
  acceptFriendRequest: vi.fn(),
  declineFriendRequest: vi.fn(),
  cancelFriendRequest: vi.fn(),
  sendFriendRequest: vi.fn(),
  block: vi.fn(),
  unblock: vi.fn(),
  unfriend: vi.fn(),
  listFriendRequests: vi.fn(),
  listBlocks: vi.fn(),
  listSuggestions: vi.fn(),
  getUser: vi.fn(),
};
vi.mock('@web/modules/people/services', () => ({ peopleService: service }));
vi.mock('@web/modules/contacts/services', () => ({
  contactsService: { getContacts: vi.fn().mockResolvedValue({ ok: true, value: [] }) },
}));

const people = await import('./usePeople');
const { useContactsQuery } = await import('@web/modules/contacts/hooks/useContacts');

let container: HTMLElement;
let root: Root;
let client: QueryClient;

function Probe({ useHook }: { readonly useHook: () => unknown }) {
  latest = useHook();
  return null;
}
let latest: unknown;

const mount = async (useHook: () => unknown) => {
  await act(async () => {
    root.render(createElement(QueryClientProvider, { client, children: createElement(Probe, { useHook }) }));
  });
};

beforeEach(() => {
  for (const fn of Object.values(service)) fn.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const mutate = async (fn: unknown, id: string) => {
  await act(async () => {
    await (fn as { mutateAsync: (id: string) => Promise<unknown> }).mutateAsync(id).catch(() => undefined);
  });
};

describe.each([
  ['accept', 'acceptFriendRequest', people.useAcceptFriendRequest],
  ['decline', 'declineFriendRequest', people.useDeclineFriendRequest],
  ['cancel', 'cancelFriendRequest', people.useCancelFriendRequest],
] as const)('a failed %s (BUG-005)', (_name, method, useHook) => {
  it('re-reads the requests, the people and the contacts, so the stale row is replaced', async () => {
    service[method].mockResolvedValue(refusal);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    await mount(useHook);

    await mutate(latest, 'old-request-id');

    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toContainEqual(['people']);
    expect(keys).toContainEqual(['contacts']);
  });

  it('does the same on success, as before', async () => {
    service[method].mockResolvedValue({ ok: true, value: {} });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    await mount(useHook);

    await mutate(latest, 'request-id');

    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toContainEqual(['people']);
  });
});

describe('other people actions', () => {
  it('do not refetch on error: a refusal there is not a stale list', async () => {
    service.block.mockResolvedValue(refusal);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    await mount(people.useBlock);

    await mutate(latest, 'u2');

    expect(invalidate).not.toHaveBeenCalled();
  });
});

describe('what a people action refreshes (FR-1.14, FR-1.15)', () => {
  const keysAfter = async (useHook: () => unknown, method: keyof typeof service) => {
    service[method].mockResolvedValue({ ok: true, value: undefined });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    await mount(useHook);
    await mutate(latest, 'u2');
    return invalidate.mock.calls.map(([filters]) => filters?.queryKey);
  };

  it.each([
    ['unblock', 'unblock', people.useUnblock],
    ['block', 'block', people.useBlock],
    ['unfriend', 'unfriend', people.useUnfriend],
  ] as const)('%s refreshes the people, the friends and the suggestions', async (_name, method, useHook) => {
    const keys = await keysAfter(useHook, method);
    expect(keys).toContainEqual(['people']);
    expect(keys).toContainEqual(['contacts']);
    expect(keys).toContainEqual(['suggestions']);
  });

  it('sending a request leaves the suggestions alone: the row stays and says "Request sent"', async () => {
    const keys = await keysAfter(people.useSendFriendRequest, 'sendFriendRequest');
    expect(keys).toContainEqual(['people']);
    expect(keys).not.toContainEqual(['suggestions']);
  });

  it('the suggestions are asked for once, not polled: the server meters them', async () => {
    service.listSuggestions.mockResolvedValue({ ok: true, value: [] });
    await mount(() => people.usePeopleSuggestionsQuery());
    const options = client.getQueryCache().find({ queryKey: ['suggestions'] })?.observers[0]?.options;
    expect(options?.refetchInterval).toBeUndefined();
  });
});

describe('the screens that show other people keep themselves fresh (BUG-004)', () => {
  const optionsOf = (key: readonly unknown[]) =>
    client.getQueryCache().find({ queryKey: key })?.observers[0]?.options;

  it.each([
    ['a person', ['people', 'user', 'u2'], () => people.usePersonQuery('u2'), 'getUser'],
    [
      'the incoming requests',
      ['people', 'friend-requests', 'incoming'],
      () => people.useFriendRequestsQuery('incoming'),
      'listFriendRequests',
    ],
    ['the blocked list', ['people', 'blocks'], () => people.useBlocksQuery(), 'listBlocks'],
    ['the contact list', ['contacts'], () => useContactsQuery(), null],
  ] as const)('%s polls and refetches on focus', async (_name, key, useHook, method) => {
    if (method !== null) service[method].mockResolvedValue({ ok: true, value: [] });
    await mount(useHook);

    const options = optionsOf(key);
    expect(options?.refetchInterval).toBe(LIVE_QUERY_OPTIONS.refetchInterval);
    expect(options?.refetchOnWindowFocus).toBe(true);
    expect(options?.refetchIntervalInBackground).toBe(false);
  });
});
