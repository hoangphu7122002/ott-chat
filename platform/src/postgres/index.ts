// Postgres plumbing, deliberately NOT re-exported from the package root: importing
// `@ott/platform` loads config.ts, which validates the environment at module load and
// throws when a variable is missing. A pure error-mapping function has no business
// requiring DATABASE_URL to be set, so it is reached at `@ott/platform/postgres`.
export * from './client.js';
export * from './errors.js';
export * from './outbox.js';
export * from './rate-counter.js';
