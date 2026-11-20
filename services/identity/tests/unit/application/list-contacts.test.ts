import { describe, expect, it } from 'vitest';
import { fixedClock, isOk } from '@ott/kernel';
import { listContacts } from '@identity/application/list-contacts.js';
import { removeFriend } from '@identity/application/remove-friend.js';
import { respondToFriendRequest } from '@identity/application/respond-to-friend-request.js';
import { sendFriendRequest } from '@identity/application/send-friend-request.js';
import { createDisplayName } from '@identity/domain/display-name.js';
import { createEmail } from '@identity/domain/email.js';
import type { Profile } from '@identity/domain/profile.js';
import {
  FakeBlockRepository,
  FakeFriendRequestRepository,
  FakeProfileRepository,
} from '@identity/tests/unit/fakes.js';

const clock = fixedClock(new Date('2026-01-01T00:00:00.000Z'));

const profile = (id: string, name: string, deletedAt: Date | null = null): Profile => {
  const email = createEmail(`${id}@example.com`);
  const displayName = createDisplayName(name);
  if (!email.ok || !displayName.ok) throw new Error('setup failed');
  return {
    id,
    email: email.value,
    displayName: displayName.value,
    avatarUrl: null,
    coverUrl: null,
    showReadReceipts: true,
    showLastSeen: true,
    deletedAt,
  };
};

const setup = (seed: Profile[]) => {
  const requests = new FakeFriendRequestRepository();
  const profiles = new FakeProfileRepository(seed);
  const blocks = new FakeBlockRepository();
  const befriend = async (a: string, b: string): Promise<void> => {
    const sent = await sendFriendRequest(
      { requests, blocks, profiles, clock },
      { fromUserId: a, toUserId: b },
    );
    if (!sent.ok) throw new Error(sent.error.message);
    await respondToFriendRequest(
      { requests, profiles, clock },
      { callerId: b, requestId: sent.value.request.id, response: 'accepted' },
    );
  };
  return { requests, profiles, blocks, befriend };
};

describe('listContacts (D-120: the friend list)', () => {
  it('lists friends, whichever side asked', async () => {
    const { requests, profiles, befriend } = setup([
      profile('user-1', 'An'),
      profile('user-2', 'Bob'),
      profile('user-3', 'Carol'),
    ]);
    await befriend('user-1', 'user-2');
    await befriend('user-3', 'user-1');

    const result = await listContacts({ requests, profiles }, { ownerId: 'user-1' });

    expect(isOk(result) && result.value.map((c) => c.contactId).sort()).toEqual(['user-2', 'user-3']);
  });

  it('does not list someone who has only been asked', async () => {
    const { requests, profiles, blocks } = setup([profile('user-1', 'An'), profile('user-2', 'Bob')]);
    await sendFriendRequest(
      { requests, blocks, profiles, clock },
      { fromUserId: 'user-1', toUserId: 'user-2' },
    );

    const result = await listContacts({ requests, profiles }, { ownerId: 'user-1' });

    expect(isOk(result) && result.value).toEqual([]);
  });

  it('carries the person each contact names — FR-1.6 "the person appears", not an id', async () => {
    const { requests, profiles, befriend } = setup([profile('user-1', 'An'), profile('user-2', 'Bob')]);
    await befriend('user-1', 'user-2');

    const result = await listContacts({ requests, profiles }, { ownerId: 'user-1' });

    expect(isOk(result) && result.value[0]?.profile?.displayName.value).toBe('Bob');
  });

  it('keeps a friend whose profile is gone, with no profile — still the owner’s to remove', async () => {
    const { requests, befriend } = setup([profile('user-1', 'An'), profile('user-2', 'Bob')]);
    await befriend('user-1', 'user-2');
    const gone = new FakeProfileRepository([profile('user-2', 'Bob', new Date())]);

    const result = await listContacts({ requests, profiles: gone }, { ownerId: 'user-1' });

    expect(isOk(result) && result.value).toEqual([expect.objectContaining({ profile: null })]);
  });

  it('excludes an ended friendship', async () => {
    const { requests, profiles, befriend } = setup([profile('user-1', 'An'), profile('user-2', 'Bob')]);
    await befriend('user-1', 'user-2');
    await removeFriend({ requests, clock }, { callerId: 'user-2', userId: 'user-1' });

    const result = await listContacts({ requests, profiles }, { ownerId: 'user-1' });

    expect(isOk(result) && result.value).toEqual([]);
  });
});
