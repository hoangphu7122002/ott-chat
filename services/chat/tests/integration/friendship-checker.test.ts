import { describe, expect, it } from 'vitest';
import { createFriendshipChecker } from '@chat/adapters/outbound/store/friendship-checker.js';
import { db, sql, testUserId } from './support.js';

const friends = createFriendshipChecker(db);

/** chat's copy of identity's friend requests (D-129, D-159); a test writes it the way a FriendshipChanged would. */
const request = async (from: string, to: string, status: string, ended = false): Promise<void> => {
  await sql`insert into chat.friendships (request_id, from_user_id, to_user_id, status, deleted_at, source_at)
            values (gen_random_uuid(), ${from}, ${to}, ${status}, ${ended ? new Date().toISOString() : null}, now())`;
};

describe('the friendship checker: a read of chat.friendships (D-159, D-129)', () => {
  it('sees an accepted request from either side', async () => {
    const [an, binh] = [testUserId(), testUserId()];
    await request(an, binh, 'accepted');

    const ab = await friends.friendsBetween(an, binh);
    const ba = await friends.friendsBetween(binh, an);

    expect(ab.ok && ab.value).toBe(true);
    expect(ba.ok && ba.value).toBe(true);
  });

  it('a pending, declined or cancelled request is not a friendship', async () => {
    const [an, binh, chi, dung] = [testUserId(), testUserId(), testUserId(), testUserId()];
    await request(an, binh, 'pending');
    await request(an, chi, 'declined');
    await request(an, dung, 'cancelled');

    for (const other of [binh, chi, dung]) {
      const result = await friends.friendsBetween(an, other);
      expect(result.ok && result.value).toBe(false);
    }
  });

  it('an unfriended (soft-deleted) row is no friendship; a stranger pair is none', async () => {
    const [an, binh, chi] = [testUserId(), testUserId(), testUserId()];
    await request(an, binh, 'accepted', true);

    const ended = await friends.friendsBetween(an, binh);
    const strangers = await friends.friendsBetween(an, chi);

    expect(ended.ok && ended.value).toBe(false);
    expect(strangers.ok && strangers.value).toBe(false);
  });

  it('friends again after an old ended row: the live accepted row is what counts', async () => {
    const [an, binh] = [testUserId(), testUserId()];
    await request(an, binh, 'accepted', true);
    await request(binh, an, 'accepted');

    const result = await friends.friendsBetween(an, binh);
    expect(result.ok && result.value).toBe(true);
  });
});
