import { appError, err, ErrorCode, type AppError, type Result } from '@ott/kernel';
import type { HttpRequest, VerifiedCaller, VerifyAccessToken } from './types.js';

const BEARER_PATTERN = /^Bearer\s+(.+)$/i;

/**
 * Extracts and verifies the bearer token. Every route in every service except
 * sign-in requires a caller (FR-1.9), and this is the one place that decides what
 * counts as one — six copies would be six chances for one of them to forget the
 * trim, or to accept a lowercase `bearer`.
 */
export async function authenticate(
  request: HttpRequest,
  verifyAccessToken: VerifyAccessToken,
): Promise<Result<VerifiedCaller, AppError>> {
  // Both transports lowercase header keys before building an HttpRequest: Node
  // and Express do it natively, and API Gateway HTTP API v2 already has.
  const header = request.headers['authorization'];
  const match = header === undefined ? null : BEARER_PATTERN.exec(header.trim());
  const token = match?.[1];

  if (token === undefined || token.length === 0) {
    return err(appError(ErrorCode.Unauthorised, 'missing bearer token'));
  }

  return verifyAccessToken(token);
}
