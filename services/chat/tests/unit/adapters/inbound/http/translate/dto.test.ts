import { describe, expect, it } from 'vitest';
import {
  toConversationDto,
  toMemberDto,
  toMessageDto,
  toMessagePageDto,
} from '@chat/adapters/inbound/http/translate/dto.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Attachment } from '@chat/domain/media.js';
import type { Membership } from '@chat/domain/membership.js';
import type { Message } from '@chat/domain/message.js';

const groupConversation: Conversation = {
  id: 'conv-1',
  kind: { value: 'group' },
  directKey: null,
  groupName: { value: 'Study Group' },
  avatarUrl: null,
  ownerId: 'user-1',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  deletedAt: null,
};

const directConversation: Conversation = {
  id: 'conv-2',
  kind: { value: 'direct' },
  directKey: 'user-1:user-2',
  groupName: null,
  avatarUrl: null,
  ownerId: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  deletedAt: null,
};

const membership: Membership = {
  conversationId: 'conv-1',
  userId: 'user-2',
  role: { value: 'member' },
  joinedAtSeq: 3,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt: null,
};

function messageAt(seq: number): Message {
  return {
    id: `msg-${seq}`,
    conversationId: 'conv-1',
    senderId: 'user-1',
    kind: { value: 'text' },
    body: `message ${seq}`,
    clientMsgId: `client-${seq}`,
    seq,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    deletedAt: null,
    retractedAt: null,
    retractedBy: null,
    retractedReason: null,
  };
}

describe('toConversationDto', () => {
  it('carries a group name and owner for a group', () => {
    expect(toConversationDto(groupConversation)).toEqual({
      id: 'conv-1',
      kind: 'group',
      name: 'Study Group',
      avatarUrl: null,
      ownerId: 'user-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      unreadCount: 0,
      peerUserId: null,
      peerDisplayName: null,
    });
  });

  it('has no name and no owner for a direct conversation', () => {
    expect(toConversationDto(directConversation)).toEqual({
      id: 'conv-2',
      kind: 'direct',
      name: null,
      avatarUrl: null,
      ownerId: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      unreadCount: 0,
      peerUserId: null,
      peerDisplayName: null,
    });
  });
});

describe('toMemberDto', () => {
  it('carries the joinedAtSeq floor', () => {
    expect(toMemberDto(membership)).toEqual({
      userId: 'user-2',
      displayName: null,
      role: 'member',
      joinedAtSeq: 3,
      lastReadSeq: 0,
    });
  });

  it('carries the name the member goes by (FR-1.3)', () => {
    expect(toMemberDto({ ...membership, displayName: 'Bob' }).displayName).toBe('Bob');
  });

  it('carries how far the member has read, which is what "seen by N" counts', () => {
    expect(toMemberDto({ ...membership, lastReadSeq: 12 }).lastReadSeq).toBe(12);
  });
});

describe('toMessageDto', () => {
  it('maps every field', () => {
    expect(toMessageDto(messageAt(7))).toEqual({
      id: 'msg-7',
      conversationId: 'conv-1',
      senderId: 'user-1',
      kind: 'text',
      body: 'message 7',
      clientMsgId: 'client-7',
      seq: 7,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
  });

  it('a message without an attachment omits media entirely', () => {
    const dto = toMessageDto(messageAt(8));
    expect('media' in dto).toBe(false);
  });

  it('a message with an attachment produces media, with every optional field carried through', () => {
    const attachment: Attachment = {
      key: 'conv-1/msg-9/original.mp4',
      contentType: 'video/mp4',
      sizeBytes: 4096,
      filename: 'vacation.mp4',
      durationMs: 12_345,
      posterKey: 'conv-1/msg-9/poster.jpg',
    };
    const message: Message = { ...messageAt(9), kind: { value: 'video' }, body: '', attachment };

    expect(toMessageDto(message).media).toEqual({
      key: 'conv-1/msg-9/original.mp4',
      contentType: 'video/mp4',
      sizeBytes: 4096,
      filename: 'vacation.mp4',
      durationMs: 12_345,
      posterKey: 'conv-1/msg-9/poster.jpg',
    });
  });

  it('an attachment with no optional parts carries none of them on the wire', () => {
    const attachment: Attachment = {
      key: 'conv-1/msg-10/original.png',
      contentType: 'image/png',
      sizeBytes: 2048,
    };
    const message: Message = { ...messageAt(10), kind: { value: 'image' }, body: '', attachment };

    const dto = toMessageDto(message);
    expect(dto.media).toEqual({
      key: 'conv-1/msg-10/original.png',
      contentType: 'image/png',
      sizeBytes: 2048,
    });
    expect('filename' in (dto.media ?? {})).toBe(false);
    expect('durationMs' in (dto.media ?? {})).toBe(false);
    expect('posterKey' in (dto.media ?? {})).toBe(false);
  });

  it('a retracted message carries neither body nor media', () => {
    const attachment: Attachment = {
      key: 'conv-1/msg-11/original.png',
      contentType: 'image/png',
      sizeBytes: 1024,
    };
    const message: Message = {
      ...messageAt(11),
      kind: { value: 'image' },
      body: '',
      attachment,
      retractedAt: new Date('2026-01-02T00:00:00.000Z'),
      retractedBy: 'user-1',
      retractedReason: null,
    };

    const dto = toMessageDto(message);
    expect(dto.body).toBe('');
    expect('media' in dto).toBe(false);
    expect(dto.retractedAt).toBe('2026-01-02T00:00:00.000Z');
  });

  it('has no `reactions` key at all when there are none (T1b — never `[]`)', () => {
    expect(toMessageDto(messageAt(7))).not.toHaveProperty('reactions');
    expect(toMessageDto(messageAt(7), [])).not.toHaveProperty('reactions');
  });

  it('carries the reaction summary when given one (T1b)', () => {
    const dto = toMessageDto(messageAt(7), [{ code: 'like', count: 2, mine: true }]);
    expect(dto.reactions).toEqual([{ code: 'like', count: 2, mine: true }]);
  });
});

describe('toMessagePageDto', () => {
  it('sets nextBeforeSeq to the oldest item when the page is full', () => {
    const messages = [messageAt(10), messageAt(9), messageAt(8)];
    const page = toMessagePageDto(messages, 3);
    expect(page.nextBeforeSeq).toBe(8);
    expect(page.items).toHaveLength(3);
  });

  it('sets nextBeforeSeq to null when the page is short — there is no more history', () => {
    const messages = [messageAt(10), messageAt(9)];
    const page = toMessagePageDto(messages, 3);
    expect(page.nextBeforeSeq).toBeNull();
  });

  it('sets nextBeforeSeq to null for an empty page', () => {
    expect(toMessagePageDto([], 50).nextBeforeSeq).toBeNull();
  });

  it('threads each message its own reactions by id, omitting the field for the rest (T1b)', () => {
    const messages = [messageAt(10), messageAt(9)];
    const reactionsByMessageId = new Map([['msg-10', [{ code: 'love', count: 1, mine: false }]]]);

    const page = toMessagePageDto(messages, 3, reactionsByMessageId);

    expect(page.items[0]?.reactions).toEqual([{ code: 'love', count: 1, mine: false }]);
    expect(page.items[1]).not.toHaveProperty('reactions');
  });

  it('with no reactions map at all, no item has the field (T1b — partial deploy)', () => {
    const page = toMessagePageDto([messageAt(10)], 3);
    expect(page.items[0]).not.toHaveProperty('reactions');
  });
});
