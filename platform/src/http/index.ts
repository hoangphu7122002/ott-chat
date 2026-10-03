// The HTTP adapter kit, shared by every service. Reached at `@ott/platform/http`
// rather than from the package root, so importing it does not load the config
// module, which validates the environment at load and throws when it is absent.
export * from './types.js';
export * from './origin.js';
export * from './service-token.js';
export * from './respond.js';
export * from './authenticate.js';
export * from './authenticate-admin.js';
export * from './router.js';
export * from './validate.js';
export * from './handle.js';
