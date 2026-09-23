import { assertRoutesAreUnambiguous, type HttpApp, type Route } from '@ott/platform/http';
import {
  deleteMember,
  getConversations,
  getMessages,
  patchConversation,
  postConversations,
  postMembers,
  postMessages,
  postOwner,
} from './handlers.js';
import type { ChatDeps } from './types.js';

const routes: readonly Route<ChatDeps>[] = [
  { method: 'post', path: '/conversations', handler: postConversations },
  { method: 'get', path: '/conversations', handler: getConversations },
  { method: 'get', path: '/conversations/:id/messages', handler: getMessages },
  { method: 'post', path: '/conversations/:id/messages', handler: postMessages },
  { method: 'patch', path: '/conversations/:id', handler: patchConversation },
  { method: 'post', path: '/conversations/:id/members', handler: postMembers },
  { method: 'delete', path: '/conversations/:id/members/:userId', handler: deleteMember },
  { method: 'post', path: '/conversations/:id/owner', handler: postOwner },
];

// Checked once, at load: `/conversations/:id/members/:userId` and
// `/conversations/:id/owner` coexist because static segments beat dynamic ones —
// this assertion is what proves that keeps resolving correctly.
assertRoutesAreUnambiguous(routes);

/** Chat's HTTP surface. A transport mounts this; it knows nothing else about the service. */
export const chatApp: HttpApp<ChatDeps> = {
  basePath: '/api/v1',
  routes,
};
