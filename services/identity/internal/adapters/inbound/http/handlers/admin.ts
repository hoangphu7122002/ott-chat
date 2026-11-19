import type { HttpRequest, HttpResponse } from '@ott/platform/http';
import { errorResponse, okResponse } from '@ott/platform/http';
import { manageableRoles, permissionsOf } from '@identity/domain/role.js';
import { authorize } from '@identity/adapters/inbound/http/authorize.js';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';
import type { AdminMeDto } from '@identity/contract/api/admin.js';

/**
 * `GET /admin/me` (D-125, D-161). Through `authorize` with `admin.access`: 401
 * without a valid token, 403 for a caller holding no role, `AdminMeDto`
 * otherwise — with the roles and permissions read live for this request.
 */
export async function getAdminMe(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  const admin = await authorize(deps, request, 'admin.access');
  if (!admin.ok) return errorResponse(admin.error);
  const profile = await deps.profiles.findById(admin.value.caller.userId);
  if (!profile.ok) return errorResponse(profile.error);
  const dto: AdminMeDto = {
    userId: admin.value.caller.userId,
    email: admin.value.caller.email,
    displayName: profile.value.displayName.value,
    roles: admin.value.roles,
    permissions: permissionsOf(admin.value.roles),
    manageableRoles: manageableRoles(admin.value.roles),
  };
  return okResponse(dto);
}
