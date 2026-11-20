import { uuidv7 } from '@ott/kernel';
import { openDatabase } from '@ott/platform/postgres';

/**
 * analytics' own database (D-129) — the local stand-in from
 * docker-compose.yml, direct rather than pooled so a failing test's statement
 * is the one reported. Not `@ott/platform/postgres`'s `db`, which is the
 * Supabase database every other service's tests use.
 */
const ANALYTICS_LOCAL_URL = 'postgresql://analytics_owner:local@127.0.0.1:54433/analytics';
export const { db, sql } = openDatabase(process.env['ANALYTICS_DATABASE_URL'] ?? ANALYTICS_LOCAL_URL);

/**
 * `analytics.daily_*` carries no foreign key to `identity.profiles` (D-47), so
 * a test needs no real profile — a random id is exactly as valid a `userId` as
 * a real one, which is the point: the row must survive the user it counted
 * being deleted.
 */
export const randomId = (): string => uuidv7();

/**
 * A random UTC calendar day, spread across ~270 years.
 *
 * Some of these tests aggregate *everything on a day* rather than reading one
 * keyed row, so — unlike `randomId`'s per-row isolation — a fixed day would
 * let a previous run, or a file running in parallel (`fileParallelism`, D-90),
 * see rows it did not write and throw the totals off. There is no FK and no
 * cleanup between runs (D-90), so the day itself is the isolation key.
 *
 * T1 and T2 each wrote this helper, with the same intent and different
 * constants (100 years and 270). Kept the wider spread: a collision here is a
 * flaky test that fails somewhere unrelated to its cause, which is the
 * expensive kind.
 */
export const randomDay = (): string => {
  const day = new Date(Date.UTC(2000, 0, 1));
  day.setUTCDate(day.getUTCDate() + Math.floor(Math.random() * 100_000));
  return day.toISOString().slice(0, 10);
};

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
           audio_count::int as audio_count,
           poll_count::int as poll_count,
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

export const countConversationActivityRow = async (
  day: string,
  conversationId: string,
): Promise<Record<string, unknown> | undefined> => {
  const rows = await sql`
    select day, conversation_id, messages_sent::int as messages_sent
      from analytics.daily_conversation_activity where day = ${day} and conversation_id = ${conversationId}`;
  return rows[0];
};

/**
 * A row in analytics' copy of the conversations (`analytics.conversations`,
 * D-129) — what ConversationChanged would have written. Enough for
 * `topGroups`'s join to resolve a name and filter by kind/deletion.
 */
export const addConversation = async (
  id: string,
  options: {
    readonly kind?: 'group' | 'direct';
    readonly name?: string | null;
    readonly deleted?: boolean;
  } = {},
): Promise<void> => {
  await sql`
    insert into analytics.conversations (id, kind, name, created_at, deleted_at, source_at)
    values (
      ${id},
      ${options.kind ?? 'group'},
      ${options.name === undefined ? 'a group' : options.name},
      now(),
      ${options.deleted === true ? sql`now()` : null},
      now()
    )
  `;
};

export const bumpConversationActivity = async (
  day: string,
  conversationId: string,
  messagesSent: number,
): Promise<void> => {
  await sql`
    insert into analytics.daily_conversation_activity (day, conversation_id, messages_sent)
    values (${day}, ${conversationId}, ${messagesSent})
  `;
};

/**
 * A row in analytics' copy of the users (`analytics.users`, D-129) — what
 * ProfileChanged would have written. Enough for
 * `statistics-reader.ts#registrationsPerDay` to read; a random id and an explicit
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
    insert into analytics.users (id, email, display_name, created_at, deleted_at, profile_at)
    values (
      ${id}, ${`${id}@example.test`}, ${'test profile'}, ${createdAt},
      ${options.deleted === true ? sql`now()` : null}, now()
    )
  `;
};

export const deleteProfile = async (id: string): Promise<void> => {
  await sql`delete from analytics.users where id = ${id}`;
};
