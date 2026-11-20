import { describe, expect, it } from 'vitest';
import {
  toConversationDto,
  toMemberDto,
  toMemberPageDto,
  toMessageDto,
  toMessagePageDto,
} from '@chat/adapters/inbound/http/translate/dto.js';
import type {
  ConversationListEntry,
  DirectPeer,
  LastMessageSummary,
  NamedMembership,
} from '@chat/application/ports.js';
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

const SENT_AT = new Date('2026-01-02T08:30:00.000Z');

const lastMessage = (overrides: Partial<LastMessageSummary> = {}): LastMessageSummary => ({
  senderId: 'user-2',
  senderDisplayName: 'Bình',
  kind: { value: 'text' },
  body: 'see you at four',
  retracted: false,
  createdAt: SENT_AT,
  ...overrides,
});

const entry = (
  conversation: Conversation,
  last: LastMessageSummary | null,
  unreadCount = 0,
  directPeer: DirectPeer | null = null,
): ConversationListEntry => ({ conversation, lastMessage: last, unreadCount, directPeer });

const named = (overrides: Partial<NamedMembership> = {}): NamedMembership => ({
  membership,
  displayName: 'Bình',
  avatarUrl: null,
  ...overrides,
});

describe('toConversationDto', () => {
  it('carries a group name and owner for a group', () => {
    expect(toConversationDto(groupConversation)).toEqual({
      id: 'conv-1',
      kind: 'group',
      name: 'Study Group',
      avatarUrl: null,
      ownerId: 'user-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      lastMessageAt: null,
      lastMessagePreview: null,
      lastMessageSenderId: null,
      lastMessageSenderDisplayName: null,
      unreadCount: 0,
      peerUserId: null,
      peerDisplayName: null,
      peerAvatarUrl: null,
    });
  });

  it('FR-5.13 — hasUnreadMention is present only when an unread message mentions the caller', () => {
    const mentioned = toConversationDto({ ...entry(groupConversation, null, 2), hasUnreadMention: true });
    expect(mentioned.hasUnreadMention).toBe(true);
    expect('hasUnreadMention' in toConversationDto(entry(groupConversation, null, 2))).toBe(false);
    expect(
      'hasUnreadMention' in
        toConversationDto({ ...entry(groupConversation, null, 2), hasUnreadMention: false }),
    ).toBe(false);
  });

  it('has no name and no owner for a direct conversation', () => {
    expect(toConversationDto(directConversation)).toEqual({
      id: 'conv-2',
      kind: 'direct',
      name: null,
      avatarUrl: null,
      ownerId: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      lastMessageAt: null,
      lastMessagePreview: null,
      lastMessageSenderId: null,
      lastMessageSenderDisplayName: null,
      unreadCount: 0,
      // A conversation that has just been created has no members written yet,
      // so there is nobody to name it after — `null`, not a guess (T10).
      peerUserId: null,
      peerDisplayName: null,
      peerAvatarUrl: null,
    });
  });

  it('D-121 — a system last message: preview empty, lastMessageSystem carries the event', () => {
    const system = { type: 'renamed', actorId: 'user-2', name: 'Film club' } as const;
    const dto = toConversationDto(
      entry(groupConversation, lastMessage({ kind: { value: 'system' }, body: '', system })),
    );
    expect(dto.lastMessagePreview).toBe('');
    expect(dto.lastMessageSystem).toEqual(system);
  });

  it('QA-3 — carries the people the system line names, and an empty list when none resolved', () => {
    const system = { type: 'member_removed', actorId: 'user-2', userId: 'user-3' } as const;
    const systemPeople = [
      { id: 'user-2', displayName: 'Bình' },
      { id: 'user-3', displayName: 'An' },
    ];
    const withPeople = toConversationDto(
      entry(groupConversation, lastMessage({ kind: { value: 'system' }, body: '', system, systemPeople })),
    );
    expect(withPeople.lastMessageSystemPeople).toEqual(systemPeople);

    const without = toConversationDto(
      entry(groupConversation, lastMessage({ kind: { value: 'system' }, body: '', system })),
    );
    expect(without.lastMessageSystemPeople).toEqual([]);
    expect(toConversationDto(entry(groupConversation, lastMessage()))).not.toHaveProperty(
      'lastMessageSystemPeople',
    );
  });

  it('D-121 — lastMessageSystem is omitted when the last message is not a system one', () => {
    expect(toConversationDto(entry(groupConversation, lastMessage()))).not.toHaveProperty(
      'lastMessageSystem',
    );
    expect(toConversationDto(groupConversation)).not.toHaveProperty('lastMessageSystem');
  });

  it('carries the last message, its sender and the unread count', () => {
    const dto = toConversationDto(entry(groupConversation, lastMessage(), 3));

    expect(dto.lastMessageAt).toBe('2026-01-02T08:30:00.000Z');
    expect(dto.lastMessagePreview).toBe('see you at four');
    expect(dto.lastMessageSenderId).toBe('user-2');
    expect(dto.lastMessageSenderDisplayName).toBe('Bình');
    expect(dto.unreadCount).toBe(3);
  });

  it('names a direct conversation after the other person (T10)', () => {
    const dto = toConversationDto(
      entry(directConversation, null, 0, {
        userId: 'user-2',
        displayName: 'Bình',
        avatarUrl: 'https://cdn.test/avatars/users/user-2/a.webp',
      }),
    );

    expect(dto.name).toBeNull();
    expect(dto.peerUserId).toBe('user-2');
    expect(dto.peerDisplayName).toBe('Bình');
    expect(dto.peerAvatarUrl).toBe('https://cdn.test/avatars/users/user-2/a.webp');
  });

  it('carries the peer id even when identity has no name for them', () => {
    // There is no foreign key to `identity.profiles` (D-104), so a member id
    // with no profile row is possible. The peer is still the peer.
    const dto = toConversationDto(
      entry(directConversation, null, 0, {
        userId: 'user-2',
        displayName: null,
        avatarUrl: null,
      }),
    );

    expect(dto.peerUserId).toBe('user-2');
    expect(dto.peerDisplayName).toBeNull();
  });

  it('gives a group no peer, however its row is built', () => {
    const dto = toConversationDto(entry(groupConversation, lastMessage(), 1));

    expect(dto.peerUserId).toBeNull();
    expect(dto.peerDisplayName).toBeNull();
  });

  it('passes a missing sender name through as null rather than inventing one', () => {
    const dto = toConversationDto(entry(groupConversation, lastMessage({ senderDisplayName: null })));

    expect(dto.lastMessageSenderId).toBe('user-2');
    expect(dto.lastMessageSenderDisplayName).toBeNull();
  });

  it('never leaks the body of a retracted message', () => {
    const dto = toConversationDto(
      entry(groupConversation, lastMessage({ retracted: true, body: 'the secret' })),
    );

    expect(dto.lastMessagePreview).toBe('Message retracted');
    expect(dto.lastMessagePreview).not.toContain('secret');
  });

  it('says a retracted media message is retracted, not what it was', () => {
    const dto = toConversationDto(
      entry(groupConversation, lastMessage({ kind: { value: 'image' }, retracted: true, body: '' })),
    );

    expect(dto.lastMessagePreview).toBe('Message retracted');
  });

  it.each([
    ['image', 'Photo'],
    ['video', 'Video'],
    ['document', 'File'],
    ['audio', 'Voice message'],
  ] as const)('describes a %s instead of previewing its empty body', (kind, expected) => {
    // A message that is not `text` carries its content in `media` and has no
    // body at all (FR-5.2 … FR-5.4) — previewing the body would render nothing.
    const dto = toConversationDto(entry(groupConversation, lastMessage({ kind: { value: kind }, body: '' })));

    expect(dto.lastMessagePreview).toBe(expected);
  });

  it('collapses whitespace so a pasted message cannot make the row taller', () => {
    const dto = toConversationDto(entry(groupConversation, lastMessage({ body: '  one\n\ntwo\t\tthree  ' })));

    expect(dto.lastMessagePreview).toBe('one two three');
  });

  it('truncates a long body to 120 characters with an ellipsis', () => {
    const dto = toConversationDto(entry(groupConversation, lastMessage({ body: 'a'.repeat(400) })));

    expect(dto.lastMessagePreview).toHaveLength(120);
    expect(dto.lastMessagePreview?.endsWith('…')).toBe(true);
  });

  it('leaves a body of exactly 120 characters alone', () => {
    const dto = toConversationDto(entry(groupConversation, lastMessage({ body: 'b'.repeat(120) })));

    expect(dto.lastMessagePreview).toBe('b'.repeat(120));
  });

  it('keeps a Vietnamese body intact rather than counting bytes', () => {
    const dto = toConversationDto(
      entry(groupConversation, lastMessage({ body: 'Nguyễn Hoàng Phú đã gửi báo cáo' })),
    );

    expect(dto.lastMessagePreview).toBe('Nguyễn Hoàng Phú đã gửi báo cáo');
  });
});

describe('toMemberDto', () => {
  it('carries the joinedAtSeq floor and the name identity has for the member', () => {
    expect(toMemberDto(named())).toEqual({
      userId: 'user-2',
      role: 'member',
      joinedAtSeq: 3,
      lastReadSeq: 0,
      lastDeliveredSeq: 0,
      displayName: 'Bình',
      avatarUrl: null,
    });
  });

  it('carries how far the member has stored what was sent, which is what "Delivered" compares (D-165)', () => {
    expect(toMemberDto(named({ membership: { ...membership, lastDeliveredSeq: 9 } })).lastDeliveredSeq).toBe(
      9,
    );
  });

  it('carries the name the member goes by right now (FR-1.3)', () => {
    expect(toMemberDto(named({ displayName: 'Bob' })).displayName).toBe('Bob');
  });

  it('carries how far the member has read, which is what "seen by N" counts', () => {
    expect(toMemberDto(named({ membership: { ...membership, lastReadSeq: 12 } })).lastReadSeq).toBe(12);
  });

  it('carries the member’s picture (D-122)', () => {
    expect(toMemberDto(named({ avatarUrl: 'https://cdn.test/b.webp' })).avatarUrl).toBe(
      'https://cdn.test/b.webp',
    );
    expect(toMemberDto(named()).avatarUrl).toBeNull();
  });

  it('passes a missing name through as null rather than inventing one', () => {
    // `null` has to stay distinguishable from a real name: the client decides
    // what to draw for a member identity has never heard of (T10).
    expect(toMemberDto(named({ displayName: null })).displayName).toBeNull();
  });
});

describe('toMemberPageDto', () => {
  const departed: NamedMembership = {
    membership: { ...membership, userId: 'user-9', deletedAt: new Date('2026-02-01T00:00:00Z') },
    displayName: 'An',
    avatarUrl: 'https://cdn.test/avatars/users/user-9/a.webp',
  };

  it('keeps departed members out of the list anything counts', () => {
    // "N members" and "seen by N" are counts over `items`. A member who left is
    // not one of them (FR-2.4).
    const page = toMemberPageDto({ members: [named()], formerMembers: [departed] });

    expect(page.items.map((m) => m.userId)).toEqual(['user-2']);
  });

  it('still carries a departed member, with their name, so their messages keep it', () => {
    // Leaving is a soft delete and the messages they sent stay (GLOSSARY
    // "Member"), so the thread still has to label them (T10).
    const page = toMemberPageDto({ members: [named()], formerMembers: [departed] });

    expect(page.formerMembers.map((m) => [m.userId, m.displayName])).toEqual([['user-9', 'An']]);
  });

  it('is two empty lists, not an absence, for a conversation with neither', () => {
    expect(toMemberPageDto({ members: [], formerMembers: [] })).toEqual({
      items: [],
      formerMembers: [],
    });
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
      // Required on the wire, optional on the domain `Message` (T13): a loader
      // that resolved no name and a sender identity has no profile row for are
      // the same answer to a client.
      senderDisplayName: null,
    });
  });

  it('carries the sender name a loader resolved (T13)', () => {
    const named: Message = { ...messageAt(7), senderDisplayName: 'Nguyễn Hoàng Phú' };
    expect(toMessageDto(named).senderDisplayName).toBe('Nguyễn Hoàng Phú');
  });

  describe('FR-5.12 / FR-5.13 — editedAt and mentions', () => {
    const editedAt = new Date('2026-01-01T00:05:00.000Z');
    const mentions = [{ userId: 'user-2', start: 3, length: 5 }];

    it('carries editedAt and mentions when the message has them', () => {
      const dto = toMessageDto({ ...messageAt(7), editedAt, mentions });
      expect(dto.editedAt).toBe('2026-01-01T00:05:00.000Z');
      expect(dto.mentions).toEqual(mentions);
    });

    it('omits both entirely for a message that was never edited and mentions nobody', () => {
      const dto = toMessageDto({ ...messageAt(7), editedAt: null, mentions: [] });
      expect('editedAt' in dto).toBe(false);
      expect('mentions' in dto).toBe(false);
    });

    it('drops both on a retracted message, as it drops the body they describe', () => {
      const dto = toMessageDto({
        ...messageAt(7),
        editedAt,
        mentions,
        retractedAt: new Date('2026-01-01T00:10:00.000Z'),
      });
      expect(dto.body).toBe('');
      expect('editedAt' in dto).toBe(false);
      expect('mentions' in dto).toBe(false);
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

  it('FR-5.14: a voice message carries durationMs and peaks on the wire, and a retraction hides them with the media', () => {
    const peaks = Array.from({ length: 48 }, (_, i) => i * 5);
    const attachment: Attachment = {
      key: 'uploads/user-1/voice',
      contentType: 'audio/webm',
      sizeBytes: 9000,
      durationMs: 7000,
      peaks,
    };
    const message: Message = { ...messageAt(12), kind: { value: 'audio' }, body: '', attachment };
    expect(toMessageDto(message).media).toEqual({ ...attachment, peaks });
    const retracted = toMessageDto({
      ...message,
      retractedAt: new Date('2026-01-02T00:00:00.000Z'),
      retractedBy: 'user-1',
      retractedReason: null,
    });
    expect('media' in retracted).toBe(false);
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

  it('a retracted message KEEPS its sender name (T13)', () => {
    // Deliberate, and the opposite of `body`/`media` above. Those are what the
    // sender withdrew; a name is the same fact `senderId` already carries, and
    // `ConversationDto.lastMessageSenderDisplayName` has named the sender of a
    // retracted last message since T10 — dropping it here would make the list
    // and the thread disagree about one message.
    const message: Message = {
      ...messageAt(11),
      senderDisplayName: 'Trần Thị Bình',
      retractedAt: new Date('2026-01-02T00:00:00.000Z'),
      retractedBy: 'user-1',
      retractedReason: null,
    };

    const dto = toMessageDto(message);
    expect(dto.body).toBe('');
    expect(dto.senderDisplayName).toBe('Trần Thị Bình');
    expect(dto.senderId).toBe('user-1');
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

  describe('toMessageDto — a system message (D-121)', () => {
    it('carries system, with an empty body and no media', () => {
      const dto = toMessageDto({
        id: 'm-sys',
        conversationId: 'c1',
        senderId: 'owner-1',
        kind: { value: 'system' },
        body: '',
        clientMsgId: 'client-sys',
        seq: 9,
        createdAt: new Date('2026-09-29T00:00:00.000Z'),
        deletedAt: null,
        system: { type: 'renamed', actorId: 'owner-1', name: 'Film club' },
        retractedAt: null,
        retractedBy: null,
        retractedReason: null,
      });
      expect(dto).toMatchObject({
        kind: 'system',
        body: '',
        system: { type: 'renamed', actorId: 'owner-1', name: 'Film club' },
      });
      expect(dto).not.toHaveProperty('media');
    });

    it('QA-5 — carries systemPeople with system, and [] when none resolved', () => {
      const base = {
        id: 'm-sys',
        conversationId: 'c1',
        senderId: 'owner-1',
        kind: { value: 'system' },
        body: '',
        senderDisplayName: 'Oli',
        clientMsgId: 'client-sys',
        seq: 9,
        createdAt: new Date('2026-09-29T00:00:00.000Z'),
        deletedAt: null,
        system: { type: 'member_left', actorId: 'owner-1' },
        retractedAt: null,
        retractedBy: null,
        retractedReason: null,
      } as const;
      const people = [{ id: 'owner-1', displayName: 'Oli' }];
      expect(toMessageDto({ ...base, systemPeople: people }).systemPeople).toEqual(people);
      expect(toMessageDto(base).systemPeople).toEqual([]);
    });

    it('omits system on a user message', () => {
      const dto = toMessageDto({
        id: 'm1',
        conversationId: 'c1',
        senderId: 'u1',
        kind: { value: 'text' },
        body: 'hi',
        clientMsgId: 'client-1',
        seq: 1,
        createdAt: new Date('2026-09-29T00:00:00.000Z'),
        deletedAt: null,
        retractedAt: null,
        retractedBy: null,
        retractedReason: null,
      });
      expect(dto).not.toHaveProperty('system');
    });
  });
  describe('chat extras', () => {
    const base = {
      id: 'm1',
      conversationId: 'c1',
      senderId: 'u1',
      kind: { value: 'text' },
      body: 'hi',
      clientMsgId: 'client-1',
      seq: 1,
      createdAt: new Date('2026-09-29T00:00:00.000Z'),
      deletedAt: null,
      retractedAt: null,
      retractedBy: null,
      retractedReason: null,
    } as const;

    it('says a message was forwarded without revealing the original id', () => {
      const dto = toMessageDto({ ...base, forwardedFromId: 'original-id' });
      expect(dto.forwarded).toBe(true);
      expect(JSON.stringify(dto)).not.toContain('original-id');
      expect(toMessageDto(base)).not.toHaveProperty('forwarded');
      expect(toMessageDto({ ...base, forwardedFromId: null })).not.toHaveProperty('forwarded');
    });

    it('carries the caller’s own pin and mute on a list row, and omits them when off', () => {
      const pinnedAt = new Date('2026-09-30T00:00:00.000Z');
      const entry = (preferences?: {
        pinnedAt: Date | null;
        mutedAt: Date | null;
        archivedAt: Date | null;
        markedUnreadAt: Date | null;
      }): ConversationListEntry => ({
        conversation: groupConversation,
        lastMessage: null,
        unreadCount: 0,
        directPeer: null,
        ...(preferences === undefined ? {} : { preferences }),
      });

      const on = toConversationDto(
        entry({ pinnedAt, mutedAt: pinnedAt, archivedAt: pinnedAt, markedUnreadAt: pinnedAt }),
      );
      expect(on.pinnedAt).toBe(pinnedAt.toISOString());
      expect(on.mutedAt).toBe(pinnedAt.toISOString());
      expect(on.archivedAt).toBe(pinnedAt.toISOString());
      expect(on.markedUnreadAt).toBe(pinnedAt.toISOString());

      const off = toConversationDto(
        entry({ pinnedAt: null, mutedAt: null, archivedAt: null, markedUnreadAt: null }),
      );
      expect(off).not.toHaveProperty('pinnedAt');
      expect(off).not.toHaveProperty('mutedAt');
      expect(off).not.toHaveProperty('archivedAt');
      expect(off).not.toHaveProperty('markedUnreadAt');
      expect(toConversationDto(entry())).not.toHaveProperty('pinnedAt');
    });
  });
});

describe('toMessageDto — reply (FR-5.7)', () => {
  const base: Message = {
    id: 'm2',
    conversationId: 'c1',
    senderId: 'u1',
    kind: { value: 'text' },
    body: 'answer',
    clientMsgId: 'client-2',
    seq: 2,
    createdAt: new Date('2026-09-29T00:00:00.000Z'),
    deletedAt: null,
    retractedAt: null,
    retractedBy: null,
    retractedReason: null,
  };
  const replyTo = {
    messageId: 'm1',
    original: {
      seq: 1,
      senderId: 'u2',
      senderDisplayName: 'An',
      kind: 'text' as const,
      preview: 'question',
      retracted: false,
    },
  };

  it('carries the pointer and its snapshot through unchanged', () => {
    expect(toMessageDto({ ...base, replyTo }).replyTo).toEqual(replyTo);
  });

  it('keeps the pointer when the original cannot be shown to this reader', () => {
    const hidden = { messageId: 'm1', original: null };
    expect(toMessageDto({ ...base, replyTo: hidden }).replyTo).toEqual(hidden);
  });

  it('omits replyTo on a plain message', () => {
    expect(toMessageDto(base)).not.toHaveProperty('replyTo');
  });

  it('drops the quote with the content when the reply itself is retracted', () => {
    const dto = toMessageDto({ ...base, replyTo, retractedAt: new Date('2026-09-30T00:00:00.000Z') });
    expect(dto).not.toHaveProperty('replyTo');
    expect(dto.body).toBe('');
  });
});
