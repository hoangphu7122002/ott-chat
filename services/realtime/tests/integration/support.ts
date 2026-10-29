import { db, sql } from '@ott/platform/postgres';

// `realtime` reads no other service's tables (D-129) — its only Postgres
// dependency is `public.processed_events`, so there is nothing to seed here.
export { db, sql };
