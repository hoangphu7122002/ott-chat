import { systemClock } from '@ott/kernel';
import { createTopicPublisherFromArn } from '@ott/platform/events';
import { db } from '@ott/platform/postgres';
import { createAccountErasure } from '@notification/adapters/outbound/store/account-erasure.js';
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
 * D-147: `EVENTS_TOPIC_ARN` is required — an account-deletion step is reported
 * back to identity through the bus. Without it every such record would erase
 * and then fail, so the function fails at cold start instead.
 */
const topicArn = process.env['EVENTS_TOPIC_ARN'];
if (topicArn === undefined || topicArn === '') throw new Error('EVENTS_TOPIC_ARN is not set');

const reports = createTopicPublisherFromArn(topicArn);

export const handler = createHandler({
  events: createEventStore(db),
  notifications: createNotificationRepository(db),
  clock: systemClock,
  deletion: {
    erasure: createAccountErasure(db),
    reporter: { report: (event) => reports.publish(event) },
    clock: systemClock,
  },
});
