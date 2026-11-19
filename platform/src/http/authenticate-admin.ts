import { err, forbidden, ok, type AppError, type Result } from '@ott/kernel';
import { authenticate } from './authenticate.js';
import type { HttpRequest, VerifiedCaller, VerifyAccessToken } from './types.js';

/** "Is this user an admin?" — each service answers it from its own projection of AdminChanged (D-125, D-161). */
export type IsAdmin = (userId: string) => Promise<Result<boolean, AppError>>;

/**
 * The gate for every `/admin/*` route (D-125): a valid bearer token, or 401
 * (as `authenticate`); and an admin by the service's answer, or 403. One helper,
 * so no admin route can verify the token and forget the second half.
 */
export async function authenticateAdmin(
  request: HttpRequest,
  verifyAccessToken: VerifyAccessToken,
  isAdmin: IsAdmin,
): Promise<Result<VerifiedCaller, AppError>> {
  const caller = await authenticate(request, verifyAccessToken);
  if (!caller.ok) return caller;
  const admin = await isAdmin(caller.value.userId);
  if (!admin.ok) return admin;
  return admin.value ? ok(caller.value) : err(forbidden('not an admin'));
}
