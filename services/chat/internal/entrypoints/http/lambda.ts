import { SNSClient } from '@aws-sdk/client-sns';
import { systemClock } from '@ott/kernel';
import { verifyAccessToken } from '@ott/platform';
import { readServiceTokenConfig } from '@ott/platform/http';
import { findTier1Term } from '@moderation/contract/policy.js';
import { db } from '@ott/platform/postgres';
import { createEventPublisher } from '@chat/adapters/outbound/events/event-publisher.js';
import { createConversationRepository } from '@chat/adapters/outbound/store/conversation-repository.js';
import { createMembershipRepository } from '@chat/adapters/outbound/store/membership-repository.js';
import { createMessageRepository } from '@chat/adapters/outbound/store/message-repository.js';
import { createReactionRepository } from '@chat/adapters/outbound/store/reaction-repository.js';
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
 * `services/realtime`, so `ChatDeps` no longer even declares them.
 */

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
    : { events: createEventPublisher(new SNSClient({}), eventsTopicArn) };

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

export const handler = createHandler({
  conversations: createConversationRepository(db),
  memberships: createMembershipRepository(db),
  messages: createMessageRepository(db),
  // Release #7 — `chat.reactions` already exists in every environment
  // (no migration this ticket, see the ticket body), so unlike `events`
  // above this needs no env-var gate: it is always wired.
  reactions: createReactionRepository(db),
  clock: systemClock,
  verifyAccessToken,
  ...events,
  ...serviceToken,
  policy,
});
