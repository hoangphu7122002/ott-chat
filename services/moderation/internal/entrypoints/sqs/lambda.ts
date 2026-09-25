import { db } from '@ott/platform/postgres';
import { createProcessedEventsRepository } from '@moderation/adapters/outbound/store/processed-events-repository.js';
import { createHttpRetractionClient } from '@moderation/adapters/outbound/http/retraction-client.js';
import { createHandler } from './main.js';

/**
 * What AWS actually invokes for the moderation SQS queue. Separate from
 * `main.ts` so the handler factory stays unit-testable with fakes —
 * importing this module opens a database connection and reads the
 * environment, and a test should have to do neither.
 *
 * Everything below runs **once per container, at module load** — not per
 * invocation (AGENTS rule 8): the pool and the HTTP client are built once,
 * the same reasoning as every other Lambda entrypoint in this repo.
 *
 * `CHAT_API_BASE_URL` — chat's own API Gateway base URL. There is no
 * service-to-service auth mechanism in this repo yet, so this call carries
 * none; see the follow-up ticket linked from the PR that added this file.
 */
const CHAT_API_BASE_URL = process.env['CHAT_API_BASE_URL'];
if (CHAT_API_BASE_URL === undefined || CHAT_API_BASE_URL.length === 0) {
  throw new Error('CHAT_API_BASE_URL is required');
}

export const handler = createHandler({
  processedEvents: createProcessedEventsRepository(db),
  retraction: createHttpRetractionClient({ baseUrl: CHAT_API_BASE_URL }),
});
