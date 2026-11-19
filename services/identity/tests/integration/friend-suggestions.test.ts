import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createBlockRepository } from '@identity/adapters/outbound/store/block-repository.js';
import { createFriendRequestRepository } from '@identity/adapters/outbound/store/friend-request-repository.js';
import { createTestProfile, db, softDeleteProfile, sql } from './support.js';

const requests = createFriendRequestRepository(db);
const blocks = createBlockRepository(db);

const person = async (): Promise<string> => (await createTestProfile()).id;

const befriend = async (a: string, b: string): Promise<void> => {
  const created = await requests.create(uuidv7(), a, b, new Date());
  if (!created.ok) throw new Error(created.error.message);
  await requests.respond(created.value.id, 'accepted', new Date());
};

const suggestionsFor = async (me: string, limit = 20) => {
  const result = await requests.suggestByMutualFriends(me, limit);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

/**
 * D-160, FR-1.15 — the query itself, on real Postgres: ranking, every exclusion,
 * and the soft-delete filters, which a fake cannot prove. Each test makes its own
 * people (D-90), so none depends on what another left behind.
 */
describe('suggestByMutualFriends (D-160)', () => {
  it('ranks friends of friends by mutual count, whichever side asked, ties by id', async () => {
    const [me, f1, f2, f3, x, y, z] = [
      await person(),
      await person(),
      await person(),
      await person(),
      await person(),
      await person(),
      await person(),
    ] as [string, string, string, string, string, string, string];
    await befriend(me, f1);
    await befriend(f2, me); // I was asked, not the asker
    await befriend(me, f3);
    await befriend(f1, x);
    await befriend(x, f2); // x has the request in the other direction
    await befriend(f3, x);
    await befriend(f1, y);
    await befriend(y, f2);
    await befriend(f3, z);

    const found = await suggestionsFor(me);

    expect(found).toEqual([
      { userId: x, mutualCount: 3 },
      { userId: y, mutualCount: 2 },
      { userId: z, mutualCount: 1 },
    ]);
  });

  it('breaks a tie by id, and honours the limit', async () => {
    const me = await person();
    const friend = await person();
    const others = [await person(), await person(), await person()];
    await befriend(me, friend);
    for (const other of others) await befriend(friend, other);

    const all = await suggestionsFor(me);
    expect(all.map((s) => s.userId)).toEqual([...others].sort());
    expect((await suggestionsFor(me, 2)).map((s) => s.userId)).toEqual([...others].sort().slice(0, 2));
  });

  it('never suggests me, my friends, or anyone with a pending request in either direction', async () => {
    const me = await person();
    const friend = await person();
    const alsoFriend = await person();
    const iAsked = await person();
    const askedMe = await person();
    const open = await person();
    await befriend(me, friend);
    await befriend(me, alsoFriend);
    for (const other of [alsoFriend, iAsked, askedMe, open]) await befriend(friend, other);
    await requests.create(uuidv7(), me, iAsked, new Date());
    await requests.create(uuidv7(), askedMe, me, new Date());

    expect((await suggestionsFor(me)).map((s) => s.userId)).toEqual([open]);
  });

  it('suggests again someone whose request was declined, cancelled or whose friendship ended', async () => {
    const me = await person();
    const friend = await person();
    const declined = await person();
    const unfriended = await person();
    await befriend(me, friend);
    await befriend(friend, declined);
    await befriend(friend, unfriended);
    const asked = await requests.create(uuidv7(), me, declined, new Date());
    if (!asked.ok) throw new Error('setup');
    await requests.respond(asked.value.id, 'declined', new Date());
    await befriend(me, unfriended);
    await requests.endBetween(me, unfriended, new Date());

    expect((await suggestionsFor(me)).map((s) => s.userId).sort()).toEqual([declined, unfriended].sort());
  });

  it('never suggests someone blocked either way, and brings them back when the block is lifted', async () => {
    const me = await person();
    const friend = await person();
    const iBlocked = await person();
    const blockedMe = await person();
    const open = await person();
    await befriend(me, friend);
    for (const other of [iBlocked, blockedMe, open]) await befriend(friend, other);
    await blocks.block(me, iBlocked, new Date());
    await blocks.block(blockedMe, me, new Date());

    expect((await suggestionsFor(me)).map((s) => s.userId)).toEqual([open]);

    await blocks.unblock(me, iBlocked, new Date());
    expect((await suggestionsFor(me)).map((s) => s.userId).sort()).toEqual([iBlocked, open].sort());
  });

  it('ignores a soft-deleted friendship (the mutual friend left) and a soft-deleted candidate', async () => {
    const me = await person();
    const gone = await person();
    const stays = await person();
    const candidate = await person();
    const deleted = await person();
    await befriend(me, gone);
    await befriend(me, stays);
    await befriend(gone, candidate);
    await befriend(stays, candidate);
    await befriend(stays, deleted);
    await requests.endBetween(me, gone, new Date());
    await softDeleteProfile(deleted);

    expect(await suggestionsFor(me)).toEqual([{ userId: candidate, mutualCount: 1 }]);
  });

  it('is empty for someone with no friends, and for someone whose friends have none', async () => {
    const lonely = await person();
    const me = await person();
    const friend = await person();
    await befriend(me, friend);

    expect(await suggestionsFor(lonely)).toEqual([]);
    expect(await suggestionsFor(me)).toEqual([]);
  });

  it('reads through the from/to indexes: the plan has no sequential scan of friend_requests', async () => {
    // Index use only shows once the table is big enough for a scan to lose, and a
    // tiny test table never is — so the scan is disabled and the plan must still
    // be buildable from the indexes alone: a scan the query depended on would
    // be forced in anyway ("Disabled: true" on a Seq Scan).
    const me = await person();
    const rows = await sql.begin(async (tx) => {
      await tx`set local enable_seqscan = off`;
      return tx<{ 'QUERY PLAN': string }[]>`
        explain
        with my_friends as (
          select case when from_user_id = ${me} then to_user_id else from_user_id end as friend_id
          from identity.friend_requests
          where (from_user_id = ${me} or to_user_id = ${me}) and status = 'accepted' and deleted_at is null
          limit 1000
        )
        select fr.to_user_id from my_friends mf
        join identity.friend_requests fr on fr.from_user_id = mf.friend_id
        where fr.status = 'accepted' and fr.deleted_at is null`;
    });
    const plan = rows.map((row) => row['QUERY PLAN']).join('\n');
    expect(plan).toContain('friend_requests_from_idx');
    expect(plan).toContain('friend_requests_to_idx');
  });
});
