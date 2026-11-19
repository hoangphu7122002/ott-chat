import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import { errorResponse, handleRequest, type HttpResponse } from '@ott/platform/http';
import { identityApp } from '@identity/adapters/inbound/http/routes.js';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';
import { wakeOutboxRelay } from '@identity/application/wake-outbox-relay.js';

/**
 * A minimal, hand-written slice of the API Gateway HTTP API v2 event/result
 * shape — just the fields this handler reads or writes. Not a dependency
 * (`@types/aws-lambda` is not in this service's manifest), so this is the whole
 * contract.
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
 * `D-86: a handler is a function taking an event; the shim calls it directly.`
 *
 * Everything between "an event arrived" and "a handler ran" — base path, route
 * match, params, the 500 envelope — is `handleRequest`, identical in every
 * service. What is left here is the only part that is genuinely API
 * Gateway's: its event shape, its base64 body, its result shape.
 *
 * The deployed entrypoint wires the real dependencies:
 *
 *   export const handler = createHandler({
 *     profiles: createProfileRepository(db),
 *     requests: createFriendRequestRepository(db),
 *     blocks: createBlockRepository(db),
 *     clock: systemClock,
 *     verifyAccessToken,
 *   });
 *
 * — with the pool and JWT verifier initialised at that module's top level
 * (AGENTS rule 8), not inside this function.
 */
export function createHandler(deps: IdentityDeps) {
  return async function handler(event: ApiGatewayHttpEvent): Promise<ApiGatewayHttpResult> {
    const body = parseJsonBody(event);
    if (!body.ok) return toResult(errorResponse(body.error));

    const response = await handleRequest(
      identityApp,
      deps,
      {
        method: event.requestContext.http.method,
        path: event.rawPath,
        headers: event.headers,
        query: event.queryStringParameters ?? {},
        body: body.value,
      },
      (cause) => {
        console.error('identity http entrypoint: unhandled error', cause);
      },
    );

    // D-165 — identity's outbox rows are written by triggers on the tables a
    // request changes, so no one use case owns the wake: any request that may
    // have written does it, after the commit.
    if (mayHaveWritten(event.requestContext.http.method, response.status)) {
      await wakeOutboxRelay(deps.outboxRelay);
    }

    return toResult(response);
  };
}

/**
 * A request that changed something: not a read, and not refused before it
 * wrote (4xx). A 5xx counts: `blockUser` commits the block first, so a failure
 * after it still left an outbox row. A wake with nothing to publish is a
 * harmless no-op in the relay.
 */
function mayHaveWritten(method: string, status: number): boolean {
  const m = method.toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return false;
  return status < 400 || status >= 500;
}
