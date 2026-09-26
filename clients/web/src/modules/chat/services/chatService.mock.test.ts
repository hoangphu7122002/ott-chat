// Run: pnpm exec vitest run clients/web/src/modules/chat/services/chatService.mock.test.ts
// (this file, unlike chatService.real.ts, imports nothing at runtime that needs
// an alias resolved, so no --config is needed — see model/merge.test.ts).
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
});
