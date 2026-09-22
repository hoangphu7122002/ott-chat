import { appError, err, ErrorCode, type AppError, type Result } from '@ott/kernel';
import type {
  HttpRequest,
  VerifiedCaller,
  VerifyAccessToken,
} from '@identity/adapters/inbound/http/types.js';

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
  // Both transports normalise header keys to lowercase before building an
  // HttpRequest (Node/Express does this natively; the Lambda entrypoint takes
  // API Gateway's event.headers as-is, which HTTP API v2 already lowercases).
  const header = request.headers['authorization'];
  const match = header === undefined ? null : BEARER_PATTERN.exec(header.trim());
  const token = match?.[1];

  if (token === undefined || token.length === 0) {
    return err(appError(ErrorCode.Unauthorised, 'missing bearer token'));
  }

  return verifyAccessToken(token);
}
