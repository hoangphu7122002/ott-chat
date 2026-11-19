import { db } from '@ott/platform/postgres';
import { createAnalyticsDeps } from './deps.js';
import { createHandler } from './main.js';

/**
 * What AWS actually invokes. Separate from `main.ts` so the handler factory
 * stays unit-testable with fakes: importing this module validates the
 * environment (`verifyAccessToken` reads the JWT secret), and a test should
 * not have to.
 *
 * The wiring is `createAnalyticsDeps` (`deps.ts`), shared with the container.
 * Everything runs **once per container, at module load** - not per invocation
 * (AGENTS rule 8).
 */
export const handler = createHandler(createAnalyticsDeps(db));
