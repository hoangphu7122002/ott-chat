import { uuidv7 } from '@ott/kernel';
import { db, sql } from '@ott/platform/postgres';

export { db, sql };

/**
 * `analytics.daily_*` carries no foreign key to `identity.profiles` (D-47), so
 * a test needs no real profile — a random id is exactly as valid a `userId` as
 * a real one, which is the point: the row must survive the user it counted
 * being deleted.
 */
export const randomId = (): string => uuidv7();

// postgres.js returns `bigint` columns as strings by default (a `bigint` does
// not fit a JS `number` without precision loss), so every count column is
// cast to `int` here — a day's activity never approaches that limit, and the
// cast is what lets a test assert `1`, not `'1'`.
export const countUserActivityRow = async (
  day: string,
  userId: string,
): Promise<Record<string, unknown> | undefined> => {
  const rows = await sql`
    select day, user_id,
           messages_sent::int as messages_sent,
           text_count::int as text_count,
           image_count::int as image_count,
           video_count::int as video_count,
           document_count::int as document_count,
           reactions_given::int as reactions_given
      from analytics.daily_user_activity where day = ${day} and user_id = ${userId}`;
  return rows[0];
};

export const countReactionRow = async (
  day: string,
  reaction: string,
): Promise<Record<string, unknown> | undefined> => {
  const rows = await sql`
    select day, reaction, count::int as count
      from analytics.daily_reactions where day = ${day} and reaction = ${reaction}`;
  return rows[0];
};

/**
 * A minimal row in `identity.profiles` (ticket #60, FR-6.6) — enough for
 * `statistics-reader.ts#registrationsPerDay` to read. No FK (D-104), so this
 * does not need a real Supabase Auth user first; a random id and an explicit
 * `createdAt` (a full UTC ISO timestamp) are enough, and every assertion
 * filters by the range the test asks for, which keeps tests safe to run in
 * parallel (D-90) as long as they use distinct days or ids.
 */
export const insertProfile = async (
  id: string,
  createdAt: string,
  options: { readonly deleted?: boolean } = {},
): Promise<void> => {
  await sql`
    insert into identity.profiles (id, email, display_name, created_at, deleted_at)
    values (
      ${id}, ${`${id}@example.test`}, ${'test profile'}, ${createdAt},
      ${options.deleted === true ? sql`now()` : null}
    )
  `;
};

export const deleteProfile = async (id: string): Promise<void> => {
  await sql`delete from identity.profiles where id = ${id}`;
};
