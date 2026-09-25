import { ApiGatewayManagementApiClient } from '@aws-sdk/client-apigatewaymanagementapi';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { systemClock } from '@ott/kernel';
import { verifyAccessToken } from '@ott/platform';
import { db } from '@ott/platform/postgres';
import { createConnectionPoster } from '@chat/adapters/outbound/connections/connection-poster.js';
import { createConnectionRepository } from '@chat/adapters/outbound/connections/connection-repository.js';
import { createConversationRepository } from '@chat/adapters/outbound/store/conversation-repository.js';
import { createMembershipRepository } from '@chat/adapters/outbound/store/membership-repository.js';
import { createMessageRepository } from '@chat/adapters/outbound/store/message-repository.js';
import { createHandler } from './main.js';

/**
 * What AWS actually invokes. Separate from `main.ts` so the handler factory
 * stays unit-testable with fakes: importing this module opens a database
 * connection and validates the environment, and a test should have to do
 * neither.
 *
 * Everything below runs **once per container, at module load** — not per
 * invocation (AGENTS rule 8).
 */

/**
 * Realtime announcement is **optional at this seam, on purpose**.
 *
 * `WS_ENDPOINT` is set by Terraform only where a WebSocket API exists. Where it
 * is absent — `make dev`, and any environment deployed before release #4 —
 * `announceMessage` receives nothing and does nothing, and `POST /messages`
 * behaves exactly as it did before. A recipient still gets the message on their
 * next history read (FR-3.6), because the socket was never the system of record.
 *
 * That is the whole shape of D-110 expressed in a wiring file: the socket is an
 * optimisation, and an optimisation that cannot be configured must not be able
 * to break the thing it optimises.
 */
const wsEndpoint = process.env['WS_ENDPOINT'];

const realtime =
  wsEndpoint === undefined || wsEndpoint.length === 0
    ? {}
    : {
        connections: createConnectionRepository(DynamoDBDocumentClient.from(new DynamoDBClient({}))),
        poster: createConnectionPoster(new ApiGatewayManagementApiClient({ endpoint: wsEndpoint })),
      };

export const handler = createHandler({
  conversations: createConversationRepository(db),
  memberships: createMembershipRepository(db),
  messages: createMessageRepository(db),
  clock: systemClock,
  verifyAccessToken,
  ...realtime,
});
