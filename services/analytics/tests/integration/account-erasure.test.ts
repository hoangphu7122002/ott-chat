import { describe, expect, it } from 'vitest';
import { createAccountErasure } from '@analytics/adapters/outbound/store/account-erasure.js';
import { db, randomDay, randomId, sql } from './support.js';

const erasure = createAccountErasure(db);
const NOW = new Date('2026-11-18T10:00:00.000Z');

const must = (result: { ok: boolean }): void => {
  if (!result.ok) throw new Error('erasure failed');
};

const seed = async (userId: string, days: string[]) => {
  await sql`insert into analytics.users (id, email, display_name, created_at, profile_at)
            values (${userId}, ${`${userId}@example.test`}, 'Real Name', now(), now())`;
  for (const day of days) {
    await sql`insert into analytics.daily_user_activity (day, user_id, messages_sent, text_count, reactions_given)
              values (${day}::date, ${userId}, 5, 4, 2)`;
  }
};

const activityOf = (userId: string) =>
  sql<{ day: string; messages_sent: string }[]>`
    select day::text, messages_sent::text from analytics.daily_user_activity where user_id = ${userId} order by day`;

describe('AccountErasure over analytics (FR-1.12, D-147)', () => {
  it('the copy of the user becomes "Deleted user": soft-deleted, no email', async () => {
    const id = randomId();
    await seed(id, []);

    must(await erasure.erase(id, NOW));

    const [user] = await sql<{ display_name: string; email: string | null; deleted_at: Date | null }[]>`
      select display_name, email, deleted_at from analytics.users where id = ${id}`;
    expect(user?.display_name).toBe('Deleted user');
    expect(user?.email).toBeNull();
    expect(new Date(user?.deleted_at as unknown as string)).toEqual(NOW);
  });

  it('pseudonymises their activity under one fresh id: totals and days stay, nothing says who', async () => {
    const id = randomId();
    const [d1, d2] = [randomDay(), randomDay()] as [string, string];
    await seed(id, [d1, d2]);

    must(await erasure.erase(id, NOW));

    expect(await activityOf(id)).toEqual([]);
    const moved = await sql<{ user_id: string; day: string; messages_sent: string }[]>`
      select user_id, day::text, messages_sent::text from analytics.daily_user_activity
       where day in (${d1}::date, ${d2}::date) and user_id <> ${id} and messages_sent = 5 and text_count = 4`;
    const mine = moved.filter((row) => [d1, d2].includes(row.day));
    expect(mine.map((r) => r.day).sort()).toEqual([d1, d2].sort());
    // One pseudonym for the person across days (distinct-user counts keep their meaning)…
    expect(new Set(mine.map((r) => r.user_id)).size).toBe(1);
    // …and it names nobody: no user row has it.
    expect(await sql`select 1 from analytics.users where id = ${mine[0]?.user_id as string}`).toHaveLength(0);
  });

  it('is idempotent: a second run finds nothing to move and keeps the first run’s pseudonym', async () => {
    const id = randomId();
    const day = randomDay();
    await seed(id, [day]);
    must(await erasure.erase(id, NOW));
    const [first] = await sql<{ user_id: string }[]>`
      select user_id from analytics.daily_user_activity where day = ${day}::date and messages_sent = 5 and user_id <> ${id}`;

    must(await erasure.erase(id, new Date('2027-01-01T00:00:00.000Z')));

    const rows = await sql<{ user_id: string }[]>`
      select user_id from analytics.daily_user_activity where day = ${day}::date and messages_sent = 5 and user_id <> ${id}`;
    expect(rows.map((r) => r.user_id)).toEqual([first?.user_id]);
    const [user] = await sql<
      { deleted_at: Date | null }[]
    >`select deleted_at from analytics.users where id = ${id}`;
    expect(new Date(user?.deleted_at as unknown as string)).toEqual(NOW); // the first deletion time stands
  });

  it('touches nobody else’s activity or name', async () => {
    const gone = randomId();
    const other = randomId();
    const day = randomDay();
    await seed(gone, [day]);
    await seed(other, [day]);

    must(await erasure.erase(gone, NOW));

    expect((await activityOf(other)).map((r) => r.day)).toEqual([day]);
    const [user] = await sql<{ display_name: string; deleted_at: Date | null }[]>`
      select display_name, deleted_at from analytics.users where id = ${other}`;
    expect(user).toEqual({ display_name: 'Real Name', deleted_at: null });
  });

  it('a user analytics has no row for is a no-op that succeeds', async () => {
    must(await erasure.erase(randomId(), NOW));
  });
});
