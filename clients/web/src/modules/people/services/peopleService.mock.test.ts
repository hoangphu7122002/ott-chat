import { describe, expect, it } from 'vitest';
import { createMockPeopleService } from './peopleService.mock';

const ME = 'me';

async function friendship(service: ReturnType<typeof createMockPeopleService>, userId: string) {
  const user = await service.getUser(userId);
  if (!user.ok) throw new Error(`getUser failed: ${user.error.code}`);
  return user.value.friendship;
}

describe('mock people — friend-request state machine (D-120)', () => {
  it('seeds one of each state, so every screen state is reachable', async () => {
    const service = createMockPeopleService(ME);

    expect(await friendship(service, 'seed-alice')).toBe('friends');
    expect(await friendship(service, 'seed-cuong')).toBe('incoming');
    expect(await friendship(service, 'seed-em')).toBe('outgoing');
    expect(await friendship(service, 'seed-dung')).toBe('none');
    expect((await service.getUser('nobody')).ok).toBe(false);
  });

  it('send → outgoing; sending again returns the same request', async () => {
    const service = createMockPeopleService(ME);

    const first = await service.sendFriendRequest('seed-dung');
    const again = await service.sendFriendRequest('seed-dung');
    if (!first.ok || !again.ok) throw new Error('send failed');
    expect(again.value.id).toBe(first.value.id);
    expect(first.value).toMatchObject({ fromUserId: ME, toUserId: 'seed-dung', status: 'pending' });
    expect(first.value.other.displayName).toBe('Phạm Thị Dung');
    expect(await friendship(service, 'seed-dung')).toBe('outgoing');

    const outgoing = await service.listFriendRequests('outgoing');
    expect(outgoing.ok && outgoing.value.map((r) => r.toUserId).sort()).toEqual(['seed-dung', 'seed-em']);
  });

  it('sending to someone who already asked accepts their request', async () => {
    const service = createMockPeopleService(ME);

    const result = await service.sendFriendRequest('seed-cuong');
    expect(result.ok && result.value).toMatchObject({ fromUserId: 'seed-cuong', status: 'accepted' });
    expect(await friendship(service, 'seed-cuong')).toBe('friends');
  });

  it('accept/decline are the recipient’s, cancel the sender’s; a settled request cannot move', async () => {
    const service = createMockPeopleService(ME);
    const incoming = await service.listFriendRequests('incoming');
    const outgoing = await service.listFriendRequests('outgoing');
    if (!incoming.ok || !outgoing.ok) throw new Error('list failed');
    const theirs = incoming.value[0]!;
    const mine = outgoing.value[0]!;

    expect((await service.cancelFriendRequest(theirs.id)).ok).toBe(false);
    expect((await service.acceptFriendRequest(mine.id)).ok).toBe(false);

    const accepted = await service.acceptFriendRequest(theirs.id);
    expect(accepted.ok && accepted.value.status).toBe('accepted');
    const twice = await service.declineFriendRequest(theirs.id);
    expect(twice.ok || twice.error.code).toBe('CONFLICT');

    const cancelled = await service.cancelFriendRequest(mine.id);
    expect(cancelled.ok && cancelled.value.status).toBe('cancelled');
    expect(await friendship(service, 'seed-em')).toBe('none');

    const pendingIn = await service.listFriendRequests('incoming');
    expect(pendingIn.ok && pendingIn.value).toEqual([]);
  });

  it('decline leaves no friendship; unfriend ends one', async () => {
    const service = createMockPeopleService(ME);
    const incoming = await service.listFriendRequests('incoming');
    if (!incoming.ok) throw new Error('list failed');

    await service.declineFriendRequest(incoming.value[0]!.id);
    expect(await friendship(service, 'seed-cuong')).toBe('none');

    await service.unfriend('seed-alice');
    expect(await friendship(service, 'seed-alice')).toBe('none');
  });

  it('block ends friendship and pending requests, refuses a new request, and unblock does not restore', async () => {
    const service = createMockPeopleService(ME);

    await service.block('seed-alice');
    await service.block('seed-cuong');
    expect(await friendship(service, 'seed-alice')).toBe('blocked_by_me');
    const blocks = await service.listBlocks();
    expect(blocks.ok && blocks.value.map((b) => b.userId).sort()).toEqual(['seed-alice', 'seed-cuong']);
    const incoming = await service.listFriendRequests('incoming');
    expect(incoming.ok && incoming.value).toEqual([]);

    const refused = await service.sendFriendRequest('seed-alice');
    expect(refused.ok || refused.error.code).toBe('FORBIDDEN');

    await service.unblock('seed-alice');
    expect(await friendship(service, 'seed-alice')).toBe('none');
  });
});

describe('mock people — suggestions (D-160)', () => {
  const ids = async (service: ReturnType<typeof createMockPeopleService>) => {
    const result = await service.listSuggestions();
    if (!result.ok) throw new Error('listSuggestions failed');
    return result.value.map((person) => [person.id, person.mutualCount]);
  };

  it('lists strangers most mutual first, never a friend, a request or yourself', async () => {
    const service = createMockPeopleService(ME);
    expect(await ids(service)).toEqual([
      ['seed-dung', 3],
      ['seed-departed', 1],
    ]);
  });

  it('drops someone once asked, or blocked, and brings them back when unblocked', async () => {
    const service = createMockPeopleService(ME);
    await service.sendFriendRequest('seed-dung');
    expect(await ids(service)).toEqual([['seed-departed', 1]]);

    await service.block('seed-departed');
    expect(await ids(service)).toEqual([]);

    await service.unblock('seed-departed');
    expect(await ids(service)).toEqual([['seed-departed', 1]]);
  });

  it('honours the limit', async () => {
    const service = createMockPeopleService(ME);
    const one = await service.listSuggestions(1);
    expect(one.ok && one.value).toHaveLength(1);
  });
});
