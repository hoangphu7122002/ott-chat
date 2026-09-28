// Run: pnpm exec vitest run clients/web/src/modules/chat/hooks/useSync.test.ts
import { beforeEach, describe, expect, it } from 'vitest';
import type { ConversationDto } from '@chat/contract/api/conversation';
import type { MessageDto } from '@chat/contract/api/message';
import type { SyncPageDto } from '@chat/contract/api/sync';
import type { ApiResult } from '@web/api';
import { createMemoryClientStorage } from '@web/shared/storage';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useMessagesStore } from '@web/stores/messagesStore';
import type { ChatService } from '@web/modules/chat/services/chatService';
import { createSyncRunner } from './useSync';

function dto(overrides: Partial<MessageDto> = {}): MessageDto {
  return {
    id: 'm1',
    conversationId: 'c1',
    senderId: 'u1',
    senderDisplayName: null,
    kind: 'text',
    body: 'hi',
    clientMsgId: 'client-1',
    seq: 1,
    createdAt: '2026-09-28T00:00:00.000Z',
    ...overrides,
  };
}

function conversation(id: string): ConversationDto {
  return {
    id,
    kind: 'group',
    name: id,
    avatarUrl: null,
    ownerId: null,
    createdAt: '2026-09-28T00:00:00.000Z',
    lastMessageAt: null,
    lastMessagePreview: null,
    lastMessageSenderId: null,
    lastMessageSenderDisplayName: null,
    unreadCount: 0,
    peerUserId: null,
    peerDisplayName: null,
  };
}

interface FakeServer {
  readonly service: ChatService;
  readonly syncCalls: number[];
  listCalls: number;
}

/** Only `sync` and `listConversations` exist; anything else the runner calls throws. */
function fakeServer(pages: Record<number, SyncPageDto>, listed: readonly ConversationDto[]): FakeServer {
  const server: FakeServer = {
    syncCalls: [],
    listCalls: 0,
    service: new Proxy({} as ChatService, {
      get: (_target, name) => {
        if (name === 'sync') {
          return async (since: number): Promise<ApiResult<SyncPageDto>> => {
            server.syncCalls.push(since);
            return { ok: true, value: pages[since] ?? { items: [], nextSince: since, hasMore: false } };
          };
        }
        if (name === 'listConversations') {
          return async (): Promise<ApiResult<readonly ConversationDto[]>> => {
            server.listCalls += 1;
            return { ok: true, value: listed };
          };
        }
        throw new Error(`unexpected call: ${String(name)}`);
      },
    }),
  };
  return server;
}

beforeEach(() => {
  useMessagesStore.getState().reset();
  useConversationsStore.getState().reset();
});

describe('createSyncRunner (FR-9.3, D-119)', () => {
  it('does nothing when nothing is held and no cursor was saved — never a sync from 0', async () => {
    const storage = createMemoryClientStorage();
    const server = fakeServer({}, []);

    await createSyncRunner(storage, server.service).request();

    expect(server.syncCalls).toEqual([]);
    expect((await storage.chat.load()).syncCursor).toBeNull();
  });

  it('seeds from the highest seq in the cache, pages while hasMore, and saves only nextSince', async () => {
    const storage = createMemoryClientStorage();
    await storage.chat.saveMessages('c1', {
      messages: [{ ...dto({ seq: 10 }), status: 'sent' }],
      nextBeforeSeq: null,
    });
    const server = fakeServer(
      {
        10: { items: [dto({ id: 'm2', clientMsgId: 'c-2', seq: 11 })], nextSince: 15, hasMore: true },
        15: {
          items: [dto({ id: 'm1', seq: 10, body: '', retractedAt: '2026-09-28T01:00:00.000Z' })],
          nextSince: 22,
          hasMore: false,
        },
      },
      [conversation('c1')],
    );

    await createSyncRunner(storage, server.service).request();

    expect(server.syncCalls).toEqual([10, 15]);
    const snapshot = await storage.chat.load();
    expect(snapshot.syncCursor).toBe(22);
    // The retraction replaced m1 by id; the cache keeps both, retracted one included.
    expect(snapshot.messages.c1?.messages.map((m) => [m.id, m.body])).toEqual([
      ['m1', ''],
      ['m2', 'hi'],
    ]);
    expect(useMessagesStore.getState().byConversation.c1?.messages).toHaveLength(2);
  });

  it('seeds from messagesStore when the cache is empty — the first sync after a screen loaded messages', async () => {
    const storage = createMemoryClientStorage();
    useMessagesStore.getState().mergeMessages('c1', [{ ...dto({ seq: 7 }), status: 'sent' }]);
    const server = fakeServer({}, [conversation('c1')]);

    await createSyncRunner(storage, server.service).request();

    expect(server.syncCalls).toEqual([7]);
    expect((await storage.chat.load()).syncCursor).toBe(7);
  });

  it('starts from the saved cursor, not from a higher seq seen elsewhere', async () => {
    const storage = createMemoryClientStorage();
    await storage.chat.saveSyncCursor(5);
    useMessagesStore.getState().mergeMessages('c1', [{ ...dto({ seq: 50 }), status: 'sent' }]);
    const server = fakeServer({}, [conversation('c1')]);

    await createSyncRunner(storage, server.service).request();

    expect(server.syncCalls).toEqual([5]);
  });

  it('merges items for a conversation the store has nothing for, and keeps older history reachable', async () => {
    const storage = createMemoryClientStorage();
    await storage.chat.saveSyncCursor(1);
    const server = fakeServer(
      { 1: { items: [dto({ id: 'n1', conversationId: 'new', seq: 4 })], nextSince: 4, hasMore: false } },
      [conversation('new')],
    );

    await createSyncRunner(storage, server.service).request();

    const entry = useMessagesStore.getState().byConversation.new;
    expect(entry?.messages).toHaveLength(1);
    expect(entry?.nextBeforeSeq).toBe(4);
  });

  it('drops a conversation the refreshed list no longer has, from the store and the cache', async () => {
    const storage = createMemoryClientStorage();
    await storage.chat.saveSyncCursor(3);
    await storage.chat.saveConversations([conversation('kept'), conversation('gone')]);
    await storage.chat.saveMessages('gone', {
      messages: [{ ...dto({ conversationId: 'gone' }), status: 'sent' }],
      nextBeforeSeq: null,
    });
    useMessagesStore
      .getState()
      .mergeMessages('gone', [{ ...dto({ conversationId: 'gone' }), status: 'sent' }]);
    const server = fakeServer({}, [conversation('kept')]);

    await createSyncRunner(storage, server.service).request();

    expect(server.listCalls).toBe(1);
    expect(useConversationsStore.getState().conversations.map((c) => c.id)).toEqual(['kept']);
    expect(useMessagesStore.getState().byConversation.gone).toBeUndefined();
    const snapshot = await storage.chat.load();
    expect(snapshot.messages.gone).toBeUndefined();
    expect(snapshot.conversations?.map((c) => c.id)).toEqual(['kept']);
  });

  it('never runs two syncs at once; requests during one collapse into a single rerun', async () => {
    const storage = createMemoryClientStorage();
    await storage.chat.saveSyncCursor(1);
    const server = fakeServer({}, []);
    const runner = createSyncRunner(storage, server.service);

    const first = runner.request();
    void runner.request();
    void runner.request();
    await first;

    expect(server.syncCalls).toEqual([1, 1]);
  });

  it('writes nothing after stop — sign-out mid-sync', async () => {
    const storage = createMemoryClientStorage();
    await storage.chat.saveSyncCursor(1);
    const server = fakeServer({ 1: { items: [dto({ seq: 2 })], nextSince: 2, hasMore: false } }, [
      conversation('c1'),
    ]);
    const runner = createSyncRunner(storage, server.service);

    const running = runner.request();
    runner.stop();
    await running;

    expect(useMessagesStore.getState().byConversation.c1).toBeUndefined();
    expect((await storage.chat.load()).syncCursor).toBe(1);
  });
});
