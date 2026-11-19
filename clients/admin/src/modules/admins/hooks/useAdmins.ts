import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AdminRole } from '@identity/contract/api/admin';
import { unwrapApiResult } from '@admin/api/errors';
import { adminsService } from '@admin/modules/admins/services/adminsService';

const ADMINS_KEY = ['admin', 'admins'] as const;
/** Every change writes an audit row, so it makes the audit view stale too. */
const ROLE_AUDIT_KEY = ['admin', 'role-audit'] as const;
export const ROLE_AUDIT_PAGE = 20;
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
      queryClient.invalidateQueries({ queryKey: ROLE_AUDIT_KEY }),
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

/** Set exactly these manageable roles (D-161); success refetches the list. */
export function useSetRolesMutation() {
  const refresh = useRefreshAfterChange();
  return useMutation({
    mutationFn: ({ userId, roles }: { userId: string; roles: readonly AdminRole[] }) =>
      adminsService.setRoles(userId, roles).then(unwrapApiResult),
    onSuccess: refresh,
  });
}

/** One page of recent role changes (D-161). Only mounted for a caller with `audit.view`. */
export function useRoleAuditQuery(cursor: string | null) {
  return useQuery({
    queryKey: [...ROLE_AUDIT_KEY, cursor],
    queryFn: () => adminsService.roleAudit(cursor, ROLE_AUDIT_PAGE).then(unwrapApiResult),
    placeholderData: keepPreviousData,
  });
}
