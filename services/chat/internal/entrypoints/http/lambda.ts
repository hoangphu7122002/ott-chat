import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { LambdaClient } from '@aws-sdk/client-lambda';
import { SNSClient } from '@aws-sdk/client-sns';
import { SSMClient } from '@aws-sdk/client-ssm';
import { systemClock } from '@ott/kernel';
import { verifyAccessToken, withWarmup } from '@ott/platform';
import { readServiceTokenConfig } from '@ott/platform/http';
import { findTier1Term, TIER_1_BANNED_TERMS } from '@moderation/contract/policy.js';
import { createPostgresRateLimiter, db } from '@ott/platform/postgres';
import { parseCallsEnabled } from '@chat/domain/call.js';
import { createParameterReader } from '@ott/platform/ssm';
import { createIceRelayFromEnv } from '@chat/adapters/outbound/calls/ice-relay.js';
import { CHAT_RATE_DEFAULTS } from '@chat/application/rate-rules.js';
import { createPublicObjectStoreFromConfig } from '@ott/platform/storage';
import { readEditWindowMs } from '@chat/adapters/inbound/http/config.js';
import { createAiHttpClient } from '@chat/adapters/outbound/ai/ai-http-client.js';
import { createConnectionRepository } from '@chat/adapters/outbound/connections/connection-repository.js';
import { createEventEnricher } from '@chat/adapters/outbound/store/event-enricher.js';
import { createEventPublisher } from '@chat/adapters/outbound/events/event-publisher.js';
import { createOutboxRelayTrigger } from '@chat/adapters/outbound/outbox/relay-trigger.js';
import { createMediaSignerFromEnv } from '@chat/adapters/outbound/media/media-signer.js';
import { createBannedTermRepository } from '@chat/adapters/outbound/store/banned-term-repository.js';
import { createCachedBannedTerms } from '@chat/adapters/outbound/store/banned-term-cache.js';
import { createBlockChecker } from '@chat/adapters/outbound/store/block-checker.js';
import { createPresencePrivacyReader } from '@chat/adapters/outbound/store/presence-privacy-reader.js';
import { createFriendshipChecker } from '@chat/adapters/outbound/store/friendship-checker.js';
import { createFriendPresenceReader } from '@chat/adapters/outbound/store/friend-presence-reader.js';
import { createFriendsOnlineSource } from '@chat/application/friends-online-source.js';
import { createCommonGroupsReader } from '@chat/adapters/outbound/store/common-groups-reader.js';
import { createConversationRepository } from '@chat/adapters/outbound/store/conversation-repository.js';
import { createIsAdmin } from '@chat/adapters/outbound/store/is-admin.js';
import { createModerationLog } from '@chat/adapters/outbound/store/moderation-log.js';
import { createModerationReviewRepository } from '@chat/adapters/outbound/store/moderation-review-repository.js';
import { createMembershipRepository } from '@chat/adapters/outbound/store/membership-repository.js';
import { createMessageRepository } from '@chat/adapters/outbound/store/message-repository.js';
import { createLinkPreviewCache } from '@chat/adapters/outbound/store/link-preview-cache.js';
import { createPollRepository } from '@chat/adapters/outbound/store/poll-repository.js';
import { createSafeFetcher } from '@chat/adapters/outbound/link-preview/safe-fetcher.js';
import { createNodeTransport, resolveAll } from '@chat/adapters/outbound/link-preview/node-transport.js';
import { createReactionRepository } from '@chat/adapters/outbound/store/reaction-repository.js';
import { createReadStateRepository } from '@chat/adapters/outbound/store/read-state-repository.js';
import { createConversationPreferenceRepository } from '@chat/adapters/outbound/store/preference-repository.js';
import { createSyncReader } from '@chat/adapters/outbound/store/sync-reader.js';
import { createConversationBrowser } from '@chat/adapters/outbound/store/conversation-browser.js';
import { createTransactionRunner } from '@chat/adapters/outbound/store/transaction-runner.js';
import { createHandler } from './main.js';

/**
 * What AWS actually invokes. Separate from `main.ts` so the handler factory
 * stays unit-testable with fakes: importing this module opens a database
 * connection and validates the environment, and a test should have to do
 * neither.
 *
 * Everything below runs **once per container, at module load** — not per
 * invocation (AGENTS rule 8).
 *
 * A `WS_ENDPOINT`-gated block used to live below, constructing
 * `ConnectionRepository`/`ConnectionPoster` for the socket poster
 * `sendMessage` awaited directly (release #4, T3). Release #5 T1 moved that
 * fan-out off the send path (FR-4.4) — see `application/send-message.ts` —
 * so this entrypoint no longer needs either; the `EVENTS_TOPIC_ARN` block
 * below is that block's replacement, not an addition beside it. Release #5
 * T7 finished the cleanup: `ConnectionPoster` and `announceMessage` moved to
 * `services/realtime`, so `ChatDeps` no longer declared them — until release
 * #7, T5 below, for presence rather than delivery.
 */

/**
 * Release #7, T5 — presence by pull (D-10, FR-3.4). The same `ott-connections`
 * table `chat-ws`'s own copy of this adapter registers into
 * (`entrypoints/ws/lambda.ts`), read here for `GET /presence/:userId`.
 * Unconditional, not env-gated like `events` below: `CONNECTIONS_TABLE` has a
 * working default (`ott-connections`) the same way `entrypoints/ws/lambda.ts`
 * relies on, so there is no "environment without it" state to guard against.
 */
const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));

/**
 * Publishing is **optional at this seam, on purpose**.
 *
 * `EVENTS_TOPIC_ARN` is set by Terraform only where the event bus exists
 * (release #5, T5). Where it is absent — `make dev`, and any environment
 * deployed before release #5 — `sendMessage` receives nothing and publishes
 * nothing, and `POST /messages` behaves exactly as it did before. Same shape
 * as `WS_ENDPOINT` above it used to be: an environment without a bus must not
 * be able to break the thing publishing to the bus optimises.
 */
const eventsTopicArn = process.env['EVENTS_TOPIC_ARN'];

const events =
  eventsTopicArn === undefined || eventsTopicArn.length === 0
    ? {}
    : { events: createEventPublisher(new SNSClient({}), eventsTopicArn, createEventEnricher(db)) };

/**
 * D-145 — after a conversation change commits, wake the outbox relay instead of
 * leaving its event to the hourly poll. `OUTBOX_RELAY_FUNCTION_NAME` is set by
 * Terraform (`outbox.tf`) together with `lambda:InvokeFunction` on that one
 * function; absent — `make dev`, tests — nothing is woken. A failed wake is
 * logged once and costs lateness only: the event is already in `chat.outbox`.
 *
 * The ws and sqs functions run no command that updates `chat.conversations`
 * (the outbox trigger ignores the summary columns a message send touches), so
 * neither is given this.
 */
const outboxRelayFunction = process.env['OUTBOX_RELAY_FUNCTION_NAME'];
const outboxRelay =
  outboxRelayFunction === undefined || outboxRelayFunction.length === 0
    ? {}
    : { outboxRelay: createOutboxRelayTrigger(new LambdaClient({}), outboxRelayFunction) };

/**
 * D-115 — the secret `moderation` presents when it asks chat to retract a
 * violating message (FR-7.2). Optional at this seam for the same reason
 * `EVENTS_TOPIC_ARN` is: `make dev` has no service callers and must keep
 * working without it.
 *
 * Absent does **not** mean "skip the check" — `checkServiceToken` treats a
 * presented token under an unconfigured environment as invalid, so an
 * environment that was never given the secret rejects a caller claiming to be
 * a service rather than believing it.
 */
const serviceTokenConfig = readServiceTokenConfig(process.env);
const serviceToken = serviceTokenConfig === undefined ? {} : { serviceToken: serviceTokenConfig };

const aiApiBaseUrl = process.env['AI_API_BASE_URL'];
const aiText =
  aiApiBaseUrl === undefined || aiApiBaseUrl.length === 0 || serviceTokenConfig === undefined
    ? {}
    : { aiText: createAiHttpClient({ baseUrl: aiApiBaseUrl, serviceToken: serviceTokenConfig.token }) };

// ─── release #6: media (FR-5.2 … FR-5.4, D-50, D-53, NFR-8) ────────────────
//
// Same shape as `EVENTS_TOPIC_ARN` above: all four variables are set only
// where T4's Terraform has applied. Absent means `media` is simply not on
// `ChatDeps`, and the two routes answer exactly as they do today (a 501
// naming the release) — which is what lets this merge before T4 runs.
//
// `MEDIA_CF_PRIVATE_KEY_B64` is base64, never a raw PEM. An asymmetric
// private key's `-----BEGIN…-----` form depends on its newlines, and an
// environment variable is the least reliable carrier for exactly those
// bytes: a shell, a `.env` file and SSM's own `put-parameter` each collapse
// or escape them differently, and more than one of those turns a valid key
// into one OpenSSL calls unsupported (`ERR_OSSL_UNSUPPORTED`) with nothing
// in the message pointing at "count the newlines". Base64 has none of that —
// it is one line, and it decodes back to the exact bytes that were encoded,
// on every carrier above without exception.
const mediaBucket = process.env['MEDIA_BUCKET'];
const mediaCdnDomain = process.env['MEDIA_CDN_DOMAIN'];
const mediaKeyPairId = process.env['MEDIA_CF_KEY_PAIR_ID'];
const mediaPrivateKeyB64 = process.env['MEDIA_CF_PRIVATE_KEY_B64'];

const media =
  mediaBucket === undefined ||
  mediaCdnDomain === undefined ||
  mediaKeyPairId === undefined ||
  mediaPrivateKeyB64 === undefined
    ? {}
    : {
        media: createMediaSignerFromEnv({
          bucket: mediaBucket,
          cdnDomain: mediaCdnDomain,
          keyPairId: mediaKeyPairId,
          privateKey: Buffer.from(mediaPrivateKeyB64, 'base64').toString('utf8'),
        }),
      };
// ─── release #11: group avatars (FR-2.6, D-122) ─────────────────────────────
//
// Same gate as media above: `AVATAR_PUBLIC_BASE_URL` is set by Terraform
// (`media.tf`, `avatar_lambda_environment`) only where the unsigned
// `/avatars/*` behaviour exists. Absent, `avatars` is not on `ChatDeps`.
const avatarPublicBaseUrl = process.env['AVATAR_PUBLIC_BASE_URL'];
const avatars =
  mediaBucket === undefined || avatarPublicBaseUrl === undefined
    ? {}
    : {
        avatars: createPublicObjectStoreFromConfig({
          bucket: mediaBucket,
          publicBaseUrl: avatarPublicBaseUrl,
        }),
      };

/**
 * D-116 tier 1 — the synchronous content check, run before a message is
 * stored so a rejected one is never delivered at all.
 *
 * `@moderation/contract/policy.js`, never `@moderation/internal/...` — rule 4
 * allows a service to read another's `contract/` and nothing else, and this is
 * the one thing moderation publishes for others to run. It is a pure function:
 * no I/O, no failure mode, nothing for `chat` to be unavailable because of.
 *
 * Note what is *not* imported: moderation's use case, its queue, its repository
 * or its name in any use case. `sendMessage` sees a `ContentPolicy` port and
 * does not know who supplies it. The asynchronous half is still entirely on the
 * far side of the bus, which is the property release #5 bought and this must
 * not spend.
 */
const policy = { check: findTier1Term };

/**
 * D-187 — the admin's banned terms, enforced inline next to `policy` and read through a 60 s
 * in-process cache. Built here, once per container, so the cache outlives a request; a failed
 * read is logged and lets the message through. The same object serves `/admin/moderation/terms`,
 * so an edit on this instance takes effect on it at once.
 */
const bannedTerms = createCachedBannedTerms(createBannedTermRepository(db), { nowMs: Date.now });

/**
 * E06, FR-11.1, D-148 — the per-user limiter, counting in `chat.rate_counters`.
 * Rules are `CHAT_RATE_DEFAULTS` overridden by `RATE_LIMITS`, which Terraform sets
 * from `terraform/config/limits`. Fails open if the table is unreachable.
 */
const limiter = createPostgresRateLimiter({ db, schema: 'chat', defaults: CHAT_RATE_DEFAULTS });

// FR-5.12, D-149 — absent means the contract's fifteen minutes.
const editWindowMs = readEditWindowMs(process.env);

// FR-14.3, D-153 — Cloudflare TURN, a static TURN, or neither (STUN only), by environment.
// Deployed, the key id and token come from SSM (4 KB environment limit, D-153): a pointer in the
// environment, values read and cached per container. `make dev` sets the two variables directly.
const iceRelay = createIceRelayFromEnv(process.env, undefined, createParameterReader(new SSMClient({})));

// D-153 — the calls kill switch. Unset is on; Terraform sets it explicitly (`terraform/live/dev/calls.tf`).
const callsEnabled = parseCallsEnabled(process.env['CALLS_ENABLED']);

export const handler = withWarmup(
  createHandler({
    limiter,
    iceRelay,
    callsEnabled,
    conversations: createConversationRepository(db),
    memberships: createMembershipRepository(db),
    messages: createMessageRepository(db),
    // D-121 — a group change and its system message, one transaction.
    transaction: createTransactionRunner(db),
    // Release #7 — `chat.reactions` already exists in every environment
    // (no migration this ticket, see the ticket body), so unlike `events`
    // above this needs no env-var gate: it is always wired.
    reactions: createReactionRepository(db),
    // FR-5.17 — polls: tables in chat's own schema, so always wired (no env-var gate).
    polls: createPollRepository(db),
    // FR-5.16 — the SSRF-safe fetcher runs in this same Lambda (no VPC, no NAT: AGENTS rule 1),
    // and its cache is a table in chat's database. No new resource.
    linkFetcher: createSafeFetcher({ resolve: resolveAll, transport: createNodeTransport() }),
    linkCache: createLinkPreviewCache(db),
    readState: createReadStateRepository(db),
    // Chat extras — the caller's own pin and mute, columns on their membership row.
    preferences: createConversationPreferenceRepository(db),
    // D-120 — `chat.blocks`, chat's copy (D-129), read at send time. Absent fails closed.
    blocks: createBlockChecker(db),
    // D-173 — `chat.users`, chat's copy of the profile's privacy flags. Absent fails closed.
    presencePrivacy: createPresencePrivacyReader(db),
    // D-159 — `chat.friendships`, chat's copy of friend_requests. Absent fails closed.
    friends: createFriendshipChecker(db),
    commonGroups: createCommonGroupsReader(db),
    sync: createSyncReader(db),
    // D-123 — gallery and search, plain reads of chat.messages.
    browse: createConversationBrowser(db),
    // T5, presence by pull (D-10): reads `lastHeartbeat` off the same
    // `connections` table chat-ws writes. Not a poster — nothing here sends.
    connections: createConnectionRepository(dynamo),
    // FR-3.10, D-181 — friends online: the friend list (60 s) and "who is connected" (15 s) are
    // cached in this container, so the source is built here once and not per request (D-182).
    friendsOnline: createFriendsOnlineSource({
      friends: createFriendPresenceReader(db),
      connections: createConnectionRepository(dynamo),
      clock: systemClock,
    }),
    // D-125 / D-126 — the admin gate and the moderation log.
    isAdmin: createIsAdmin(db),
    moderationLog: createModerationLog(db),
    moderationReviews: createModerationReviewRepository(db),
    clock: systemClock,
    newId: randomUUID,
    verifyAccessToken,
    ...(editWindowMs === undefined ? {} : { editWindowMs }),
    ...events,
    ...outboxRelay,
    ...serviceToken,
    ...aiText,
    ...media,
    ...avatars,
    policy,
    bannedTerms,
    builtInBannedTerms: TIER_1_BANNED_TERMS,
  }),
);
