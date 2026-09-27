import { connect, defaultRoute, disconnect } from '@chat/adapters/inbound/ws/handlers.js';
import type { ChatWsDeps } from '@chat/adapters/inbound/ws/types.js';

/**
 * A minimal, hand-written slice of the API Gateway WebSocket API event/result
 * shape — just the fields this handler reads or writes. Not a dependency
 * (`@types/aws-lambda` is not in this service's manifest), so this is the
 * whole contract, same approach as `entrypoints/http/main.ts`.
 *
 * `routeKey` is one of `$connect`, `$disconnect` or `$default` — API Gateway
 * WebSocket APIs route on nothing else.
 */
export interface ApiGatewayWsEvent {
  readonly requestContext: {
    readonly routeKey: string;
    readonly connectionId: string;
  };
  /**
   * Where `$connect` finds the bearer token. A browser `WebSocket` cannot set
   * an `Authorization` header, so the token travels as `?token=…` instead —
   * the one deliberate exception to "the token is in the header" (see
   * `adapters/inbound/ws/handlers.ts`).
   */
  readonly queryStringParameters?: Readonly<Record<string, string | undefined>>;

  /**
   * What the client sent up the socket (release #7). `$connect` and
   * `$disconnect` never carry one; `$default` does — a `heartbeat` (T5) or a
   * `typing` intent (T6). Optional because API Gateway omits it entirely for
   * an empty frame, and `defaultRoute` must read that as "nothing to do"
   * rather than as an error.
   */
  readonly body?: string;
}

export interface ApiGatewayWsResult {
  readonly statusCode: number;
}

/**
 * Everything between "an event arrived" and "a handler ran", for the socket.
 * Kept separate from `lambda.ts` so this factory stays unit-testable with
 * fakes — importing `lambda.ts` opens a database connection and validates
 * the environment, and a test should have to do neither.
 *
 * The deployed entrypoint wires the real dependencies:
 *
 *   export const handler = createHandler({
 *     connections: createConnectionRepository(ddb),
 *     clock: systemClock,
 *     verifyAccessToken,
 *   });
 *
 * — with the DynamoDB client and JWKS cache initialised at that module's top
 * level (AGENTS rule 8), not inside this function.
 */
export function createHandler(deps: ChatWsDeps) {
  return async function handler(event: ApiGatewayWsEvent): Promise<ApiGatewayWsResult> {
    const { routeKey, connectionId } = event.requestContext;

    try {
      if (routeKey === '$connect') {
        const token = event.queryStringParameters?.['token'];
        const response = await connect(deps, connectionId, token);
        return { statusCode: response.status };
      }

      if (routeKey === '$disconnect') {
        const response = await disconnect(deps, connectionId);
        return { statusCode: response.status };
      }

      // `$default`, and anything else API Gateway might ever route here —
      // release #7, T5's presence heartbeat (FR-3.4) lands on this branch.
      const response = await defaultRoute(deps, connectionId, event.body);
      return { statusCode: response.status };
    } catch (cause) {
      console.error('chat ws entrypoint: unhandled error', cause);
      return { statusCode: 500 };
    }
  };
}
