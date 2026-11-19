import { describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { STATISTICS_QUERY_OPTIONS } from './useStatistics';

describe('opening Statistics is a fresh read (BUG-011)', () => {
  const key = ['statistics', 'my-activity', 30] as const;

  it('refetches on mount even when the cached copy is still inside staleTime', async () => {
    const queryFn = vi.fn().mockResolvedValue('answer');
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
    // Read a few seconds ago: fresh by the app-wide rule.
    client.setQueryData(key, 'cached');

    const observer = new QueryObserver(client, { ...STATISTICS_QUERY_OPTIONS, queryKey: key, queryFn });
    const unsubscribe = observer.subscribe(() => undefined);
    await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1));
    unsubscribe();
  });

  it('without the option the same visit sends nothing (the bug)', async () => {
    const queryFn = vi.fn().mockResolvedValue('answer');
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
    client.setQueryData(key, 'cached');

    const observer = new QueryObserver(client, { queryKey: key, queryFn });
    const unsubscribe = observer.subscribe(() => undefined);
    await Promise.resolve();
    expect(queryFn).not.toHaveBeenCalled();
    unsubscribe();
  });
});
