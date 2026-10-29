import { db, sql } from '@ott/platform/postgres';

// Nothing to seed: this service reads no other service's tables (D-129).
export { db, sql };
