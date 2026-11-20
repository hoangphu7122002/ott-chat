import { ApiGatewayManagementApiClient } from '@aws-sdk/client-apigatewaymanagementapi';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { systemClock } from '@ott/kernel';
import { db } from '@ott/platform/postgres';
import { createOnlineConnectionsSource } from '@realtime/application/online-connections-source.js';
import { createConnectionPoster } from '@realtime/adapters/outbound/connections/connection-poster.js';
import { createConnectionRepository } from '@realtime/adapters/outbound/connections/connection-repository.js';
import { createPresenceConnections } from '@realtime/adapters/outbound/connections/presence-connections.js';
import { createEventStore } from '@realtime/adapters/outbound/store/event-store.js';
import { createHandler } from './main.js';

/**
 * What AWS actually invokes: the SQS trigger for the `realtime` queue
 * (T7's infra, `terraform/live/dev/event-bus.tf`). Separate from `main.ts`
 * so the handler factory stays unit-testable with fakes — importing this
 * module opens a database connection and builds AWS clients, and a test
 * should not have to do either.
 *
 * Everything below is built once per container, at module load, not per
 * invocation (AGENTS rule 8) — see `platform/src/postgres/client.ts` for why
 * `max: 1` is not optional under Supavisor's transaction-mode pooler, and
 * `chat`'s own `entrypoints/ws/lambda.ts` for the same rule applied to a
 * DynamoDB client.
 *
 * `WS_ENDPOINT` is the chat-ws API's management URL (`https://…`, derived
 * from its `wss://` one — see `terraform/live/dev/websocket.tf`'s
 * `realtime_environment`), the one thing this client needs that a plain
 * `new ApiGatewayManagementApiClient({})` cannot infer on its own: unlike a
 * regular AWS service, "which API" is per-deployment, not a fixed regional
 * endpoint.
 */
const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const wsEndpoint = process.env['WS_ENDPOINT'];
const apiGateway = new ApiGatewayManagementApiClient(
  wsEndpoint === undefined ? {} : { endpoint: wsEndpoint },
);

/**
 * FR-3.10, D-181, D-182 — presence pushes. The cache of "who is connected" is built here, once per
 * container, so a burst of presence events shares one read of the connections table.
 */
const presenceConnections = createPresenceConnections(dynamo);

export const handler = createHandler({
  events: createEventStore(db),
  connections: createConnectionRepository(dynamo),
  poster: createConnectionPoster(apiGateway),
  presence: {
    connections: presenceConnections,
    online: createOnlineConnectionsSource({ connections: presenceConnections, clock: systemClock }),
    clock: systemClock,
    sleeper: { sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) },
  },
});
