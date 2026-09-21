import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { JWTVerifyGetKey } from 'jose';
import { ErrorCode, appError, err, ok } from '@ott/kernel';
import type { AppError, Result } from '@ott/kernel';
import { config } from './config.js';

export interface VerifiedUser {
  readonly userId: string;
  readonly email: string;
}

// Fetched once, here, at module top level — a cold start pays for it, a warm
// invocation must not (AGENTS.md rule 8). `jose` caches the key set internally
// after the first successful fetch.
const remoteJwks: JWTVerifyGetKey = createRemoteJWKSet(
  new URL('/auth/v1/.well-known/jwks.json', config.SUPABASE_URL),
);

/**
 * Verify a Supabase access token: signature, issuer, expiry. Never throws — the
 * issuer comes from config, never hardcoded, because local Supabase signs with
 * different keys than the hosted project.
 *
 * `getKey` defaults to the module-level remote JWKS; tests inject a local one so
 * they stay hermetic.
 */
export async function verifyAccessToken(
  token: string,
  getKey: JWTVerifyGetKey = remoteJwks,
): Promise<Result<VerifiedUser, AppError>> {
  try {
    const { payload } = await jwtVerify(token, getKey, { issuer: config.SUPABASE_JWT_ISSUER });

    if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
      return err(appError(ErrorCode.Unauthorised, 'token has no subject'));
    }

    const email = typeof payload.email === 'string' ? payload.email : '';
    return ok({ userId: payload.sub, email });
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : 'invalid token';
    return err(appError(ErrorCode.Unauthorised, 'token verification failed', { reason }));
  }
}
