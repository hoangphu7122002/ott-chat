import { describe, expect, it } from 'vitest';
import { appError, err, ErrorCode, fixedClock, type AppError, type Result } from '@ott/kernel';
import { forwardMessage } from '@chat/application/forward-message.js';
import { markRead } from '@chat/application/mark-read.js';
import { openDirectConversation } from '@chat/application/open-direct-conversation.js';
import type { EventPublisher, FriendshipChecker } from '@chat/application/ports.js';
import { removeReaction } from '@chat/application/remove-reaction.js';
import { sendMessage } from '@chat/application/send-message.js';
import { setReaction } from '@chat/application/set-reaction.js';
import { NOT_FRIENDS_REASON as CONTRACT_NOT_FRIENDS_REASON } from '@chat/contract/api/conversation.js';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import { blockedError } from '@chat/domain/block.js';
import type { Conversation } from '@chat/domain/conversation.js';
import { directKeyFor } from '@chat/domain/direct-key.js';
import { NOT_FRIENDS_REASON, notFriendsError } from '@chat/domain/friendship.js';
import type { Membership } from '@chat/domain/membership.js';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  FakeReactionRepository,
  FakeReadStateRepository,
  RecordingEventPublisher,
} from '@chat/tests/unit/fakes.js';
import { FakeBlockChecker, FakeFriendshipChecker } from '@chat/tests/unit/people-fakes.js';

/**
 * BUG-001 (D-159): a direct conversation is for friends only — opening it, and
 * sending into it. BUG-012 (D-120): a block also cuts reactions and read receipts.
 */

const NOW = new Date('2026-01-01T00:00:00Z');
const clock = fixedClock(NOW);

const conversation = (id: string, kind: 'direct' | 'group', directKey: string | null): Conversation => ({
  id,
  kind: { value: kind },
  directKey,
  groupName: kind === 'group' ? { value: 'Lớp CO5185' } : null,
  avatarUrl: null,
  ownerId: kind === 'group' ? 'an' : null,
  createdAt: NOW,
  deletedAt: null,
});

const member = (conversationId: string, userId: string): Membership => ({
  conversationId,
  userId,
  role: { value: 'member' },
  joinedAtSeq: 0,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt: null,
});

const direct = conversation('direct-1', 'direct', directKeyFor('an', 'binh'));
const group = conversation('group-1', 'group', null);

const expectNotFriends = (result: Result<unknown, AppError>): void => {
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.error).toEqual(notFriendsError());
};

describe('notFriendsError (D-159)', () => {
  it('is FORBIDDEN with detail.reason NOT_FRIENDS — the reason chat’s contract publishes', () => {
    expect(notFriendsError()).toMatchObject({ code: 'FORBIDDEN', detail: { reason: 'NOT_FRIENDS' } });
    expect(NOT_FRIENDS_REASON).toBe(CONTRACT_NOT_FRIENDS_REASON);
  });
});

describe('openDirectConversation: friends only (BUG-001)', () => {
  const ports = (friends: FriendshipChecker | undefined, blocks = new FakeBlockChecker()) => ({
    conversations: new FakeConversationRepository(),
    memberships: new FakeMembershipRepository(),
    blocks,
    friends,
    clock,
  });

  it('is refused 403 NOT_FRIENDS for two people who are not friends, in either direction', async () => {
    const p = ports(new FakeFriendshipChecker());
    expectNotFriends(await openDirectConversation(p, { callerId: 'an', otherUserId: 'binh' }));
    expectNotFriends(await openDirectConversation(p, { callerId: 'binh', otherUserId: 'an' }));
  });

  it('creates nothing when refused', async () => {
    const p = ports(new FakeFriendshipChecker());
    await openDirectConversation(p, { callerId: 'an', otherUserId: 'binh' });
    const found = await p.conversations.findDirectByKey(directKeyFor('an', 'binh'));
    expect(found.ok && found.value).toBeNull();
  });

  it('opens one between friends', async () => {
    const p = ports(new FakeFriendshipChecker().befriend('an', 'binh'));
    const opened = await openDirectConversation(p, { callerId: 'an', otherUserId: 'binh' });
    expect(opened.ok).toBe(true);
  });

  it('refuses re-opening an existing conversation once they are no longer friends', async () => {
    const friends = new FakeFriendshipChecker().befriend('an', 'binh');
    const p = ports(friends);
    expect((await openDirectConversation(p, { callerId: 'an', otherUserId: 'binh' })).ok).toBe(true);

    friends.unfriend('an', 'binh');
    expectNotFriends(await openDirectConversation(p, { callerId: 'binh', otherUserId: 'an' }));
  });

  it('a blocked pair hears BLOCKED, never NOT_FRIENDS — a block must not reveal itself as "not friends"', async () => {
    const p = ports(new FakeFriendshipChecker(), new FakeBlockChecker().block('binh', 'an'));
    const result = await openDirectConversation(p, { callerId: 'an', otherUserId: 'binh' });
    expect(!result.ok && result.error).toEqual(blockedError());
  });

  it('fails closed when no friendship check is wired', async () => {
    const result = await openDirectConversation(ports(undefined), { callerId: 'an', otherUserId: 'binh' });
    expect(!result.ok && result.error.code).toBe('INTERNAL');
  });

  it('passes a check failure through', async () => {
    const down: FriendshipChecker = { friendsBetween: async () => err(appError(ErrorCode.Internal, 'down')) };
    const result = await openDirectConversation(ports(down), { callerId: 'an', otherUserId: 'binh' });
    expect(!result.ok && result.error.message).toBe('down');
  });
});

describe('sendMessage: friends only (BUG-001)', () => {
  const sendPorts = (friends: FriendshipChecker | undefined, blocks = new FakeBlockChecker()) => ({
    conversations: new FakeConversationRepository([direct, group]),
    memberships: new FakeMembershipRepository([
      member('direct-1', 'an'),
      member('direct-1', 'binh'),
      member('group-1', 'an'),
      member('group-1', 'binh'),
    ]),
    messages: new FakeMessageRepository(),
    blocks,
    friends,
    clock,
  });

  const send = (p: ReturnType<typeof sendPorts>, conversationId: string, senderId: string) =>
    sendMessage(p, {
      conversationId,
      senderId,
      kind: 'text',
      body: 'chào',
      clientMsgId: `${conversationId}-${senderId}-${Math.random()}`,
    });

  it('in an existing direct conversation between non-friends is refused 403 NOT_FRIENDS both ways', async () => {
    const p = sendPorts(new FakeFriendshipChecker());
    expectNotFriends(await send(p, 'direct-1', 'an'));
    expectNotFriends(await send(p, 'direct-1', 'binh'));
  });

  it('goes through between friends, is refused once unfriended, and resumes when they are friends again', async () => {
    const friends = new FakeFriendshipChecker().befriend('an', 'binh');
    const p = sendPorts(friends);
    expect((await send(p, 'direct-1', 'an')).ok).toBe(true);

    friends.unfriend('an', 'binh');
    expectNotFriends(await send(p, 'direct-1', 'an'));
    // What was said stays readable: only new content is refused.
    const history = await p.messages.listInRange('direct-1', 0, 100, 0, 50);
    expect(history.ok && history.value).toHaveLength(1);

    friends.befriend('an', 'binh');
    expect((await send(p, 'direct-1', 'binh')).ok).toBe(true);
  });

  it('a group is never checked', async () => {
    const p = sendPorts(new FakeFriendshipChecker());
    expect((await send(p, 'group-1', 'an')).ok).toBe(true);
    expect(
      (
        await sendMessage(
          { ...p, friends: undefined },
          {
            conversationId: 'group-1',
            senderId: 'binh',
            kind: 'text',
            body: 'xin chào',
            clientMsgId: 'g-2',
          },
        )
      ).ok,
    ).toBe(true);
  });

  it('a blocked pair hears BLOCKED first', async () => {
    const p = sendPorts(new FakeFriendshipChecker(), new FakeBlockChecker().block('an', 'binh'));
    const result = await send(p, 'direct-1', 'binh');
    expect(!result.ok && result.error).toEqual(blockedError());
  });

  it('fails closed when no friendship check is wired, for a direct send only', async () => {
    const p = sendPorts(undefined);
    const refused = await send(p, 'direct-1', 'an');
    expect(!refused.ok && refused.error.code).toBe('INTERNAL');
  });
});

describe('forwardMessage: friends only (BUG-001)', () => {
  const setup = async (friends: FriendshipChecker | undefined) => {
    const conversations = new FakeConversationRepository([group, direct]);
    const memberships = new FakeMembershipRepository([
      member('group-1', 'an'),
      member('direct-1', 'an'),
      member('direct-1', 'binh'),
    ]);
    const messages = new FakeMessageRepository();
    const original = await messages.send('group-1', 'an', { value: 'text' }, 'xin chào', 'c-1', NOW);
    if (!original.ok) throw new Error('setup failed');
    const ports = { conversations, memberships, messages, blocks: new FakeBlockChecker(), friends, clock };
    const forward = () =>
      forwardMessage(ports, {
        callerId: 'an',
        sourceConversationId: 'group-1',
        messageId: original.value.id,
        targetConversationId: 'direct-1',
        clientMsgId: 'f-1',
      });
    return { forward };
  };

  it('into a direct conversation with a non-friend is refused 403 NOT_FRIENDS', async () => {
    const { forward } = await setup(new FakeFriendshipChecker());
    expectNotFriends(await forward());
  });

  it('into a direct conversation with a friend goes through', async () => {
    const { forward } = await setup(new FakeFriendshipChecker().befriend('an', 'binh'));
    expect((await forward()).ok).toBe(true);
  });
});

/** BUG-012 — a block cuts reactions and read receipts, not only messages. */
describe('reactions and read receipts across a block (BUG-012)', () => {
  const message = {
    id: 'm-1',
    conversationId: 'direct-1',
    senderId: 'binh',
    kind: { value: 'text' as const },
    body: 'hi',
    clientMsgId: 'c-1',
    seq: 1,
    createdAt: NOW,
    deletedAt: null,
    retractedAt: null,
    retractedBy: null,
    retractedReason: null,
  };

  const build = (blocks: FakeBlockChecker | undefined) => ({
    conversations: new FakeConversationRepository([direct]),
    memberships: new FakeMembershipRepository([member('direct-1', 'an'), member('direct-1', 'binh')]),
    messages: new FakeMessageRepository([message]),
    reactions: new FakeReactionRepository(),
    readState: new FakeReadStateRepository(),
    events: new RecordingEventPublisher() as EventPublisher & { published: ChatEvent[] },
    blocks,
    clock,
  });

  it('setReaction is refused 403 BLOCKED across a block, both ways, and publishes nothing', async () => {
    const p = build(new FakeBlockChecker().block('binh', 'an'));
    for (const callerId of ['an', 'binh']) {
      const result = await setReaction(p, {
        conversationId: 'direct-1',
        messageId: 'm-1',
        callerId,
        code: 'heart',
      });
      expect(!result.ok && result.error).toEqual(blockedError());
    }
    expect(p.events.published).toEqual([]);
  });

  it('setReaction works in a direct conversation with no block', async () => {
    const p = build(new FakeBlockChecker());
    const result = await setReaction(p, {
      conversationId: 'direct-1',
      messageId: 'm-1',
      callerId: 'an',
      code: 'heart',
    });
    expect(result.ok).toBe(true);
    expect(p.events.published).toHaveLength(1);
  });

  it('removeReaction is refused 403 BLOCKED across a block and publishes nothing', async () => {
    const p = build(new FakeBlockChecker().block('an', 'binh'));
    const result = await removeReaction(p, {
      conversationId: 'direct-1',
      messageId: 'm-1',
      callerId: 'binh',
    });
    expect(!result.ok && result.error).toEqual(blockedError());
    expect(p.events.published).toEqual([]);
  });

  it('reactions fail closed in a direct conversation with no block check wired', async () => {
    const p = build(undefined);
    const result = await setReaction(p, {
      conversationId: 'direct-1',
      messageId: 'm-1',
      callerId: 'an',
      code: 'heart',
    });
    expect(!result.ok && result.error.code).toBe('INTERNAL');
  });

  it('markRead across a block still moves the reader’s own mark but announces nothing', async () => {
    const p = build(new FakeBlockChecker().block('binh', 'an'));
    const result = await markRead(p, { conversationId: 'direct-1', callerId: 'an', seq: 5 });
    expect(result.ok).toBe(true);
    expect(p.readState.readMarks.get('direct-1:an')).toBe(5);
    expect(p.events.published).toEqual([]);
  });

  it('markRead with no block announces the receipt as before', async () => {
    const p = build(new FakeBlockChecker());
    await markRead(p, { conversationId: 'direct-1', callerId: 'an', seq: 5 });
    expect(p.events.published).toHaveLength(1);
  });

  it('markRead announces nothing when no block check is wired (fails closed for the peer’s privacy)', async () => {
    const p = build(undefined);
    const result = await markRead(p, { conversationId: 'direct-1', callerId: 'an', seq: 5 });
    expect(result.ok).toBe(true);
    expect(p.events.published).toEqual([]);
  });
});
