import { describe, expect, it } from 'vitest';
import { fixedClock, isErr, isOk } from '@ott/kernel';
import { openDirectConversation } from '@chat/application/open-direct-conversation.js';
import { FakeConversationRepository, FakeMembershipRepository } from '@chat/tests/unit/fakes.js';
import { FakeBlockChecker, FakeFriendshipChecker } from '@chat/tests/unit/people-fakes.js';

const NOW = new Date('2026-01-01T00:00:00Z');

const buildPorts = () => ({
  conversations: new FakeConversationRepository(),
  memberships: new FakeMembershipRepository(),
  blocks: new FakeBlockChecker(),
  friends: new FakeFriendshipChecker().befriend('an', 'binh'),
  clock: fixedClock(NOW),
});

describe('openDirectConversation', () => {
  it('creates a direct conversation between the two users', async () => {
    const ports = buildPorts();
    const result = await openDirectConversation(ports, { callerId: 'an', otherUserId: 'binh' });

    expect(isOk(result)).toBe(true);
    if (!result.ok) return;
    expect(result.value.kind.value).toBe('direct');
    expect(result.value.ownerId).toBeNull();
  });

  it('returns the same conversation regardless of who opens it first', async () => {
    const ports = buildPorts();
    const first = await openDirectConversation(ports, { callerId: 'an', otherUserId: 'binh' });
    const second = await openDirectConversation(ports, { callerId: 'binh', otherUserId: 'an' });

    if (!first.ok || !second.ok) throw new Error('expected ok');
    expect(second.value.id).toBe(first.value.id);
  });

  it('is not an error to open one that already exists', async () => {
    const ports = buildPorts();
    await openDirectConversation(ports, { callerId: 'an', otherUserId: 'binh' });
    const second = await openDirectConversation(ports, { callerId: 'an', otherUserId: 'binh' });
    expect(isOk(second)).toBe(true);
  });

  it('rejects opening a conversation with yourself', async () => {
    const ports = buildPorts();
    const result = await openDirectConversation(ports, { callerId: 'an', otherUserId: 'an' });
    expect(isErr(result)).toBe(true);
  });
});
