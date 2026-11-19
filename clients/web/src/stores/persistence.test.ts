// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/stores/persistence.test.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationDto } from '@chat/contract/api/conversation';
import { createMemoryClientStorage } from '@web/shared/storage';
import type { ChatSnapshot, ClientStorage } from '@web/shared/storage';
import { markFailed } from '@web/modules/chat/model/failed-send';
import type { SendingMessage, SentMessage } from '@web/modules/chat/model/types';
import { useConversationsStore } from './conversationsStore';
import { useMessagesStore } from './messagesStore';
import {
  WRITE_THROUGH_DEBOUNCE_MS,
  connectStoresToStorage,
  hydrateStores,
  startWriteThrough,
} from './persistence';

function conversation(id: string, overrides: Partial<ConversationDto> = {}): ConversationDto {
  return {
    id,
    kind: 'group',
    name: id,
    avatarUrl: null,
    ownerId: 'u1',
    createdAt: '2026-09-28T00:00:00.000Z',
    lastMessageAt: null,
    lastMessagePreview: null,
    lastMessageSenderId: null,
    lastMessageSenderDisplayName: null,
    unreadCount: 0,
    peerUserId: null,
    peerDisplayName: null,
    ...overrides,
  };
}

function sent(seq: number, overrides: Partial<SentMessage> = {}): SentMessage {
  return {
    status: 'sent',
    id: `m${seq}`,
    conversationId: 'c1',
    senderId: 'u1',
    senderDisplayName: null,
    kind: 'text',
    body: `message ${seq}`,
    clientMsgId: `client-${seq}`,
    seq,
    createdAt: '2026-09-28T00:00:00.000Z',
    ...overrides,
  };
}

function sending(clientMsgId: string): SendingMessage {
  return {
    status: 'sending',
    clientMsgId,
    conversationId: 'c1',
    senderId: 'u1',
    kind: 'text',
    body: 'in flight',
    createdAt: '2026-09-28T00:00:00.000Z',
  };
}

function snapshot(overrides: Partial<ChatSnapshot> = {}): ChatSnapshot {
  return { conversations: null, messages: {}, syncCursor: null, ...overrides };
}

const conversations = () => useConversationsStore.getState();
const messagesOf = (id: string) => useMessagesStore.getState().byConversation[id];

beforeEach(() => {
  useConversationsStore.getState().reset();
  useMessagesStore.getState().reset();
});

describe('hydrateStores (D-119)', () => {
  it('fills an empty store from the cache and marks the list loaded, so there is no "Loading…"', () => {
    hydrateStores(
      snapshot({
        conversations: [conversation('c1')],
        messages: { c1: { messages: [sent(1), sent(2)], nextBeforeSeq: 1 } },
      }),
    );

    expect(conversations().loaded).toBe(true);
    expect(conversations().conversations.map((c) => c.id)).toEqual(['c1']);
    expect(messagesOf('c1')?.messages).toEqual([sent(1), sent(2)]);
    expect(messagesOf('c1')?.nextBeforeSeq).toBe(1);
  });

  it('leaves the list alone once the network has delivered one, even an empty one', () => {
    useConversationsStore.getState().setConversations([]);

    hydrateStores(snapshot({ conversations: [conversation('stale')] }));

    expect(conversations().conversations).toEqual([]);
  });

  it('does not mark the list loaded when nothing was cached', () => {
    hydrateStores(snapshot());

    expect(conversations().loaded).toBe(false);
  });

  it('keeps the network copy of a message it also has cached, so a retraction is not undone', () => {
    const fresh = sent(2, { body: '', retractedAt: '2026-09-28T01:00:00.000Z' });
    useMessagesStore.getState().mergeMessages('c1', [fresh]);
    useMessagesStore.getState().setNextBeforeSeq('c1', 2);

    hydrateStores(snapshot({ messages: { c1: { messages: [sent(1), sent(2)], nextBeforeSeq: null } } }));

    expect(messagesOf('c1')?.messages).toEqual([sent(1), fresh]);
    // A page already set its own cursor; the cache's must not replace it.
    expect(messagesOf('c1')?.nextBeforeSeq).toBe(2);
  });

  it('resolves a sending copy the cache already knows was sent', () => {
    useMessagesStore.getState().mergeMessages('c1', [sending('client-1')]);

    hydrateStores(snapshot({ messages: { c1: { messages: [sent(1)], nextBeforeSeq: null } } }));

    expect(messagesOf('c1')?.messages).toEqual([sent(1)]);
  });

  it('gives the same result whichever of cache and network lands first', () => {
    const cached = snapshot({
      conversations: [conversation('old')],
      messages: { c1: { messages: [sent(1), sent(2, { body: 'old' })], nextBeforeSeq: 1 } },
    });
    const network = () => {
      useConversationsStore.getState().setConversations([conversation('new')]);
      useMessagesStore.getState().mergeMessages('c1', [sent(2, { body: 'new' }), sent(3)]);
      useMessagesStore.getState().setNextBeforeSeq('c1', 2);
    };

    network();
    hydrateStores(cached);
    const networkFirst = { list: conversations().conversations, c1: messagesOf('c1') };

    useConversationsStore.getState().reset();
    useMessagesStore.getState().reset();
    hydrateStores(cached);
    network();

    expect(conversations().conversations).toEqual(networkFirst.list);
    expect(messagesOf('c1')?.messages).toEqual(networkFirst.c1?.messages);
    expect(messagesOf('c1')?.nextBeforeSeq).toBe(networkFirst.c1?.nextBeforeSeq);
  });
});

describe('startWriteThrough (D-119)', () => {
  let storage: ClientStorage;
  let stop: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    storage = createMemoryClientStorage();
  });

  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  it('writes a burst of changes once, after the debounce', async () => {
    const saveMessages = vi.spyOn(storage.chat, 'saveMessages');
    stop = startWriteThrough(storage.chat);

    useMessagesStore.getState().mergeMessages('c1', [sent(1)]);
    useMessagesStore.getState().mergeMessages('c1', [sent(2)]);
    useMessagesStore.getState().setNextBeforeSeq('c1', 1);
    await vi.advanceTimersByTimeAsync(WRITE_THROUGH_DEBOUNCE_MS - 1);
    expect(saveMessages).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(saveMessages).toHaveBeenCalledTimes(1);
    expect((await storage.chat.load()).messages.c1).toEqual({
      messages: [sent(1), sent(2)],
      nextBeforeSeq: 1,
    });
  });

  it('saves only sent messages', async () => {
    stop = startWriteThrough(storage.chat);

    useMessagesStore.getState().mergeMessages('c1', [sent(1), sending('client-x')]);
    await vi.advanceTimersByTimeAsync(WRITE_THROUGH_DEBOUNCE_MS);

    expect((await storage.chat.load()).messages.c1?.messages).toEqual([sent(1)]);
  });

  it('saves the conversation list, and never a reset one', async () => {
    stop = startWriteThrough(storage.chat);

    useConversationsStore.getState().setConversations([conversation('c1')]);
    await vi.advanceTimersByTimeAsync(WRITE_THROUGH_DEBOUNCE_MS);
    expect((await storage.chat.load()).conversations).toEqual([conversation('c1')]);

    useConversationsStore.getState().reset();
    await vi.advanceTimersByTimeAsync(WRITE_THROUGH_DEBOUNCE_MS);
    expect((await storage.chat.load()).conversations).toEqual([conversation('c1')]);
  });

  it('writes only the conversations that changed', async () => {
    useMessagesStore.getState().mergeMessages('c1', [sent(1)]);
    useMessagesStore.getState().mergeMessages('c2', [sent(5, { conversationId: 'c2' })]);
    stop = startWriteThrough(storage.chat);
    await vi.advanceTimersByTimeAsync(WRITE_THROUGH_DEBOUNCE_MS);
    const saveMessages = vi.spyOn(storage.chat, 'saveMessages');

    useMessagesStore.getState().mergeMessages('c2', [sent(6, { conversationId: 'c2' })]);
    await vi.advanceTimersByTimeAsync(WRITE_THROUGH_DEBOUNCE_MS);

    expect(saveMessages.mock.calls.map(([id]) => id)).toEqual(['c2']);
  });

  it('writes what the stores already held when it started', async () => {
    useConversationsStore.getState().setConversations([conversation('c1')]);
    useMessagesStore.getState().mergeMessages('c1', [sent(1)]);

    stop = startWriteThrough(storage.chat);
    await vi.advanceTimersByTimeAsync(WRITE_THROUGH_DEBOUNCE_MS);

    const saved = await storage.chat.load();
    expect(saved.conversations).toEqual([conversation('c1')]);
    expect(saved.messages.c1?.messages).toEqual([sent(1)]);
  });

  it('drops a pending write on stop, so nothing lands after a sign-out wipe', async () => {
    const saveMessages = vi.spyOn(storage.chat, 'saveMessages');
    stop = startWriteThrough(storage.chat);

    useMessagesStore.getState().mergeMessages('c1', [sent(1)]);
    stop();
    await vi.advanceTimersByTimeAsync(WRITE_THROUGH_DEBOUNCE_MS);
    useMessagesStore.getState().mergeMessages('c1', [sent(2)]);
    await vi.advanceTimersByTimeAsync(WRITE_THROUGH_DEBOUNCE_MS);

    expect(saveMessages).not.toHaveBeenCalled();
  });
});

describe('connectStoresToStorage (D-119)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('hydrates from what a previous session wrote, then keeps writing through', async () => {
    const storage = createMemoryClientStorage();
    await storage.chat.saveConversations([conversation('c1')]);
    await storage.chat.saveMessages('c1', { messages: [sent(1)], nextBeforeSeq: null });

    const stop = await connectStoresToStorage(storage);
    expect(conversations().conversations).toEqual([conversation('c1')]);
    expect(messagesOf('c1')?.messages).toEqual([sent(1)]);

    useMessagesStore.getState().mergeMessages('c1', [sent(2)]);
    await vi.advanceTimersByTimeAsync(WRITE_THROUGH_DEBOUNCE_MS);
    expect((await storage.chat.load()).messages.c1?.messages).toEqual([sent(1), sent(2)]);
    stop();
  });

  it('hydrates nothing and writes nothing once aborted — the user changed while it loaded', async () => {
    const storage = createMemoryClientStorage();
    await storage.chat.saveConversations([conversation('previous-user')]);
    const saveMessages = vi.spyOn(storage.chat, 'saveMessages');
    const controller = new AbortController();

    const connecting = connectStoresToStorage(storage, { signal: controller.signal });
    controller.abort();
    await connecting;
    useMessagesStore.getState().mergeMessages('c1', [sent(1)]);
    await vi.advanceTimersByTimeAsync(WRITE_THROUGH_DEBOUNCE_MS);

    expect(conversations().loaded).toBe(false);
    expect(saveMessages).not.toHaveBeenCalled();
  });

  it('treats a cache that cannot be read as an empty one', async () => {
    const storage = createMemoryClientStorage();
    vi.spyOn(storage.chat, 'load').mockRejectedValue(new Error('refused'));

    const stop = await connectStoresToStorage(storage);

    expect(conversations().loaded).toBe(false);
    stop();
  });
});

describe('a failed send survives a reload (BUG-013)', () => {
  const failedSend = () =>
    markFailed(sending('client-f'), { kind: 'text', body: 'in flight', clientMsgId: 'client-f' });

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('is written beside the sent messages; one still in flight is not', async () => {
    const storage = createMemoryClientStorage();
    const stop = startWriteThrough(storage.chat);

    useMessagesStore.getState().mergeMessages('c1', [sent(1), sending('client-x'), failedSend()]);
    await vi.advanceTimersByTimeAsync(WRITE_THROUGH_DEBOUNCE_MS);
    stop();

    const saved = (await storage.chat.load()).messages.c1;
    expect(saved?.messages).toEqual([sent(1)]);
    expect(saved?.failed).toEqual([failedSend()]);
  });

  it('comes back failed after a reload, and is not turned into "sending"', async () => {
    const storage = createMemoryClientStorage();
    const stop = startWriteThrough(storage.chat);
    useMessagesStore.getState().mergeMessages('c1', [sent(1), failedSend()]);
    await vi.advanceTimersByTimeAsync(WRITE_THROUGH_DEBOUNCE_MS);
    stop();

    // A new page: empty stores, hydrated from what was saved.
    useMessagesStore.getState().reset();
    hydrateStores(await storage.chat.load());

    const restored = messagesOf('c1')?.messages.find((message) => message.status === 'sending');
    expect(restored).toEqual(failedSend());
    expect(restored?.status === 'sending' && restored.failed?.request.clientMsgId).toBe('client-f');
    expect(restored?.status === 'sending' && restored.retrying).toBeUndefined();
  });

  it('is dropped on hydrate when the server already has it (the ack was lost, not the request)', () => {
    useMessagesStore.getState().mergeMessages('c1', [sent(1, { clientMsgId: 'client-f' })]);

    hydrateStores(
      snapshot({ messages: { c1: { messages: [], nextBeforeSeq: null, failed: [failedSend()] } } }),
    );

    expect(messagesOf('c1')?.messages).toEqual([sent(1, { clientMsgId: 'client-f' })]);
  });

  it('is forgotten once Retry succeeds', async () => {
    const storage = createMemoryClientStorage();
    const stop = startWriteThrough(storage.chat);
    useMessagesStore.getState().mergeMessages('c1', [failedSend()]);
    await vi.advanceTimersByTimeAsync(WRITE_THROUGH_DEBOUNCE_MS);

    useMessagesStore.getState().mergeMessages('c1', [sent(1, { clientMsgId: 'client-f' })]);
    await vi.advanceTimersByTimeAsync(WRITE_THROUGH_DEBOUNCE_MS);
    stop();

    expect((await storage.chat.load()).messages.c1?.failed).toBeUndefined();
  });
});
