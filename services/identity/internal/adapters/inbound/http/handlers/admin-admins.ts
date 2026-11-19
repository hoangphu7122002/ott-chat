import type { HttpRequest, HttpResponse } from '@ott/platform/http';
import { errorResponse, noContentResponse, okResponse } from '@ott/platform/http';
import {
  grantRole,
  listAdmins,
  listRoleAudit,
  parseRole,
  revokeRole,
  setRoles,
} from '@identity/application/admin-roster.js';
import { authorize } from '@identity/adapters/inbound/http/authorize.js';
import {
  parseAdminGrantBody,
  parseAdminSetRolesBody,
  parseRoleAuditQuery,
} from '@identity/adapters/inbound/http/translate/request.js';
import { toAdminEntryDto } from '@identity/adapters/inbound/http/translate/dto.js';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';
import type {
  AdminEntryListDto,
  AdminGrantDto,
  AdminSetRolesDto,
  RoleAuditPageDto,
} from '@identity/contract/api/admin.js';

/**
 * `GET|POST /admin/admins`, `DELETE /admin/admins/:userId`,
 * `PUT /admin/admins/:userId/roles`, `GET /admin/role-audit` (D-154, D-161).
 * Through `authorize`: 401 without a token, 403 without the permission —
 * before the body is read or anything is written. Listing needs `roles.view`,
 * changing needs `roles.manage`, the audit trail `audit.view`; which role may
 * be changed is the use case's.
 */
export async function getAdminAdmins(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  const admin = await authorize(deps, request, 'roles.view');
  if (!admin.ok) return errorResponse(admin.error);
  const entries = await listAdmins(deps);
  if (!entries.ok) return errorResponse(entries.error);
  const dto: AdminEntryListDto = { items: entries.value.map(toAdminEntryDto) };
  return okResponse(dto);
}

export async function postAdminAdmin(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  const admin = await authorize(deps, request, 'roles.manage');
  if (!admin.ok) return errorResponse(admin.error);
  const body = parseAdminGrantBody(request.body);
  if (!body.ok) return errorResponse(body.error);
  const role = parseRole(body.value.role);
  if (!role.ok) return errorResponse(role.error);
  const granted = await grantRole(deps, {
    actorId: admin.value.caller.userId,
    actorRoles: admin.value.roles,
    email: body.value.email,
    role: role.value,
  });
  if (!granted.ok) return errorResponse(granted.error);
  const dto: AdminGrantDto = {
    admin: toAdminEntryDto(granted.value.admin),
    alreadyAdmin: granted.value.alreadyAdmin,
  };
  return okResponse(dto);
}

export async function deleteAdminAdmin(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  const admin = await authorize(deps, request, 'roles.manage');
  if (!admin.ok) return errorResponse(admin.error);
  const role = parseRole(request.query['role']);
  if (!role.ok) return errorResponse(role.error);
  const done = await revokeRole(deps, {
    actorId: admin.value.caller.userId,
    actorRoles: admin.value.roles,
    targetId: request.params['userId'] ?? '',
    role: role.value,
  });
  return done.ok ? noContentResponse() : errorResponse(done.error);
}

export async function putAdminRoles(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  const admin = await authorize(deps, request, 'roles.manage');
  if (!admin.ok) return errorResponse(admin.error);
  const body = parseAdminSetRolesBody(request.body);
  if (!body.ok) return errorResponse(body.error);
  const result = await setRoles(deps, {
    actorId: admin.value.caller.userId,
    actorRoles: admin.value.roles,
    targetId: request.params['userId'] ?? '',
    roles: body.value.roles,
  });
  if (!result.ok) return errorResponse(result.error);
  const dto: AdminSetRolesDto = { admin: result.value === null ? null : toAdminEntryDto(result.value) };
  return okResponse(dto);
}

export async function getRoleAudit(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  const admin = await authorize(deps, request, 'audit.view');
  if (!admin.ok) return errorResponse(admin.error);
  const query = parseRoleAuditQuery(request.query);
  if (!query.ok) return errorResponse(query.error);
  const page = await listRoleAudit(deps, query.value);
  if (!page.ok) return errorResponse(page.error);
  const dto: RoleAuditPageDto = {
    items: page.value.items.map((entry) => ({
      id: entry.id,
      at: entry.at.toISOString(),
      action: entry.action,
      role: entry.role,
      actorId: entry.actorId,
      actorEmail: entry.actorEmail,
      targetId: entry.targetId,
      targetEmail: entry.targetEmail,
      reason: entry.reason,
    })),
    nextCursor: page.value.nextCursor,
  };
  return okResponse(dto);
}
