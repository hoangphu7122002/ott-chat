import { describe, expect, it } from 'vitest';
import type { ConversationDto } from '@chat/contract/api/conversation';
import { markFailed } from '@web/modules/chat/model/failed-send';
import type { SendingMessage, SentMessage } from '@web/modules/chat/model/types';
import { MAX_CACHED_MESSAGES_PER_CONVERSATION, type ClientStorage } from './clientStorage';

/**
 * What every `ClientStorage` must do (D-119), run against each implementation
 * by its own `*.test.ts` — the memory one and the IndexedDB one — so the
 * fallback cannot quietly drift from the real thing.
 *
 * `open` must behave like `openClientStorage`: the same `userId` reaches the
 * same data, a different one never does.
 */
export function describeClientStorageContract(
  name: string,
  open: (userId: string) => Promise<ClientStorage>,
): void {
  describe(`ClientStorage contract: ${name}`, () => {
    it('holds nothing before anything is saved', async () => {
      const storage = await open('alice');
      expect(await storage.chat.load()).toEqual({ conversations: null, messages: {}, syncCursor: null });
      expect(await storage.query.getItem('k')).toBeNull();
    });

    it('gives back what was saved: conversations in order, messages, cursor', async () => {
      const storage = await open('alice');
      await storage.chat.saveConversations([conversation('c2'), conversation('c1')]);
      await storage.chat.saveMessages('c1', {
        messages: [message('c1', 1), message('c1', 2)],
        nextBeforeSeq: null,
      });
      await storage.chat.saveSyncCursor(42);

      expect(await storage.chat.load()).toEqual({
        conversations: [conversation('c2'), conversation('c1')],
        messages: { c1: { messages: [message('c1', 1), message('c1', 2)], nextBeforeSeq: null } },
        syncCursor: 42,
      });
    });

    it('survives being opened again for the same user', async () => {
      const first = await open('alice');
      await first.chat.saveConversations([conversation('c1')]);
      const again = await open('alice');
      expect((await again.chat.load()).conversations).toEqual([conversation('c1')]);
    });

    it('tells an empty list apart from no list', async () => {
      const storage = await open('alice');
      await storage.chat.saveConversations([]);
      expect((await storage.chat.load()).conversations).toEqual([]);
    });

    it('replaces, not appends, on each save', async () => {
      const storage = await open('alice');
      await storage.chat.saveConversations([conversation('c1'), conversation('c2')]);
      await storage.chat.saveConversations([conversation('c3')]);
      await storage.chat.saveMessages('c1', { messages: [message('c1', 1)], nextBeforeSeq: 7 });
      await storage.chat.saveMessages('c1', { messages: [message('c1', 9)], nextBeforeSeq: 8 });
      await storage.chat.saveSyncCursor(1);
      await storage.chat.saveSyncCursor(2);

      const snapshot = await storage.chat.load();
      expect(snapshot.conversations).toEqual([conversation('c3')]);
      expect(snapshot.messages.c1).toEqual({ messages: [message('c1', 9)], nextBeforeSeq: 8 });
      expect(snapshot.syncCursor).toBe(2);
    });

    it(`keeps the newest ${MAX_CACHED_MESSAGES_PER_CONVERSATION} and moves nextBeforeSeq to the oldest kept`, async () => {
      const storage = await open('alice');
      const all = Array.from({ length: 250 }, (_, i) => message('c1', i + 1));
      await storage.chat.saveMessages('c1', { messages: all, nextBeforeSeq: null });

      const cached = (await storage.chat.load()).messages.c1;
      expect(cached?.messages).toHaveLength(MAX_CACHED_MESSAGES_PER_CONVERSATION);
      expect(cached?.messages[0]?.seq).toBe(51);
      expect(cached?.messages.at(-1)?.seq).toBe(250);
      expect(cached?.nextBeforeSeq).toBe(51);
    });

    it('stores no sending message, even one that slipped in typed as sent', async () => {
      const storage = await open('alice');
      const sending = { ...message('c1', 2), status: 'sending' } as unknown as SentMessage;
      await storage.chat.saveMessages('c1', { messages: [message('c1', 1), sending], nextBeforeSeq: null });
      expect((await storage.chat.load()).messages.c1?.messages).toEqual([message('c1', 1)]);
    });

    it('keeps a failed send, still failed, beside the sent messages (BUG-013)', async () => {
      const storage = await open('alice');
      const inFlight: SendingMessage = {
        status: 'sending',
        clientMsgId: 'client-f',
        conversationId: 'c1',
        senderId: 'u1',
        kind: 'text',
        body: 'hello',
        createdAt: '2026-11-19T10:00:00.000Z',
      };
      const failed = markFailed(inFlight, { kind: 'text', body: 'hello', clientMsgId: 'client-f' });

      await storage.chat.saveMessages('c1', {
        messages: [message('c1', 1)],
        nextBeforeSeq: null,
        failed: [failed, inFlight as never],
      });

      const cached = (await storage.chat.load()).messages.c1;
      expect(cached?.messages).toEqual([message('c1', 1)]);
      expect(cached?.failed).toEqual([failed]);
    });

    it('drops a conversation: its messages and its place in the list, nothing else', async () => {
      const storage = await open('alice');
      await storage.chat.saveConversations([conversation('c1'), conversation('c2')]);
      await storage.chat.saveMessages('c1', { messages: [message('c1', 1)], nextBeforeSeq: null });
      await storage.chat.saveMessages('c2', { messages: [message('c2', 2)], nextBeforeSeq: null });

      await storage.chat.dropConversation('c1');

      const snapshot = await storage.chat.load();
      expect(snapshot.conversations).toEqual([conversation('c2')]);
      expect(Object.keys(snapshot.messages)).toEqual(['c2']);
    });

    it('drops the messages of a conversation even before any list was saved', async () => {
      const storage = await open('alice');
      await storage.chat.saveMessages('c1', { messages: [message('c1', 1)], nextBeforeSeq: null });
      await storage.chat.dropConversation('c1');
      expect(await storage.chat.load()).toEqual({ conversations: null, messages: {}, syncCursor: null });
    });

    it('is a key-value store for the query persister', async () => {
      const storage = await open('alice');
      await storage.query.setItem('a', '{"x":1}');
      await storage.query.setItem('b', 'two');
      await storage.query.setItem('a', '{"x":2}');
      await storage.query.removeItem('b');
      await storage.query.removeItem('never-set');

      expect(await storage.query.getItem('a')).toBe('{"x":2}');
      expect(await storage.query.getItem('b')).toBeNull();
    });

    it('wipes everything, for this instance and for the next one opened', async () => {
      const storage = await open('alice');
      await storage.chat.saveConversations([conversation('c1')]);
      await storage.chat.saveMessages('c1', { messages: [message('c1', 1)], nextBeforeSeq: null });
      await storage.chat.saveSyncCursor(5);
      await storage.query.setItem('a', '1');

      await storage.wipe();

      const empty = { conversations: null, messages: {}, syncCursor: null };
      expect(await storage.chat.load()).toEqual(empty);
      expect(await storage.query.getItem('a')).toBeNull();
      const reopened = await open('alice');
      expect(await reopened.chat.load()).toEqual(empty);
      expect(await reopened.query.getItem('a')).toBeNull();
    });

    it('never shows one user what another saved, and wiping one leaves the other', async () => {
      const alice = await open('alice');
      const bob = await open('bob');
      await alice.chat.saveConversations([conversation('a1')]);
      await alice.chat.saveMessages('a1', { messages: [message('a1', 1)], nextBeforeSeq: null });
      await alice.query.setItem('profile', 'alice');
      await bob.chat.saveSyncCursor(9);

      expect(await bob.chat.load()).toEqual({ conversations: null, messages: {}, syncCursor: 9 });
      expect(await bob.query.getItem('profile')).toBeNull();

      await bob.wipe();
      expect((await (await open('alice')).chat.load()).conversations).toEqual([conversation('a1')]);
    });
  });
}

function conversation(id: string): ConversationDto {
  return {
    id,
    kind: 'group',
    name: `group ${id}`,
    avatarUrl: null,
    ownerId: 'u1',
    createdAt: '2026-09-01T00:00:00.000Z',
    lastMessageAt: null,
    lastMessagePreview: null,
    lastMessageSenderId: null,
    lastMessageSenderDisplayName: null,
    unreadCount: 0,
    peerUserId: null,
    peerDisplayName: null,
  };
}

function message(conversationId: string, seq: number): SentMessage {
  return {
    status: 'sent',
    id: `${conversationId}-m${seq}`,
    conversationId,
    senderId: 'u1',
    senderDisplayName: null,
    kind: 'text',
    body: `message ${seq}`,
    clientMsgId: `${conversationId}-cm${seq}`,
    seq,
    createdAt: '2026-09-01T00:00:00.000Z',
  };
}
