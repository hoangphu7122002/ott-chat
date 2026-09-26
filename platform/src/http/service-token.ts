import { appError, ErrorCode, type AppError } from '@ott/kernel';
import type { HttpRequest } from './types.js';

/**
 * How one service proves to another that it is a service, on the handful of
 * routes where that is a different thing from being a user.
 *
 * ### Why this exists at all
 *
 * Almost nothing here needs it. Services own their own tables (D-06) and talk
 * to the bus, not to each other, so for five releases there was no
 * service-to-service call to authenticate. `moderation` is the first: FR-7.2
 * says a violating message is retracted, and only `chat` may write `chat`'s
 * tables, so moderation has to ask chat to do it (D-115).
 *
 * ### Why it is not a user token
 *
 * Moderation is not a user. It has no Supabase account, and giving it one
 * would mean either a password in SSM that something has to sign in with, or
 * minting a token chat would accept — and chat verifies cloud tokens against
 * Supabase's JWKS with a private key Supabase holds and we do not. A shared
 * secret is the honest shape for "a component of this system, not a person".
 *
 * ### Why it is not the origin-verify header
 *
 * `checkOrigin` answers *did this request come through our CloudFront*. This
 * answers *who is calling*. Conflating them would mean anything that reached
 * the origin could retract anyone's message, which is a much larger grant than
 * the one FR-7.2 asks for. Moderation presents both, and gets the first for
 * free by going through CloudFront like every other caller (D-98).
 */
export interface ServiceTokenConfig {
  /** Lowercase, because both transports lowercase header keys before building an `HttpRequest`. */
  readonly headerName: string;
  readonly token: string;
}

/** The header a service caller presents. Fixed rather than configurable — one less thing to get out of step across five deployments. */
export const SERVICE_TOKEN_HEADER = 'x-ott-service-token';

/**
 * Reads the secret from the environment. `undefined` when it is absent, which
 * is the local case and is not an error — `make dev` has no service callers,
 * and a service token that is configured but empty would accept every caller
 * while looking configured, which is worse than being off. Same both-or-
 * neither reasoning as `readOriginVerifyConfig`.
 */
export function readServiceTokenConfig(
  env: Record<string, string | undefined>,
): ServiceTokenConfig | undefined {
  const token = env['SERVICE_TOKEN'];
  if (token === undefined || token.length === 0) return undefined;
  return { headerName: SERVICE_TOKEN_HEADER, token };
}

/** Constant-time compare, so a wrong token cannot be guessed one character at a time. */
function matches(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Whether this request presented a valid service token.
 *
 * Three-valued on purpose, and the middle case is the one that matters:
 *
 * - `'service'` — a valid token. The caller is another component.
 * - `'absent'` — no token at all. The caller is a user, and the route should
 *   fall through to `authenticate`.
 * - `'invalid'` — a token was presented and it was wrong. **This is not
 *   `'absent'`.** Falling through to user authentication here would turn a
 *   failed service authentication into a merely missing one, and the caller
 *   would get a 401 about a bearer token for a request that never claimed to
 *   have one — the kind of error message that sends someone looking in
 *   entirely the wrong place.
 *
 * When no token is configured at all, a presented token is `'invalid'` rather
 * than ignored: an environment that has not been given the secret must not
 * silently accept a caller claiming to be a service.
 */
export function checkServiceToken(
  request: HttpRequest,
  config: ServiceTokenConfig | undefined,
): 'service' | 'absent' | 'invalid' {
  const presented = request.headers[SERVICE_TOKEN_HEADER];
  if (presented === undefined || presented.length === 0) return 'absent';
  if (config === undefined) return 'invalid';
  return matches(presented, config.token) ? 'service' : 'invalid';
}

/** The error a route returns for `'invalid'`. Says nothing about a header — someone probing should learn that they are not allowed in, not what to change. */
export const serviceTokenRejected = (): AppError => appError(ErrorCode.Forbidden, 'forbidden');
