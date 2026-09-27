import { assertRoutesAreUnambiguous, requireUuidParams, type HttpApp, type Route } from '@ott/platform/http';
import { deleteContact, getContacts, getMe, getUsers, patchMe, postContacts } from './handlers.js';
import type { IdentityDeps } from './types.js';

const routes: readonly Route<IdentityDeps>[] = requireUuidParams([
  { method: 'get', path: '/me', handler: getMe },
  { method: 'patch', path: '/me', handler: patchMe },
  { method: 'get', path: '/users', handler: getUsers },
  { method: 'get', path: '/contacts', handler: getContacts },
  { method: 'post', path: '/contacts', handler: postContacts },
  { method: 'delete', path: '/contacts/:id', handler: deleteContact },
]);

// Checked once, at load: a table that cannot behave predictably fails the
// container's cold start rather than the one request that hits the ambiguity.
assertRoutesAreUnambiguous(routes);

/** Identity's HTTP surface. A transport mounts this; it knows nothing else about the service. */
export const identityApp: HttpApp<IdentityDeps> = {
  basePath: '/api/v1',
  routes,
};
