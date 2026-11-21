import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createFriendRequestRepository } from '@identity/adapters/outbound/store/friend-request-repository.js';
import { createTestProfile, db, sql } from './support.js';

const repository = createFriendRequestRepository(db);

/** What the trigger wrote for one request (D-159): its snapshots, oldest first. */
const events = async (requestId: string) =>
  sql<
    {
      payload: {
        status: string;
        fromUserId: string;
        toUserId: string;
        deletedAt: string | null;
        fromDisplayName?: string | null;
      };
    }[]
  >`
    select payload from identity.outbox
     where type = 'FriendshipChanged' and payload->>'requestId' = ${requestId}
     order by occurred_at`;

describe('friend_requests_outbox: every change chat copies is an event (D-159, BUG-001)', () => {
  it('writes a snapshot for the request, its acceptance, and the unfriending', async () => {
    const a = await createTestProfile();
    const b = await createTestProfile();
    const created = await repository.create(uuidv7(), a.id, b.id, new Date());
    if (!created.ok) throw new Error(created.error.message);
    const id = created.value.id;

    expect((await events(id)).map((e) => e.payload.status)).toEqual(['pending']);

    await repository.respond(id, 'accepted', new Date());
    await repository.endBetween(a.id, b.id, new Date());

    const all = await events(id);
    expect(all.map((e) => e.payload.status)).toEqual(['pending', 'accepted', 'accepted']);
    expect(all[1]?.payload).toMatchObject({ fromUserId: a.id, toUserId: b.id, deletedAt: null });
    // The last snapshot is the unfriending: still `accepted`, but ended.
    expect(all[2]?.payload.deletedAt).not.toBeNull();
  });

  it('a write that changes neither status nor deleted_at is no event', async () => {
    const a = await createTestProfile();
    const b = await createTestProfile();
    const created = await repository.create(uuidv7(), a.id, b.id, new Date());
    if (!created.ok) throw new Error(created.error.message);
    const id = created.value.id;

    await sql`update identity.friend_requests set responded_at = now() where id = ${id}`;

    expect(await events(id)).toHaveLength(1);
  });

  // D-193 — the snapshot names the requester, so a phone notification can say who asked.
  it('carries the requester display name', async () => {
    const a = await createTestProfile({ displayName: 'Ada Asker' });
    const b = await createTestProfile();
    const created = await repository.create(uuidv7(), a.id, b.id, new Date());
    if (!created.ok) throw new Error(created.error.message);

    const [pending] = await events(created.value.id);

    expect(pending?.payload.fromDisplayName).toBe('Ada Asker');
  });
});
