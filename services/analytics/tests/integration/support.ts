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

/**
 * A random UTC calendar day, spread across ~100 years — so a test that
 * aggregates *everything on a day* (unlike `randomId`'s per-row isolation)
 * does not collide with rows a previous run, or a parallel file, left behind
 * on the same real date. No FK, no cleanup between runs (D-90), so the day
 * itself has to be the isolation key here.
 */
export const randomDay = (): string => {
  const day = new Date('2000-01-01T00:00:00.000Z');
  day.setUTCDate(day.getUTCDate() + Math.floor(Math.random() * 36_500));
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
 * A day nobody else's test picked. `topGroups` ranks **everything** for a
 * day, not one keyed row, so — unlike `countConversationActivityRow` above —
 * a fixed constant day would let concurrent tests (this suite runs with
 * `fileParallelism`, D-90) see each other's rows and throw the ranking off.
 * Spread across ~270 years so a collision is not a realistic risk.
 */
export const randomDay = (): string => {
  const day = new Date(Date.UTC(2000, 0, 1));
  day.setUTCDate(day.getUTCDate() + Math.floor(Math.random() * 100_000));
  return day.toISOString().slice(0, 10);
};

/**
 * A minimal row in `chat.conversations` — enough for `topGroups`'s join to
 * resolve a name and filter by kind/deletion. No FK (D-104), so this does not
 * need chat's own membership or messages to exist first.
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
    insert into chat.conversations (id, kind, name, deleted_at)
    values (
      ${id},
      ${options.kind ?? 'group'},
      ${options.name === undefined ? 'a group' : options.name},
      ${options.deleted === true ? sql`now()` : null}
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
