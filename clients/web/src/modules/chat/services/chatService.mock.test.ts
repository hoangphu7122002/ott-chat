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

  describe('translateMessage / summarizeConversation (E18)', () => {
    it('translates a text message, returns cached: true on repeat, and marks same-language as skipped', async () => {
      const service = createMockChatService('me');
      const enMsg = await service.sendMessage('seed-direct-1', {
        kind: 'text',
        body: 'Good morning everyone!',
        clientMsgId: 'tr-1',
      });
      const viMsg = await service.sendMessage('seed-direct-1', {
        kind: 'text',
        body: 'Hôm nay họp lúc mấy giờ vậy bạn?',
        clientMsgId: 'tr-2',
      });
      if (!enMsg.ok || !viMsg.ok) throw new Error('setup failed');

      const first = await service.translateMessage({
        conversationId: 'seed-direct-1',
        messageId: enMsg.value.id,
        targetLang: 'vi',
      });
      expect(first.ok).toBe(true);
      if (first.ok) {
        expect(first.value.cached).toBe(false);
        expect(first.value.skipped).toBeUndefined();
      }

      const second = await service.translateMessage({
        conversationId: 'seed-direct-1',
        messageId: enMsg.value.id,
        targetLang: 'vi',
      });
      expect(second.ok).toBe(true);
      if (second.ok) expect(second.value.cached).toBe(true);

      const skipped = await service.translateMessage({
        conversationId: 'seed-direct-1',
        messageId: viMsg.value.id,
        targetLang: 'vi',
      });
      expect(skipped.ok).toBe(true);
      if (skipped.ok) expect(skipped.value.skipped).toBe(true);
    });

    it('rejects translating retracted messages', async () => {
      const service = createMockChatService('me');
      const sent = await service.sendMessage('seed-direct-1', {
        kind: 'text',
        body: 'secret text',
        clientMsgId: 'tr-retract',
      });
      if (!sent.ok) throw new Error('setup failed');
      await service.retractMessage('seed-direct-1', sent.value.id);

      const res = await service.translateMessage({
        conversationId: 'seed-direct-1',
        messageId: sent.value.id,
        targetLang: 'vi',
      });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe('CONFLICT');
    });

    it('summarizes a range of text messages with anonymized Speaker labels and caches subsequent identical requests', async () => {
      const service = createMockChatService('me');
      const first = await service.summarizeConversation({
        conversationId: 'seed-direct-1',
        fromSeq: 1,
        toSeq: 3,
        targetLang: 'vi',
      });
      expect(first.ok).toBe(true);
      if (first.ok) {
        expect(first.value.messageCount).toBe(3);
        expect(first.value.cached).toBe(false);
        expect(first.value.summary).toContain('Speaker 1');
        expect(first.value.summary).not.toContain('Nguyễn Hoàng An');
      }

      const repeat = await service.summarizeConversation({
        conversationId: 'seed-direct-1',
        fromSeq: 1,
        toSeq: 3,
        targetLang: 'vi',
      });
      expect(repeat.ok).toBe(true);
      if (repeat.ok) expect(repeat.value.cached).toBe(true);
    });

    it('summarizes sparse seq spans > 200 when eligible message count <= 200 and rejects > 200 eligible messages', async () => {
      const sparseService = createMockChatService('me');
      const sparseRes = await sparseService.summarizeConversation({
        conversationId: 'seed-direct-1',
        fromSeq: 1,
        toSeq: 1000,
        targetLang: 'vi',
      });
      expect(sparseRes.ok).toBe(true);
      if (sparseRes.ok) {
        expect(sparseRes.value.messageCount).toBe(3);
        expect('truncated' in sparseRes.value).toBe(false);
      }

      const crowdedService = createMockChatService('me');
      for (let i = 1; i <= 201; i += 1) {
        await crowdedService.sendMessage('seed-direct-1', {
          kind: 'text',
          body: `Message ${i}`,
          clientMsgId: `crowded-${i}`,
        });
      }
      const tooManyRes = await crowdedService.summarizeConversation({
        conversationId: 'seed-direct-1',
        fromSeq: 1,
        toSeq: 204,
        targetLang: 'vi',
      });
      expect(tooManyRes.ok).toBe(false);
      if (!tooManyRes.ok) expect(tooManyRes.error.code).toBe('INVALID');
    });

    it('marks truncated: true when prompt char budget is exceeded in mock summarizeConversation', async () => {
      const service = createMockChatService('me');
      const longBody = 'x'.repeat(1_400);
      for (let i = 1; i <= 15; i += 1) {
        await service.sendMessage('seed-direct-1', {
          kind: 'text',
          body: longBody,
          clientMsgId: `long-${i}`,
        });
      }
      const res = await service.summarizeConversation({
        conversationId: 'seed-direct-1',
        fromSeq: 1,
        toSeq: 18,
        targetLang: 'vi',
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value.truncated).toBe(true);
        expect(res.value.messageCount).toBeLessThan(18);
      }
    });

    it('askAi answers @ottAI mention messages using preceding context and caches repeats (FR-10.4)', async () => {
      const service = createMockChatService('me');
      const sent = await service.sendMessage('seed-direct-1', {
        kind: 'text',
        body: '@ottAI tóm tắt giúp mình nội dung trước đó?',
        clientMsgId: 'ask-1',
      });
      if (!sent.ok) throw new Error('setup failed');

      const first = await service.askAi({
        conversationId: 'seed-direct-1',
        messageId: sent.value.id,
        targetLang: 'vi',
      });
      expect(first.ok).toBe(true);
      if (first.ok) {
        expect(first.value.messageId).toBe(sent.value.id);
        expect(first.value.contextCount).toBe(3);
        expect(first.value.cached).toBe(false);
        expect(first.value.answer).toContain('tóm tắt giúp mình nội dung trước đó?');
      }

      const second = await service.askAi({
        conversationId: 'seed-direct-1',
        messageId: sent.value.id,
        targetLang: 'vi',
      });
      expect(second.ok).toBe(true);
      if (second.ok) expect(second.value.cached).toBe(true);
    });
  });
});
