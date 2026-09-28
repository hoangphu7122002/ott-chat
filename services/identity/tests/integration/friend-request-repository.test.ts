import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createFriendRequestRepository } from '@identity/adapters/outbound/store/friend-request-repository.js';
import { createTestProfile, db, sql } from './support.js';

const repository = createFriendRequestRepository(db);

const pair = async () => {
  const a = await createTestProfile();
  const b = await createTestProfile();
  return { a: a.id, b: b.id };
};

describe('the friend request repository (D-120)', () => {
  it('creates a pending request and finds it live from either side', async () => {
    const { a, b } = await pair();
    const created = await repository.create(uuidv7(), a, b, new Date());
    expect(created.ok && created.value).toMatchObject({ fromUserId: a, toUserId: b, status: 'pending' });

    const fromB = await repository.findLiveBetween(b, a);
    expect(fromB.ok && fromB.value?.fromUserId).toBe(a);
  });

  it('refuses a second live row for the pair, in either direction, as CONFLICT — the partial unique index', async () => {
    const { a, b } = await pair();
    await repository.create(uuidv7(), a, b, new Date());

    const same = await repository.create(uuidv7(), a, b, new Date());
    const reverse = await repository.create(uuidv7(), b, a, new Date());

    expect(!same.ok && same.error.code).toBe('CONFLICT');
    expect(!reverse.ok && reverse.error.code).toBe('CONFLICT');
  });

  it('respond moves a pending request once: a second answer finds it no longer pending', async () => {
    const { a, b } = await pair();
    const created = await repository.create(uuidv7(), a, b, new Date());
    if (!created.ok) throw new Error(created.error.message);

    const accepted = await repository.respond(created.value.id, 'accepted', new Date());
    const again = await repository.respond(created.value.id, 'declined', new Date());

    expect(accepted.ok && accepted.value?.status).toBe('accepted');
    expect(accepted.ok && accepted.value?.respondedAt).toBeInstanceOf(Date);
    expect(again.ok && again.value).toBeNull();
  });

  it('a declined request frees the pair for a new one', async () => {
    const { a, b } = await pair();
    const first = await repository.create(uuidv7(), a, b, new Date());
    if (!first.ok) throw new Error(first.error.message);
    await repository.respond(first.value.id, 'declined', new Date());

    const second = await repository.create(uuidv7(), b, a, new Date());
    expect(second.ok).toBe(true);
  });

  it('listFriends sees accepted rows from both sides; listPending splits by direction', async () => {
    const { a, b } = await pair();
    const c = (await createTestProfile()).id;
    const ab = await repository.create(uuidv7(), a, b, new Date());
    if (!ab.ok) throw new Error(ab.error.message);
    await repository.respond(ab.value.id, 'accepted', new Date());
    await repository.create(uuidv7(), c, a, new Date());

    const friendsOfB = await repository.listFriends(b);
    const incomingA = await repository.listPending(a, 'incoming');
    const outgoingA = await repository.listPending(a, 'outgoing');

    expect(friendsOfB.ok && friendsOfB.value.map((r) => r.id)).toEqual([ab.value.id]);
    expect(incomingA.ok && incomingA.value.map((r) => r.fromUserId)).toEqual([c]);
    expect(outgoingA.ok && outgoingA.value).toEqual([]);
  });

  it('endBetween soft-deletes the live row (NFR-10): the row stays, every read ignores it', async () => {
    const { a, b } = await pair();
    const created = await repository.create(uuidv7(), a, b, new Date());
    if (!created.ok) throw new Error(created.error.message);
    await repository.respond(created.value.id, 'accepted', new Date());

    const ended = await repository.endBetween(b, a, new Date());

    expect(ended.ok).toBe(true);
    const rows = await sql<{ deleted_at: Date | null }[]>`
      select deleted_at from identity.friend_requests where id = ${created.value.id}`;
    expect(rows[0]?.deleted_at).not.toBeNull();
    const found = await repository.findById(created.value.id);
    expect(found.ok && found.value).toBeNull();
    const live = await repository.findLiveBetween(a, b);
    expect(live.ok && live.value).toBeNull();
    const friends = await repository.listFriends(a);
    expect(friends.ok && friends.value).toEqual([]);
    // …and the pair may start again.
    expect((await repository.create(uuidv7(), a, b, new Date())).ok).toBe(true);
  });
});
