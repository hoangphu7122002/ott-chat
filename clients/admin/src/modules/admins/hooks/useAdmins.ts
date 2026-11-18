import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unwrapApiResult } from '@admin/api/errors';
import { adminsService } from '@admin/modules/admins/services/adminsService';

const ADMINS_KEY = ['admin', 'admins'] as const;
/** The Accounts list shows an "Admin" badge, so a grant or revoke makes it stale. */
const ACCOUNTS_KEY = ['admin', 'accounts'] as const;

/** Every live administrator (D-154). */
export function useAdminsQuery() {
  return useQuery({
    queryKey: ADMINS_KEY,
    queryFn: () => adminsService.list().then(unwrapApiResult),
  });
}

function useRefreshAfterChange() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ADMINS_KEY }),
      queryClient.invalidateQueries({ queryKey: ACCOUNTS_KEY }),
    ]);
}

/** Grant admin by email; success refetches the list. */
export function useGrantAdminMutation() {
  const refresh = useRefreshAfterChange();
  return useMutation({
    mutationFn: (email: string) => adminsService.grant(email).then(unwrapApiResult),
    onSuccess: refresh,
  });
}

/** Revoke an admin; success refetches the list. */
export function useRevokeAdminMutation() {
  const refresh = useRefreshAfterChange();
  return useMutation({
    mutationFn: (userId: string) => adminsService.revoke(userId).then(unwrapApiResult),
    onSuccess: refresh,
  });
}
