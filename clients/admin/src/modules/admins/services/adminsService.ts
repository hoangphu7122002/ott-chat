import type {
  AdminEntryDto,
  AdminEntryListDto,
  AdminGrantDto,
  AdminRole,
  AdminSetRolesDto,
  RoleAuditEntryDto,
  RoleAuditPageDto,
} from '@identity/contract/api/admin';
import { apiCall, httpClient } from '@admin/api/httpClient';
import { chooseService, getFeatureFlags } from '@admin/configs/env.config';
import type { ApiError, ApiResult } from '@admin/api/errors';
import { isValidAdminEmail } from '@admin/modules/auth/model/access';
import { MOCK_ADMIN_USER_ID } from '@admin/modules/auth/services/adminService';

/**
 * `/admin/admins` and `/admin/role-audit` (D-154, D-161). Typed from
 * `@identity/contract/api/admin`, so the mock fails to compile when the contract moves.
 */
export interface AdminsService {
  /** Every person holding a role, oldest grant first. */
  list(): Promise<ApiResult<AdminEntryListDto>>;
  /**
   * Grants admin to the existing account with this email (200; `alreadyAdmin` when
   * they were). 404 no account, 400 not an address, 409 a superadmin.
   */
  grant(email: string): Promise<ApiResult<AdminGrantDto>>;
  /** Ends the admin grant (the account stays). 204; 409 a superadmin or yourself; 404 no such grant. */
  revoke(userId: string): Promise<ApiResult<null>>;
  /** Sets exactly these manageable roles. `admin: null` when none is left. */
  setRoles(userId: string, roles: readonly AdminRole[]): Promise<ApiResult<AdminSetRolesDto>>;
  /** Recent role changes, newest first. */
  roleAudit(cursor: string | null, limit: number): Promise<ApiResult<RoleAuditPageDto>>;
}

function createRealAdminsService(): AdminsService {
  return {
    list: () => apiCall(() => httpClient.get<AdminEntryListDto>('/admin/admins')),
    grant: (email) =>
      apiCall(() => httpClient.post<AdminGrantDto>('/admin/admins', { email, role: 'admin' })),
    revoke: (userId) =>
      apiCall(() =>
        httpClient
          .delete(`/admin/admins/${encodeURIComponent(userId)}`, { params: { role: 'admin' } })
          .then(() => ({ data: null })),
      ),
    setRoles: (userId, roles) =>
      apiCall(() =>
        httpClient.put<AdminSetRolesDto>(`/admin/admins/${encodeURIComponent(userId)}/roles`, { roles }),
      ),
    roleAudit: (cursor, limit) =>
      apiCall(() =>
        httpClient.get<RoleAuditPageDto>('/admin/role-audit', {
          params: cursor === null ? { limit } : { limit, cursor },
        }),
      ),
  };
}

const DAY = 86_400_000;

/** The accounts the mock knows: only these can be granted, as on the server (no account is created). */
const MOCK_ACCOUNTS = [
  { userId: MOCK_ADMIN_USER_ID, email: 'admin@example.test', displayName: 'Mock Admin' },
  { userId: 'mock-admin-2', email: 'admin2@example.test', displayName: 'Second Admin' },
  { userId: 'mock-root-2', email: 'root2@example.test', displayName: 'Other Superadmin' },
  { userId: 'mock-user-001', email: 'an.nguyen@example.test', displayName: 'Nguyễn Văn An' },
  { userId: 'mock-user-002', email: 'binh.tran@example.test', displayName: 'Trần Thị Bình' },
  { userId: 'mock-user-003', email: 'cuong.le@example.test', displayName: '' },
] as const;

const entry = (
  userId: string,
  email: string,
  displayName: string,
  role: AdminRole,
  since: string,
  grantedByEmail: string | null,
): AdminEntryDto => ({
  userId,
  email,
  displayName,
  roles: [{ role, since, grantedByEmail }],
  since,
  grantedByEmail,
});

/** You (a superadmin), a second superadmin, and one admin you granted. */
export function seedAdmins(now: Date = new Date()): AdminEntryDto[] {
  const ago = (days: number) => new Date(now.getTime() - days * DAY).toISOString();
  return [
    entry(MOCK_ADMIN_USER_ID, 'admin@example.test', 'Mock Admin', 'superadmin', ago(30), null),
    entry('mock-root-2', 'root2@example.test', 'Other Superadmin', 'superadmin', ago(20), null),
    entry('mock-admin-2', 'admin2@example.test', 'Second Admin', 'admin', ago(3), 'admin@example.test'),
  ];
}

const failed = (
  status: number,
  code: string,
  message: string,
  reason?: string,
): { ok: false; error: ApiError } => ({
  ok: false,
  error: { code, message, status, ...(reason === undefined ? {} : { reason }) },
});

const isSuperadmin = (admin: AdminEntryDto) => admin.roles.some((g) => g.role === 'superadmin');

/**
 * In-memory roles that answer like the server: the same 400, 404 and 409 with
 * their reasons, idempotent grant, a superadmin never changed, nobody changing
 * themself, and an audit row for each change and each refusal (D-161).
 */
export function createMockAdminsService(
  seed: AdminEntryDto[] = seedAdmins(),
  options: { readonly myUserId?: string; readonly now?: () => Date } = {},
): AdminsService {
  let admins = seed.map((a) => ({ ...a }));
  let audit: RoleAuditEntryDto[] = [];
  const myUser = options.myUserId ?? MOCK_ADMIN_USER_ID;
  const now = options.now ?? (() => new Date());
  const emailOf = (userId: string) => MOCK_ACCOUNTS.find((a) => a.userId === userId)?.email ?? null;
  const record = (
    action: RoleAuditEntryDto['action'],
    targetId: string,
    role: string | null,
    reason: string | null,
  ) => {
    audit = [
      {
        id: `audit-${audit.length + 1}`,
        at: now().toISOString(),
        action,
        role,
        actorId: myUser,
        actorEmail: emailOf(myUser),
        targetId,
        targetEmail: emailOf(targetId),
        reason,
      },
      ...audit,
    ];
  };
  const protectedFail = (targetId: string, attempted: string) => {
    record('refused', targetId, 'admin', attempted);
    return Promise.resolve(failed(409, 'CONFLICT', 'a superadmin cannot be changed', 'SUPERADMIN_PROTECTED'));
  };
  const withAdmin = (userId: string, has: boolean): AdminEntryDto | null => {
    const existing = admins.find((a) => a.userId === userId);
    const account = MOCK_ACCOUNTS.find((a) => a.userId === userId);
    if (has) {
      if (existing !== undefined) return existing;
      if (account === undefined) return null;
      const since = now().toISOString();
      const added = entry(
        account.userId,
        account.email,
        account.displayName,
        'admin',
        since,
        emailOf(myUser),
      );
      admins = [...admins, added];
      record('grant_role', userId, 'admin', null);
      return added;
    }
    admins = admins.filter((a) => a.userId !== userId);
    record('revoke_role', userId, 'admin', null);
    return null;
  };

  return {
    list: () => Promise.resolve({ ok: true, value: { items: admins.map((a) => ({ ...a })) } }),
    grant: (raw) => {
      const email = raw.trim().toLowerCase();
      if (!isValidAdminEmail(email))
        return Promise.resolve(failed(400, 'INVALID', 'Not a valid email address.'));
      const account = MOCK_ACCOUNTS.find((a) => a.email === email);
      if (account === undefined) return Promise.resolve(failed(404, 'NOT_FOUND', 'account not found'));
      const existing = admins.find((a) => a.userId === account.userId);
      if (existing !== undefined && isSuperadmin(existing))
        return protectedFail(account.userId, 'grant_role:admin');
      if (account.userId === myUser) return Promise.resolve(failed(409, 'CONFLICT', 'not yourself', 'SELF'));
      if (existing !== undefined) {
        return Promise.resolve({ ok: true, value: { admin: { ...existing }, alreadyAdmin: true } });
      }
      const admin = withAdmin(account.userId, true);
      return Promise.resolve(
        admin === null
          ? failed(404, 'NOT_FOUND', 'account not found')
          : { ok: true, value: { admin: { ...admin }, alreadyAdmin: false } },
      );
    },
    revoke: (userId) => {
      const existing = admins.find((a) => a.userId === userId);
      if (existing !== undefined && isSuperadmin(existing)) return protectedFail(userId, 'revoke_role:admin');
      if (userId === myUser) return Promise.resolve(failed(409, 'CONFLICT', 'not yourself', 'SELF'));
      if (existing === undefined) return Promise.resolve(failed(404, 'NOT_FOUND', 'role not found'));
      withAdmin(userId, false);
      return Promise.resolve({ ok: true, value: null });
    },
    setRoles: (userId, roles) => {
      if (roles.some((role) => role !== 'admin')) {
        return Promise.resolve(failed(403, 'FORBIDDEN', 'role not manageable', 'ROLE_NOT_MANAGEABLE'));
      }
      const existing = admins.find((a) => a.userId === userId);
      if (existing !== undefined && isSuperadmin(existing)) return protectedFail(userId, 'set_roles');
      if (!MOCK_ACCOUNTS.some((a) => a.userId === userId)) {
        return Promise.resolve(failed(404, 'NOT_FOUND', 'account not found'));
      }
      const wants = roles.includes('admin');
      if (wants === (existing !== undefined)) {
        return Promise.resolve({
          ok: true,
          value: { admin: existing === undefined ? null : { ...existing } },
        });
      }
      if (userId === myUser) return Promise.resolve(failed(409, 'CONFLICT', 'not yourself', 'SELF'));
      const admin = withAdmin(userId, wants);
      return Promise.resolve({ ok: true, value: { admin: admin === null ? null : { ...admin } } });
    },
    roleAudit: (cursor, limit) => {
      const start = cursor === null ? 0 : Number(cursor);
      if (!Number.isInteger(start) || start < 0)
        return Promise.resolve(failed(400, 'INVALID', 'cursor is not valid'));
      const items = audit.slice(start, start + limit);
      const next = start + limit < audit.length ? String(start + limit) : null;
      return Promise.resolve({ ok: true, value: { items, nextCursor: next } });
    },
  };
}

export const adminsService: AdminsService = chooseService(getFeatureFlags().USE_MOCK_ADMIN, {
  mock: () => createMockAdminsService(),
  real: createRealAdminsService,
});
