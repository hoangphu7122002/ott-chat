import { ApiGatewayManagementApiClient } from '@aws-sdk/client-apigatewaymanagementapi';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { systemClock } from '@ott/kernel';
import { verifyAccessToken } from '@ott/platform';
import { db } from '@ott/platform/postgres';
import { createConnectionPoster } from '@chat/adapters/outbound/connections/connection-poster.js';
import { createConnectionRepository } from '@chat/adapters/outbound/connections/connection-repository.js';
import { createMembershipRepository } from '@chat/adapters/outbound/store/membership-repository.js';
import { createHandler } from './main.js';

/**
 * What API Gateway actually invokes for `$connect`, `$disconnect` and
 * `$default`. Separate from `main.ts` so the handler factory stays
 * unit-testable with fakes — importing this module builds an AWS client and
 * validates the environment, and a test should have to do neither.
 *
 * Built once per container, at module load, not per invocation (AGENTS rule 8).
 * A DynamoDB client created inside the handler would re-resolve credentials on
 * every socket event, and a socket is the one place events arrive in bursts.
 *
 * `@aws-sdk/*` is left out of the bundle (see scripts/bundle-service.sh): the
 * Node 22 runtime already provides it, and shipping a copy adds megabytes to a
 * cold start for nothing.
 */
const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

/**
 * Release #7, T6. The management endpoint is the socket's own `wss://` URL
 * with an `https://` scheme — the client cannot infer it, because unlike every
 * other AWS service this one is addressed per-API rather than per-region.
 * Absent means no typing relay: `memberships`/`poster` stay off `ChatWsDeps`
 * and `$default` answers 200 having done nothing, which is this environment's
 * behaviour before T6 existed.
 */
const wsEndpoint = process.env['WS_ENDPOINT'];
const typingDeps =
  wsEndpoint === undefined
    ? {}
    : {
        memberships: createMembershipRepository(db),
        poster: createConnectionPoster(new ApiGatewayManagementApiClient({ endpoint: wsEndpoint })),
      };

export const handler = createHandler({
  connections: createConnectionRepository(client),
  ...typingDeps,
  clock: systemClock,
  verifyAccessToken,
});
