import { db } from '@ott/platform/postgres';
import { createAnalyticsWriter } from '@analytics/adapters/outbound/store/analytics-writer.js';
import { createDirectoryWriter } from '@analytics/adapters/outbound/store/directory-writer.js';
import { createHandler } from './main.js';

/**
 * What AWS actually invokes. Separate from `main.ts` so the handler factory
 * stays unit-testable with fakes: importing this module opens a database
 * connection, and a test should not have to.
 *
 * Runs once per container, at module load — not per invocation (AGENTS rule
 * 8). A pool opened inside the handler would open a new one on every
 * invocation and exhaust the database under load.
 */
export const handler = createHandler({
  analytics: createAnalyticsWriter(db),
  directory: createDirectoryWriter(db),
});
