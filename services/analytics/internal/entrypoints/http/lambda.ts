import { systemClock } from '@ott/kernel';
import { verifyAccessToken } from '@ott/platform';
import { db } from '@ott/platform/postgres';
import { createStatisticsReader } from '@analytics/adapters/outbound/store/statistics.js';
import { createIsAdmin } from '@analytics/adapters/outbound/store/is-admin.js';
import { createHandler } from './main.js';

/**
 * What AWS actually invokes. Separate from `main.ts` so the handler factory
 * stays unit-testable with fakes: importing this module validates the
 * environment (`verifyAccessToken` reads the JWT secret), and a test should
 * not have to.
 *
 * `statistics` is supplied here, and this line is the one release #8 nearly
 * shipped without. T1, T2 and T3 each built a working adapter for part of
 * `StatisticsReader`; this file belonged to T5, whose docstring said the
 * wiring was "until T1/T2/T3" — so no ticket owned it, and the first deploy
 * answered 501 on all six endpoints with every unit test green and every
 * architecture rule firing. Finding F-15's mechanism, fourth instance.
 *
 * `createStatisticsReader` (`adapters/outbound/store/statistics.ts`) is what
 * assembles the three, and the compiler now checks the result is complete.
 *
 * Everything below runs **once per container, at module load** — not per
 * invocation (AGENTS rule 8).
 */
export const handler = createHandler({
  statistics: createStatisticsReader(db),
  clock: systemClock,
  verifyAccessToken,
  isAdmin: createIsAdmin(db),
});
