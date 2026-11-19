import { systemClock } from '@ott/kernel';
import { verifyAccessToken } from '@ott/platform';
import type { Database } from '@ott/platform/postgres';
import type { AnalyticsDeps } from '@analytics/adapters/inbound/http/types.js';
import { createStatisticsReader } from '@analytics/adapters/outbound/store/statistics.js';
import { createIsAdmin } from '@analytics/adapters/outbound/store/is-admin.js';

/**
 * Everything analytics' HTTP entrypoint needs, built from a database. Shared by
 * `lambda.ts` and the container (`tools/api-server`, D-164).
 *
 * `statistics` is supplied here, and this line is the one release #8 nearly
 * shipped without (finding F-15): T1, T2 and T3 each built part of
 * `StatisticsReader`, nobody owned the wiring, and the first deploy answered 501
 * on every endpoint. `createStatisticsReader` assembles the three, and the
 * compiler now checks the result is complete.
 */
export function createAnalyticsDeps(db: Database): AnalyticsDeps {
  return {
    statistics: createStatisticsReader(db),
    clock: systemClock,
    verifyAccessToken,
    isAdmin: createIsAdmin(db),
  };
}
