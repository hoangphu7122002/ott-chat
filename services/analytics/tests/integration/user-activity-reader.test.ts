import { describe, expect, it } from 'vitest';
import { createIsAdmin } from '@analytics/adapters/outbound/store/is-admin.js';
import { createUserActivityReader } from '@analytics/adapters/outbound/store/user-activity-reader.js';
import type { UserActivityCursor } from '@analytics/application/ports.js';
import { db, insertProfile, randomDay, randomId, sql } from './support.js';

const reader = createUserActivityReader(db);
const isAdmin = createIsAdmin(db);

/**
 * `activityByUser` and `isAdmin` (D-125) against real Postgres: the
 * aggregation, the `identity.profiles` join, the keyset ordering and the
 * soft-delete filters, none of which the unit fake can prove. A random day per
 * test is the isolation key (`randomDay`, D-90): ranges are `[day, day+2]`.
 */
const addDays = (day: string, n: number): string => {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const seed = async (
  day: string,
  userId: string,
  messagesSent: number,
  reactionsGiven = 0,
  profile: 'live' | 'deleted' | 'none' = 'live',
): Promise<void> => {
  await sql`
    insert into analytics.daily_user_activity (day, user_id, messages_sent, text_count, reactions_given)
    values (${day}, ${userId}, ${messagesSent}, ${messagesSent}, ${reactionsGiven})`;
  if (profile !== 'none') {
    await insertProfile(userId, '2020-01-01T00:00:00.000Z', { deleted: profile === 'deleted' });
  }
};

const page = async (
  range: { from: string; to: string },
  limit: number,
  cursor: UserActivityCursor | null = null,
) => {
  const result = await reader.activityByUser(range, limit, cursor);
  if (!result.ok) throw new Error(`activityByUser failed: ${result.error.message}`);
  return result.value;
};

describe('activityByUser', () => {
  it('sums per user over the range, busiest first, ties by userId, with name and email', async () => {
    const day = randomDay();
    const range = { from: day, to: addDays(day, 2) };
    const [a, b, c] = [randomId(), randomId(), randomId()].sort();
    // a and b tie at 5; c leads with 8 across two days.
    await seed(day, a as string, 5, 1);
    await seed(day, b as string, 5, 0);
    await seed(day, c as string, 3);
    await sql`
      insert into analytics.daily_user_activity (day, user_id, messages_sent, text_count)
      values (${addDays(day, 1)}, ${c as string}, 5, 5)`;

    const { items, next } = await page(range, 10);

    expect(items.map((i) => i.userId)).toEqual([c, a, b]);
    expect(items[0]).toMatchObject({
      messagesSent: 8,
      reactionsGiven: 0,
      activeDays: 2,
      displayName: 'test profile',
      email: `${c}@example.test`,
    });
    expect(items[1]).toMatchObject({ messagesSent: 5, reactionsGiven: 1, activeDays: 1 });
    expect(next).toBeNull();
  });

  it('pages with a keyset cursor: no gaps, no duplicates', async () => {
    const day = randomDay();
    const range = { from: day, to: day };
    const ids = Array.from({ length: 7 }, () => randomId());
    // counts 4,4,3,3,3,1,1 — ties straddle page boundaries.
    const counts = [4, 4, 3, 3, 3, 1, 1];
    for (const [i, id] of ids.entries()) await seed(day, id, counts[i] as number);

    const seen: string[] = [];
    let cursor: UserActivityCursor | null = null;
    let pages = 0;
    do {
      const { items, next }: Awaited<ReturnType<typeof page>> = await page(range, 3, cursor);
      seen.push(...items.map((i) => i.userId));
      cursor = next;
      pages += 1;
    } while (cursor !== null && pages < 10);

    expect(pages).toBe(3);
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
    const expected = [...ids]
      .map((id, i) => ({ id, n: counts[i] as number }))
      .sort((x, y) => y.n - x.n || (x.id < y.id ? -1 : 1))
      .map((x) => x.id);
    expect(seen).toEqual(expected);
  });

  it('counts only days inside the range', async () => {
    const day = randomDay();
    const user = randomId();
    await seed(day, user, 2);
    await sql`
      insert into analytics.daily_user_activity (day, user_id, messages_sent, text_count)
      values (${addDays(day, 5)}, ${user}, 100, 100)`;

    const inside = await page({ from: day, to: addDays(day, 1) }, 10);
    expect(inside.items).toHaveLength(1);
    expect(inside.items[0]).toMatchObject({ userId: user, messagesSent: 2, activeDays: 1 });

    const outside = await page({ from: addDays(day, 2), to: addDays(day, 4) }, 10);
    expect(outside.items).toEqual([]);
  });

  it('excludes users with no activity in the range, but keeps a reactions-only user', async () => {
    const day = randomDay();
    const range = { from: day, to: day };
    const idle = randomId();
    const reactor = randomId();
    await seed(day, idle, 0, 0);
    await seed(day, reactor, 0, 3);

    const { items } = await page(range, 10);

    expect(items.map((i) => i.userId)).toEqual([reactor]);
    expect(items[0]).toMatchObject({ messagesSent: 0, reactionsGiven: 3, activeDays: 1 });
  });

  it('excludes soft-deleted and missing profiles', async () => {
    const day = randomDay();
    const range = { from: day, to: day };
    const live = randomId();
    await seed(day, live, 1);
    await seed(day, randomId(), 50, 0, 'deleted');
    await seed(day, randomId(), 60, 0, 'none');

    const { items } = await page(range, 10);

    expect(items.map((i) => i.userId)).toEqual([live]);
  });
});

describe('isAdmin', () => {
  const insertAdmin = async (userId: string, deleted: boolean): Promise<void> => {
    await sql`
      insert into identity.admins (user_id, email, deleted_at)
      values (${userId}, ${`${userId}@example.test`}, ${deleted ? sql`now()` : null})`;
  };

  it('is true for a live row, false for a deleted row, false for a missing row', async () => {
    const live = randomId();
    const revoked = randomId();
    await insertAdmin(live, false);
    await insertAdmin(revoked, true);

    expect(await isAdmin(live)).toEqual({ ok: true, value: true });
    expect(await isAdmin(revoked)).toEqual({ ok: true, value: false });
    expect(await isAdmin(randomId())).toEqual({ ok: true, value: false });
  });
});
