import { describe, expect, it } from 'vitest';
import { blockUser } from '@identity/application/block-user.js';
import { getUserProfile } from '@identity/application/get-user-profile.js';
import { listBlocks } from '@identity/application/list-blocks.js';
import { listContacts } from '@identity/application/list-contacts.js';
import { respondToFriendRequest } from '@identity/application/respond-to-friend-request.js';
import { sendFriendRequest } from '@identity/application/send-friend-request.js';
import { unblockUser } from '@identity/application/unblock-user.js';
import { FakeProfileRepository } from '@identity/tests/unit/fakes.js';
import { people, profile } from '@identity/tests/unit/support.js';

type Ports = ReturnType<typeof people>;

const befriend = async (ports: Ports, a: string, b: string): Promise<void> => {
  const sent = await sendFriendRequest(ports, { fromUserId: a, toUserId: b });
  if (!sent.ok) throw new Error(sent.error.message);
  await respondToFriendRequest(ports, {
    callerId: b,
    requestId: sent.value.request.id,
    response: 'accepted',
  });
};

const stateOf = async (ports: Ports, viewer: string, other: string) => {
  const view = await getUserProfile(ports, { callerId: viewer, userId: other });
  if (!view.ok) throw new Error(view.error.message);
  return view.value.friendship;
};

describe('blockUser (D-120)', () => {
  it('ends the friendship', async () => {
    const ports = people();
    await befriend(ports, 'an', 'binh');

    const blocked = await blockUser(ports, { blockerId: 'binh', blockedId: 'an' });

    expect(blocked.ok).toBe(true);
    const contacts = await listContacts(ports, { ownerId: 'an' });
    expect(contacts.ok && contacts.value).toEqual([]);
  });

  it('ends a pending request, whoever sent it', async () => {
    const ports = people();
    await sendFriendRequest(ports, { fromUserId: 'an', toUserId: 'binh' });
    await sendFriendRequest(ports, { fromUserId: 'chi', toUserId: 'an' });

    await blockUser(ports, { blockerId: 'an', blockedId: 'binh' });
    await blockUser(ports, { blockerId: 'an', blockedId: 'chi' });

    const out = await ports.requests.listPending('an', 'outgoing');
    const inc = await ports.requests.listPending('an', 'incoming');
    expect(out.ok && out.value).toEqual([]);
    expect(inc.ok && inc.value).toEqual([]);
  });

  it('refuses yourself and an unknown user', async () => {
    const ports = people();
    const self = await blockUser(ports, { blockerId: 'an', blockedId: 'an' });
    const nobody = await blockUser(ports, { blockerId: 'an', blockedId: 'nobody' });
    expect(!self.ok && self.error.code).toBe('INVALID');
    expect(!nobody.ok && nobody.error.code).toBe('NOT_FOUND');
  });

  it('is idempotent, and listed once', async () => {
    const ports = people();
    await blockUser(ports, { blockerId: 'an', blockedId: 'binh' });
    await blockUser(ports, { blockerId: 'an', blockedId: 'binh' });

    const listed = await listBlocks(ports, { blockerId: 'an' });
    expect(listed.ok && listed.value.map((b) => [b.block.blockedId, b.profile?.displayName.value])).toEqual([
      ['binh', 'Bình'],
    ]);
  });
});

describe('unblockUser (D-120)', () => {
  it('lifts the block, but the friendship does not come back', async () => {
    const ports = people();
    await befriend(ports, 'an', 'binh');
    await blockUser(ports, { blockerId: 'an', blockedId: 'binh' });

    const lifted = await unblockUser(ports, { blockerId: 'an', blockedId: 'binh' });

    expect(lifted.ok).toBe(true);
    expect(await stateOf(ports, 'an', 'binh')).toBe('none');
    const listed = await listBlocks(ports, { blockerId: 'an' });
    expect(listed.ok && listed.value).toEqual([]);
    // …and a new request is allowed again.
    const again = await sendFriendRequest(ports, { fromUserId: 'binh', toUserId: 'an' });
    expect(again.ok).toBe(true);
  });

  it('is idempotent: unblocking someone never blocked succeeds', async () => {
    const result = await unblockUser(people(), { blockerId: 'an', blockedId: 'binh' });
    expect(result.ok).toBe(true);
  });
});

describe('getUserProfile (D-120, FR-1.3)', () => {
  it('reads each friendship state from the viewer’s side', async () => {
    const ports = people();
    expect(await stateOf(ports, 'an', 'binh')).toBe('none');

    await sendFriendRequest(ports, { fromUserId: 'an', toUserId: 'binh' });
    expect(await stateOf(ports, 'an', 'binh')).toBe('outgoing');
    expect(await stateOf(ports, 'binh', 'an')).toBe('incoming');

    await sendFriendRequest(ports, { fromUserId: 'binh', toUserId: 'an' });
    expect(await stateOf(ports, 'an', 'binh')).toBe('friends');
    expect(await stateOf(ports, 'binh', 'an')).toBe('friends');
  });

  it('shows the blocker `blocked_by_me`, and the blocked person only `none` — a block is not announced', async () => {
    const ports = people();
    await befriend(ports, 'an', 'binh');
    await blockUser(ports, { blockerId: 'an', blockedId: 'binh' });

    expect(await stateOf(ports, 'an', 'binh')).toBe('blocked_by_me');
    expect(await stateOf(ports, 'binh', 'an')).toBe('none');
  });

  it('a soft-deleted or unknown profile is NOT_FOUND', async () => {
    const ports = {
      ...people(),
      profiles: new FakeProfileRepository([profile('ghost', 'Ghost', new Date())]),
    };
    const ghost = await getUserProfile(ports, { callerId: 'an', userId: 'ghost' });
    const nobody = await getUserProfile(ports, { callerId: 'an', userId: 'nobody' });
    expect(!ghost.ok && ghost.error.code).toBe('NOT_FOUND');
    expect(!nobody.ok && nobody.error.code).toBe('NOT_FOUND');
  });
});
