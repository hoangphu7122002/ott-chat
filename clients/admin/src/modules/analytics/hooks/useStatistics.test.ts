import { describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { STATISTICS_QUERY_OPTIONS } from './useStatistics';

describe('opening the dashboard is a fresh read (BUG-011)', () => {
  it('refetches on mount even when the cached copy is still inside staleTime', async () => {
    const key = ['admin', 'statistics', 'dau', 30] as const;
    const queryFn = vi.fn().mockResolvedValue('answer');
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
    client.setQueryData(key, 'cached');

    const observer = new QueryObserver(client, { ...STATISTICS_QUERY_OPTIONS, queryKey: key, queryFn });
    const unsubscribe = observer.subscribe(() => undefined);
    await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1));
    unsubscribe();
  });
});
