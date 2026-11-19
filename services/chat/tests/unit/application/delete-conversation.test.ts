import { describe, expect, it } from 'vitest';
import { ErrorCode, fixedClock, isOk } from '@ott/kernel';
import { deleteConversationForUser } from '@chat/application/delete-conversation.js';
import { openDirectConversation } from '@chat/application/open-direct-conversation.js';
import {
  FakeConversationPreferenceRepository,
  FakeConversationRepository,
  FakeMembershipRepository,
} from '@chat/tests/unit/fakes.js';
import { FakeBlockChecker, FakeFriendshipChecker } from '@chat/tests/unit/people-fakes.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Membership } from '@chat/domain/membership.js';

const T0 = new Date('2026-01-01T00:00:00Z');

const convo = (id: string, deletedAt: Date | null = null): Conversation => ({
  id,
  kind: { value: 'group' },
  directKey: null,
  groupName: { value: id },
  avatarUrl: null,
  ownerId: 'ann',
  createdAt: T0,
  deletedAt,
});

const membership = (userId: string, deletedAt: Date | null = null): Membership => ({
  conversationId: 'c-1',
  userId,
  role: { value: 'member' },
  joinedAtSeq: 0,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt,
});

const setup = (conversation: Conversation = convo('c-1'), members: Membership[] = []) => {
  const conversations = new FakeConversationRepository([conversation]);
  const memberships = new FakeMembershipRepository(
    members.length > 0 ? members : [membership('ann'), membership('bob')],
  );
  const preferences = new FakeConversationPreferenceRepository();
  return {
    memberships,
    preferences,
    ports: { conversations, memberships, preferences, clock: fixedClock(T0) },
  };
};

describe('deleteConversationForUser (BUG-010)', () => {
  it('hides the conversation for the caller only', async () => {
    const { preferences, ports } = setup();
    const result = await deleteConversationForUser(ports, { conversationId: 'c-1', callerId: 'ann' });
    expect(isOk(result)).toBe(true);
    expect(preferences.hidden.has('c-1:ann')).toBe(true);
    expect(preferences.hidden.has('c-1:bob')).toBe(false);
  });

  it('D-163 — a former member can delete the read-only thread from their own list', async () => {
    const { preferences, ports } = setup(convo('c-1'), [
      membership('ann'),
      { ...membership('bob', T0), leftAtSeq: 4 },
    ]);
    const result = await deleteConversationForUser(ports, { conversationId: 'c-1', callerId: 'bob' });
    expect(isOk(result)).toBe(true);
    expect(preferences.hidden.has('c-1:bob')).toBe(true);
  });

  it('leaves the caller a member — it is a view, not leaving the group', async () => {
    const { memberships, ports } = setup();
    await deleteConversationForUser(ports, { conversationId: 'c-1', callerId: 'ann' });
    const found = await memberships.find('c-1', 'ann');
    expect(found.ok && found.value !== null).toBe(true);
  });

  it('unpins what it hides', async () => {
    const { preferences, ports } = setup();
    await preferences.set('c-1', 'ann', { pinnedAt: T0 });
    await deleteConversationForUser(ports, { conversationId: 'c-1', callerId: 'ann' });
    expect(preferences.get('c-1', 'ann').pinnedAt).toBeNull();
  });

  it('is idempotent', async () => {
    const { ports } = setup();
    const first = await deleteConversationForUser(ports, { conversationId: 'c-1', callerId: 'ann' });
    const second = await deleteConversationForUser(ports, { conversationId: 'c-1', callerId: 'ann' });
    expect(isOk(first) && isOk(second)).toBe(true);
  });

  it('refuses a caller who is not a member, so deleting cannot probe for conversations', async () => {
    const { preferences, ports } = setup();
    const result = await deleteConversationForUser(ports, { conversationId: 'c-1', callerId: 'mallory' });
    expect(!result.ok && result.error.code).toBe(ErrorCode.Forbidden);
    expect(preferences.hidden.size).toBe(0);
  });

  it('refuses a caller who already left', async () => {
    const { ports } = setup(convo('c-1'), [membership('ann', T0)]);
    const result = await deleteConversationForUser(ports, { conversationId: 'c-1', callerId: 'ann' });
    expect(!result.ok && result.error.code).toBe(ErrorCode.Forbidden);
  });

  it('answers not-found for a conversation that is gone', async () => {
    const { ports } = setup(convo('c-1', T0));
    const result = await deleteConversationForUser(ports, { conversationId: 'c-1', callerId: 'ann' });
    expect(!result.ok && result.error.code).toBe(ErrorCode.NotFound);
  });
});

describe('openDirectConversation after a delete (BUG-010)', () => {
  it('puts the thread back in the opener list, since they asked for it', async () => {
    const conversations = new FakeConversationRepository();
    const memberships = new FakeMembershipRepository();
    const preferences = new FakeConversationPreferenceRepository();
    const ports = {
      conversations,
      memberships,
      preferences,
      blocks: new FakeBlockChecker(),
      friends: new FakeFriendshipChecker().befriend('an', 'binh'),
      clock: fixedClock(T0),
    };

    const opened = await openDirectConversation(ports, { callerId: 'an', otherUserId: 'binh' });
    if (!opened.ok) throw new Error('expected ok');
    await preferences.hide(opened.value.id, 'an', T0);
    expect(preferences.hidden.has(`${opened.value.id}:an`)).toBe(true);

    await openDirectConversation(ports, { callerId: 'an', otherUserId: 'binh' });
    expect(preferences.hidden.has(`${opened.value.id}:an`)).toBe(false);
  });
});
