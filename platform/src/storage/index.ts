// Object storage plumbing, reached at `@ott/platform/storage` rather than the
// package root for the same reason `@ott/platform/postgres` is: the root loads
// config.ts, which validates the environment at import.
export * from './public-object-store.js';
export * from './object-purger.js';
