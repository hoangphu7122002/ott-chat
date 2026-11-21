import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import { errorResponse, handleRequest, type HttpResponse } from '@ott/platform/http';
import { notificationApp } from '@notification/adapters/inbound/http/routes.js';
import type { NotificationHttpDeps } from '@notification/adapters/inbound/http/types.js';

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
 * D-189, D-193: notification's HTTP entrypoint — `POST /devices` and `DELETE /devices/:token`, the app
 * registering and retiring the phone that may be sent notifications, and `GET/PUT /notification-preferences`, what it may be sent. The second entrypoint on
 * this service's tree, beside the SQS consumer, exactly as analytics and chat have `http`
 * beside `sqs`. No business logic here, only the event/response shim every HTTP service has.
 *
 * The pool and the JWT verifier are created at `lambda.ts`'s top level (AGENTS rule 8).
 */
export function createHandler(deps: NotificationHttpDeps) {
  return async function handler(event: ApiGatewayHttpEvent): Promise<ApiGatewayHttpResult> {
    const body = parseJsonBody(event);
    if (!body.ok) return toResult(errorResponse(body.error));

    const response = await handleRequest(
      notificationApp,
      deps,
      {
        method: event.requestContext.http.method,
        path: event.rawPath,
        headers: event.headers,
        query: event.queryStringParameters ?? {},
        body: body.value,
      },
      (cause) => {
        console.error('notification http entrypoint: unhandled error', cause);
      },
    );

    return toResult(response);
  };
}
