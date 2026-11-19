// @vitest-environment happy-dom
// TanStack Query sets no interval where it thinks it is on a server (no `window`),
// so the polling test needs a DOM.
import { describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver, focusManager } from '@tanstack/react-query';
import { LIVE_QUERY_OPTIONS, LIVE_QUERY_POLL_MS } from '@web/configs/tanstack-query.config';

describe('LIVE_QUERY_OPTIONS (BUG-004, interim until FriendshipChanged)', () => {
  const key = ['people', 'friend-requests', 'outgoing'] as const;
  // The same defaults the app runs with.
  const appClient = () =>
    new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false } } });

  it('polls every 20 s, and never in a hidden tab', () => {
    expect(LIVE_QUERY_POLL_MS).toBe(20_000);
    expect(LIVE_QUERY_OPTIONS.refetchInterval).toBe(LIVE_QUERY_POLL_MS);
    expect(LIVE_QUERY_OPTIONS.refetchIntervalInBackground).toBe(false);
  });

  it('an observer with these options keeps asking again on its interval', async () => {
    // A short interval on real timers: the 20 s itself is asserted above.
    const queryFn = vi.fn().mockResolvedValue('x');
    const observer = new QueryObserver(appClient(), {
      ...LIVE_QUERY_OPTIONS,
      refetchInterval: 20,
      queryKey: key,
      queryFn,
    });
    const unsubscribe = observer.subscribe(() => undefined);
    await vi.waitFor(() => expect(queryFn.mock.calls.length).toBeGreaterThanOrEqual(3));
    unsubscribe();
  });

  it('refetches when the window regains focus, once the data is a few seconds old', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const client = appClient();
    client.mount();
    const queryFn = vi.fn().mockResolvedValue('x');
    const observer = new QueryObserver(client, { ...LIVE_QUERY_OPTIONS, queryKey: key, queryFn });
    const unsubscribe = observer.subscribe(() => undefined);
    try {
      await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1));

      // Back within the short staleTime: nothing to ask yet.
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await Promise.resolve();
      expect(queryFn).toHaveBeenCalledTimes(1);

      vi.setSystemTime(Date.now() + LIVE_QUERY_OPTIONS.staleTime + 1);
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(2));
    } finally {
      unsubscribe();
      client.unmount();
      focusManager.setFocused(undefined);
      vi.useRealTimers();
    }
  });

  it('without them the same tab keeps its old answer on focus (the bug)', async () => {
    const client = appClient();
    client.mount();
    const queryFn = vi.fn().mockResolvedValue('x');
    const observer = new QueryObserver(client, { queryKey: key, queryFn });
    const unsubscribe = observer.subscribe(() => undefined);
    try {
      await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1));
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(queryFn).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
      client.unmount();
      focusManager.setFocused(undefined);
    }
  });
});
