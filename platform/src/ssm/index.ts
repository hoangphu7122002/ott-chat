// SSM Parameter Store plumbing, reached at `@ott/platform/ssm` rather than the
// package root for the same reason `@ott/platform/storage` is: the root loads
// config.ts, which validates the environment at import.
export * from './parameter-reader.js';
