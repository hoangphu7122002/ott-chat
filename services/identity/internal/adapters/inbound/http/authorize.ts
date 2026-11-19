import { err, forbidden, ok, type AppError, type Result } from '@ott/kernel';
import { authenticate, type HttpRequest, type VerifiedCaller } from '@ott/platform/http';
import { can, type Permission, type RoleName } from '@identity/domain/role.js';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';

export interface AuthorizedCaller {
  readonly caller: VerifiedCaller;
  readonly roles: RoleName[];
}

/**
 * The gate for every identity `/admin/*` route (D-125, D-161): a valid bearer
 * token, or 401; then the caller's roles, read **live** from
 * `identity.account_roles` on every request (the token carries no role), and
 * `permission` among what they grant, or 403. Returns the roles so the use case
 * can apply the rank rules without reading them twice.
 *
 * chat and analytics keep `authenticateAdmin` over their `is_admin` projection
 * (`AdminChanged`): "holds any role", one outbox run behind.
 */
export async function authorize(
  deps: Pick<IdentityDeps, 'verifyAccessToken' | 'admins'>,
  request: HttpRequest,
  permission: Permission,
): Promise<Result<AuthorizedCaller, AppError>> {
  const caller = await authenticate(request, deps.verifyAccessToken);
  if (!caller.ok) return caller;
  const roles = await deps.admins.rolesOf(caller.value.userId);
  if (!roles.ok) return roles;
  if (roles.value.length === 0) return err(forbidden('not an admin'));
  if (!can(roles.value, permission)) return err(forbidden(`missing permission ${permission}`));
  return ok({ caller: caller.value, roles: roles.value });
}
