import type { AdminMeDto } from '@identity/contract/api/admin';
import { apiCall, httpClient } from '@admin/api/httpClient';
import { chooseService, getFeatureFlags } from '@admin/configs/env.config';
import type { ApiResult } from '@admin/api/errors';
import { authSession } from './authSession';

export type { AdminMeDto };

/** The mock session's admin; the mock accounts list carries this id so "yourself" is testable. */
export const MOCK_ADMIN_USER_ID = 'mock-admin-1';

/** What `/admin/me` lists for each role (mirrors services/identity/internal/domain/role.ts, D-161). */
const ADMIN_PERMISSIONS: AdminMeDto['permissions'] = [
  'admin.access',
  'accounts.view',
  'accounts.lock',
  'accounts.delete',
  'moderation.review',
  'stats.view',
  'roles.view',
];

/**
 * The mock's `/admin/me`. A superadmin by default, so every screen can be seen;
 * an email with `+admin` is a plain admin (D-161).
 */
export function mockMe(email: string): AdminMeDto {
  const superadmin = !email.toLowerCase().includes('+admin');
  return {
    userId: MOCK_ADMIN_USER_ID,
    email,
    displayName: 'Mock Admin',
    roles: superadmin ? ['superadmin'] : ['admin'],
    permissions: superadmin ? [...ADMIN_PERMISSIONS, 'roles.manage', 'audit.view'] : ADMIN_PERMISSIONS,
    manageableRoles: superadmin ? ['admin'] : [],
  };
}

/** `GET /admin/me` — am I an admin, and what may I do? (D-125, D-161). 200, 403 not an admin, 401 no valid token. */
export interface AdminService {
  getMe(): Promise<ApiResult<AdminMeDto>>;
}

function createRealAdminService(): AdminService {
  return { getMe: () => apiCall(() => httpClient.get<AdminMeDto>('/admin/me')) };
}

/** Answers like the server would, judging by the mock session's `mock:<email>` token. */
function createMockAdminService(): AdminService {
  return {
    async getMe() {
      const token = await authSession.getAccessToken();
      if (token === null) {
        return { ok: false, error: { code: 'UNAUTHENTICATED', message: 'Sign in first.', status: 401 } };
      }
      const email = token.slice('mock:'.length);
      if (email.toLowerCase().includes('nonadmin')) {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'Not an admin.', status: 403 } };
      }
      return { ok: true, value: mockMe(email) };
    },
  };
}

export const adminService: AdminService = chooseService(getFeatureFlags().USE_MOCK_IDENTITY, {
  mock: createMockAdminService,
  real: createRealAdminService,
});
