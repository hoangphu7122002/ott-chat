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

export const countConversationActivityRow = async (
  day: string,
  conversationId: string,
): Promise<Record<string, unknown> | undefined> => {
  const rows = await sql`
    select day, conversation_id, messages_sent::int as messages_sent
      from analytics.daily_conversation_activity where day = ${day} and conversation_id = ${conversationId}`;
  return rows[0];
};
