import { appError, err, ErrorCode, type AppError, type Result } from '@ott/kernel';
import type { HttpRequest, VerifiedCaller, VerifyAccessToken } from './contract.js';

const BEARER_PATTERN = /^Bearer\s+(.+)$/i;

/**
 * Every one of the six routes requires a caller (FR-1.9: every endpoint except
 * register/sign-in rejects a missing or invalid JWT). This is the one place
 * that extracts and verifies it.
 */
export async function authenticate(
  request: HttpRequest,
  verifyAccessToken: VerifyAccessToken,
): Promise<Result<VerifiedCaller, AppError>> {
  const header = request.headers['authorization'] ?? request.headers['Authorization'];
  const match = header === undefined ? null : BEARER_PATTERN.exec(header.trim());
  const token = match?.[1];

  if (token === undefined || token.length === 0) {
    return err(appError(ErrorCode.Unauthorised, 'missing bearer token'));
  }

  return verifyAccessToken(token);
}
