import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { systemClock } from '@ott/kernel';
import { verifyAccessToken } from '@ott/platform';
import { createConnectionRepository } from '@chat/adapters/outbound/connections/connection-repository.js';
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

export const handler = createHandler({
  connections: createConnectionRepository(client),
  clock: systemClock,
  verifyAccessToken,
});
