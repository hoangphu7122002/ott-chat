import { jwtVerify } from 'jose';
import { ErrorCode, appError, err, ok } from '@ott/kernel';
import type { AppError, Result } from '@ott/kernel';
import { config } from './config.js';

export interface VerifiedUser {
  readonly userId: string;
  readonly email: string;
}

// Supabase signs access tokens with HS256 — a shared symmetric secret — in both
// local dev and the hosted projects (see T8). The JWKS endpoint
// (/auth/v1/.well-known/jwks.json) is always empty because Supabase has not
// enabled asymmetric signing keys; verifying against it can never succeed.
//
// If Supabase ever switches a project to asymmetric keys, jwks.json stops being
// empty and this goes back to fetching a remote JWK set (jose's helper for that,
// keyed by URL) once at module top level, exactly like this secret is now. Do
// not build that path speculatively — today every token is HS256.
//
// Encoded once, here, at module top level — a cold start pays for it, a warm
// invocation must not (AGENTS.md rule 8).
const secretKey: Uint8Array = new TextEncoder().encode(config.SUPABASE_JWT_SECRET);

/**
 * Verify a Supabase access token: signature, issuer, expiry. Never throws — the
 * issuer and secret come from config, never hardcoded, because local Supabase
 * signs with a different secret than the hosted project.
 *
 * `key` defaults to the module-level secret; tests inject a different one so
 * they stay hermetic and can exercise a wrong-secret rejection.
 */
export async function verifyAccessToken(
  token: string,
  key: Uint8Array = secretKey,
): Promise<Result<VerifiedUser, AppError>> {
  try {
    const { payload } = await jwtVerify(token, key, { issuer: config.SUPABASE_JWT_ISSUER });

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
