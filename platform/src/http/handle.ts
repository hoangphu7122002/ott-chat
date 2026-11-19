import { appError, ErrorCode } from '@ott/kernel';
import { DB_UNAVAILABLE_RETRY_AFTER_SEC, isConnectionError } from '@platform/postgres/errors.js';
import { checkOrigin, readOriginVerifyConfig } from './origin.js';
import { errorResponse } from './respond.js';
import { matchRoute, stripBasePath } from './router.js';
import type { HttpApp, HttpMethod, HttpRequest, HttpResponse } from './types.js';

// Read once, at module load — a cold start pays, a warm invocation must not
// (AGENTS.md rule 8). `undefined` locally, where there is no CloudFront to add
// the header and nothing sets the variables.
const originVerify = readOriginVerifyConfig(process.env);

/** What a transport hands over, before any of this kit has looked at it. */
export interface RawRequest {
  readonly method: string;
  /** Full path as the transport received it, `/api/v1/contacts/abc`, no query string. */
  readonly path: string;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly query: Readonly<Record<string, string | undefined>>;
  readonly body: unknown;
}

const KNOWN_METHODS = new Set<HttpMethod>(['get', 'patch', 'post', 'delete', 'put']);

const asMethod = (method: string): HttpMethod | undefined => {
  const lower = method.toLowerCase() as HttpMethod;
  return KNOWN_METHODS.has(lower) ? lower : undefined;
};

/**
 * The whole request pipeline, once: strip the base path, match a route, build the
 * neutral request, run the handler, and turn anything that escapes into a 500 in
 * this API's error envelope.
 *
 * Every service's entrypoint was repeating these five steps. Six services would
 * have been six chances for one of them to forget the last one and return a
 * stack trace to a user.
 *
 * `onUnexpected` receives what escaped, so a caller can log it with its traceId
 * — this kit does not decide how anything is logged.
 */
export async function handleRequest<Deps>(
  app: HttpApp<Deps>,
  deps: Deps,
  raw: RawRequest,
  onUnexpected?: (cause: unknown) => void,
): Promise<HttpResponse> {
  // A CORS preflight from the native shell (D-127). The routes are `ANY`, so API
  // Gateway hands OPTIONS to the integration instead of answering it, then adds
  // the configured CORS headers to whatever comes back. It only needs a 2xx.
  if (raw.method.toUpperCase() === 'OPTIONS') return { status: 204 };

  const method = asMethod(raw.method);
  if (method === undefined) {
    return errorResponse(appError(ErrorCode.NotFound, 'unknown route'));
  }

  const path = stripBasePath(app, raw.path);
  if (path === undefined) {
    return errorResponse(appError(ErrorCode.NotFound, 'unknown route'));
  }

  const matched = matchRoute(app.routes, method, path);
  if (matched === undefined) {
    return errorResponse(appError(ErrorCode.NotFound, 'unknown route'));
  }

  const request: HttpRequest = {
    headers: raw.headers,
    params: matched.params,
    query: raw.query,
    body: raw.body,
  };

  // Before authentication, and deliberately: verifying a token means a JWKS
  // fetch or a signature check, and a request that did not come through the
  // front door should not be worth that. D-99.
  const wrongOrigin = checkOrigin(request, originVerify);
  if (wrongOrigin !== undefined) return errorResponse(wrongOrigin);

  try {
    return await matched.route.handler(deps, request);
  } catch (cause) {
    onUnexpected?.(cause);
    // A handler that let a connection failure escape (instead of returning
    // `toAppError`'s result) is still "try again shortly", not a bug.
    if (isConnectionError(cause)) {
      return errorResponse(
        appError(ErrorCode.Unavailable, 'service temporarily unavailable', {
          retryAfterSec: DB_UNAVAILABLE_RETRY_AFTER_SEC,
        }),
      );
    }
    // Deliberately says nothing about what went wrong: the detail is in the log,
    // where it reaches an operator rather than a caller.
    return errorResponse(appError(ErrorCode.Internal, 'internal error'));
  }
}
