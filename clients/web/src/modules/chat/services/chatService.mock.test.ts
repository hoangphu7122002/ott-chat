// Historically this file needed no --config: it imported nothing at runtime that
// needed an alias resolved. Release #6 (ticket #45) changed that —
// chatService.mock.ts now imports MEDIA_URL_TTL_SECONDS/mediaKeyPrefix as VALUES
// from @chat/contract/api/media, so `vitest run` bare now fails with "Failed to
// load url @chat/contract/api/media". Same as media/validateAttachment.test.ts:
// no committed config both resolves that alias and includes this path (issue
// #24) — run it by hand with a throwaway config that adds tsconfig-paths and
// includes this glob. `make ci` does not reach this file either way.
import { describe, expect, it } from 'vitest';
import { createMockChatService } from './chatService.mock';

const CONVERSATION_ID = 'conv-1';

describe('createMockChatService', () => {
  describe('sendMessage', () => {
    it('stores the message and returns it with an assigned seq', async () => {
      const service = createMockChatService('me');

      const result = await service.sendMessage(CONVERSATION_ID, {
        kind: 'text',
        body: 'hello',
        clientMsgId: 'client-1',
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value).toMatchObject({
        conversationId: CONVERSATION_ID,
        body: 'hello',
        clientMsgId: 'client-1',
      });
      expect(typeof result.value.seq).toBe('number');
    });

    it('is idempotent on clientMsgId: a resend returns the existing message, not a second one (FR-3.8)', async () => {
      const service = createMockChatService('me');

      const first = await service.sendMessage(CONVERSATION_ID, {
        kind: 'text',
        body: 'hello',
        clientMsgId: 'client-1',
      });
      const resend = await service.sendMessage(CONVERSATION_ID, {
        kind: 'text',
        // A retried request can even carry a different body than what actually
        // landed — the server (and this mock) must still hand back what it
        // already has, keyed on clientMsgId, not create a second row.
        body: 'hello (retried)',
        clientMsgId: 'client-1',
      });

      expect(first.ok).toBe(true);
      expect(resend.ok).toBe(true);
      if (!first.ok || !resend.ok) return;
      expect(resend.value).toEqual(first.value);
    });
  });

  describe('getMessages', () => {
    async function sendN(service: ReturnType<typeof createMockChatService>, count: number) {
      for (let i = 1; i <= count; i += 1) {
        await service.sendMessage(CONVERSATION_ID, {
          kind: 'text',
          body: `m${i}`,
          clientMsgId: `client-${i}`,
        });
      }
    }

    it('returns the newest page first when there is no cursor, with a cursor for the next page', async () => {
      const service = createMockChatService('me');
      await sendN(service, 5);

      const result = await service.getMessages(CONVERSATION_ID, null, 2);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      // seq 1..5 were assigned in send order; newest first, at most `limit`.
      expect(result.value.items.map((m) => m.seq)).toEqual([5, 4]);
      expect(result.value.nextBeforeSeq).toBe(4);
    });

    it('reads backwards from the cursor — seq strictly less than beforeSeq, never an offset (FR-3.2)', async () => {
      const service = createMockChatService('me');
      await sendN(service, 5);

      const result = await service.getMessages(CONVERSATION_ID, 4, 2);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.items.map((m) => m.seq)).toEqual([3, 2]);
      expect(result.value.nextBeforeSeq).toBe(2);
    });

    it('has no next cursor once the oldest message has been reached', async () => {
      const service = createMockChatService('me');
      await sendN(service, 3);

      const result = await service.getMessages(CONVERSATION_ID, null, 10);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.items).toHaveLength(3);
      expect(result.value.nextBeforeSeq).toBeNull();
    });
  });

  describe('setReaction / removeReaction (FR-5.5)', () => {
    async function sendOne(service: ReturnType<typeof createMockChatService>) {
      const result = await service.sendMessage(CONVERSATION_ID, {
        kind: 'text',
        body: 'hi',
        clientMsgId: 'client-1',
      });
      if (!result.ok) throw new Error('setup: sendMessage failed');
      return result.value.id;
    }

    it('setReaction attaches the caller’s reaction to the message', async () => {
      const service = createMockChatService('me');
      const messageId = await sendOne(service);

      const result = await service.setReaction(CONVERSATION_ID, messageId, 'heart');
      expect(result.ok).toBe(true);

      const page = await service.getMessages(CONVERSATION_ID, null, 10);
      if (!page.ok) throw new Error('getMessages failed');
      const message = page.value.items.find((m) => m.id === messageId);
      expect(message?.reactions).toEqual([{ code: 'heart', count: 1, mine: true }]);
    });

    it('a second setReaction with a different code replaces the first — never two rows for one person (D-105)', async () => {
      const service = createMockChatService('me');
      const messageId = await sendOne(service);

      await service.setReaction(CONVERSATION_ID, messageId, 'heart');
      await service.setReaction(CONVERSATION_ID, messageId, 'haha');

      const page = await service.getMessages(CONVERSATION_ID, null, 10);
      if (!page.ok) throw new Error('getMessages failed');
      const message = page.value.items.find((m) => m.id === messageId);
      expect(message?.reactions).toEqual([{ code: 'haha', count: 1, mine: true }]);
    });

    it('retractMessage clears the body and marks it, for the sender only (FR-5.6)', async () => {
      const service = createMockChatService('me');
      const messageId = await sendOne(service);

      const result = await service.retractMessage(CONVERSATION_ID, messageId);
      expect(result.ok && result.value.retractedAt).toBeTruthy();
      expect(result.ok && result.value.body).toBe('');

      // `seed-direct-1-1` is seeded as sent by the other user.
      const refused = await service.retractMessage('seed-direct-1', 'seed-direct-1-1');
      expect(refused.ok).toBe(false);
    });

    it('removeReaction clears it', async () => {
      const service = createMockChatService('me');
      const messageId = await sendOne(service);
      await service.setReaction(CONVERSATION_ID, messageId, 'heart');

      const result = await service.removeReaction(CONVERSATION_ID, messageId);
      expect(result.ok).toBe(true);

      const page = await service.getMessages(CONVERSATION_ID, null, 10);
      if (!page.ok) throw new Error('getMessages failed');
      const message = page.value.items.find((m) => m.id === messageId);
      expect(message?.reactions).toEqual([]);
    });
  });

  describe('listConversations', () => {
    it('returns the seeded conversations, so the list screen has something to show against the mock', async () => {
      const service = createMockChatService('me');

      const result = await service.listConversations();

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.length).toBeGreaterThan(0);
      expect(result.value.some((c) => c.kind === 'group')).toBe(true);
    });

    it('has history already seeded for the conversations it returns', async () => {
      const service = createMockChatService('me');
      const conversationsResult = await service.listConversations();
      expect(conversationsResult.ok).toBe(true);
      if (!conversationsResult.ok) return;
      const [firstConversation] = conversationsResult.value;
      expect(firstConversation).toBeDefined();
      if (!firstConversation) return;

      const history = await service.getMessages(firstConversation.id, null, 50);

      expect(history.ok).toBe(true);
      if (!history.ok) return;
      expect(history.value.items.length).toBeGreaterThan(0);
    });
  });

  // --- release #6: media (ticket #45) ---
  describe('getMediaUploadUrl / getMediaViewUrl', () => {
    it('returns a key under the caller’s own prefix, never someone else’s (mirrors D-53’s server-side check)', async () => {
      const service = createMockChatService('me');

      const result = await service.getMediaUploadUrl(CONVERSATION_ID, {
        contentType: 'image/png',
        sizeBytes: 1024,
      });

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.key.startsWith('uploads/me/')).toBe(true);
      expect(result.value.fields.key).toBe(result.value.key);
    });

    it('two calls return two different keys — never the same object twice', async () => {
      const service = createMockChatService('me');

      const first = await service.getMediaUploadUrl(CONVERSATION_ID, {
        contentType: 'image/png',
        sizeBytes: 1024,
      });
      const second = await service.getMediaUploadUrl(CONVERSATION_ID, {
        contentType: 'image/png',
        sizeBytes: 1024,
      });

      expect(first.ok && second.ok).toBe(true);
      if (!first.ok || !second.ok) return;
      expect(first.value.key).not.toBe(second.value.key);
    });

    it('getMediaViewUrl answers for whatever key it is asked about, with an expiry in the future', async () => {
      const service = createMockChatService('me');

      const result = await service.getMediaViewUrl(CONVERSATION_ID, 'uploads/me/some-key');

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(new Date(result.value.expiresAt).getTime()).toBeGreaterThan(Date.now());
    });

    it('is stateless — a second, independent mock instance answers the same shape rather than needing shared state', async () => {
      // Composer holds its own ChatService instance (via useChatService()) purely
      // for these two calls, separate from the one useSendMessage holds — see
      // Composer.tsx and chatService.mock.ts's comment on these two methods. That
      // is only safe because neither reads or writes messagesByConversation.
      const a = createMockChatService('me');
      const b = createMockChatService('me');

      const fromA = await a.getMediaUploadUrl(CONVERSATION_ID, { contentType: 'image/png', sizeBytes: 1 });
      const fromB = await b.getMediaUploadUrl(CONVERSATION_ID, { contentType: 'image/png', sizeBytes: 1 });

      expect(fromA.ok && fromB.ok).toBe(true);
      if (!fromA.ok || !fromB.ok) return;
      expect(fromA.value.key.startsWith('uploads/me/')).toBe(true);
      expect(fromB.value.key.startsWith('uploads/me/')).toBe(true);
    });
  });

  describe('openDirectConversation (UC-01)', () => {
    it('opens one conversation per person, however many times it is asked', async () => {
      const service = createMockChatService('me');
      const first = await service.openDirectConversation('user-9');
      const second = await service.openDirectConversation('user-9');
      expect(first.ok && second.ok && first.value.id === second.value.id).toBe(true);
      expect(first.ok && first.value.peerUserId).toBe('user-9');
    });
  });
});
