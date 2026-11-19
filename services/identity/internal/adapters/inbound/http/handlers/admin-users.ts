import type { HttpRequest, HttpResponse } from '@ott/platform/http';
import { errorResponse, noContentResponse, okResponse } from '@ott/platform/http';
import { authorize } from '@identity/adapters/inbound/http/authorize.js';
import { listAdminAccounts, lockAccount, unlockAccount } from '@identity/application/admin-accounts.js';
import type { AdminAccount } from '@identity/domain/admin-account.js';
import {
  parseAdminLockBody,
  parseAdminUsersQuery,
} from '@identity/adapters/inbound/http/translate/request.js';
import { toAccountDeletionDto } from '@identity/adapters/inbound/http/translate/dto.js';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';
import type { AdminUserDto, AdminUserPageDto } from '@identity/contract/api/admin.js';

/**
 * `GET /admin/users`, `POST /admin/users/:userId/lock|unlock` (D-126). Through
 * `authorize` (D-161): `accounts.view` to list, `accounts.lock` to lock or
 * unlock; 401 without a token, 403 without the permission.
 */
const toDto = (account: AdminAccount): AdminUserDto => ({
  userId: account.userId,
  email: account.email,
  displayName: account.displayName,
  createdAt: account.createdAt.toISOString(),
  lockedUntil: account.lockedUntil === null ? null : account.lockedUntil.toISOString(),
  deleted: account.deleted,
  isAdmin: account.isAdmin,
  roles: account.roles,
  deletion: account.deletion === null ? null : toAccountDeletionDto(account.deletion),
});

export async function getAdminUsers(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  const admin = await authorize(deps, request, 'accounts.view');
  if (!admin.ok) return errorResponse(admin.error);
  const input = parseAdminUsersQuery(request.query);
  if (!input.ok) return errorResponse(input.error);
  const page = await listAdminAccounts(deps, input.value);
  if (!page.ok) return errorResponse(page.error);
  const dto: AdminUserPageDto = { items: page.value.items.map(toDto), nextCursor: page.value.nextCursor };
  return okResponse(dto);
}

export async function postAdminLock(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  const admin = await authorize(deps, request, 'accounts.lock');
  if (!admin.ok) return errorResponse(admin.error);
  const body = parseAdminLockBody(request.body);
  if (!body.ok) return errorResponse(body.error);
  const done = await lockAccount(deps, {
    actorId: admin.value.caller.userId,
    actorRoles: admin.value.roles,
    targetId: request.params['userId'] ?? '',
    reason: body.value.reason,
  });
  return done.ok ? noContentResponse() : errorResponse(done.error);
}

export async function postAdminUnlock(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  const admin = await authorize(deps, request, 'accounts.lock');
  if (!admin.ok) return errorResponse(admin.error);
  const done = await unlockAccount(deps, {
    actorId: admin.value.caller.userId,
    actorRoles: admin.value.roles,
    targetId: request.params['userId'] ?? '',
  });
  return done.ok ? noContentResponse() : errorResponse(done.error);
}
