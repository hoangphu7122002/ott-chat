import { systemClock } from '@ott/kernel';
import { db } from '@ott/platform/postgres';
import { createConversationMembership } from '@notification/adapters/outbound/store/conversation-membership.js';
import { createEventStore } from '@notification/adapters/outbound/store/event-store.js';
import { createNotificationRepository } from '@notification/adapters/outbound/store/notification-repository.js';
import { createHandler } from './main.js';

/**
 * What AWS actually invokes: the SQS trigger for the `notification` queue
 * (T5's infra). Separate from `main.ts` so the handler factory stays
 * unit-testable with fakes — importing this module opens a database
 * connection, and a test should not have to.
 *
 * `db` is built once per container, at module load, not per invocation
 * (AGENTS rule 8) — see `platform/src/postgres/client.ts` for why `max: 1`
 * is not optional under Supavisor's transaction-mode pooler.
 *
 * No AWS client is constructed here: unlike `chat-ws`'s `PostToConnection`,
 * an SQS-triggered Lambda receives its batch as the invocation event —
 * there is nothing to call SQS *for* in this handler.
 */
export const handler = createHandler({
  events: createEventStore(db),
  membership: createConversationMembership(db),
  notifications: createNotificationRepository(db),
  clock: systemClock,
});
