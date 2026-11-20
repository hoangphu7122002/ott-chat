import { getConversationMedia, getMessageSearch } from './handlers/browse.js';
import { postConversationAvatarUploadUrl } from './handlers/avatar.js';
import { getMediaViewUrl, postMediaUploadUrl } from './handlers/media.js';
import { patchMessageBody } from './handlers/edit.js';
import {
  deleteConversation,
  deletePin,
  getPin,
  postForwardMessage,
  putPin,
  putPreferences,
} from './handlers/extras.js';
import { getCallIceServers, getCallsStatus, postCallLog } from './handlers/calls.js';
import {
  deleteGroupInvite,
  getGroupInviteState,
  postGroupInvite,
  postJoinByInvite,
} from './handlers/group-invite.js';
import { postLinkPreview } from './handlers/link-preview.js';
import { postPollClose, putPollVotes } from './handlers/polls.js';
import { getFriendsOnline, getPresence } from './handlers/presence.js';
import { deleteReaction, putReaction } from './handlers/reactions.js';
import { patchMessage } from './handlers/retraction.js';
import { putDeliveredPosition, putReadPosition } from './handlers/read-state.js';
import { getSync } from './handlers/sync.js';
import { assertRoutesAreUnambiguous, requireUuidParams, type HttpApp, type Route } from '@ott/platform/http';
import {
  deleteMember,
  getConversations,
  getMembers,
  getMessages,
  patchConversation,
  postConversations,
  postMembers,
  postMessages,
  postOwner,
} from './handlers.js';
import { getAdminModeration, putModerationReview } from './handlers/admin-moderation.js';
import {
  deleteBannedTerm,
  getBannedTerms,
  postBannedTerm,
  putBannedTerm,
} from './handlers/admin-banned-terms.js';
import { postAiAsk, postAiSummarize, postAiTranslate } from './handlers/ai.js';
import type { ChatDeps } from './types.js';

const uuidRoutes: readonly Route<ChatDeps>[] = requireUuidParams([
  { method: 'post', path: '/conversations', handler: postConversations },
  { method: 'get', path: '/conversations', handler: getConversations },
  { method: 'get', path: '/conversations/:id/messages', handler: getMessages },
  { method: 'post', path: '/conversations/:id/messages', handler: postMessages },
  { method: 'patch', path: '/conversations/:id', handler: patchConversation },
  // FR-5.6 (retract your own) and FR-7.2 (moderation retracts a violating one) — one route, two kinds of caller.
  { method: 'patch', path: '/conversations/:id/messages/:messageId', handler: patchMessage },
  // FR-5.12 — the sender edits the text of their own message. A separate path from the retraction above.
  { method: 'patch', path: '/conversations/:id/messages/:messageId/body', handler: patchMessageBody },
  { method: 'get', path: '/conversations/:id/members', handler: getMembers },
  { method: 'post', path: '/conversations/:id/members', handler: postMembers },
  { method: 'delete', path: '/conversations/:id/members/:userId', handler: deleteMember },
  { method: 'post', path: '/conversations/:id/owner', handler: postOwner },

  // release #7, T5 — presence by pull (FR-3.4, D-10). Not declared by the seam
  // ticket like the block below: T5 owns both the route and its
  // implementation, so there is no 501 stub for another release to fill in.
  // Not conversation-scoped — see `handlers/presence.ts`.
  { method: 'get', path: '/presence/:userId', handler: getPresence },
  // FR-3.10, D-181 — the caller's own friends who are online. A static segment beats `:userId`
  // (`matchRoute` tries static before dynamic), so "friends" is never read as a user id.
  { method: 'get', path: '/presence/friends', handler: getFriendsOnline },

  // FR-9.3, D-19 — delta sync after being offline. Its own noun: it spans
  // every conversation the caller is in, not one of them.
  { method: 'get', path: '/sync', handler: getSync },

  // ─── declared by the seam ticket, implemented by later releases ───────────
  //
  // Here so that neither release has to edit this file, and so the route table
  // is checked for ambiguity once, with every path in it. Each handler answers
  // 501 and names its release until that release lands.
  //
  // Note the ordering these rely on: `matchRoute` tries static segments before
  // dynamic ones, so `/conversations/:id/read` cannot be shadowed by
  // `/conversations/:id/members/:userId` however they are declared. That is
  // asserted, not assumed — `assertRoutesAreUnambiguous` runs below.

  // release #6 — media (FR-5.2 … FR-5.4, NFR-8)
  { method: 'post', path: '/conversations/:id/media/upload-url', handler: postMediaUploadUrl },
  // `key` is a query parameter, not a path segment — a real key
  // (`uploads/<userId>/<uuid>`) contains slashes, and API Gateway decodes
  // `%2F` in the raw path before this router ever sees it (#55).
  { method: 'get', path: '/conversations/:id/media/view-url', handler: getMediaViewUrl },

  // release #7 — reactions (FR-5.5) and read position (FR-3.7, FR-9.2)
  { method: 'put', path: '/conversations/:id/messages/:messageId/reactions', handler: putReaction },
  { method: 'delete', path: '/conversations/:id/messages/:messageId/reactions', handler: deleteReaction },
  // FR-5.17 (D-179) — polls: set your whole vote, or (creator) close the poll.
  { method: 'put', path: '/conversations/:id/messages/:messageId/poll/votes', handler: putPollVotes },
  { method: 'post', path: '/conversations/:id/messages/:messageId/poll/close', handler: postPollClose },
  { method: 'put', path: '/conversations/:id/read', handler: putReadPosition },
  // FR-3.7, D-165 — the device's own acknowledgement: the second tick.
  { method: 'put', path: '/conversations/:id/delivered', handler: putDeliveredPosition },

  // release #11, B5 — looking back through one conversation (D-123). Static
  // `search` beats the dynamic `:messageId`, and `media` has one segment
  // fewer than `media/view-url`; `assertRoutesAreUnambiguous` checks both.
  { method: 'get', path: '/conversations/:id/media', handler: getConversationMedia },
  { method: 'get', path: '/conversations/:id/messages/search', handler: getMessageSearch },

  // chat extras — forward a message, pin a message, pin/mute a conversation (caller's own).
  { method: 'post', path: '/conversations/:id/messages/:messageId/forward', handler: postForwardMessage },
  { method: 'get', path: '/conversations/:id/pin', handler: getPin },
  { method: 'put', path: '/conversations/:id/pin', handler: putPin },
  { method: 'delete', path: '/conversations/:id/pin', handler: deletePin },
  { method: 'put', path: '/conversations/:id/preferences', handler: putPreferences },
  // BUG-010 — "delete conversation" from the caller's own list; the other side keeps everything.
  { method: 'delete', path: '/conversations/:id', handler: deleteConversation },

  // FR-5.16 (D-178) — the card for a URL. Not conversation-scoped: it is fetched lazily by whoever renders the link.
  { method: 'post', path: '/link-preview', handler: postLinkPreview },

  // FR-14, D-153 — 1-1 calls: ICE servers, and the call log the caller writes when a call ends.
  // A noun of its own (`/calls`): a call is not a message and not under one conversation's path.
  { method: 'get', path: '/calls/status', handler: getCallsStatus },
  { method: 'get', path: '/calls/ice-servers', handler: getCallIceServers },
  { method: 'post', path: '/calls/log', handler: postCallLog },

  // release #11, B4 — group avatar upload (FR-2.6, D-122). Owner only.
  { method: 'post', path: '/conversations/:id/avatar/upload-url', handler: postConversationAvatarUploadUrl },

  // release #14 ticket S4 (D-126) — admin only: what moderation retracted.
  { method: 'get', path: '/admin/moderation', handler: getAdminModeration },
  // FR-7.3 (D-152) — admin only: approve a removal, or reject it (and, for "the message was fine", restore it).
  { method: 'put', path: '/admin/moderation/:messageId/review', handler: putModerationReview },
  // FR-7.1, D-187 — admin only: the editable banned-term list. `terms` is a static segment, so it
  // outranks `:messageId`; `PUT …/terms/:id` has a different shape from `PUT …/:messageId/review`.
  { method: 'get', path: '/admin/moderation/terms', handler: getBannedTerms },
  { method: 'post', path: '/admin/moderation/terms', handler: postBannedTerm },
  { method: 'put', path: '/admin/moderation/terms/:id', handler: putBannedTerm },
  { method: 'delete', path: '/admin/moderation/terms/:id', handler: deleteBannedTerm },

  // E18 (FR-10.2, FR-10.3, D-143) & FR-10.4 (D-156) — exact routes override
  // ai's `/ai/{proxy+}` so chat enforces membership and `joinedAtSeq` before calling ai.
  { method: 'post', path: '/ai/translate', handler: postAiTranslate },
  { method: 'post', path: '/ai/summarize', handler: postAiSummarize },
  { method: 'post', path: '/ai/ask', handler: postAiAsk },

  // F2, FR-2.12, D-176 — a group's invite link, the owner's side: make or regenerate, look, revoke.
  { method: 'post', path: '/conversations/:id/invite', handler: postGroupInvite },
  { method: 'get', path: '/conversations/:id/invite', handler: getGroupInviteState },
  { method: 'delete', path: '/conversations/:id/invite', handler: deleteGroupInvite },
]);

// Joining by a link: the path carries a token, not a UUID, so this stays out of `requireUuidParams`
// (the use case checks the token's shape and answers a bad one exactly as an unknown one).
// `join` is static, so `/conversations/join/:token` can never be shadowed by `/conversations/:id/…`;
// `assertRoutesAreUnambiguous` below checks it.
const tokenRoutes: readonly Route<ChatDeps>[] = [
  { method: 'post', path: '/conversations/join/:token', handler: postJoinByInvite },
];

const routes: readonly Route<ChatDeps>[] = [...uuidRoutes, ...tokenRoutes];

// Checked once, at load: `/conversations/:id/members/:userId` and
// `/conversations/:id/owner` coexist because static segments beat dynamic ones —
// this assertion is what proves that keeps resolving correctly.
assertRoutesAreUnambiguous(routes);

/** Chat's HTTP surface. A transport mounts this; it knows nothing else about the service. */
export const chatApp: HttpApp<ChatDeps> = {
  basePath: '/api/v1',
  routes,
};
