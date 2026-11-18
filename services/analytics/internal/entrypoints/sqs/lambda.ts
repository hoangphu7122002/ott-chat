import { systemClock } from '@ott/kernel';
import { createTopicPublisherFromArn } from '@ott/platform/events';
import { db } from '@ott/platform/postgres';
import { createAccountErasure } from '@analytics/adapters/outbound/store/account-erasure.js';
import { createAnalyticsWriter } from '@analytics/adapters/outbound/store/analytics-writer.js';
import { createDirectoryWriter } from '@analytics/adapters/outbound/store/directory-writer.js';
import { createHandler } from './main.js';

/**
 * What AWS actually invokes. Separate from `main.ts` so the handler factory
 * stays unit-testable with fakes: importing this module opens a database
 * connection, and a test should have to do neither.
 *
 * Runs once per container, at module load — not per invocation (AGENTS rule
 * 8). A pool opened inside the handler would open a new one on every
 * invocation and exhaust the database under load.
 *
 * D-147: `EVENTS_TOPIC_ARN` is required — an account-deletion step is reported
 * back to identity through the bus. Without it every such record would erase
 * and then fail, so the function fails at cold start instead.
 */
const topicArn = process.env['EVENTS_TOPIC_ARN'];
if (topicArn === undefined || topicArn === '') throw new Error('EVENTS_TOPIC_ARN is not set');

const reports = createTopicPublisherFromArn(topicArn);

export const handler = createHandler({
  analytics: createAnalyticsWriter(db),
  directory: createDirectoryWriter(db),
  deletion: {
    erasure: createAccountErasure(db),
    reporter: { report: (event) => reports.publish(event) },
    clock: systemClock,
  },
});
