import { describe, expect, it } from 'vitest';
import { chatApp } from '@chat/adapters/inbound/http/routes.js';

describe('chatApp', () => {
  it('is mounted under the versioned api prefix', () => {
    expect(chatApp.basePath).toBe('/api/v1');
  });

  it('covers exactly the documented routes, shipped and declared', () => {
    const signature = chatApp.routes.map((route) => `${route.method} ${route.path}`).sort();
    expect(signature).toEqual(
      [
        'post /conversations',
        'get /conversations',
        'get /conversations/:id/messages',
        'post /conversations/:id/messages',
        'patch /conversations/:id',
        'get /conversations/:id/members',
        'post /conversations/:id/members',
        'delete /conversations/:id/members/:userId',
        'post /conversations/:id/owner',
        'patch /conversations/:id/messages/:messageId',
        // FR-5.12 — edit the text of a message you sent.
        'patch /conversations/:id/messages/:messageId/body',

        // Release #7, T5 — presence by pull (FR-3.4, D-10). Owns its own
        // implementation, unlike the 501 stubs below.
        'get /presence/:userId',
        // FR-3.10, D-181 — the caller's own friends who are online.
        'get /presence/friends',
        // FR-9.3, D-19 — delta sync.
        'get /sync',

        // Declared by the release #6/#7 seam and answering 501 until those
        // releases land. Listed here on purpose: this test exists so that a
        // route cannot appear without someone writing it down twice.
        'post /conversations/:id/media/upload-url',
        'get /conversations/:id/media/view-url',
        'put /conversations/:id/messages/:messageId/reactions',
        'delete /conversations/:id/messages/:messageId/reactions',
        'put /conversations/:id/read',
        'put /conversations/:id/delivered',

        // FR-5.17 (D-179) — polls: set your vote, close your poll. FR-5.16 (D-178) — link preview.
        'put /conversations/:id/messages/:messageId/poll/votes',
        'post /conversations/:id/messages/:messageId/poll/close',
        'post /link-preview',

        // Release #11, B5 — gallery and search (D-123).
        'get /conversations/:id/media',
        'get /conversations/:id/messages/search',
        // Release #11, B4 — group avatar upload (FR-2.6, D-122).
        'post /conversations/:id/avatar/upload-url',
        'get /admin/moderation', // D-126, release #14 ticket S4
        'put /admin/moderation/:messageId/review', // FR-7.3, D-152
        // FR-7.1, D-187 — the editable banned terms.
        'get /admin/moderation/terms',
        'post /admin/moderation/terms',
        'put /admin/moderation/terms/:id',
        'delete /admin/moderation/terms/:id',

        // Chat extras — forward, pin a message, pin/mute a conversation.
        'post /conversations/:id/messages/:messageId/forward',
        'get /conversations/:id/pin',
        'put /conversations/:id/pin',
        'delete /conversations/:id/pin',
        'put /conversations/:id/preferences',
        'delete /conversations/:id', // BUG-010 — delete from my own list

        // FR-14, D-153 — 1-1 calls: ICE servers and the call log.
        'get /calls/status',
        'get /calls/ice-servers',
        'post /calls/log',

        // E18 (FR-10.2, FR-10.3, D-143) & FR-10.4 (D-156) — message translation, conversation summary & @ottAI ask.
        'post /ai/translate',
        'post /ai/summarize',
        'post /ai/ask',
        // F2, D-176 — a group's invite link
        'post /conversations/:id/invite',
        'get /conversations/:id/invite',
        'delete /conversations/:id/invite',
        'post /conversations/join/:token',
      ].sort(),
    );
  });

  it('lets members/:userId and owner coexist — static beats dynamic, proven at load', () => {
    // `assertRoutesAreUnambiguous` already ran at import time; if the two shapes
    // clashed, importing this module would have thrown before this test ran.
    expect(chatApp.routes.some((r) => r.path === '/conversations/:id/members/:userId')).toBe(true);
    expect(chatApp.routes.some((r) => r.path === '/conversations/:id/owner')).toBe(true);
  });
});
