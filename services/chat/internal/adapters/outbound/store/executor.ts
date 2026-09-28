import type { PgDatabase } from 'drizzle-orm/pg-core';
import type { PostgresJsQueryResultHKT } from 'drizzle-orm/postgres-js';

/**
 * What a store runs its queries on: the pool (`Database`) **or** one open
 * transaction. Both are a `PgDatabase` over postgres.js, so a repository
 * built on either behaves the same, and `transaction-runner.ts` can hand a
 * use case repositories bound to one transaction (D-121) without a second
 * copy of any query.
 */
export type Executor = PgDatabase<PostgresJsQueryResultHKT>;
