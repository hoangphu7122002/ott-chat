// Run: pnpm exec vitest run clients/web/src/modules/chat/model/sync.test.ts
import { describe, expect, it } from 'vitest';
import type { ConversationDto } from '@chat/contract/api/conversation';
import type { MessageDto } from '@chat/contract/api/message';
import { merge } from './merge';
import { conversationsToDrop, foldSyncPage, seedCursor, shouldFetchNextPage } from './sync';
import type { SendingMessage, SentMessage } from './types';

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

function sent(overrides: Partial<MessageDto> = {}): SentMessage {
  return { ...dto(overrides), status: 'sent' };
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

describe('foldSyncPage (FR-9.3)', () => {
  it('groups items by conversation, as sent messages ordered by seq', () => {
    const result = foldSyncPage({
      items: [
        dto({ id: 'a2', conversationId: 'a', clientMsgId: 'ca2', seq: 12 }),
        dto({ id: 'b1', conversationId: 'b', clientMsgId: 'cb1', seq: 11 }),
        dto({ id: 'a1', conversationId: 'a', clientMsgId: 'ca1', seq: 10 }),
      ],
      nextSince: 12,
      hasMore: false,
    });

    expect(Object.keys(result).sort()).toEqual(['a', 'b']);
    expect(result.a!.map((m) => m.status === 'sent' && m.id)).toEqual(['a1', 'a2']);
    expect(result.b!.every((m) => m.status === 'sent')).toBe(true);
  });

  it('keeps the later state when one page names the same message twice — items are oldest change first', () => {
    const result = foldSyncPage({
      items: [
        dto({ id: 'm1', seq: 5, reactions: [{ code: 'heart', count: 1, mine: false }] }),
        dto({ id: 'm1', seq: 5, body: '', retractedAt: '2026-09-28T01:00:00.000Z' }),
      ],
      nextSince: 20,
      hasMore: false,
    });

    expect(result.c1).toHaveLength(1);
    expect(result.c1![0]).toMatchObject({ id: 'm1', body: '', retractedAt: '2026-09-28T01:00:00.000Z' });
  });

  it('a changed message replaces its copy by id once merged into what the store already has', () => {
    const current = merge(
      [],
      [sent({ id: 'm1', clientMsgId: 'c-1', seq: 1 }), sent({ id: 'm2', clientMsgId: 'c-2', seq: 2 })],
    );

    // m1 retracted while away; its change mark (30) is above every seq in the
    // page, which is a change, not a gap (SyncPageDto's doc comment).
    const update = foldSyncPage({
      items: [
        dto({ id: 'm1', clientMsgId: 'c-1', seq: 1, body: '', retractedAt: '2026-09-28T01:00:00.000Z' }),
      ],
      nextSince: 30,
      hasMore: false,
    });
    const result = merge(current, update.c1!);

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ id: 'm1', body: '', retractedAt: '2026-09-28T01:00:00.000Z' });
    expect(result[1]).toMatchObject({ id: 'm2', body: 'hi' });
  });

  it('resolves an in-flight sending copy when the sync brings its sent message', () => {
    const optimistic: SendingMessage = {
      status: 'sending',
      clientMsgId: 'c-9',
      conversationId: 'c1',
      senderId: 'u1',
      kind: 'text',
      body: 'hi',
      createdAt: '2026-09-28T00:00:00.000Z',
    };
    const update = foldSyncPage({
      items: [dto({ id: 'm9', clientMsgId: 'c-9', seq: 9 })],
      nextSince: 9,
      hasMore: false,
    });

    expect(merge([optimistic], update.c1!)).toEqual([sent({ id: 'm9', clientMsgId: 'c-9', seq: 9 })]);
  });

  it('an empty page is no updates at all', () => {
    expect(foldSyncPage({ items: [], nextSince: 7, hasMore: false })).toEqual({});
  });
});

describe('seedCursor', () => {
  it('is the highest seq held across every conversation — seq is one counter (D-48)', () => {
    expect(seedCursor([[sent({ seq: 4 }), sent({ id: 'm2', seq: 40 })], [sent({ id: 'm3', seq: 12 })]])).toBe(
      40,
    );
  });

  it('ignores sending copies — they have no seq', () => {
    const optimistic: SendingMessage = {
      status: 'sending',
      clientMsgId: 'c-9',
      conversationId: 'c1',
      senderId: 'u1',
      kind: 'text',
      body: 'hi',
      createdAt: '2026-09-28T00:00:00.000Z',
    };
    expect(seedCursor([[optimistic, sent({ seq: 3 })]])).toBe(3);
  });

  it('is null, never 0, when nothing is held — a sync from 0 is the full refetch D-119 avoids', () => {
    expect(seedCursor([])).toBeNull();
    expect(seedCursor([[], []])).toBeNull();
  });
});

describe('shouldFetchNextPage', () => {
  it('asks again while hasMore and the cursor moved', () => {
    expect(shouldFetchNextPage(10, { items: [], nextSince: 20, hasMore: true })).toBe(true);
  });

  it('stops when hasMore is false', () => {
    expect(shouldFetchNextPage(10, { items: [], nextSince: 20, hasMore: false })).toBe(false);
  });

  it('stops rather than spin when hasMore did not move the cursor', () => {
    expect(shouldFetchNextPage(10, { items: [], nextSince: 10, hasMore: true })).toBe(false);
  });
});

describe('conversationsToDrop (release #10 §2.3)', () => {
  it('names every held conversation the list no longer has, once', () => {
    expect(conversationsToDrop(['a', 'b', 'c', 'b'], [conversation('a'), conversation('c')])).toEqual(['b']);
  });

  it('drops nothing when every held conversation is still listed', () => {
    expect(conversationsToDrop(['a'], [conversation('a'), conversation('z')])).toEqual([]);
  });
});
