import type { HttpRequest, HttpResponse } from '@ott/platform/http';
import { authenticateAdmin, errorResponse, okResponse } from '@ott/platform/http';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';
import type { AdminMeDto } from '@identity/contract/api/admin.js';

/**
 * `GET /admin/me` (D-125). Answers through `authenticateAdmin`: 401 without a
 * valid token, 403 for a signed-in non-admin, `AdminMeDto` otherwise.
 */
export async function getAdminMe(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  const caller = await authenticateAdmin(request, deps.verifyAccessToken, (userId) =>
    deps.admins.isAdmin(userId),
  );
  if (!caller.ok) return errorResponse(caller.error);
  const profile = await deps.profiles.findById(caller.value.userId);
  if (!profile.ok) return errorResponse(profile.error);
  const dto: AdminMeDto = {
    userId: caller.value.userId,
    email: caller.value.email,
    displayName: profile.value.displayName.value,
  };
  return okResponse(dto);
}
