import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify } from 'jose';
import { ErrorCode, appError, err, ok } from '@ott/kernel';
import type { AppError, Result } from '@ott/kernel';
import { config } from './config.js';

export interface VerifiedUser {
  readonly userId: string;
  readonly email: string;
}

// Two signing schemes, because Supabase uses two — and which one you meet
// depends on where the project lives, not on anything in this repo:
//
//   local (supabase CLI)   HS256, a shared secret; jwks.json returns {"keys":[]}
//   hosted project         ES256, an EC P-256 key published at jwks.json
//
// T8 concluded "HS256, never JWKS" after local sign-in failed against an empty
// key set. That was right about local and wrong as a general rule, and the note
// it left here — "do not build the JWKS path speculatively, today every token is
// HS256" — was a fair call on the evidence available. Deploying produced the
// evidence: the hosted dev project answers with `alg: ES256` and a populated
// jwks.json, and every request 401'd with "Key for the ES256 algorithm must be
// one of type KeyObject…".
//
// So the algorithm in the token's own header decides, rather than a guess about
// the environment. A token says how it was signed; asking it is cheaper and more
// honest than inferring from config.
//
// Both are built once at module top level — a cold start pays, a warm invocation
// must not (AGENTS.md rule 8). `createRemoteJWKSet` does not fetch here: it
// fetches on first use and caches, so a service whose tokens are all HS256 never
// makes the request at all.
const secretKey: Uint8Array = new TextEncoder().encode(config.SUPABASE_JWT_SECRET);

const remoteJwks = createRemoteJWKSet(new URL(`${config.SUPABASE_URL}/auth/v1/.well-known/jwks.json`));

/**
 * Verify a Supabase access token: signature, issuer, expiry. Never throws — the
 * issuer and the key material come from config, never hardcoded, because local
 * Supabase signs with a different secret than a hosted project and a hosted
 * project may not use a secret at all.
 *
 * `key` forces the symmetric path; tests pass one so they stay hermetic, can
 * exercise a wrong-secret rejection, and never reach for the network.
 */
export async function verifyAccessToken(
  token: string,
  key?: Uint8Array,
): Promise<Result<VerifiedUser, AppError>> {
  try {
    // The header is not trusted — `jwtVerify` still checks the signature. It is
    // only used to pick which key material to check it against, and a lie here
    // fails verification rather than bypassing it.
    const symmetric = key !== undefined || decodeProtectedHeader(token).alg?.startsWith('HS') === true;
    const options = { issuer: config.SUPABASE_JWT_ISSUER };

    // Two calls rather than one with a union argument: `jwtVerify`'s overloads
    // take a key *or* a key-resolving function, and a union of the two matches
    // neither. The duplication is three tokens wide and keeps the types honest.
    const { payload } = symmetric
      ? await jwtVerify(token, key ?? secretKey, options)
      : await jwtVerify(token, remoteJwks, options);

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
