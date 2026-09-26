import { describe, expect, it } from 'vitest';
import {
  toConversationDto,
  toMemberDto,
  toMessageDto,
  toMessagePageDto,
} from '@chat/adapters/inbound/http/translate/dto.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Membership } from '@chat/domain/membership.js';
import type { Message } from '@chat/domain/message.js';

const groupConversation: Conversation = {
  id: 'conv-1',
  kind: { value: 'group' },
  directKey: null,
  groupName: { value: 'Study Group' },
  ownerId: 'user-1',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  deletedAt: null,
};

const directConversation: Conversation = {
  id: 'conv-2',
  kind: { value: 'direct' },
  directKey: 'user-1:user-2',
  groupName: null,
  ownerId: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  deletedAt: null,
};

const membership: Membership = {
  conversationId: 'conv-1',
  userId: 'user-2',
  role: { value: 'member' },
  joinedAtSeq: 3,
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
      ownerId: 'user-1',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
  });

  it('has no name and no owner for a direct conversation', () => {
    expect(toConversationDto(directConversation)).toEqual({
      id: 'conv-2',
      kind: 'direct',
      name: null,
      ownerId: null,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
  });
});

describe('toMemberDto', () => {
  it('carries the joinedAtSeq floor', () => {
    expect(toMemberDto(membership)).toEqual({ userId: 'user-2', role: 'member', joinedAtSeq: 3 });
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
});
