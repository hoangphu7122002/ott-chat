import { assertRoutesAreUnambiguous, requireUuidParams, type HttpApp, type Route } from '@ott/platform/http';
import { deleteContact, getContacts, getMe, getUsers, patchMe, postContacts } from './handlers.js';
import {
  deleteBlock,
  deleteFriend,
  getBlocks,
  getFriendRequests,
  getPeopleSuggestions,
  getUser,
  postAcceptFriendRequest,
  postCancelFriendRequest,
  postDeclineFriendRequest,
  postFriendRequest,
  putBlock,
} from './handlers/people.js';
import { getMeQr, getUserByQr, postMeQrRotate } from './handlers/qr.js';
import { postMeAvatarUploadUrl } from './handlers/avatar.js';
import { postMeCoverUploadUrl } from './handlers/cover.js';
import { getAdminMe } from './handlers/admin.js';
import {
  deleteAdminAdmin,
  getAdminAdmins,
  getRoleAudit,
  postAdminAdmin,
  putAdminRoles,
} from './handlers/admin-admins.js';
import { getAdminUsers, postAdminLock, postAdminUnlock } from './handlers/admin-users.js';
import { postAdminDeletion, postMeDeletion } from './handlers/account-deletion.js';
import type { IdentityDeps } from './types.js';

const uuidRoutes: readonly Route<IdentityDeps>[] = requireUuidParams([
  { method: 'get', path: '/me', handler: getMe },
  { method: 'patch', path: '/me', handler: patchMe },
  { method: 'get', path: '/users', handler: getUsers },
  { method: 'get', path: '/contacts', handler: getContacts },
  { method: 'post', path: '/contacts', handler: postContacts },
  { method: 'delete', path: '/contacts/:id', handler: deleteContact },

  // release #11 B2 — other people: profile, friend requests, blocks (D-120)
  { method: 'get', path: '/users/:id', handler: getUser },
  { method: 'post', path: '/friend-requests', handler: postFriendRequest },
  { method: 'get', path: '/friend-requests', handler: getFriendRequests },
  { method: 'post', path: '/friend-requests/:id/accept', handler: postAcceptFriendRequest },
  { method: 'post', path: '/friend-requests/:id/decline', handler: postDeclineFriendRequest },
  { method: 'post', path: '/friend-requests/:id/cancel', handler: postCancelFriendRequest },
  { method: 'delete', path: '/friends/:userId', handler: deleteFriend },
  { method: 'get', path: '/blocks', handler: getBlocks },
  { method: 'put', path: '/blocks/:userId', handler: putBlock },
  { method: 'delete', path: '/blocks/:userId', handler: deleteBlock },

  // D-160 (FR-1.15) — people you may know: friends of friends, most mutual first.
  { method: 'get', path: '/people/suggestions', handler: getPeopleSuggestions },

  // D-122 — profile avatar upload (FR-1.3). Under /me, so API Gateway needs `/me/{proxy+}`.
  { method: 'post', path: '/me/avatar/upload-url', handler: postMeAvatarUploadUrl },
  // D-167 — profile cover upload (FR-1.3): the same presign, a per-user rule on top.
  { method: 'post', path: '/me/cover/upload-url', handler: postMeCoverUploadUrl },

  // release #13 (D-125) — the admin app asks whether its user is an admin.
  { method: 'get', path: '/admin/me', handler: getAdminMe },

  // release #14 ticket S3 (D-126) — accounts: list, lock, unlock.
  { method: 'get', path: '/admin/users', handler: getAdminUsers },
  { method: 'post', path: '/admin/users/:userId/lock', handler: postAdminLock },
  { method: 'post', path: '/admin/users/:userId/unlock', handler: postAdminUnlock },

  // D-154 (FR-1.13) — who administers the system: list, grant by email, revoke.
  { method: 'get', path: '/admin/admins', handler: getAdminAdmins },
  { method: 'post', path: '/admin/admins', handler: postAdminAdmin },
  { method: 'delete', path: '/admin/admins/:userId', handler: deleteAdminAdmin },
  // D-161 — roles: edit which roles an admin holds; the audit trail of role changes.
  { method: 'put', path: '/admin/admins/:userId/roles', handler: putAdminRoles },
  { method: 'get', path: '/admin/role-audit', handler: getRoleAudit },

  // D-147 (FR-1.10, FR-1.11) — account deletion: the user's own, and an admin's.
  { method: 'post', path: '/me/deletion', handler: postMeDeletion },
  { method: 'post', path: '/admin/users/:userId/deletion', handler: postAdminDeletion },

  // D-175 (FR-1.17) — my friend QR: show it, regenerate it. Under /me, so `/me/{proxy+}` carries them.
  { method: 'get', path: '/me/qr', handler: getMeQr },
  { method: 'post', path: '/me/qr/rotate', handler: postMeQrRotate },
]);

// A token is not a UUID, so this route stays out of `requireUuidParams`; its handler
// checks the token's shape itself and answers a bad one exactly as an unknown one.
// Under /users, so `/users/{proxy+}` carries it; `by-qr` is static, so it never shadows `/users/:id`.
const tokenRoutes: readonly Route<IdentityDeps>[] = [
  { method: 'get', path: '/users/by-qr/:token', handler: getUserByQr },
];

const routes: readonly Route<IdentityDeps>[] = [...uuidRoutes, ...tokenRoutes];

// Checked once, at load: a table that cannot behave predictably fails the
// container's cold start rather than the one request that hits the ambiguity.
assertRoutesAreUnambiguous(routes);

/** Identity's HTTP surface. A transport mounts this; it knows nothing else about the service. */
export const identityApp: HttpApp<IdentityDeps> = {
  basePath: '/api/v1',
  routes,
};
