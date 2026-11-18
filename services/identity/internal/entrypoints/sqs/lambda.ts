import { systemClock } from '@ott/kernel';
import { db } from '@ott/platform/postgres';
import { createAccountDeletionRepository } from '@identity/adapters/outbound/store/account-deletion-repository.js';
import { createHandler } from './main.js';

/**
 * What AWS actually invokes for the `identity` queue on the event bus (D-147).
 * The pool is built once per container, at module load (AGENTS rule 8).
 */
export const handler = createHandler({
  deletions: createAccountDeletionRepository(db),
  clock: systemClock,
});
