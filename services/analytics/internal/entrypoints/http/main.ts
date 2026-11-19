import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import { errorResponse, handleRequest, type HttpResponse } from '@ott/platform/http';
import { analyticsApp } from '@analytics/adapters/inbound/http/routes.js';
import type { AnalyticsDeps } from '@analytics/adapters/inbound/http/types.js';

/**
 * A minimal, hand-written slice of the API Gateway HTTP API v2 event/result
 * shape — just the fields this handler reads or writes. Not a dependency
 * (`@types/aws-lambda` is not in this service's manifest), so this is the
 * whole contract. Identical to identity's and chat's own copy (D-86: a
 * handler is a function taking an event; each service's shim is the same
 * few lines rather than a shared import, so no service's `internal/` ever
 * imports another's).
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
  const base = {
    statusCode: response.status,
    headers: { 'content-type': 'application/json', ...(response.headers ?? {}) },
  };
  return response.body === undefined ? base : { ...base, body: JSON.stringify(response.body) };
}

/**
 * R8 T5 (ticket 62): the read side's entrypoint, wiring the router T0 already
 * declared (routes.ts — all six `/analytics/*` routes, each still answering
 * 501 until T1–T3 land) into a Lambda-shaped function. Every route today
 * behaves identically regardless of `deps.statistics` being absent — this
 * file adds no business logic, only the same event/response shim every other
 * HTTP service already has.
 *
 * The deployed entrypoint wires the real dependencies:
 *
 *   export const handler = createHandler({
 *     clock: systemClock,
 *     verifyAccessToken,
 *   });
 *
 * — with the pool and JWT verifier initialised at that module's top level
 * (AGENTS rule 8), not inside this function.
 */
export function createHandler(deps: AnalyticsDeps) {
  return async function handler(event: ApiGatewayHttpEvent): Promise<ApiGatewayHttpResult> {
    const body = parseJsonBody(event);
    if (!body.ok) return toResult(errorResponse(body.error));

    const response = await handleRequest(
      analyticsApp,
      deps,
      {
        method: event.requestContext.http.method,
        path: event.rawPath,
        headers: event.headers,
        query: event.queryStringParameters ?? {},
        body: body.value,
      },
      (cause) => {
        console.error('analytics http entrypoint: unhandled error', cause);
      },
    );

    return toResult(response);
  };
}
