import type { AdminEntryDto, AdminEntryListDto, AdminGrantDto } from '@identity/contract/api/admin';
import { apiCall, httpClient } from '@admin/api/httpClient';
import { chooseService, getFeatureFlags } from '@admin/configs/env.config';
import type { ApiError, ApiResult } from '@admin/api/errors';
import { isValidAdminEmail } from '@admin/modules/auth/model/access';
import { MOCK_ADMIN_USER_ID } from '@admin/modules/auth/services/adminService';

/**
 * `/admin/admins` (D-154). Typed from `@identity/contract/api/admin`, so the mock
 * fails to compile when the contract moves.
 */
export interface AdminsService {
  /** Every live administrator, oldest grant first. */
  list(): Promise<ApiResult<AdminEntryListDto>>;
  /**
   * Grants admin to the existing account with this email (200; `alreadyAdmin` when
   * they were). 404 when no account has it, 400 when it is not an address.
   */
  grant(email: string): Promise<ApiResult<AdminGrantDto>>;
  /** 204; 409 for yourself or the last admin; 404 for someone who is no admin. */
  revoke(userId: string): Promise<ApiResult<null>>;
}

function createRealAdminsService(): AdminsService {
  return {
    list: () => apiCall(() => httpClient.get<AdminEntryListDto>('/admin/admins')),
    grant: (email) => apiCall(() => httpClient.post<AdminGrantDto>('/admin/admins', { email })),
    revoke: (userId) =>
      apiCall(() =>
        httpClient.delete(`/admin/admins/${encodeURIComponent(userId)}`).then(() => ({ data: null })),
      ),
  };
}

const DAY = 86_400_000;

/** The accounts the mock knows: only these can be granted, as on the server (no account is created). */
const MOCK_ACCOUNTS = [
  { userId: MOCK_ADMIN_USER_ID, email: 'admin@example.test', displayName: 'Mock Admin' },
  { userId: 'mock-admin-2', email: 'admin2@example.test', displayName: 'Second Admin' },
  { userId: 'mock-user-001', email: 'an.nguyen@example.test', displayName: 'Nguyễn Văn An' },
  { userId: 'mock-user-002', email: 'binh.tran@example.test', displayName: 'Trần Thị Bình' },
  { userId: 'mock-user-003', email: 'cuong.le@example.test', displayName: '' },
] as const;

export function seedAdmins(now: Date = new Date()): AdminEntryDto[] {
  return [
    {
      userId: MOCK_ADMIN_USER_ID,
      email: 'admin@example.test',
      displayName: 'Mock Admin',
      since: new Date(now.getTime() - 30 * DAY).toISOString(),
      grantedByEmail: null,
    },
    {
      userId: 'mock-admin-2',
      email: 'admin2@example.test',
      displayName: 'Second Admin',
      since: new Date(now.getTime() - 3 * DAY).toISOString(),
      grantedByEmail: 'admin@example.test',
    },
  ];
}

const failed = (status: number, code: string, message: string): { ok: false; error: ApiError } => ({
  ok: false,
  error: { code, message, status },
});

/** In-memory admins that answer like the server: the same 400, 404 and 409, idempotent grant, no self-revoke, never the last. */
export function createMockAdminsService(
  seed: AdminEntryDto[] = seedAdmins(),
  options: { readonly myUserId?: string; readonly now?: () => Date } = {},
): AdminsService {
  let admins = seed.map((a) => ({ ...a }));
  const myUser = options.myUserId ?? MOCK_ADMIN_USER_ID;
  const now = options.now ?? (() => new Date());
  const myEmail = () => MOCK_ACCOUNTS.find((a) => a.userId === myUser)?.email ?? null;

  return {
    list: () => Promise.resolve({ ok: true, value: { items: admins.map((a) => ({ ...a })) } }),
    grant: (raw) => {
      const email = raw.trim().toLowerCase();
      if (!isValidAdminEmail(email))
        return Promise.resolve(failed(400, 'INVALID', 'Not a valid email address.'));
      const account = MOCK_ACCOUNTS.find((a) => a.email === email);
      if (account === undefined) return Promise.resolve(failed(404, 'NOT_FOUND', 'account not found'));
      const existing = admins.find((a) => a.userId === account.userId);
      if (existing !== undefined) {
        return Promise.resolve({ ok: true, value: { admin: { ...existing }, alreadyAdmin: true } });
      }
      const admin: AdminEntryDto = {
        userId: account.userId,
        email: account.email,
        displayName: account.displayName,
        since: now().toISOString(),
        grantedByEmail: myEmail(),
      };
      admins = [...admins, admin];
      return Promise.resolve({ ok: true, value: { admin: { ...admin }, alreadyAdmin: false } });
    },
    revoke: (userId) => {
      if (userId === myUser) {
        return Promise.resolve(failed(409, 'CONFLICT', 'you cannot revoke your own admin access'));
      }
      if (!admins.some((a) => a.userId === userId)) {
        return Promise.resolve(failed(404, 'NOT_FOUND', 'administrator not found'));
      }
      if (admins.length <= 1) {
        return Promise.resolve(failed(409, 'CONFLICT', 'the last administrator cannot be revoked'));
      }
      admins = admins.filter((a) => a.userId !== userId);
      return Promise.resolve({ ok: true, value: null });
    },
  };
}

export const adminsService: AdminsService = chooseService(getFeatureFlags().USE_MOCK_ADMIN, {
  mock: () => createMockAdminsService(),
  real: createRealAdminsService,
});
