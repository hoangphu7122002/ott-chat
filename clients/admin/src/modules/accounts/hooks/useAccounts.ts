import { useEffect, useState } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { unwrapApiResult } from '@admin/api/errors';
import { accountsService } from '@admin/modules/accounts/services/accountsService';

export const ACCOUNTS_PAGE_SIZE = 50;
export const SEARCH_DEBOUNCE_MS = 300;

const ACCOUNTS_KEY = ['admin', 'accounts'] as const;

/** `value`, but only after it has stopped changing for `delayMs`. */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

/** Accounts, newest first, a page at a time; the search text is part of the key, so a new search starts at page one. */
export function useAccountsQuery(q: string | undefined) {
  return useInfiniteQuery({
    queryKey: [...ACCOUNTS_KEY, q ?? ''] as const,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      accountsService.list({ q, limit: ACCOUNTS_PAGE_SIZE, cursor: pageParam }).then(unwrapApiResult),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** Lock or unlock; success refetches every loaded page so the row shows its new status. */
export function useAccountActionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: {
      readonly userId: string;
      readonly action: 'lock' | 'unlock';
      readonly reason?: string | undefined;
    }) =>
      (vars.action === 'lock'
        ? accountsService.lock(vars.userId, vars.reason === undefined ? {} : { reason: vars.reason })
        : accountsService.unlock(vars.userId)
      ).then(unwrapApiResult),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ACCOUNTS_KEY }),
  });
}
