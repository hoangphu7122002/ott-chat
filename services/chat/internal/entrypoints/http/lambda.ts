import { createChatDeps } from './deps.js';
import { db } from '@ott/platform/postgres';
import { createHandler } from './main.js';

/**
 * What AWS actually invokes. Separate from `main.ts` so the handler factory
 * stays unit-testable with fakes: importing this module opens a database
 * connection and validates the environment, and a test should have to do
 * neither.
 *
 * The wiring itself is `createChatDeps` (`deps.ts`), shared with the container
 * (`tools/api-server`). It runs **once per container, at module load** - not per
 * invocation (AGENTS rule 8).
 */
export const handler = createHandler(createChatDeps(db, process.env));
