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
 * `CHAT_API_BASE_URL` is **CloudFront**, not chat's API Gateway: chat rejects
 * anything that did not come through the edge (D-99), and CloudFront adds that
 * header itself. `SERVICE_TOKEN` is how chat then knows *who* is calling
 * (D-115).
 *
 * Both are required rather than optional, and the throw below is deliberate:
 * this consumer exists to retract, and a consumer that cannot retract should
 * fail loudly at init rather than quietly scan messages and do nothing about
 * what it finds.
 *
 * ⚠️ That throw is also how this function spent its first release dead —
 * Terraform never passed `CHAT_API_BASE_URL`, so every invocation failed at
 * module load, every message exhausted its four deliveries, and the only
 * evidence was a DLQ nobody was reading. The variables are set in
 * `terraform/live/dev/event-bus.tf`; if you add another required one here,
 * add it there in the same commit.
 */
const CHAT_API_BASE_URL = process.env['CHAT_API_BASE_URL'];
if (CHAT_API_BASE_URL === undefined || CHAT_API_BASE_URL.length === 0) {
  throw new Error('CHAT_API_BASE_URL is required');
}

const SERVICE_TOKEN = process.env['SERVICE_TOKEN'];
if (SERVICE_TOKEN === undefined || SERVICE_TOKEN.length === 0) {
  throw new Error('SERVICE_TOKEN is required');
}

export const handler = createHandler({
  processedEvents: createProcessedEventsRepository(db),
  retraction: createHttpRetractionClient({
    baseUrl: CHAT_API_BASE_URL,
    serviceToken: SERVICE_TOKEN,
  }),
});
