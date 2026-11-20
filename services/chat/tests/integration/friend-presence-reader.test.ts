import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createEventEnricher } from '@chat/adapters/outbound/store/event-enricher.js';
import { createFriendPresenceReader } from '@chat/adapters/outbound/store/friend-presence-reader.js';
import { createTestProfile, db, setTestPrivacy, sql, testUserId } from './support.js';

const reader = createFriendPresenceReader(db);

/** chat's copy of identity's friend requests (D-129, D-159), written the way a FriendshipChanged would. */
const friendship = async (from: string, to: string, status = 'accepted', ended = false): Promise<void> => {
  await sql`insert into chat.friendships (request_id, from_user_id, to_user_id, status, deleted_at, source_at)
            values (gen_random_uuid(), ${from}, ${to}, ${status}, ${ended ? new Date().toISOString() : null}, now())`;
};

const block = async (blocker: string, blocked: string, lifted = false): Promise<void> => {
  await sql`insert into chat.blocks (blocker_id, blocked_id, deleted_at, source_at)
            values (${blocker}, ${blocked}, ${lifted ? new Date().toISOString() : null}, now())`;
};

const friendsOf = async (userId: string): Promise<string[]> => {
  const result = await reader.eligibleFriendsOf(userId);
  if (!result.ok) throw new Error(result.error.message);
  return result.value.sort();
};

// FR-3.10, D-181 — the SQL under both the pull and the push.
describe('the friend presence reader: accepted friends, minus blocks and privacy', () => {
  it('lists accepted friends from either side of the request, once each', async () => {
    const [me, an, binh] = [testUserId(), testUserId(), testUserId()];
    await friendship(me, an);
    await friendship(binh, me);
    await friendship(an, me); // a second row for the same pair, the other way

    expect(await friendsOf(me)).toEqual([an, binh].sort());
  });

  it('is symmetric: the friend sees me, too', async () => {
    const [me, an] = [testUserId(), testUserId()];
    await friendship(me, an);

    expect(await friendsOf(an)).toEqual([me]);
  });

  it('does not list a pending, declined or cancelled request, nor a friendship that ended', async () => {
    const [me, a, b, c, d, friend] = [
      testUserId(),
      testUserId(),
      testUserId(),
      testUserId(),
      testUserId(),
      testUserId(),
    ];
    await friendship(me, a, 'pending');
    await friendship(me, b, 'declined');
    await friendship(me, c, 'cancelled');
    await friendship(me, d, 'accepted', true);
    await friendship(me, friend);

    expect(await friendsOf(me)).toEqual([friend]);
  });

  it('drops a friend I blocked and a friend who blocked me — a block either way, never a leak', async () => {
    const [me, iBlocked, blockedMe, fine] = [testUserId(), testUserId(), testUserId(), testUserId()];
    await friendship(me, iBlocked);
    await friendship(blockedMe, me);
    await friendship(me, fine);
    await block(me, iBlocked);
    await block(blockedMe, me);

    expect(await friendsOf(me)).toEqual([fine]);
    // and from the other side the same pair is just as invisible
    expect(await friendsOf(iBlocked)).toEqual([]);
    expect(await friendsOf(blockedMe)).toEqual([]);
  });

  it('a lifted block no longer hides anyone', async () => {
    const [me, an] = [testUserId(), testUserId()];
    await friendship(me, an);
    await block(me, an, true);

    expect(await friendsOf(me)).toEqual([an]);
  });

  it('a block between two OTHER people changes nothing for me', async () => {
    const [me, an, binh] = [testUserId(), testUserId(), testUserId()];
    await friendship(me, an);
    await friendship(me, binh);
    await block(an, binh);

    expect(await friendsOf(me)).toEqual([an, binh].sort());
  });

  it('drops a friend who hides last seen / online (D-173), and ignores the other toggle', async () => {
    const me = await createTestProfile();
    const hides = await createTestProfile();
    const onlyReceipts = await createTestProfile();
    const shares = await createTestProfile();
    for (const friend of [hides, onlyReceipts, shares]) await friendship(me.id, friend.id);
    await setTestPrivacy(hides.id, { showLastSeen: false });
    await setTestPrivacy(onlyReceipts.id, { showReadReceipts: false });

    expect(await friendsOf(me.id)).toEqual([onlyReceipts.id, shares.id].sort());
  });

  it('is empty when I hide mine: reciprocal, I see nobody and nobody is told about me', async () => {
    const me = await createTestProfile();
    const an = await createTestProfile();
    await friendship(me.id, an.id);
    await setTestPrivacy(me.id, { showLastSeen: false });

    expect(await friendsOf(me.id)).toEqual([]);
  });

  it('a friend with no profile row in chat counts as sharing (the default)', async () => {
    const [me, ghost] = [testUserId(), testUserId()];
    await friendship(me, ghost);

    expect(await friendsOf(me)).toEqual([ghost]);
  });

  it('a person with no friends is an empty list', async () => {
    expect(await friendsOf(testUserId())).toEqual([]);
  });
});

describe('the event enricher names the audience of a PresenceChanged (D-129, D-181)', () => {
  const enrich = createEventEnricher(db);

  it('adds audienceIds: the subject’s eligible friends, with a block and a hidden friend left out', async () => {
    const subject = await createTestProfile();
    const visible = await createTestProfile();
    const blocked = await createTestProfile();
    const hidden = await createTestProfile();
    for (const friend of [visible, blocked, hidden]) await friendship(subject.id, friend.id);
    await block(blocked.id, subject.id);
    await setTestPrivacy(hidden.id, { showLastSeen: false });

    const enriched = await enrich({
      type: 'PresenceChanged',
      eventId: uuidv7(),
      occurredAt: new Date().toISOString(),
      userId: subject.id,
      online: true,
    });

    expect(enriched.ok).toBe(true);
    if (!enriched.ok || enriched.value.type !== 'PresenceChanged') return;
    expect([...(enriched.value.audienceIds ?? [])]).toEqual([visible.id]);
    expect(enriched.value.online).toBe(true);
  });

  it('a subject who hides last seen / online has an empty audience', async () => {
    const subject = await createTestProfile();
    const friend = await createTestProfile();
    await friendship(subject.id, friend.id);
    await setTestPrivacy(subject.id, { showLastSeen: false });

    const enriched = await enrich({
      type: 'PresenceChanged',
      eventId: uuidv7(),
      occurredAt: new Date().toISOString(),
      userId: subject.id,
      online: false,
    });

    expect(enriched.ok && enriched.value.type === 'PresenceChanged' && enriched.value.audienceIds).toEqual(
      [],
    );
  });
});
