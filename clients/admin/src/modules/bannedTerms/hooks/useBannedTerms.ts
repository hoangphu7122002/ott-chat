import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unwrapApiResult } from '@admin/api/errors';
import { bannedTermsService } from '@admin/modules/bannedTerms/services/bannedTermsService';

const TERMS_KEY = ['admin', 'banned-terms'] as const;

/** The banned-term list: built-in terms, then the editable ones (FR-7.1, D-187). */
export function useBannedTermsQuery() {
  return useQuery({
    queryKey: TERMS_KEY,
    queryFn: () => bannedTermsService.list().then(unwrapApiResult),
  });
}

/** Every write refetches: the server is the one that folds, orders and de-duplicates. */
function useRefreshAfterChange() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: TERMS_KEY });
}

export function useAddTermMutation() {
  const refresh = useRefreshAfterChange();
  return useMutation({
    mutationFn: (term: string) => bannedTermsService.add({ term }).then(unwrapApiResult),
    onSuccess: refresh,
  });
}

export function useRenameTermMutation() {
  const refresh = useRefreshAfterChange();
  return useMutation({
    mutationFn: ({ id, term }: { id: string; term: string }) =>
      bannedTermsService.rename(id, { term }).then(unwrapApiResult),
    onSuccess: refresh,
  });
}

export function useRemoveTermMutation() {
  const refresh = useRefreshAfterChange();
  return useMutation({
    mutationFn: (id: string) => bannedTermsService.remove(id).then(unwrapApiResult),
    onSuccess: refresh,
  });
}
