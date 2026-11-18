import { adminDeleteAccount, deleteMyAccount } from '@identity/application/delete-account.js';
import {
  authenticateAdmin,
  errorResponse,
  okResponse,
  type HttpRequest,
  type HttpResponse,
} from '@ott/platform/http';
import { withCaller } from '@identity/adapters/inbound/http/handlers.js';
import { toAccountDeletionDto } from '@identity/adapters/inbound/http/translate/dto.js';
import {
  parseAdminDeleteBody,
  parseDeleteMyAccountBody,
} from '@identity/adapters/inbound/http/translate/request.js';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';

/**
 * `POST /me/deletion` (FR-1.10) — the caller deletes their own account. 202:
 * the saga has started, it is not finished (D-147). The target is always the
 * caller; a `/me` route cannot name anyone else.
 */
export async function postMeDeletion(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const body = parseDeleteMyAccountBody(request.body);
    if (!body.ok) return errorResponse(body.error);
    const result = await deleteMyAccount(deps, {
      userId: caller.userId,
      confirmEmail: body.value.confirmEmail,
      reason: body.value.reason,
    });
    return result.ok ? okResponse(toAccountDeletionDto(result.value), 202) : errorResponse(result.error);
  });
}

/** `POST /admin/users/:userId/deletion` (FR-1.11). Admin only, audited; sent again it re-drives a blocked saga. */
export async function postAdminDeletion(deps: IdentityDeps, request: HttpRequest): Promise<HttpResponse> {
  const admin = await authenticateAdmin(request, deps.verifyAccessToken, (userId) =>
    deps.admins.isAdmin(userId),
  );
  if (!admin.ok) return errorResponse(admin.error);
  const body = parseAdminDeleteBody(request.body);
  if (!body.ok) return errorResponse(body.error);
  const result = await adminDeleteAccount(deps, {
    actorId: admin.value.userId,
    targetId: request.params['userId'] ?? '',
    reason: body.value.reason,
  });
  return result.ok ? okResponse(toAccountDeletionDto(result.value), 202) : errorResponse(result.error);
}
