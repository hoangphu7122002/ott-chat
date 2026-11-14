import { err, invalid, ok, type AppError, type Result } from '@ott/kernel';
import { errorResponse, handleRequest, type HttpResponse } from '@ott/platform/http';
import { aiApp } from '@ai/adapters/inbound/http/routes.js';
import type { AiDeps } from '@ai/adapters/inbound/http/types.js';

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

export function createHandler(deps: AiDeps) {
  return async function handler(event: ApiGatewayHttpEvent): Promise<ApiGatewayHttpResult> {
    const body = parseJsonBody(event);
    if (!body.ok) return toResult(errorResponse(body.error));

    const response = await handleRequest(
      aiApp,
      deps,
      {
        method: event.requestContext.http.method,
        path: event.rawPath,
        headers: event.headers,
        query: event.queryStringParameters ?? {},
        body: body.value,
      },
      (cause) => {
        console.error('ai http entrypoint: unhandled error', cause);
      },
    );

    return toResult(response);
  };
}
