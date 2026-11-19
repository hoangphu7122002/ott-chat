import type { HttpRequest, HttpResponse } from '@ott/platform/http';
import { authenticateAdmin, errorResponse, noContentResponse, okResponse } from '@ott/platform/http';
import { grantAdmin, listAdmins, revokeAdmin } from '@identity/application/admin-roster.js';
import { parseAdminGrantBody } from '@identity/adapters/inbound/http/translate/request.js';
import { toAdminEntryDto } from '@identity/adapters/inbound/http/translate/dto.js';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';
import type { AdminEntryListDto, AdminGrantDto } from '@identity/contract/api/admin.js';

/**
 * `GET|POST /admin/admins`, `DELETE /admin/admins/:userId` (D-154). Admin only,
 * through `authenticateAdmin`: 401 without a token, 403 for a non-admin —
 * before the body is read or anything is written.
 */
const caller = (deps: IdentityDeps, request: HttpRequest) =>
  authenticateAdmin(request, deps.verifyAccessToken, (userId) => deps.admins.isAdmin(userId));

export async function getAdminAdmins(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  const admin = await caller(deps, request);
  if (!admin.ok) return errorResponse(admin.error);
  const entries = await listAdmins(deps);
  if (!entries.ok) return errorResponse(entries.error);
  const dto: AdminEntryListDto = { items: entries.value.map(toAdminEntryDto) };
  return okResponse(dto);
}

export async function postAdminAdmin(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  const admin = await caller(deps, request);
  if (!admin.ok) return errorResponse(admin.error);
  const body = parseAdminGrantBody(request.body);
  if (!body.ok) return errorResponse(body.error);
  const granted = await grantAdmin(deps, { actorId: admin.value.userId, email: body.value.email });
  if (!granted.ok) return errorResponse(granted.error);
  const dto: AdminGrantDto = {
    admin: toAdminEntryDto(granted.value.admin),
    alreadyAdmin: granted.value.alreadyAdmin,
  };
  return okResponse(dto);
}

export async function deleteAdminAdmin(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  const admin = await caller(deps, request);
  if (!admin.ok) return errorResponse(admin.error);
  const done = await revokeAdmin(deps, {
    actorId: admin.value.userId,
    targetId: request.params['userId'] ?? '',
  });
  return done.ok ? noContentResponse() : errorResponse(done.error);
}
