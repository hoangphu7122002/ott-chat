import { ApiGatewayManagementApiClient } from '@aws-sdk/client-apigatewaymanagementapi';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { SNSClient } from '@aws-sdk/client-sns';
import { createMemoryRateCounter, createRateLimiter, resolveRateRules, systemClock } from '@ott/kernel';
import { verifyAccessToken, withWarmup } from '@ott/platform';
import { db } from '@ott/platform/postgres';
import { CHAT_RATE_DEFAULTS } from '@chat/application/rate-rules.js';
import { parseCallsEnabled } from '@chat/domain/call.js';
import { createCallRouteCache } from '@chat/application/relay-call-signal.js';
import { createCallAnswerClaims } from '@chat/adapters/outbound/connections/call-answer-claims.js';
import { createConnectionPoster } from '@chat/adapters/outbound/connections/connection-poster.js';
import { createConnectionRepository } from '@chat/adapters/outbound/connections/connection-repository.js';
import { createEventPublisher } from '@chat/adapters/outbound/events/event-publisher.js';
import { createBlockChecker } from '@chat/adapters/outbound/store/block-checker.js';
import { createEventEnricher } from '@chat/adapters/outbound/store/event-enricher.js';
import { createConversationRepository } from '@chat/adapters/outbound/store/conversation-repository.js';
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
        // FR-14, D-153 — what relaying a call signal adds to typing's two: the
        // conversation (who is the other of the pair) and the block check.
        conversations: createConversationRepository(db),
        blocks: createBlockChecker(db),
        callRoutes: createCallRouteCache(() => Date.now()),
        // BUG-008 — first answer wins, decided by one conditional write so two containers agree.
        callAnswers: createCallAnswerClaims(client),
        // D-153 — the calls kill switch; unset is on.
        callsEnabled: parseCallsEnabled(process.env['CALLS_ENABLED']),
        poster: createConnectionPoster(new ApiGatewayManagementApiClient({ endpoint: wsEndpoint })),
      };

/**
 * E06, D-148 — drops a connection's frames past `chat.wsFrame`. An in-process
 * counter on purpose: a network call per typing frame would cost more than the
 * flood it stops, and one container seeing one connection's frames is the
 * common case on a warm socket.
 */
const frameGuard = createRateLimiter({
  counter: createMemoryRateCounter(),
  clock: systemClock,
  rules: resolveRateRules(CHAT_RATE_DEFAULTS, process.env['RATE_LIMITS']),
});

/**
 * FR-3.10, D-181 — `PresenceChanged` on a person's first connection and last disconnection.
 * Optional at this seam exactly like the HTTP function's bus: `EVENTS_TOPIC_ARN` is set by
 * Terraform (`websocket.tf`) only where the bus exists, and absent means nothing is announced.
 * The enricher reads chat's own database (`DATABASE_URL`, already set for `$connect`'s
 * membership reads) to name the audience.
 */
const eventsTopicArn = process.env['EVENTS_TOPIC_ARN'];
const events =
  eventsTopicArn === undefined || eventsTopicArn.length === 0
    ? {}
    : { events: createEventPublisher(new SNSClient({}), eventsTopicArn, createEventEnricher(db)) };

export const handler = withWarmup(
  createHandler({
    frameGuard,
    ...events,
    connections: createConnectionRepository(client),
    ...typingDeps,
    clock: systemClock,
    verifyAccessToken,
  }),
);
