import { systemClock } from '@ott/kernel';
import { verifyAccessToken } from '@ott/platform';
import { createHandler } from './main.js';

/**
 * What AWS actually invokes. Separate from `main.ts` so the handler factory
 * stays unit-testable with fakes: importing this module validates the
 * environment (`verifyAccessToken` reads the JWT secret), and a test should
 * not have to.
 *
 * No database pool here yet — unlike `entrypoints/sqs/lambda.ts`, which
 * already opens one for `AnalyticsWriter`. `statistics` stays undefined
 * (`AnalyticsDeps.statistics` is optional, `services/analytics/internal/
 * adapters/inbound/http/types.ts`) until T1/T2/T3 wire a real
 * `StatisticsReader` adapter; every route answers 501 either way (T0), so a
 * pool opened only to sit unused would be the thing AGENTS rule 8 exists to
 * prevent, not honour.
 *
 * Everything below runs **once per container, at module load** — not per
 * invocation (AGENTS rule 8).
 */
export const handler = createHandler({
  clock: systemClock,
  verifyAccessToken,
});
