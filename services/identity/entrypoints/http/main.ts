import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import type { HttpDeps, HttpRequest, HttpResponse } from '../../internal/adapters/inbound/http/contract.js';
import { errorResponse } from '../../internal/adapters/inbound/http/respond.js';
import { matchRoute, type HttpMethod } from '../../internal/adapters/inbound/http/router.js';

/**
 * A minimal, hand-written slice of the API Gateway HTTP API v2 event/result
 * shape — just the fields this handler reads or writes. Not a dependency
 * (`@types/aws-lambda` is not in this service's manifest, and manifests are
 * out of this ticket's file scope), so this is the whole contract.
 */
export interface ApiGatewayHttpEvent {
  readonly rawPath: string;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly queryStringParameters?: Readonly<Record<string, string | undefined>>;
  readonly requestContext: { readonly http: { readonly method: string } };
  readonly body?: string;
  readonly isBase64Encoded?: boolean;
}

export interface ApiGatewayHttpResult {
  readonly statusCode: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}

const API_PREFIX = '/api/v1';

function pathAfterPrefix(rawPath: string): string | undefined {
  if (rawPath === API_PREFIX) return '/';
  if (!rawPath.startsWith(`${API_PREFIX}/`)) return undefined;
  return rawPath.slice(API_PREFIX.length);
}

function parseJsonBody(event: ApiGatewayHttpEvent): Result<unknown, AppError> {
  if (event.body === undefined || event.body.length === 0) return ok(undefined);
  const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  try {
    return ok(JSON.parse(raw) as unknown);
  } catch {
    return err(invalid('request body is not valid JSON'));
  }
}

function toResult(response: HttpResponse): ApiGatewayHttpResult {
  const base = { statusCode: response.status, headers: { 'content-type': 'application/json' } };
  return response.body === undefined ? base : { ...base, body: JSON.stringify(response.body) };
}

const NOT_FOUND: HttpResponse = {
  status: 404,
  body: { error: { code: 'NOT_FOUND', message: 'no such route' } },
};

const INTERNAL_ERROR: HttpResponse = {
  status: 500,
  body: { error: { code: 'INTERNAL', message: 'internal error' } },
};

/**
 * `D-86: a handler is a function taking an event; the shim calls it
 * directly.` This factory is that function, minus the one thing this ticket
 * cannot supply: the real repositories (`internal/adapters/outbound/postgres`,
 * owned by ticket #5, not yet landed). Once it does, the deployed entrypoint
 * is:
 *
 *   import { PostgresProfileRepository } from '../../internal/adapters/outbound/postgres/profile-repository.js';
 *   import { PostgresContactRepository } from '../../internal/adapters/outbound/postgres/contact-repository.js';
 *   import { verifyAccessToken } from '@ott/platform';
 *   import { systemClock } from '@ott/kernel';
 *
 *   export const handler = createHandler({
 *     profiles: new PostgresProfileRepository(),
 *     contacts: new PostgresContactRepository(),
 *     clock: systemClock,
 *     verifyAccessToken,
 *   });
 *
 * — a few lines, not a rewrite, and the pool/JWKS cache still initialise at
 * that module's top level (AGENTS rule 8), not inside this function.
 */
export function createHandler(deps: HttpDeps) {
  return async function handler(event: ApiGatewayHttpEvent): Promise<ApiGatewayHttpResult> {
    const method = event.requestContext.http.method.toLowerCase() as HttpMethod;
    const path = pathAfterPrefix(event.rawPath);
    if (path === undefined) return toResult(NOT_FOUND);

    const matched = matchRoute(method, path);
    if (matched === undefined) return toResult(NOT_FOUND);

    const body = parseJsonBody(event);
    if (!body.ok) return toResult(errorResponse(body.error));

    const request: HttpRequest = {
      headers: event.headers,
      params: matched.params,
      query: event.queryStringParameters ?? {},
      body: body.value,
    };

    try {
      const response = await matched.route.handler(deps, request);
      return toResult(response);
    } catch (cause) {
      // Parity with scripts/dev-server's error middleware: an unexpected throw
      // (never a Result — every handler returns one) still answers with this
      // API's error envelope, not whatever API Gateway/Lambda would default to.
      console.error('identity http entrypoint: unhandled error', cause);
      return toResult(INTERNAL_ERROR);
    }
  };
}
