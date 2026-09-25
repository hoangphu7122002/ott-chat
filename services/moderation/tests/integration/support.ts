import { uuidv7 } from '@ott/kernel';
import { db, sql } from '@ott/platform/postgres';

export { db, sql };

/**
 * A fresh handler name per test (D-90): `processed_events` is shared across
 * every consumer this system will ever have, so a literal `'moderation'`
 * would let two tests running in parallel (`fileParallelism: true`) collide
 * on the same `(eventId, handler)` row.
 */
export const testHandlerName = (): string => `moderation-test-${uuidv7()}`;
