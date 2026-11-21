import { describe, expect, it } from 'vitest';
import {
  pushAudience,
  pushGroupAddedAudience,
  pushMentionAudience,
  pushReactionAudience,
} from '@chat/domain/push-audience.js';

const member = (userId: string, mutedAt: Date | null = null) => ({ userId, mutedAt });

// D-189 — who may be sent a phone notification for a message.
describe('pushAudience', () => {
  it('is every member but the sender', () => {
    expect(
      pushAudience({
        senderId: 'me',
        members: [member('me'), member('an'), member('binh')],
        blockedWithSenderIds: new Set(),
      }),
    ).toEqual(['an', 'binh']);
  });

  it('drops a member who muted the conversation', () => {
    expect(
      pushAudience({
        senderId: 'me',
        members: [member('me'), member('an', new Date()), member('binh')],
        blockedWithSenderIds: new Set(),
      }),
    ).toEqual(['binh']);
  });

  it('drops a member who has a block with the sender (the adapter folds both directions into the set)', () => {
    expect(
      pushAudience({
        senderId: 'me',
        members: [member('me'), member('an'), member('binh')],
        blockedWithSenderIds: new Set(['an']),
      }),
    ).toEqual(['binh']);
  });

  it('lists a person once', () => {
    expect(
      pushAudience({
        senderId: 'me',
        members: [member('an'), member('an')],
        blockedWithSenderIds: new Set(),
      }),
    ).toEqual(['an']);
  });

  it('is empty when the sender is alone', () => {
    expect(
      pushAudience({ senderId: 'me', members: [member('me')], blockedWithSenderIds: new Set() }),
    ).toEqual([]);
  });
});

// D-193, FR-8.7 — a mention outranks the group's mute, never a 1:1's, never a block.
describe('pushMentionAudience', () => {
  const base = { senderId: 'me', blockedWithSenderIds: new Set<string>() };

  it('keeps a mentioned member who muted the GROUP', () => {
    expect(
      pushMentionAudience({
        ...base,
        conversationKind: 'group',
        members: [member('me'), member('an', new Date()), member('binh')],
        mentionedUserIds: ['an'],
      }),
    ).toEqual(['an']);
  });

  it('drops a mentioned member who muted a DIRECT conversation', () => {
    expect(
      pushMentionAudience({
        ...base,
        conversationKind: 'direct',
        members: [member('me'), member('an', new Date())],
        mentionedUserIds: ['an'],
      }),
    ).toEqual([]);
  });

  it('drops the sender, a blocked member and a name that is not a member; lists a person once', () => {
    expect(
      pushMentionAudience({
        ...base,
        blockedWithSenderIds: new Set(['cuc']),
        conversationKind: 'group',
        members: [member('me'), member('an'), member('an'), member('cuc')],
        mentionedUserIds: ['me', 'an', 'cuc', 'ghost'],
      }),
    ).toEqual(['an']);
  });

  it('is empty when nobody is mentioned', () => {
    expect(
      pushMentionAudience({
        ...base,
        conversationKind: 'group',
        members: [member('me'), member('an')],
        mentionedUserIds: [],
      }),
    ).toEqual([]);
  });
});

describe('pushGroupAddedAudience', () => {
  const none = new Set<string>();

  it('is the people a members_added line names, never the actor', () => {
    expect(
      pushGroupAddedAudience({
        actorId: 'me',
        namedUserIds: ['an', 'me', 'binh'],
        memberIds: ['me', 'an', 'binh', 'old'],
        blockedWithActorIds: none,
      }),
    ).toEqual(['an', 'binh']);
  });

  it('is every member but the creator for a new group', () => {
    expect(
      pushGroupAddedAudience({
        actorId: 'me',
        namedUserIds: null,
        memberIds: ['me', 'an', 'binh'],
        blockedWithActorIds: none,
      }),
    ).toEqual(['an', 'binh']);
  });

  it('drops someone blocked with the actor and someone who is no longer a member', () => {
    expect(
      pushGroupAddedAudience({
        actorId: 'me',
        namedUserIds: ['an', 'binh', 'gone'],
        memberIds: ['me', 'an', 'binh'],
        blockedWithActorIds: new Set(['binh']),
      }),
    ).toEqual(['an']);
  });
});

describe('pushReactionAudience', () => {
  const live = { mutedAt: null };

  it('is the message owner', () => {
    expect(
      pushReactionAudience({
        reactorId: 'me',
        recipientId: 'an',
        recipient: live,
        blockedWithReactor: false,
      }),
    ).toEqual(['an']);
  });

  it('is empty for a self-reaction, a muted conversation, a block or a departed owner', () => {
    const facts = { reactorId: 'me', recipientId: 'an', recipient: live, blockedWithReactor: false };
    expect(pushReactionAudience({ ...facts, recipientId: 'me' })).toEqual([]);
    expect(pushReactionAudience({ ...facts, recipient: { mutedAt: new Date() } })).toEqual([]);
    expect(pushReactionAudience({ ...facts, blockedWithReactor: true })).toEqual([]);
    expect(pushReactionAudience({ ...facts, recipient: undefined })).toEqual([]);
  });
});
