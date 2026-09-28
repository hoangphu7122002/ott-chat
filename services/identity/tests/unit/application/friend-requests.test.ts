import { describe, expect, it } from 'vitest';
import { appError, err, ErrorCode, ok } from '@ott/kernel';
import { listFriendRequests } from '@identity/application/list-friend-requests.js';
import { removeFriend } from '@identity/application/remove-friend.js';
import { respondToFriendRequest } from '@identity/application/respond-to-friend-request.js';
import { sendFriendRequest } from '@identity/application/send-friend-request.js';
import type { FriendRequestResponse } from '@identity/application/ports.js';
import {
  FakeBlockRepository,
  FakeFriendRequestRepository,
  FakeProfileRepository,
} from '@identity/tests/unit/fakes.js';
import { people, profile } from '@identity/tests/unit/support.js';

type Ports = Omit<ReturnType<typeof people>, 'requests' | 'profiles'> & {
  requests: FakeFriendRequestRepository;
  profiles: FakeProfileRepository;
};

const send = (ports: Ports, from: string, to: string) =>
  sendFriendRequest(ports, { fromUserId: from, toUserId: to });

const answer = (ports: Ports, caller: string, requestId: string, response: FriendRequestResponse) =>
  respondToFriendRequest(ports, { callerId: caller, requestId, response });

const sentId = async (ports: Ports, from: string, to: string): Promise<string> => {
  const sent = await send(ports, from, to);
  if (!sent.ok) throw new Error(sent.error.message);
  return sent.value.request.id;
};

describe('sendFriendRequest (D-120)', () => {
  it('opens a pending request, with the recipient resolved as `other`', async () => {
    const ports = people();
    const sent = await send(ports, 'an', 'binh');

    expect(sent.ok).toBe(true);
    if (!sent.ok) return;
    expect(sent.value.request).toMatchObject({ fromUserId: 'an', toUserId: 'binh', status: 'pending' });
    expect(sent.value.other?.displayName.value).toBe('Bình');
  });

  it('is idempotent per pair: asking twice returns the same request', async () => {
    const ports = people();
    const first = await sentId(ports, 'an', 'binh');
    const second = await sentId(ports, 'an', 'binh');

    expect(second).toBe(first);
    expect(ports.requests.rows).toHaveLength(1);
  });

  it('accepts instead when the other side already asked', async () => {
    const ports = people();
    const theirs = await sentId(ports, 'binh', 'an');

    const mine = await send(ports, 'an', 'binh');

    expect(mine.ok && mine.value.request).toMatchObject({ id: theirs, status: 'accepted' });
    expect(ports.requests.rows).toHaveLength(1);
  });

  it('returns the friendship when already friends', async () => {
    const ports = people();
    const id = await sentId(ports, 'an', 'binh');
    await answer(ports, 'binh', id, 'accepted');

    const again = await send(ports, 'binh', 'an');

    expect(again.ok && again.value.request).toMatchObject({ id, status: 'accepted' });
  });

  it('refuses yourself (INVALID) and an unknown user (NOT_FOUND)', async () => {
    const ports = people();
    const self = await send(ports, 'an', 'an');
    const nobody = await send(ports, 'an', 'nobody');

    expect(!self.ok && self.error.code).toBe('INVALID');
    expect(!nobody.ok && nobody.error.code).toBe('NOT_FOUND');
  });

  it('refuses a soft-deleted user as NOT_FOUND', async () => {
    const ports = {
      ...people(),
      profiles: new FakeProfileRepository([profile('ghost', 'Ghost', new Date())]),
    };
    const result = await send(ports, 'an', 'ghost');
    expect(!result.ok && result.error.code).toBe('NOT_FOUND');
  });

  it('is refused 403 BLOCKED either way round, with the same error', async () => {
    const ports = people();
    await ports.blocks.block('binh', 'an', ports.clock.now());

    const blockedAsks = await send(ports, 'an', 'binh');
    const blockerAsks = await send(ports, 'binh', 'an');

    expect(blockedAsks.ok).toBe(false);
    expect(blockerAsks.ok).toBe(false);
    if (blockedAsks.ok || blockerAsks.ok) return;
    expect(blockedAsks.error).toEqual({
      code: 'FORBIDDEN',
      message: expect.any(String),
      detail: { reason: 'BLOCKED' },
    });
    expect(blockerAsks.error).toEqual(blockedAsks.error);
    expect(ports.requests.rows).toHaveLength(0);
  });

  it('settles against the winner when a concurrent insert takes the pair first', async () => {
    /** The first read misses the other side's row, as if it landed just after. */
    class RacingRequests extends FakeFriendRequestRepository {
      private reads = 0;
      override async findLiveBetween(a: string, b: string) {
        return this.reads++ === 0 ? ok(null) : super.findLiveBetween(a, b);
      }
    }
    const ports = { ...people(), requests: new RacingRequests() };
    const theirs = await ports.requests.create('theirs', 'binh', 'an', ports.clock.now());
    if (!theirs.ok) throw new Error('setup failed');

    const result = await send(ports, 'an', 'binh');

    expect(result.ok && result.value.request).toMatchObject({ id: 'theirs', status: 'accepted' });
  });

  it('passes a store failure through', async () => {
    class DownBlocks extends FakeBlockRepository {
      override async existsBetween() {
        return err(appError(ErrorCode.Internal, 'down'));
      }
    }
    const result = await send({ ...people(), blocks: new DownBlocks() }, 'an', 'binh');
    expect(!result.ok && result.error.code).toBe('INTERNAL');
  });
});

describe('respondToFriendRequest (D-120)', () => {
  it('the recipient accepts; both become friends', async () => {
    const ports = people();
    const id = await sentId(ports, 'an', 'binh');

    const accepted = await answer(ports, 'binh', id, 'accepted');

    expect(accepted.ok && accepted.value.request.status).toBe('accepted');
    expect(accepted.ok && accepted.value.other?.displayName.value).toBe('An');
    const friends = await ports.requests.listFriends('an');
    expect(friends.ok && friends.value).toHaveLength(1);
  });

  it('the recipient declines; the sender may ask again later', async () => {
    const ports = people();
    const id = await sentId(ports, 'an', 'binh');
    const declined = await answer(ports, 'binh', id, 'declined');
    expect(declined.ok && declined.value.request.status).toBe('declined');

    const again = await sentId(ports, 'an', 'binh');
    expect(again).not.toBe(id);
  });

  it('the sender cancels', async () => {
    const ports = people();
    const id = await sentId(ports, 'an', 'binh');
    const cancelled = await answer(ports, 'an', id, 'cancelled');
    expect(cancelled.ok && cancelled.value.request.status).toBe('cancelled');
  });

  it('the sender may not accept or decline their own request (FORBIDDEN)', async () => {
    const ports = people();
    const id = await sentId(ports, 'an', 'binh');
    const accept = await answer(ports, 'an', id, 'accepted');
    const decline = await answer(ports, 'an', id, 'declined');
    expect(!accept.ok && accept.error.code).toBe('FORBIDDEN');
    expect(!decline.ok && decline.error.code).toBe('FORBIDDEN');
  });

  it('the recipient may not cancel (FORBIDDEN)', async () => {
    const ports = people();
    const id = await sentId(ports, 'an', 'binh');
    const cancel = await answer(ports, 'binh', id, 'cancelled');
    expect(!cancel.ok && cancel.error.code).toBe('FORBIDDEN');
  });

  it('a stranger, or an unknown id, is NOT_FOUND', async () => {
    const ports = people();
    const id = await sentId(ports, 'an', 'binh');
    const stranger = await answer(ports, 'chi', id, 'accepted');
    const unknown = await answer(ports, 'binh', 'no-such-id', 'accepted');
    expect(!stranger.ok && stranger.error.code).toBe('NOT_FOUND');
    expect(!unknown.ok && unknown.error.code).toBe('NOT_FOUND');
  });

  it('answering the same way twice is idempotent; the other way is CONFLICT', async () => {
    const ports = people();
    const id = await sentId(ports, 'an', 'binh');
    await answer(ports, 'binh', id, 'accepted');

    const again = await answer(ports, 'binh', id, 'accepted');
    const flip = await answer(ports, 'binh', id, 'declined');

    expect(again.ok).toBe(true);
    expect(!flip.ok && flip.error.code).toBe('CONFLICT');
  });
});

describe('listFriendRequests (D-120)', () => {
  it('lists pending only, per direction, with the other person', async () => {
    const ports = people();
    await sentId(ports, 'an', 'binh');
    const toAccept = await sentId(ports, 'chi', 'an');
    await answer(ports, 'an', toAccept, 'accepted');

    const outgoing = await listFriendRequests(ports, { userId: 'an', direction: 'outgoing' });
    const incoming = await listFriendRequests(ports, { userId: 'binh', direction: 'incoming' });
    const anIncoming = await listFriendRequests(ports, { userId: 'an', direction: 'incoming' });

    expect(outgoing.ok && outgoing.value.map((r) => r.otherId)).toEqual(['binh']);
    expect(incoming.ok && incoming.value.map((r) => r.other?.displayName.value)).toEqual(['An']);
    expect(anIncoming.ok && anIncoming.value).toEqual([]);
  });
});

describe('removeFriend (D-120)', () => {
  it('ends the friendship, from either side', async () => {
    const ports = people();
    const id = await sentId(ports, 'an', 'binh');
    await answer(ports, 'binh', id, 'accepted');

    const removed = await removeFriend(ports, { callerId: 'binh', userId: 'an' });

    expect(removed.ok).toBe(true);
    const friends = await ports.requests.listFriends('an');
    expect(friends.ok && friends.value).toEqual([]);
  });

  it('is a no-op when not friends, and leaves a pending request alone', async () => {
    const ports = people();
    await sentId(ports, 'an', 'binh');

    const byRecipient = await removeFriend(ports, { callerId: 'binh', userId: 'an' });
    const bySender = await removeFriend(ports, { callerId: 'an', userId: 'binh' });

    expect(byRecipient.ok && bySender.ok).toBe(true);
    const pending = await ports.requests.listPending('binh', 'incoming');
    expect(pending.ok && pending.value).toHaveLength(1);
  });

  it('with cancelOutgoing, withdraws my own pending request — never theirs', async () => {
    const ports = people();
    await sentId(ports, 'an', 'binh');
    await sentId(ports, 'chi', 'an');

    await removeFriend(ports, { callerId: 'an', userId: 'binh', cancelOutgoing: true });
    await removeFriend(ports, { callerId: 'an', userId: 'chi', cancelOutgoing: true });

    const mine = await ports.requests.listPending('an', 'outgoing');
    const theirs = await ports.requests.listPending('an', 'incoming');
    expect(mine.ok && mine.value).toEqual([]);
    expect(theirs.ok && theirs.value).toHaveLength(1);
  });
});
